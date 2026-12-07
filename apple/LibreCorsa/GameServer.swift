import Foundation
import UniformTypeIdentifiers
import WebKit

/// The game's origin, librecorsa://app. WebKit treats a scheme the app handles as a secure context, so WebGL, the
/// Gamepad API, storage and WebSockets work there as they do on https.
enum AppOrigin {
  static let scheme = "librecorsa"
  static let host = "app"
  static let origin = "\(scheme)://\(host)"
  /// The title screen, as the Android app opens it
  static let start = URL(string: "\(origin)/play")!
}

/// web/app-store.json, written by apple/build-web.mjs: the site the store build talks to, the cars and circuits it
/// lists (the only ones the mirror fetches) and the paths it never fetches (apple/store-content.json)
struct StoreManifest: Decodable {
  let site: URL
  let cars: [String]
  let tracks: [String]
  let deny: [String]?
}

/// Serves the game to the web view at librecorsa://app/:
///
/// - the store build of the game bundled in the app (web/), as the site's static host would serve the export;
/// - files the bundle doesn't have (a hosted car's model, a hosted circuit) from the site, kept in Caches so they load
///   offline after; never a page or script (the game is the bundled one) and never a car or circuit the store build
///   doesn't list;
/// - /api, the online side, passed on to the site's /api with the site's own Origin, as the desktop launcher does
///   (launcher/apiproxy.go). WebSockets can't pass through a scheme handler: the store build opens them on the site
///   itself (NEXT_PUBLIC_ONLINE_SOCKET_BASE), which accepts this origin (cloudflare/api/index.ts).
///
/// WebKit calls it on the main thread, and every reply goes back on the main thread (`Reply`).
final class GameServer: NSObject, WKURLSchemeHandler, URLSessionDataDelegate {
  let webRoot: URL
  let manifest: StoreManifest
  private let cacheRoot: URL
  private let notFoundPage: URL

  /// Hosted files fetched without the HTTP cache (the mirror keeps its own copies)
  private var mirrorSession: URLSession!
  /// The online side, with the HTTP cache and the cookie store an app's URLSession keeps
  private var apiSession: URLSession!

  /// The requests in flight, by WebKit's task
  private var replies: [ObjectIdentifier: Reply] = [:]
  /// The upstream fetches in flight, by URLSession's task id
  private var relays: [Int: Relay] = [:]
  /// Mirrored paths asked about this run: kept copies of these are served without asking again
  private var checked: Set<String> = []

  override init() {
    let resources = Bundle.main.resourceURL!
    webRoot = resources.appendingPathComponent("web", isDirectory: true)
    notFoundPage = webRoot.appendingPathComponent("404.html")
    let manifestURL = webRoot.appendingPathComponent("app-store.json")
    guard let data = try? Data(contentsOf: manifestURL),
      let manifest = try? JSONDecoder().decode(StoreManifest.self, from: data)
    else {
      fatalError("The app holds no store build of the game (web/app-store.json): run npm run apple:web")
    }
    self.manifest = manifest
    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    cacheRoot = caches.appendingPathComponent("Mirror", isDirectory: true)
    super.init()

    let mirrorConfig = URLSessionConfiguration.default
    mirrorConfig.urlCache = nil
    mirrorConfig.requestCachePolicy = .reloadIgnoringLocalCacheData
    mirrorConfig.timeoutIntervalForRequest = 8
    mirrorConfig.waitsForConnectivity = false
    mirrorSession = URLSession(configuration: mirrorConfig, delegate: self, delegateQueue: .main)

    let apiConfig = URLSessionConfiguration.default
    apiConfig.timeoutIntervalForRequest = 15
    apiConfig.httpShouldSetCookies = true
    apiConfig.httpCookieAcceptPolicy = .onlyFromMainDocumentDomain
    apiSession = URLSession(configuration: apiConfig, delegate: self, delegateQueue: .main)
  }

