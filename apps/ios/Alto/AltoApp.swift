import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private let shell = ShellViewController()

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    shell.restore(session.stateRestorationActivity)
    let window = UIWindow(windowScene: scene)
    window.rootViewController = shell
    window.makeKeyAndVisible()
    self.window = window
    open(options.urlContexts.map(\.url))
    options.userActivities.compactMap(\.webpageURL).forEach(shell.openLink)
  }

  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    open(contexts.map(\.url))
  }

  /// A link to Alto tapped in another app. Comes only once the app has Associated Domains (README.md).
  func scene(_ scene: UIScene, continue activity: NSUserActivity) {
    if let url = activity.webpageURL { shell.openLink(url) }
  }

  /// Kept when iOS ends the app in the background, and dropped when the person closes it.
  func stateRestorationActivity(for scene: UIScene) -> NSUserActivity? { shell.stateToRestore() }

  func sceneWillEnterForeground(_ scene: UIScene) { shell.cameToFront() }

  private func open(_ urls: [URL]) {
    for url in urls { url.isFileURL ? shell.openAppFile(url) : shell.openLink(url) }
  }
}
