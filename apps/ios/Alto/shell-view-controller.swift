import Network
import SafariServices
import UIKit
import WebKit

/// Alto, full screen: the web view with the shell in it, and what a page can't do itself.
final class ShellViewController: UIViewController {
  private let web: WKWebView
  private var cover: LaunchCover? = LaunchCover()
  private lazy var offline = OfflineView { [weak self] in self?.retry() }
  private lazy var signIn = SignIn { [weak self] in self?.view.window }
  private lazy var downloads = Downloads { [weak self] in self?.view.window }
  private let network = NWPathMonitor()
  private var watched: [NSKeyValueObservation] = []

  /// An incoming link is about to load: the web view asks about it next (decidePolicyFor).
  private var linking = false
  /// The page that didn't load, tried again when there is a connection.
  private var failed: URL?
  /// The page's process ended in the background: loaded again when the app is in front.
  private var ended = false
  /// Scripts for the shell's page that wait for it to have loaded.
  private var waiting: [(WKWebView) -> Void] = []
  private var loaded = false

  init() {
    let config = WKWebViewConfiguration()
    // Service workers (Alto opens offline, and apps run on them) work in an app only on its app-bound domains.
    config.limitsNavigationsToAppBoundDomains = true
    config.allowsInlineMediaPlayback = true
    // In the page's own world, before its scripts: the shell acts as it does on the Home Screen.
    config.userContentController.addUserScript(WKUserScript(source: Self.pageScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    web = WKWebView(frame: .zero, configuration: config)
    super.init(nibName: nil, bundle: nil)
    // In a world apart from the page's and the apps' frames, so no app can call it.
    config.userContentController.add(DrawnHandler { [weak self] in self?.uncover() }, contentWorld: .defaultClient, name: "drawn")
    config.userContentController.addUserScript(WKUserScript(source: Self.drawnScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient))
  }
  required init?(coder: NSCoder) { fatalError() }

  /// `standalone`: signs in through the browser and offers no Add to Home Screen (workers/dashboard/src/lib/pwa.ts,
  /// workers/dashboard/src/account/sign-in/sign-in.ts). `launchQueue`: how an installed web app is handed the files it is opened with, which WebKit lacks.
  private static let pageScript = """
    Object.defineProperty(navigator, "standalone", { get: () => true });
    (() => {
      let consumer, waiting = [];
      const give = () => { while (consumer && waiting.length) consumer({ files: [waiting.shift()] }); };
      window.launchQueue = { setConsumer(next) { consumer = next; give(); } };
      window.altoOpenFile = (name, data) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        waiting.push({ getFile: async () => new File([bytes], name) });
        give();
      };
    })();
    """

  private static let drawnScript = """
    (() => {
      const drawn = () => requestAnimationFrame(() => requestAnimationFrame(() => webkit.messageHandlers.drawn.postMessage(0)));
      const root = document.getElementById("root");
      if (!root || root.childElementCount) return drawn();
      new MutationObserver((_, seen) => { if (root.childElementCount) { seen.disconnect(); drawn(); } }).observe(root, { childList: true });
    })();
    """

  // MARK: The view

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(named: "LaunchBackground")
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = true
    web.allowsLinkPreview = false
    web.isOpaque = false
    web.backgroundColor = .clear
    // The page draws edge to edge and keeps clear of the notch and the keyboard itself; nothing around it scrolls.
    web.scrollView.contentInsetAdjustmentBehavior = .never
    web.scrollView.bounces = false
    #if DEBUG
    web.isInspectable = true
    #endif
    fill(web)
    if let cover { fill(cover) }
    watched = [web.observe(\.themeColor) { [weak self] _, _ in MainActor.assumeIsolated { self?.followTheme() } }]
    network.pathUpdateHandler = { [weak self] path in
      let connected = path.status == .satisfied
      Task { @MainActor in if connected { self?.retry() } }
    }
    network.start(queue: .main)
    if web.url == nil && failed == nil { web.load(URLRequest(url: Origin.url)) }
  }

  private func fill(_ child: UIView) {
    child.frame = view.bounds
    child.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(child)
  }

  private func uncover() {
    cover?.leave()
    cover = nil
  }

  /// The person may pick light or dark in Alto itself: the status bar and what shows behind the page follow the page.
  private func followTheme() {
    if let color = web.themeColor { view.backgroundColor = color }
    setNeedsStatusBarAppearanceUpdate()
  }

  override var preferredStatusBarStyle: UIStatusBarStyle {
    var white: CGFloat = 0
    guard web.themeColor?.getWhite(&white, alpha: nil) == true else { return .default }
    return white < 0.5 ? .lightContent : .darkContent
  }

  // MARK: Coming and going

  func stateToRestore() -> NSUserActivity? {
    guard failed == nil, let state = web.interactionState as? Data else { return nil }
    let activity = NSUserActivity(activityType: "com.alto-os.page")
    activity.addUserInfoEntries(from: ["state": state, "origin": Origin.url.absoluteString])
    return activity
  }

  func restore(_ activity: NSUserActivity?) {
    guard let info = activity?.userInfo, info["origin"] as? String == Origin.url.absoluteString else { return }
    web.interactionState = info["state"]
  }

  func cameToFront() {
    if ended {
      ended = false
      web.reload()
    }
    retry()
  }

  private func retry() {
    guard let url = failed else { return }
    failed = nil
    web.load(URLRequest(url: url))
  }

  func openLink(_ url: URL) {
    guard let page = Origin.page(for: url) else { return }
    topmost.dismiss(animated: true)
    enter(page)
  }

  /// The one way a link gets into Alto's page, whoever made it: another app, or an app's frame that asks for a new window.
  /// Only a page a link may open, by its address alone (never the request, which a form can fill in), and asked again as
  /// WebKit is about to load it (`linking`). False: it isn't one.
  @discardableResult
  private func enter(_ page: URL) -> Bool {
    guard Origin.opens(page) else { return false }
    web.stopLoading()
    linking = true
    web.load(URLRequest(url: page))
    return true
  }

  func openAppFile(_ url: URL) {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    guard let data = try? Data(contentsOf: url) else { return tell("This file didn't open", "Try to open it again from Files.") }
    whenLoaded { web in
      web.callAsyncJavaScript("altoOpenFile(name, data)", arguments: ["name": url.lastPathComponent, "data": data.base64EncodedString()], in: nil, in: .page)
    }
  }

  /// A link that a page made, or a form, which is nothing but its address here: in Alto, or outside.
  private func follow(_ url: URL) {
    if !Origin.owns(url) { openOutside(url) } else if !enter(url) { tell("Alto can't open this link", "It goes to a part of Alto that no link opens.") }
  }

  private func whenLoaded(_ work: @escaping (WKWebView) -> Void) {
    if loaded { work(web) } else { waiting.append(work) }
  }

  private func tell(_ title: String, _ message: String) {
    let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "OK", style: .default))
    topmost.present(alert, animated: true)
  }

  private func openOutside(_ url: URL) {
    if url.scheme == "https" || url.scheme == "http" {
      topmost.present(SFSafariViewController(url: url), animated: true)
    } else if ["mailto", "tel", "sms", "facetime", "maps"].contains(url.scheme) {
      UIApplication.shared.open(url)
    }
  }
}

