import SwiftUI
import WebKit

#if os(iOS)
import UIKit
typealias PlatformColor = UIColor
#else
import AppKit
typealias PlatformColor = NSColor
#endif

extension PlatformColor {
  /// The game's page background (#060B1D), behind the web view while it loads
  static let gameBackground = PlatformColor(red: 0x06 / 255, green: 0x0B / 255, blue: 0x1D / 255, alpha: 1)
}

/// The web view the game runs in, and everything it asks of the app: links out, dialogs, file pickers, downloads.
@MainActor
final class GameWebView: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  let webView: WKWebView
  private let server: GameServer
  private var downloads: [ObjectIdentifier: URL] = [:]

  override init() {
    let server = GameServer()
    let config = WKWebViewConfiguration()
    config.setURLSchemeHandler(server, forURLScheme: AppOrigin.scheme)
    config.websiteDataStore = .default()
    config.mediaTypesRequiringUserActionForPlayback = []
    config.preferences.isElementFullscreenEnabled = true
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    config.applicationNameForUserAgent = "LibreCorsaApp/\(version)"
    #if os(iOS)
    config.allowsInlineMediaPlayback = true
    #endif
    #if DEBUG
    DebugBridge.install(in: config)
    #endif

    self.server = server
    webView = WKWebView(frame: .zero, configuration: config)
    super.init()
    webView.navigationDelegate = self
    webView.uiDelegate = self
    if #available(iOS 16.4, macOS 13.3, *) {
      #if DEBUG
      webView.isInspectable = true
      #endif
    }
    #if os(iOS)
    webView.isOpaque = false
    webView.backgroundColor = .gameBackground
    webView.scrollView.backgroundColor = .gameBackground
    webView.scrollView.bounces = false
    webView.scrollView.contentInsetAdjustmentBehavior = .never
    #else
    webView.underPageBackgroundColor = .gameBackground
    #endif
    webView.load(URLRequest(url: Self.startURL()))
    #if DEBUG
    DebugBridge.scheduleSnapshot(of: webView)
    #endif
  }

  private static func startURL() -> URL {
    #if DEBUG
    // LIBRECORSA_START_PATH=/play?car=lc25 opens another page of the bundled game
    if let path = ProcessInfo.processInfo.environment["LIBRECORSA_START_PATH"], path.hasPrefix("/"),
      let url = URL(string: AppOrigin.origin + path) {
      return url
    }
    #endif
    return AppOrigin.start
  }

  // MARK: Navigation: the game stays in the app, everything else opens in the browser

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url, let scheme = url.scheme?.lowercased() else { return decisionHandler(.cancel) }
    if action.shouldPerformDownload { return decisionHandler(.download) }
    switch scheme {
    case AppOrigin.scheme:
      decisionHandler(url.host == AppOrigin.host ? .allow : .cancel)
    case "about", "blob", "data":
      decisionHandler(.allow)
    case "http", "https":
      // An embed in the page (a frame) loads where it is; a link or a redirect of the page opens in the browser
      if let frame = action.targetFrame, !frame.isMainFrame {
        decisionHandler(.allow)
      } else {
        Self.openOutside(url)
        decisionHandler(.cancel)
      }
    default:
      Self.openOutside(url)
      decisionHandler(.cancel)
    }
  }

  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
               decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
    decisionHandler(response.canShowMIMEType ? .allow : .download)
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    download.delegate = self
  }

  /// The system ended the page's process (memory pressure, a GPU reset): start the game again
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    webView.reload()
  }

  static func openOutside(_ url: URL) {
    #if os(iOS)
    UIApplication.shared.open(url)
    #else
    NSWorkspace.shared.open(url)
    #endif
  }

  // MARK: Windows the page opens

  /// A link the game opens in a new tab: the browser, so the game stays where it is. One of the game's own pages (the
  /// privacy policy) opens on the site
  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
               for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    guard let url = action.request.url else { return nil }
    if url.scheme == AppOrigin.scheme, url.host == AppOrigin.host,
      var site = URLComponents(url: server.manifest.site, resolvingAgainstBaseURL: false) {
      site.percentEncodedPath = url.path(percentEncoded: true)
      site.percentEncodedQuery = url.query(percentEncoded: true)
      site.fragment = url.fragment
      if let onSite = site.url { Self.openOutside(onSite) }
    } else if ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
      Self.openOutside(url)
    }
    return nil
  }

  // MARK: Permissions

  #if os(iOS)
  /// Tilt steering (src/lib/input/touch-input.ts): the game asks only when the player turns it on
  func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
               initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
    decisionHandler(origin.protocol == AppOrigin.scheme ? .grant : .deny)
  }
  #endif

  /// The game uses neither camera nor microphone
  func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
               initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
               decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
    decisionHandler(.deny)
  }

  // MARK: alert(), confirm() and prompt()

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
    Dialogs.alert(message, over: webView, done: completionHandler)
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
    Dialogs.confirm(message, over: webView, done: completionHandler)
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (String?) -> Void) {
    Dialogs.prompt(prompt, text: defaultText, over: webView, done: completionHandler)
  }

  #if os(macOS)
  /// <input type="file">: iOS shows its own picker, the Mac asks the app
  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.canChooseFiles = true
    if let window = webView.window {
      panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    } else {
      completionHandler(panel.runModal() == .OK ? panel.urls : nil)
    }
  }
  #endif

  // MARK: Downloads (an exported setup, livery or replay)

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                completionHandler: @escaping @MainActor (URL?) -> Void) {
    #if os(iOS)
    // Written to a folder of its own, then offered through the share sheet (Save to Files and the rest)
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let file = dir.appendingPathComponent(suggestedFilename)
    downloads[ObjectIdentifier(download)] = file
    completionHandler(file)
    #else
    let panel = NSSavePanel()
    panel.nameFieldStringValue = suggestedFilename
    if let window = webView.window {
      panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.url : nil) }
    } else {
      completionHandler(panel.runModal() == .OK ? panel.url : nil)
    }
    #endif
  }

  func downloadDidFinish(_ download: WKDownload) {
    guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
    #if os(iOS)
    let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
    if let popover = sheet.popoverPresentationController {
      popover.sourceView = webView
      popover.sourceRect = CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 0, height: 0)
      popover.permittedArrowDirections = []
    }
    Dialogs.topController(of: webView)?.present(sheet, animated: true)
    #endif
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    downloads[ObjectIdentifier(download)] = nil
  }
}

