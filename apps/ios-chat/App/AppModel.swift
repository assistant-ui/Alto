import AuthenticationServices
import SwiftUI

/// Who is signed in, their agents' chats, and which one is open.
@Observable
final class AppModel {
  enum Access: Equatable { case loading, signedOut, signedIn(Person), unreachable(Trouble) }

  static let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "Alto"

  private(set) var access = Access.loading
  private(set) var sessions: [AgentSession] = []
  private(set) var hosts: [Host] = []
  private(set) var loaded = false
  /// The last read of the chats failed: what shows may be old.
  private(set) var trouble: Trouble?
  var signInError: String?
  /// A local Alto shows a code to paste, as it does to a Home Screen app: iOS ties no address there to this app.
  var asksCode = false
  var openID: String? { didSet { UserDefaults.standard.set(openID, forKey: "openChat") } }

  @ObservationIgnored private var chats: [String: Chat] = [:]
  private let server = AltoServer.shared

  var open: AgentSession? { sessions.first { $0.id == openID } }
  var openChat: Chat? { open.map(chat) }

  init() { openID = UserDefaults.standard.string(forKey: "openChat") }

  func chat(_ session: AgentSession) -> Chat {
    if let chat = chats[session.id] { return chat }
    let chat = Chat(id: session.id)
    chats[session.id] = chat
    return chat
  }

  func placement(_ id: String) -> (host: Host, running: Host.Running)? {
    for host in hosts { if let running = host.sessions.first(where: { $0.id == id }) { return (host, running) } }
    return nil
  }

  /// Asks Alto who this is. A phone with no network that was signed in stays so, on its offline screen.
  func start() async {
    struct Answer: Decodable { let user: Person? }
    do {
      let answer: Answer? = try await server.get("/api/auth/session")
      if let person = answer?.user {
        access = .signedIn(person)
        await refresh()
      } else { access = .signedOut }
    } catch {
      switch error.trouble {
      case .signedOut: access = .signedOut
      case let trouble: if case .signedIn = access { self.trouble = trouble } else { access = .unreachable(trouble) }
      }
    }
  }

  func refresh() async {
    nonisolated struct Sessions: Decodable, Sendable { let sessions: [AgentSession] }
    nonisolated struct Hosts: Decodable, Sendable { let hosts: [Host] }
    do {
      async let listed: Sessions = server.get("/api/cloud/agents")
      async let running: Hosts = server.get("/api/cloud/agents/hosts")
      let (all, places) = try await (listed, running)
      hosts = places.hosts
      // A session no computer runs has no conversation to show (an MCP address for someone's own agent).
      sessions = all.sessions.filter { placement($0.id) != nil }.sorted { $0.at > $1.at }
      if open == nil { openID = sessions.first?.id }
      trouble = nil
      loaded = true
    } catch {
      switch error.trouble {
      case .signedOut: access = .signedOut
      // Nothing here is for this account, so its reason is all there is to show.
      case .noAccess(let why): access = .unreachable(.noAccess(why))
      // Asked from a view that has gone: no answer to show.
      case let trouble: if !Task.isCancelled { self.trouble = trouble }
      }
    }
  }

  /// Starts an agent with a first message, and opens its chat.
  func begin(on host: Host, prompt: String) async throws {
    struct Start: Encodable { let host: String; let provider = "claude"; let prompt: String; let name: String }
    struct Answer: Decodable { let session: AgentSession }
    let title = prompt.split(separator: "\n").first.map { String($0.prefix(60)) } ?? "Chat"
    let answer: Answer = try await server.post("/api/cloud/agents", Start(host: host.id, prompt: prompt, name: title))
    openID = answer.session.id
    await refresh()
  }

  /// Opens one of the person's files in a chat: its agent can read and change it from then on.
  func add(_ file: DriveFile, to session: AgentSession) async throws {
    struct Add: Encodable { let app: String; let lw: String; let name: String; let role = "editor"; let hear = true }
    struct Answer: Decodable { let session: AgentSession }
    let _: Answer = try await server.post("/api/cloud/agents/\(session.id)/files", Add(app: file.app, lw: file.id, name: file.name))
    await refresh()
  }

  // MARK: Sign-in