  // MARK: WKURLSchemeHandler

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    let reply = Reply(task)
    replies[ObjectIdentifier(task)] = reply
    reply.onEnd = { [weak self] in self?.replies[ObjectIdentifier(task)] = nil }

    guard let url = task.request.url, url.host == AppOrigin.host, let path = Self.cleanPath(url) else {
      return reply.status(400)
    }
    if path == "/api" || path.hasPrefix("/api/") {
      return proxyAPI(task.request, path: path, reply: reply)
    }
    if let file = bundledFile(path) {
      return serveFile(file, request: task.request, reply: reply)
    }
    if mirrorAllows(path) {
      return mirror(path, query: url.query, request: task.request, reply: reply)
    }
    notFound(task.request, reply: reply)
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
    guard let reply = replies.removeValue(forKey: ObjectIdentifier(task)) else { return }
    reply.stop()
    for (id, relay) in relays where relay.reply === reply {
      relay.cancel()
      relays[id] = nil
    }
  }

  // MARK: The bundled game

  /// The request's path, percent-decoded, without dot segments; nil for one that climbs out of the root
  static func cleanPath(_ url: URL) -> String? {
    var parts: [String] = []
    for part in url.path.split(separator: "/", omittingEmptySubsequences: true) {
      if part == "." { continue }
      if part == ".." { return nil }
      parts.append(String(part))
    }
    let path = "/" + parts.joined(separator: "/")
    return url.hasDirectoryPath && path != "/" ? path + "/" : path
  }

  /// The bundled file for a path as Cloudflare serves the static export: the file itself, else <path>.html, else
  /// <path>/index.html
  private func bundledFile(_ path: String) -> URL? {
    let base = webRoot.appendingPathComponent(String(path.dropFirst()))
    var candidates: [URL] = []
    if path.hasSuffix("/") {
      candidates = [base.appendingPathComponent("index.html")]
    } else {
      candidates = [base, base.appendingPathExtension("html"), base.appendingPathComponent("index.html")]
    }
    for file in candidates where Self.isRegularFile(file) {
      return file
    }
    return nil
  }

  private static func isRegularFile(_ url: URL) -> Bool {
    (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true
  }

  private func serveFile(_ file: URL, request: URLRequest, reply: Reply, contentType: String? = nil) {
    guard let data = try? Data(contentsOf: file, options: .alwaysMapped) else { return reply.status(500) }
    var headers = [
      "Content-Type": contentType ?? Self.mimeType(file.pathExtension),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache",
    ]
    var status = 200
    var body = data
    if let range = request.value(forHTTPHeaderField: "Range"), let (start, end) = Self.byteRange(range, size: data.count) {
      status = 206
      body = data.subdata(in: start..<(end + 1))
      headers["Content-Range"] = "bytes \(start)-\(end)/\(data.count)"
    }
    headers["Content-Length"] = String(body.count)
    reply.respond(status: status, headers: headers)
    if request.httpMethod != "HEAD" { reply.send(body) }
    reply.finish()
  }

  /// "bytes=a-b", "bytes=a-" or "bytes=-n" in a file of `size` bytes, as an inclusive range
  static func byteRange(_ header: String, size: Int) -> (Int, Int)? {
    guard size > 0, header.hasPrefix("bytes="), !header.contains(",") else { return nil }
    let spec = header.dropFirst("bytes=".count).split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
    guard spec.count == 2 else { return nil }
    if spec[0].isEmpty {
      guard let suffix = Int(spec[1]), suffix > 0 else { return nil }
      return (max(0, size - suffix), size - 1)
    }
    guard let start = Int(spec[0]), start < size else { return nil }
    let end = spec[1].isEmpty ? size - 1 : min(Int(spec[1]) ?? size - 1, size - 1)
    return end >= start ? (start, end) : nil
  }

  private func notFound(_ request: URLRequest, reply: Reply) {
    let page = request.value(forHTTPHeaderField: "Accept")?.contains("text/html") == true
    if page, let data = try? Data(contentsOf: notFoundPage) {
      reply.respond(status: 404, headers: ["Content-Type": "text/html; charset=utf-8", "Content-Length": String(data.count)])
      reply.send(data)
      reply.finish()
    } else {
      reply.status(404)
    }
  }

  // MARK: The mirror

  /// Whether a path the bundle lacks may come from the site: a file (never a page, Next's build output or the online
  /// side), and inside cars/ or tracks/ only the store build's own cars and circuits
  func mirrorAllows(_ path: String) -> Bool {
    if path.hasSuffix("/") || path.hasPrefix("/_next/") || path.hasPrefix("/mods/") { return false }
    if (manifest.deny ?? []).contains(where: { path.hasPrefix($0) }) { return false }
    let ext = (path as NSString).pathExtension.lowercased()
    if ext.isEmpty || ["html", "txt", "js", "mjs", "css", "map"].contains(ext) { return false }
    let parts = path.split(separator: "/").map(String.init)
    if parts.count >= 3, parts[0] == "cars" { return manifest.cars.contains(parts[1]) || parts[1] == "shared" }
    if parts.count >= 3, parts[0] == "tracks" { return manifest.tracks.contains(parts[1]) }
    return true
  }

  private func cachedFile(_ path: String) -> URL { cacheRoot.appendingPathComponent(String(path.dropFirst())) }
  private func metaFile(_ path: String) -> URL { cachedFile(path).appendingPathExtension("lcmeta") }

  private func mirror(_ path: String, query: String?, request: URLRequest, reply: Reply) {
    let kept = cachedFile(path)
    let haveCopy = Self.isRegularFile(kept)
    let meta = (try? Data(contentsOf: metaFile(path))).flatMap { try? JSONDecoder().decode(MirrorMeta.self, from: $0) }
    if haveCopy && checked.contains(path) {
      return serveFile(kept, request: request, reply: reply, contentType: meta?.contentType)
    }
    var components = URLComponents(url: manifest.site, resolvingAgainstBaseURL: false)!
    components.path = path
    components.percentEncodedQuery = query
    var upstream = URLRequest(url: components.url!)
    if haveCopy {
      if let etag = meta?.etag { upstream.setValue(etag, forHTTPHeaderField: "If-None-Match") }
      if let date = meta?.lastModified { upstream.setValue(date, forHTTPHeaderField: "If-Modified-Since") }
    }
    let task = mirrorSession.dataTask(with: upstream)
    relays[task.taskIdentifier] = Relay(kind: .mirror(path: path, kept: haveCopy ? kept : nil), request: request, reply: reply, task: task)
    task.resume()
  }

  // MARK: The online side

  private func proxyAPI(_ request: URLRequest, path: String, reply: Reply) {
    guard let url = request.url else { return reply.status(400) }
    var components = URLComponents(url: manifest.site, resolvingAgainstBaseURL: false)!
    components.path = path
    components.percentEncodedQuery = url.query
    var upstream = URLRequest(url: components.url!)
    upstream.httpMethod = request.httpMethod ?? "GET"
    let dropped: Set<String> = ["origin", "referer", "cookie", "host", "content-length", "connection", "accept-encoding"]
    for (name, value) in request.allHTTPHeaderFields ?? [:] where !dropped.contains(name.lowercased()) {
      upstream.setValue(value, forHTTPHeaderField: name)
    }
    // The API answers only its own origin (cloudflare/api/index.ts allowedOrigin), as under the launcher
    let site = manifest.site.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    upstream.setValue(site, forHTTPHeaderField: "Origin")
    if let referer = request.value(forHTTPHeaderField: "Referer"), referer.hasPrefix(AppOrigin.origin) {
      upstream.setValue(site + referer.dropFirst(AppOrigin.origin.count), forHTTPHeaderField: "Referer")
    }
    upstream.httpBody = request.httpBody ?? request.httpBodyStream.map(Self.readAll)
    let task = apiSession.dataTask(with: upstream)
    relays[task.taskIdentifier] = Relay(kind: .api, request: request, reply: reply, task: task)
    task.resume()
  }

  private static func readAll(_ stream: InputStream) -> Data {
    var data = Data()
    stream.open()
    defer { stream.close() }
    var buffer = [UInt8](repeating: 0, count: 64 * 1024)
    while stream.hasBytesAvailable {
      let n = stream.read(&buffer, maxLength: buffer.count)
      if n <= 0 { break }
      data.append(buffer, count: n)
    }
    return data
  }

  // MARK: URLSessionDataDelegate (on the main queue)

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                  completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    guard let relay = relays[dataTask.taskIdentifier], let http = response as? HTTPURLResponse else {
      return completionHandler(.cancel)
    }
    switch relay.kind {
    case .api:
      relay.reply.respond(status: http.statusCode, headers: Self.passedHeaders(http))
      completionHandler(.allow)
    case let .mirror(path, kept):
      if http.statusCode == 304, let kept {
        checked.insert(path)
        relays[dataTask.taskIdentifier] = nil
        completionHandler(.cancel)
        let meta = (try? Data(contentsOf: metaFile(path))).flatMap { try? JSONDecoder().decode(MirrorMeta.self, from: $0) }
        return serveFile(kept, request: relay.request, reply: relay.reply, contentType: meta?.contentType)
      }
      if http.statusCode == 200 {
        relay.startKeeping(in: cacheRoot)
        relay.meta = MirrorMeta(
          contentType: http.value(forHTTPHeaderField: "Content-Type"),
          etag: http.value(forHTTPHeaderField: "ETag"),
          lastModified: http.value(forHTTPHeaderField: "Last-Modified"))
        var headers = Self.passedHeaders(http)
        headers["Cache-Control"] = "no-cache"
        relay.reply.respond(status: 200, headers: headers)
        return completionHandler(.allow)
      }
      relays[dataTask.taskIdentifier] = nil
      completionHandler(.cancel)
      if http.statusCode == 404 {
        // Gone from the site: so is the copy
        try? FileManager.default.removeItem(at: cachedFile(path))
        try? FileManager.default.removeItem(at: metaFile(path))
        return notFound(relay.request, reply: relay.reply)
      }
      if let kept {
        return serveFile(kept, request: relay.request, reply: relay.reply)
      }
      relay.reply.status(http.statusCode)
    }
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard let relay = relays[dataTask.taskIdentifier] else { return }
    relay.reply.send(data)
    relay.keep(data)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let relay = relays.removeValue(forKey: task.taskIdentifier) else { return }
    if let error {
      relay.discardKept()
      // Offline before anything was sent: the kept copy, if there is one
      if case let .mirror(_, kept) = relay.kind, let kept, !relay.reply.responded {
        return serveFile(kept, request: relay.request, reply: relay.reply)
      }
      return relay.reply.fail(error)
    }
    if case let .mirror(path, _) = relay.kind, relay.finishKeeping(at: cachedFile(path)) {
      if let meta = relay.meta, let data = try? JSONEncoder().encode(meta) {
        try? data.write(to: metaFile(path), options: .atomic)
      }
      checked.insert(path)
    }
    relay.reply.finish()
  }

  /// The upstream answer's headers the web view gets: URLSession has already decoded the body and handled cookies
  private static func passedHeaders(_ response: HTTPURLResponse) -> [String: String] {
    let dropped: Set<String> = [
      "set-cookie", "content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive",
      "access-control-allow-origin", "access-control-allow-credentials", "access-control-allow-methods",
      "access-control-allow-headers", "strict-transport-security", "alt-svc",
    ]
    var headers: [String: String] = [:]
    for (key, value) in response.allHeaderFields {
      guard let name = key as? String, let value = value as? String, !dropped.contains(name.lowercased()) else { continue }
      headers[name] = value
    }
    return headers
  }

  // MARK: Types

  static func mimeType(_ ext: String) -> String {
    switch ext.lowercased() {
    case "html", "htm": return "text/html; charset=utf-8"
    case "js", "mjs": return "text/javascript; charset=utf-8"
    case "css": return "text/css; charset=utf-8"
    case "json", "map": return "application/json; charset=utf-8"
    case "webmanifest": return "application/manifest+json"
    case "txt": return "text/plain; charset=utf-8"
    case "xml": return "application/xml"
    case "wasm": return "application/wasm"
    case "glb": return "model/gltf-binary"
    case "gltf": return "model/gltf+json"
    case "bin": return "application/octet-stream"
    case "ktx2": return "image/ktx2"
    case "svg": return "image/svg+xml"
    case "ogg", "oga": return "audio/ogg"
    case "opus": return "audio/ogg; codecs=opus"
    case "woff2": return "font/woff2"
    default:
      return UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
    }
  }
}

