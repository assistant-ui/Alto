import SwiftUI
import WebKit

/// A file, open in its Alto app: Alto's own page for it in a web view, under this app's bar. Alto checks the app and
/// runs it on its sandboxed origin, as in a browser. The app gets nothing from this one: no script or message of ours
/// reaches it.
struct FileView: View {
  let file: OpenFile
  @State private var page = FilePage()

  var body: some View {
    WebPage(page: page)
      .ignoresSafeArea(.container, edges: .bottom)
      .overlay {
        switch page.state {
        case .loading: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(Color(.systemBackground))
        case .shown: EmptyView()
        case .failed(let offline, let message):
          Group {
            if offline { TroubleView { page.open(file) } } else {
              ContentUnavailableView { Label("Can't open this file", systemImage: "exclamationmark.triangle") } description: { Text(message) } actions: { Button("Try again") { page.open(file) }.buttonStyle(.bordered) }
            }
          }
          .background(Color(.systemBackground))
        }
      }
      .alert("Alto can't open this link", isPresented: $page.refused) {} message: { Text("It goes to a part of Alto that no link opens.") }
      .navigationTitle(file.name)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar(.hidden, for: .tabBar)
      .onAppear { page.open(file) }
      .onDisappear { page.close() }
  }
}

private struct WebPage: UIViewRepresentable {
  let page: FilePage
  func makeUIView(context: Context) -> WKWebView { page.view }
  func updateUIView(_ view: WKWebView, context: Context) {}
}

@Observable
final class FilePage: NSObject, WKNavigationDelegate, WKUIDelegate {
  enum State: Equatable { case loading, shown, failed(offline: Bool, message: String) }

  private(set) var state = State.loading
  /// A link in the file goes to a part of Alto that no link opens.
  var refused = false
  @ObservationIgnored private lazy var downloads = Downloads { [weak self] in self?.view.window }
  @ObservationIgnored private var opened: OpenFile?
  @ObservationIgnored private var shares = false

  @ObservationIgnored private(set) lazy var view: WKWebView = {
    let config = WKWebViewConfiguration()
    // Service workers, which Alto's sandbox runs apps with, work only here (project.yml, WKAppBoundDomains).
    config.limitsNavigationsToAppBoundDomains = true
    config.allowsInlineMediaPlayback = true
    // The shell leaves its header out for this name (workers/dashboard/src/layout.tsx NATIVE_BAR).
    config.applicationNameForUserAgent = "AltoAgents/1"
    let view = WKWebView(frame: .zero, configuration: config)
    view.navigationDelegate = self
    view.uiDelegate = self
    view.isOpaque = false
    view.backgroundColor = .systemBackground
    view.underPageBackgroundColor = .systemBackground
    view.scrollView.contentInsetAdjustmentBehavior = .never
    // Alto's page never scrolls as a whole: its parts do.
    view.scrollView.bounces = false
    view.scrollView.isScrollEnabled = false
    #if DEBUG
    view.isInspectable = true
    #endif
    return view
  }()

  func open(_ file: OpenFile) {
    if opened == file, state == .shown { return }
    opened = file
    state = .loading
    Task {
      if !shares { shares = true; await AltoServer.shared.pageOpens() }
      view.load(URLRequest(url: URL(string: file.path, relativeTo: AltoServer.shared.origin)!))
    }
  }

  func close() {
    if shares { AltoServer.shared.pageClosed() }
    shares = false
  }

  func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) { state = .shown }
  func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) { fail(error) }
  func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) { fail(error) }
  /// iOS ended the page to free memory: it opens again.
  func webViewWebContentProcessDidTerminate(_ view: WKWebView) {
    state = .loading
    view.reload()
  }

  private func fail(_ error: any Error) {
    let error = error as NSError
    // A page that gave way to another, or became a download, didn't fail.
    if error.code == NSURLErrorCancelled || (error.domain == "WebKitErrorDomain" && error.code == 102) { return }
    state = .failed(offline: error.domain == NSURLErrorDomain, message: error.localizedDescription)
  }

  func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    if action.shouldPerformDownload { return .download }
    guard action.targetFrame?.isMainFrame != false, let url = action.request.url, ["https", "http", "mailto", "tel"].contains(url.scheme) else { return .allow }
    // An app's frame that would take Alto's page along: its sandbox refuses that, and so does this.
    if action.targetFrame?.isMainFrame == true, !action.sourceFrame.isMainFrame { return .cancel }
    if url.originText == AltoServer.shared.origin.originText { return .allow }
    // Anywhere else is Safari's.
    await UIApplication.shared.open(url)
    return .cancel
  }

  func webView(_ view: WKWebView, createWebViewWith config: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    guard let url = action.request.url, ["https", "http", "mailto", "tel"].contains(url.scheme) else { return nil }
    // Safari is signed in to Alto too: of Alto's own addresses it gets only those a link may open.
    if url.originText == AltoServer.shared.origin.originText, !Linked.has(url) { refused = true } else { UIApplication.shared.open(url) }
    return nil
  }

  func webView(_ view: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = downloads }
  func webView(_ view: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = downloads }
}
