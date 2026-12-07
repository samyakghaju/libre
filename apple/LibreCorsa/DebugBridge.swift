#if DEBUG
import WebKit

#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// Debug builds only: the page's console errors and warnings, and its uncaught errors, written to the system log
/// (Xcode's console, `log stream --predicate 'process == "Nepal Racing"'`), and a snapshot of the web view written after a delay
/// (LIBRECORSA_SNAPSHOT=<file.png>, LIBRECORSA_SNAPSHOT_AFTER=<seconds>, default 20), to check a build without a screen
/// recording.
enum DebugBridge {
  private static let handler = ConsoleHandler()

  static func install(in config: WKWebViewConfiguration) {
    let script = """
      (() => {
        const post = (level, args) => {
          try {
            const text = args.map((a) => a instanceof Error ? (a.stack || String(a)) : typeof a === "object" ? JSON.stringify(a) : String(a)).join(" ");
            window.webkit.messageHandlers.lcConsole.postMessage(level + " " + location.pathname + ": " + text.slice(0, 2000));
          } catch {}
        };
        for (const level of ["error", "warn", "info"]) {
          const original = console[level].bind(console);
          console[level] = (...args) => { post(level, args); original(...args); };
        }
        addEventListener("error", (e) => post("uncaught", [e.error || e.message]));
        addEventListener("unhandledrejection", (e) => post("unhandled", [e.reason]));
        post("info", ["page loaded, WebGL2 " + !!document.createElement("canvas").getContext("webgl2")]);
      })();
      """
    config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    config.userContentController.add(handler, name: "lcConsole")
  }

  @MainActor
  static func scheduleSnapshot(of webView: WKWebView) {
    let env = ProcessInfo.processInfo.environment
    guard let path = env["LIBRECORSA_SNAPSHOT"] else { return }
    let after = Double(env["LIBRECORSA_SNAPSHOT_AFTER"] ?? "") ?? 20
    DispatchQueue.main.asyncAfter(deadline: .now() + after) {
      webView.takeSnapshot(with: nil) { image, error in
        guard let image else { return NSLog("[Nepal Racing] snapshot failed: %@", String(describing: error)) }
        #if os(iOS)
        let png = image.pngData()
        #else
        let png = image.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0) }?.representation(using: .png, properties: [:])
        #endif
        do {
          try png?.write(to: URL(fileURLWithPath: path))
          NSLog("[Nepal Racing] snapshot written to %@", path)
        } catch {
          NSLog("[Nepal Racing] snapshot not written: %@", String(describing: error))
        }
      }
    }
  }

  private final class ConsoleHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
      NSLog("[Nepal Racing page] %@", String(describing: message.body))
    }
  }
}
#endif