/// What the mirror keeps beside a copy: its type and the validators the site gave it
struct MirrorMeta: Codable {
  var contentType: String?
  var etag: String?
  var lastModified: String?
}

/// One request the web view made. WebKit raises if a task it stopped is answered, so after `stop` every call is dropped.
final class Reply {
  private let task: WKURLSchemeTask
  private var stopped = false
  private var ended = false
  private(set) var responded = false
  var onEnd: (() -> Void)?

  init(_ task: WKURLSchemeTask) { self.task = task }

  func stop() {
    stopped = true
    ended = true
  }

  func respond(status: Int, headers: [String: String]) {
    guard !stopped, !ended, !responded, let url = task.request.url else { return }
    responded = true
    var headers = headers
    // Workers and the basis transcoder fetch with CORS mode
    headers["Access-Control-Allow-Origin"] = "*"
    let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
    task.didReceive(response)
  }

  func send(_ data: Data) {
    guard !stopped, !ended, responded, !data.isEmpty else { return }
    task.didReceive(data)
  }

  func finish() {
    guard !stopped, !ended else { return }
    if !responded { respond(status: 200, headers: ["Content-Length": "0"]) }
    ended = true
    task.didFinish()
    onEnd?()
  }

  func fail(_ error: Error) {
    guard !stopped, !ended else { return }
    ended = true
    task.didFailWithError(error)
    onEnd?()
  }

