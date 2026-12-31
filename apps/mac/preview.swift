import SwiftUI
import WebKit

@main
struct PreviewApp: App {
  var body: some Scene {
    Window("Alto Preview", id: "desktop") {
      Desktop()
        .frame(minWidth: 380, minHeight: 480)
    }
    .defaultSize(width: 1200, height: 780)
  }
}

struct Desktop: NSViewRepresentable {
  func makeCoordinator() -> Browser { Browser() }

  func makeNSView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.limitsNavigationsToAppBoundDomains = true
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    configuration.userContentController.addUserScript(WKUserScript(
      source: "Object.defineProperty(navigator, 'standalone', { get: () => true });",
      injectionTime: .atDocumentStart, forMainFrameOnly: true
    ))
    let web = WKWebView(frame: .zero, configuration: configuration)
    web.navigationDelegate = context.coordinator
    web.uiDelegate = context.coordinator
    web.allowsBackForwardNavigationGestures = true
    web.load(URLRequest(url: Origin.url))
    return web
  }

  func updateNSView(_ web: WKWebView, context: Context) {}
}

@MainActor
final class Browser: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let url = action.request.url else { return .cancel }
    if let target = action.targetFrame, !target.isMainFrame { return .allow }
    if action.shouldPerformDownload { return .download }
    if action.sourceFrame.isMainFrame {
      if action.targetFrame != nil, Origin.owns(url) { return .allow }
      if url.scheme == "x-safari-https", let page = URL(string: String(url.absoluteString.dropFirst("x-safari-".count))),
        Origin.owns(page), page.path() == "/api/auth/handoff/open" {
        NSWorkspace.shared.open(page)
        return .cancel
      }
    }
    if action.targetFrame == nil || action.navigationType == .linkActivated, ["http", "https"].contains(url.scheme) {
      if Origin.opens(url) { web.load(URLRequest(url: url)) }
      else { NSWorkspace.shared.open(url) }
    }
    return .cancel
  }

  func webView(_ web: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
    guard response.isForMainFrame else { return .allow }
    guard let url = response.response.url, Origin.owns(url) else { return .cancel }
    let attachment = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")
    return attachment?.lowercased().hasPrefix("attachment") == true || !response.canShowMIMEType ? .download : .allow
  }

  func webView(_ web: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func webView(_ web: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    download.delegate = self
  }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
    guard let window = download.webView?.window else { return nil }
    let panel = NSSavePanel()
    panel.nameFieldStringValue = (suggestedFilename as NSString).lastPathComponent
    return await panel.beginSheetModal(for: window) == .OK ? panel.url : nil
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    guard let window = download.webView?.window, (error as NSError).code != NSURLErrorCancelled else { return }
    NSAlert(error: error).beginSheetModal(for: window)
  }

  func webView(_ web: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
    guard let window = web.window else { return nil }
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    return await panel.beginSheetModal(for: window) == .OK ? panel.urls : nil
  }

  func webView(_ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    let error = error as NSError
    if error.code != NSURLErrorCancelled, error.domain != "WebKitErrorDomain" { retry(web, error.localizedDescription) }
  }

  func webView(_ web: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    let error = error as NSError
    if error.code != NSURLErrorCancelled, error.domain != "WebKitErrorDomain" { retry(web, error.localizedDescription) }
  }

  private func retry(_ web: WKWebView, _ message: String) {
    guard let window = web.window, window.attachedSheet == nil else { return }
    let alert = NSAlert()
    alert.messageText = String(localized: "Alto couldn’t open the page.")
    alert.informativeText = message
    alert.addButton(withTitle: String(localized: "Retry"))
    alert.addButton(withTitle: String(localized: "Cancel"))
    alert.beginSheetModal(for: window) { response in
      if response == .alertFirstButtonReturn {
        if web.url == nil { web.load(URLRequest(url: Origin.url)) }
        else { web.reload() }
      }
    }
  }

  func webViewWebContentProcessDidTerminate(_ web: WKWebView) {
    retry(web, String(localized: "The web content process stopped."))
  }
}
