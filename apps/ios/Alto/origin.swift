import WebKit

/// The Alto this app shows, which addresses are its own, and where each may go: the iPhone app's, and the Mac preview's (apps/mac).
enum Origin {
  static let url: URL = {
    #if DEBUG
    // run.sh http://localhost:10031
    if let local = UserDefaults.standard.string(forKey: "AltoOrigin"), let url = URL(string: local) { return url }
    #endif
    return URL(string: "https://alto-os.com")!
  }()

  static func owns(_ other: URL) -> Bool {
    other.scheme == url.scheme && other.host() == url.host() && other.port == url.port && other.user() == nil && other.password() == nil
  }

  static func page(_ path: String) -> URL { URL(string: path, relativeTo: url)!.absoluteURL }

  /// Whether a link may open this address (Linked), whose path must be the one that is loaded: ShellViewController asks
  /// again with the address WebKit is about to load.
  static func opens(_ page: URL) -> Bool { owns(page) && Linked.has(page) }

  /// The page an incoming link names: this Alto's own https link, or alto://<path>.
  static func page(for link: URL) -> URL? {
    var page = link
    if link.scheme == "alto" {
      let rest = link.absoluteString.dropFirst("alto:".count).drop { $0 == "/" }
      guard let own = URL(string: "/" + rest, relativeTo: url)?.absoluteURL else { return nil }
      page = own
    }
    return opens(page) ? page : nil
  }

  /// The page that signs in, from the address the shell opens "in Safari" (x-safari-https://…), if it is one.
  static func signIn(_ url: URL) -> URL? {
    let prefix = "x-safari-"
    guard url.absoluteString.hasPrefix(prefix), let page = URL(string: String(url.absoluteString.dropFirst(prefix.count))),
      owns(page), page.path() == "/api/auth/handoff/open"
    else { return nil }
    return page
  }

  /// `load`: in Alto's page. `outside`: another site's. `refuse`: Alto's own, but no link opens it, here or in a browser.
  enum Link { case load, outside, refuse }

  /// Where a link goes that a page made, or a form, which is nothing but its address here.
  static func link(_ url: URL) -> Link {
    if !owns(url) { return .outside }
    return opens(url) ? .load : .refuse
  }

  static func opensInAnotherApp(_ url: URL) -> Bool {
    ["mailto", "tel", "sms", "facetime", "maps"].contains(url.scheme)
  }

  /// `allow`: as asked, in an app's frame. `load`: as asked, in place of Alto's page. `link`: only where `link` says.
  /// `outside`: Alto's page goes to another site.
  enum Way { case allow, load, link, outside, download }

  @MainActor static func way(of action: WKNavigationAction, to url: URL) -> Way {
    if action.shouldPerformDownload { return .download }
    // An app's frame, in the shell's own sandbox. Or a new window: createWebViewWith answers, by `link`.
    guard let frame = action.targetFrame, frame.isMainFrame else { return .allow }
    // An app's frame that would take Alto's own page along, by a link or a form. Its sandbox refuses that; here it is a link.
    if !action.sourceFrame.isMainFrame { return .link }
    return owns(url) || url.scheme == "about" || url.scheme == "blob" ? .load : .outside
  }

  /// Whether what came is a file to save, in an app's frame too: that is how an app saves one (workers/sandbox/src/downloads.ts).
  @MainActor static func saves(_ response: WKNavigationResponse) -> Bool {
    let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")
    return disposition?.lowercased().hasPrefix("attachment") == true || !response.canShowMIMEType
  }
}