  /// An empty answer with this status
  func status(_ code: Int) {
    respond(status: code, headers: ["Content-Length": "0"])
    finish()
  }
}

/// An upstream fetch answering a `Reply`; a mirrored file is written to a temporary file as it streams, moved into place
/// once whole, so a cut download never leaves a broken copy
final class Relay {
  enum Kind {
    case api
    case mirror(path: String, kept: URL?)
  }

  let kind: Kind
  let request: URLRequest
  let reply: Reply
  private let task: URLSessionDataTask
  var meta: MirrorMeta?
  private var temp: URL?
  private var handle: FileHandle?

  init(kind: Kind, request: URLRequest, reply: Reply, task: URLSessionDataTask) {
    self.kind = kind
    self.request = request
    self.reply = reply
    self.task = task
  }

  func cancel() {
    task.cancel()
    discardKept()
  }

  func startKeeping(in root: URL) {
    let dir = root.appendingPathComponent(".partial", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let file = dir.appendingPathComponent(UUID().uuidString)
    guard FileManager.default.createFile(atPath: file.path, contents: nil) else { return }
    temp = file
    handle = try? FileHandle(forWritingTo: file)
  }

  func keep(_ data: Data) {
    try? handle?.write(contentsOf: data)
  }

  /// Moves the whole download into place; false when nothing was kept
  func finishKeeping(at destination: URL) -> Bool {
    guard let temp, let handle else { return false }
    try? handle.close()
    self.handle = nil
    self.temp = nil
    let fm = FileManager.default
    try? fm.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? fm.removeItem(at: destination)
    do {
      try fm.moveItem(at: temp, to: destination)
      return true
    } catch {
      try? fm.removeItem(at: temp)
      return false
    }
  }

  func discardKept() {
    try? handle?.close()
    handle = nil
    if let temp { try? FileManager.default.removeItem(at: temp) }
    temp = nil
  }
}
