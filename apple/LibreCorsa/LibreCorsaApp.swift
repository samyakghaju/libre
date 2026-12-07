import SwiftUI

#if os(iOS)
import AVFoundation
#endif

/// Nepal Racing for iPhone, iPad and Mac: the game's store build (apple/build-web.mjs) bundled in the app and run in a web
/// view (GameWebView), served at librecorsa://app by GameServer.
@main
struct LibreCorsaApp: App {
  #if os(macOS)
  @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
  #endif
  @Environment(\.scenePhase) private var scenePhase
  @StateObject private var game = GameWebView()

  init() {
    #if os(iOS)
    // The engine is the game: it plays with the ring/silent switch on, alongside the player's own music
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
    #endif
  }

  var body: some Scene {
    #if os(iOS)
    WindowGroup {
      GameScreen(game: game)
        .onChange(of: scenePhase) { _, phase in
          // A race driven on a pad never touches the screen: keep it awake while the game is in front
          UIApplication.shared.isIdleTimerDisabled = phase == .active
        }
    }
    #else
    // One window: a second would run a second simulation
    Window("Nepal Racing", id: "game") {
      GameScreen(game: game)
        .frame(minWidth: 960, minHeight: 540)
    }
    .defaultSize(width: 1440, height: 900)
    .commands {
      CommandGroup(replacing: .newItem) {}
      CommandGroup(after: .toolbar) {
        Button("Reload Game") { game.webView.reload() }
          .keyboardShortcut("r", modifiers: [.command, .shift])
      }
    }
    #endif
  }
}

struct GameScreen: View {
  @ObservedObject var game: GameWebView

  var body: some View {
    GameWebViewHost(webView: game.webView)
      .background(Color(PlatformColor.gameBackground))
      .ignoresSafeArea()
      #if os(iOS)
      .statusBarHidden(true)
      .persistentSystemOverlays(.hidden)
      // Swipes at the screen's edges steer and brake before they open Control Centre or go home
      .defersSystemGestures(on: .all)
      #endif
  }
}

#if os(macOS)
final class AppDelegate: NSObject, NSApplicationDelegate {
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
#endif
