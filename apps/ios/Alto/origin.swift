import Foundation

/// The Alto this app shows, and which addresses are its own.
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
}