  /// Signs in through the system's sheet, which has Safari's cookies, passkeys and Google sign-in (a web view has none
  /// of them), as Alto's Home Screen app does through Safari: workers/dashboard/handoff.ts.
  func signIn(with sheet: WebAuthenticationSession) async {
    signInError = nil
    let name = Data((0..<16).map { _ in UInt8.random(in: .min ... .max) }).base64EncodedString().replacing("+", with: "-").replacing("/", with: "_").replacing("=", with: "")
    do {
      guard try await server.form("/api/auth/handoff/start", ["h": name, "return": "/", "app": "1"]).statusCode == 200 else { throw AltoServer.Failure(code: "start", message: "Alto couldn't start the sign-in. Try again.") }
      let page = server.origin.appending(path: "api/auth/handoff/open").appending(queryItems: [URLQueryItem(name: "h", value: name)])
      #if DEBUG
      if server.origin.host() != "alto-os.com" {
        // Nothing comes back by this scheme: the person closes the sheet once they have the code.
        _ = try? await sheet.authenticate(using: page, callback: .customScheme("no-answer"), additionalHeaderFields: [:])
        asksCode = true
        return
      }
      #endif
      let back = try await sheet.authenticate(using: page, callback: AltoServer.signedIn, additionalHeaderFields: [:])
      await finish(URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "code" }?.value ?? "")
    } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
    } catch { signInError = error.isOffline ? "Can't reach Alto. Check your internet connection, then try again." : error.localizedDescription }
  }

  /// Takes the sign-in with the code it ended with, which counts only with the secret this app got when it started.
  func finish(_ code: String) async {
    do {
      _ = try await server.form("/api/auth/handoff", ["code": code])
      await start()
      if access == .signedOut { signInError = "The sign-in didn't finish. Try again." }
    } catch { signInError = error.isOffline ? "Can't reach Alto. Check your internet connection, then try again." : error.localizedDescription }
  }

  /// Signs out here, and of accounts in `sheet`, the browser whose cookies hold that sign-in: with it left, the next
  /// sign-in goes straight through to the same account.
  func signOut(with sheet: WebAuthenticationSession) async {
    let answer = try? await server.form("/api/auth/logout", [:])
    if let accounts = answer?.value(forHTTPHeaderField: "Location").flatMap(URL.init(string:)), accounts.host() != server.origin.host() {
      _ = try? await sheet.authenticate(using: accounts, callback: AltoServer.signedOut, additionalHeaderFields: [:])
    }
    await server.forget()
    chats = [:]
    sessions = []
    hosts = []
    openID = nil
    loaded = false
    access = .signedOut
  }
}

/// One chat: its log as it grows, and what the person sent that isn't in it yet.
@Observable
final class Chat {
  let id: String
  private(set) var transcript = Transcript()
  private(set) var sending: [String] = []
  private(set) var loaded = false
  var error: String?
  var draft = ""
  /// The last log row seen before this visit: what comes after it is new.
  private(set) var seen: Int

  private let server = AltoServer.shared
  private var seenKey: String { "seen.\(id)" }

  init(id: String) {
    self.id = id
    seen = UserDefaults.standard.integer(forKey: "seen.\(id)")
  }

  func read() async {
    struct Answer: Decodable { let rows: [TraceRow]; let more: Bool }
    do {
      var next = transcript
      var again = false
      while true {
        let answer: Answer = try await server.get("/api/cloud/agents/\(id)/trace?after=\(next.after)")
        if !next.add(answer.rows), !again {
          again = true
          next = Transcript()
          continue
        }
        if !answer.more { break }
      }
      if next.after != transcript.after || !loaded {
        let before = said(in: transcript), now = said(in: next)
        transcript = next
        for text in now.dropFirst(before.count) { if let at = sending.firstIndex(of: text) { sending.remove(at: at) } }
      }
      loaded = true
      error = nil
    } catch { self.error = error.isOffline ? nil : error.localizedDescription }
  }

  private func said(in transcript: Transcript) -> [String] {
    transcript.entries.compactMap { if case .person(let text) = $0.kind { text } else { nil } }
  }

  func send() async {
    struct Message: Encodable { let text: String }
    struct Answer: Decodable { let sent: Bool }
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return }
    draft = ""
    sending.append(text)
    do { let _: Answer = try await server.post("/api/cloud/agents/\(id)/messages", Message(text: text)) } catch {
      if let at = sending.firstIndex(of: text) { sending.remove(at: at) }
      if draft.isEmpty { draft = text }
      self.error = error.isOffline ? "Can't reach Alto. Your message is still here: try again." : error.localizedDescription
    }
  }

  /// The person has seen what is here now. The line that marks what was new stays until they leave.
  func keepSeen() { UserDefaults.standard.set(transcript.after, forKey: seenKey) }
  func leave() { seen = transcript.after }
}
