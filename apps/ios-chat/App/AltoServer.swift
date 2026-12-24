import AuthenticationServices
import WebKit

/// The Alto this app talks to, and the sign-in there. Alto hands out a new refresh token each time it renews a sign-in,
/// so there is one copy that counts: this one, kept in the Keychain. WebKit's own store can't be it, since it forgets
/// what it holds when no web view is open. An open file's page gets a copy, and what the page renews comes back here.
final class AltoServer: NSObject, WKHTTPCookieStoreObserver {
  static let shared = AltoServer()
  /// Where a sign-in ends (workers/dashboard/handoff.ts NATIVE_END). iOS hands it to this app because alto-os.com names
  /// the app and the app names alto-os.com (project.yml, associated-domains). Never a scheme of ours: any app can claim one.
  static let signedIn = ASWebAuthenticationSession.Callback.https(host: "alto-os.com", path: "/api/auth/handoff/app")
  /// Where accounts comes back to once its own sign-in has ended, handed over in the same way.
  static let signedOut = ASWebAuthenticationSession.Callback.https(host: "alto-os.com", path: "/api/auth/logout-complete")

  let origin: URL
  private let session: URLSession
  private var cookies: [HTTPCookie] { didSet { Keychain.keep(cookies, for: origin) } }
  private var jar: WKHTTPCookieStore { WKWebsiteDataStore.default().httpCookieStore }
  /// The open pages that share the sign-in.
  private var pages = 0

  struct Failure: LocalizedError {
    /// The HTTP status of Alto's answer; none for a failure this app found itself.
    var status: Int?
    let code: String
    let message: String
    var errorDescription: String? { message }
  }

  private struct Said: Decodable {
    let error: String?
    let message: String?
  }

  private override init() {
    var url = URL(string: "https://alto-os.com")!
    #if DEBUG
    if let other = UserDefaults.standard.string(forKey: "AltoServer").flatMap(URL.init(string:)) { url = other }
    #endif
    origin = url
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.httpCookieAcceptPolicy = .never
    config.timeoutIntervalForRequest = 20
    session = URLSession(configuration: config, delegate: KeepRedirects(), delegateQueue: nil)
    cookies = Keychain.cookies(for: url)
    super.init()
  }

  /// Gives a page that is about to load the sign-in, and follows what it renews until `pageClosed`.
  func pageOpens() async {
    for cookie in cookies { await jar.setCookie(cookie) }
    pages += 1
    if pages == 1 { jar.add(self) }
  }

  func pageClosed() {
    pages -= 1
    if pages == 0 { jar.remove(self) }
  }

  func cookiesDidChange(in store: WKHTTPCookieStore) {
    Task {
      let now = await store.allCookies().filter { $0.domain == origin.host() && $0.path == "/" }
      // None at all is WebKit's store going away, not a sign-out: a page here has no way to sign out.
      if pages > 0, !now.isEmpty, Set(now) != Set(cookies) { cookies = now }
    }
  }

  func get<T: Decodable>(_ path: String) async throws -> T { try await decoded(send("GET", path)) }

  @discardableResult
  func post<T: Decodable>(_ path: String, _ body: some Encodable) async throws -> T {
    try await decoded(send("POST", path, body: JSONEncoder().encode(body), type: "application/json"))
  }

  /// A form post, as Alto's own sign-in pages send. A redirect is an answer, not followed.
  func form(_ path: String, _ fields: [String: String]) async throws -> HTTPURLResponse {
    var parts = URLComponents()
    parts.queryItems = fields.map { URLQueryItem(name: $0.key, value: $0.value) }
    return try await send("POST", path, body: Data((parts.percentEncodedQuery ?? "").utf8), type: "application/x-www-form-urlencoded").1
  }

