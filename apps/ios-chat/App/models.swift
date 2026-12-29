import Foundation

// What Alto's agent routes answer (workers/cloud/agents/sessions/routes.ts). Only the fields this app shows: Alto may
// add others.

nonisolated struct Person: Decodable, Equatable, Sendable {
  let id: String
  let name: String?
  let email: String?
}

nonisolated struct SessionFile: Decodable, Hashable, Identifiable, Sendable {
  let alias: String
  let name: String
  let app: String
  let lw: String
  /// "connection": a service, with no file to open.
  let kind: String?
  var id: String { alias }
}

nonisolated struct AgentSession: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  let name: String
  let at: Double
  let files: [SessionFile]
}

nonisolated struct Host: Decodable, Identifiable, Sendable {
  nonisolated struct Running: Decodable, Sendable {
    let id: String
    let state: String
    let error: String?
  }
  let id: String
  let name: String
  let online: Bool
  let sessions: [Running]
}

nonisolated struct TraceRow: Decodable, Sendable {
  let seq: Int
  let path: String
  let offset: Int
  let whole: Bool
  let text: String
}

nonisolated struct DriveFile: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  let app: String
  let name: String
  let trashed: Double?
}

/// A file to open: what its address in Alto needs.
struct OpenFile: Hashable, Identifiable {
  let app: String
  let lw: String
  let name: String
  var id: String { lw }

  var path: String {
    var plain = CharacterSet.urlPathAllowed
    plain.remove("/")
    return "/a/\(app.addingPercentEncoding(withAllowedCharacters: plain)!)/\(lw.addingPercentEncoding(withAllowedCharacters: plain)!)"
  }
}

extension SessionFile {
  var opened: OpenFile? { kind == nil ? OpenFile(app: app, lw: lw, name: name) : nil }
}
extension DriveFile {
  var opened: OpenFile { OpenFile(app: app, lw: id, name: name) }
}