// MARK: - Where the web view may go

extension ShellViewController: WKNavigationDelegate {
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    if action.shouldPerformDownload { return .download }
    guard let url = action.request.url else { return .cancel }
    // An app's frame, in the shell's own sandbox.
    if let frame = action.targetFrame, !frame.isMainFrame { return .allow }
    // A new window: createWebViewWith answers.
    guard action.targetFrame != nil else { return .allow }
    // An app's frame that would take Alto's own page along, by a link or a form. Its sandbox refuses that; here it is a link.
    if !action.sourceFrame.isMainFrame {
      follow(url)
      return .cancel
    }
    // The address as WebKit reads it, which is the one it loads.
    if linking {
      linking = false
      if !Origin.opens(url) { return .cancel }
    }
    if Origin.owns(url), url.path() == "/api/auth/handoff/here" {
      // "Sign in here instead": accounts' page can't load in this web view.
      tell("Alto signs in with Safari here", "Tap Open Safari.")
      return .cancel
    }
    if Origin.owns(url) || url.scheme == "about" || url.scheme == "blob" { return .allow }
    if let page = SignIn.page(url) {
      signIn.open(page)
      return .cancel
    }
    let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
    if let back = query?.first(where: { $0.name == "post_logout_redirect_uri" })?.value.flatMap(URL.init(string:)), Origin.owns(back) {
      // Signing out goes on to accounts, which this web view can't show and whose sign-in is the browser's.
      signIn.signOut(at: url) { [weak self] in self?.web.load(URLRequest(url: back)) }
      return .cancel
    }
    if action.navigationType == .linkActivated || !["http", "https"].contains(url.scheme) {
      openOutside(url)
    } else {
      // A sign-in to another service, which comes back to Alto in the browser it started in, and this web view can't be it.
      tell("This sign-in doesn't work in the app yet", "It needs a browser, such as Safari.")
    }
    return .cancel
  }

  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
    let http = response.response as? HTTPURLResponse
    if response.isForMainFrame, let http, http.statusCode >= 500 {
      showFailure(of: http.url, offline: false)
      return .cancel
    }
    let attached = http?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") == true
    return attached || !response.canShowMIMEType ? .download : .allow
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = downloads }
  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = downloads }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { loaded = false }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { offline.removeFromSuperview() }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    loaded = true
    let work = waiting
    waiting = []
    work.forEach { $0(webView) }
    // A page without the shell's root (the landing page, a sign-in's) has drawn by now.
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.uncover() }
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    let error = error as NSError
    loaded = web.url != nil
    // Replaced by another navigation, or answered here (decidePolicyFor).
    if error.code == NSURLErrorCancelled || error.domain == "WebKitErrorDomain" { return }
    showFailure(of: error.userInfo[NSURLErrorFailingURLErrorKey] as? URL, offline: network.currentPath.status != .satisfied)
  }

  private func showFailure(of url: URL?, offline isOffline: Bool) {
    failed = url ?? Origin.url
    offline.say(offline: isOffline)
    if offline.superview == nil { fill(offline) }
    uncover()
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    if view.window?.windowScene?.activationState == .foregroundActive { webView.reload() } else { ended = true }
  }
}

// MARK: - What the page asks the browser for

extension ShellViewController: WKUIDelegate {
  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    guard let url = action.request.url else { return nil }
    follow(url)
    return nil
  }

  /// Alto asks the person before an app may listen (its own prompt), and iOS asks once for all of Alto.
  func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
    frame.isMainFrame ? .grant : .prompt
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
    _ = await ask(message, cancel: false)
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
    await ask(message, cancel: true)
  }

  private func ask(_ message: String, cancel: Bool) async -> Bool {
    await withCheckedContinuation { answer in
      let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
      if cancel { alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in answer.resume(returning: false) }) }
      alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in answer.resume(returning: true) })
      topmost.present(alert, animated: true)
    }
  }
}

/// The page has drawn. Apart from the view controller, which the web view would otherwise keep alive.
private final class DrawnHandler: NSObject, WKScriptMessageHandler {
  private let drawn: () -> Void
  init(_ drawn: @escaping () -> Void) { self.drawn = drawn }
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { drawn() }
}