  private func send(_ method: String, _ path: String, body: Data? = nil, type: String? = nil) async throws -> (Data, HTTPURLResponse) {
    var request = URLRequest(url: URL(string: path, relativeTo: origin)!.absoluteURL)
    request.httpMethod = method
    request.httpBody = body
    if let type { request.setValue(type, forHTTPHeaderField: "Content-Type") }
    // Alto takes writes only from its own origin.
    if method != "GET" { request.setValue(origin.originText, forHTTPHeaderField: "Origin") }
    request.setValue(HTTPCookie.requestHeaderFields(with: cookies)["Cookie"], forHTTPHeaderField: "Cookie")
    let (data, response) = try await session.data(for: request)
    let answer = response as! HTTPURLResponse
    let set = HTTPCookie.cookies(withResponseHeaderFields: answer.allHeaderFields as? [String: String] ?? [:], for: origin)
    if !set.isEmpty {
      cookies = cookies.filter { old in !set.contains { $0.name == old.name } } + set.filter { $0.expiresDate.map { $0 > .now } ?? true }
      if pages > 0 { for cookie in set { await jar.setCookie(cookie) } }
    }
    return (data, answer)
  }

  private func decoded<T: Decodable>(_ answer: (Data, HTTPURLResponse)) throws -> T {
    let (data, response) = answer
    guard (200..<300).contains(response.statusCode) else {
      let said = try? JSONDecoder().decode(Said.self, from: data)
      throw Failure(status: response.statusCode, code: said?.error ?? "\(response.statusCode)", message: said?.message ?? "Alto answered \(response.statusCode). Try again.")
    }
    return try JSONDecoder().decode(T.self, from: data)
  }

  /// Ends the sign-in here: its cookies and everything its pages kept on this phone.
  func forget() async {
    cookies = []
    await WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
  }
}

/// Alto's cookies as one Keychain item per origin, on this phone only.
private enum Keychain {
  private static func item(_ origin: URL) -> [CFString: Any] {
    [kSecClass: kSecClassGenericPassword, kSecAttrService: "alto-sign-in", kSecAttrAccount: origin.originText]
  }

  static func cookies(for origin: URL) -> [HTTPCookie] {
    var found: CFTypeRef?
    let query = item(origin).merging([kSecReturnData: true]) { $1 }
    guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data,
          let kept = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [[String: Any]] else { return [] }
    return kept.compactMap { HTTPCookie(properties: Dictionary(uniqueKeysWithValues: $0.map { (HTTPCookiePropertyKey($0.key), $0.value) })) }
  }

  static func keep(_ cookies: [HTTPCookie], for origin: URL) {
    let kept = cookies.map { Dictionary(uniqueKeysWithValues: ($0.properties ?? [:]).map { ($0.key.rawValue, $0.value) }) }
    guard !kept.isEmpty, let data = try? PropertyListSerialization.data(fromPropertyList: kept, format: .binary, options: 0) else {
      SecItemDelete(item(origin) as CFDictionary)
      return
    }
    if SecItemUpdate(item(origin) as CFDictionary, [kSecValueData: data] as CFDictionary) == errSecItemNotFound {
      SecItemAdd(item(origin).merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
    }
  }
}

private final class KeepRedirects: NSObject, URLSessionTaskDelegate {
  nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? { nil }
}

extension URL {
  /// scheme://host[:port], as an Origin header says it.
  var originText: String { "\(scheme ?? "https")://\(host() ?? "")\(port.map { ":\($0)" } ?? "")" }
}

/// Why Alto gave nothing to show. Only its own word that nobody is signed in is a sign-out: a server error isn't. What it
/// refused comes with its reason, in its words.
enum Trouble: Equatable { case signedOut, noAccess(String), refused(String), offline, unanswered }

extension Error {
  var trouble: Trouble {
    if self is URLError { return .offline }
    guard let failure = self as? AltoServer.Failure, let status = failure.status else { return .unanswered }
    return switch status {
    case _ where failure.code == "sign-in-required": .signedOut
    case 403: .noAccess(failure.message)
    case 400..<500: .refused(failure.message)
    default: .unanswered
    }
  }
  /// No way to Alto from here, as opposed to an answer it gave.
  var isOffline: Bool { trouble == .offline }
}