/// The page's dialogs, in the platform's own
@MainActor
enum Dialogs {
  #if os(iOS)
  static func topController(of view: UIView) -> UIViewController? {
    var top = view.window?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }

  static func alert(_ message: String, over view: UIView, done: @escaping () -> Void) {
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done() })
    present(alert, over: view, orElse: done)
  }

  static func confirm(_ message: String, over view: UIView, done: @escaping (Bool) -> Void) {
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(false) })
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done(true) })
    present(alert, over: view) { done(false) }
  }

  static func prompt(_ message: String, text: String?, over view: UIView, done: @escaping (String?) -> Void) {
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addTextField { $0.text = text }
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(nil) })
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done(alert.textFields?.first?.text) })
    present(alert, over: view) { done(nil) }
  }

  private static func present(_ alert: UIAlertController, over view: UIView, orElse fallback: @escaping () -> Void) {
    guard let top = topController(of: view) else { return fallback() }
    top.present(alert, animated: true)
  }
  #else
  static func alert(_ message: String, over view: NSView, done: @escaping () -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    run(alert, over: view) { _ in done() }
  }

  static func confirm(_ message: String, over view: NSView, done: @escaping (Bool) -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    run(alert, over: view) { done($0 == .alertFirstButtonReturn) }
  }

  static func prompt(_ message: String, text: String?, over view: NSView, done: @escaping (String?) -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
    field.stringValue = text ?? ""
    alert.accessoryView = field
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    run(alert, over: view) { done($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
  }

  private static func run(_ alert: NSAlert, over view: NSView, done: @escaping (NSApplication.ModalResponse) -> Void) {
    if let window = view.window {
      alert.beginSheetModal(for: window, completionHandler: done)
    } else {
      done(alert.runModal())
    }
  }
  #endif
}

#if os(iOS)
/// The web view in SwiftUI
struct GameWebViewHost: UIViewRepresentable {
  let webView: WKWebView
  func makeUIView(context: Context) -> WKWebView { webView }
  func updateUIView(_ view: WKWebView, context: Context) {}
}
#else
struct GameWebViewHost: NSViewRepresentable {
  let webView: WKWebView
  func makeNSView(context: Context) -> WKWebView { webView }
  func updateNSView(_ view: WKWebView, context: Context) {}
}
#endif
