import Foundation

/// A chat as this app shows it, read from the agent's own log. Alto keeps that log as the agent's computer sent it
/// (Claude Code's JSONL, in chunks), so this reads the same lines as the Agents page, and only the kinds a chat needs.
struct Transcript {
  struct Entry: Identifiable, Equatable {
    enum Kind: Equatable {
      case person(String)
      case agent(String)
      /// Something the agent did: the tool's name, whether it is the session's (an open file's), and how it went once
      /// it's known.
      case step(tool: String, session: Bool, failed: Bool?)
    }
    let id: String
    var kind: Kind
    /// The log row it came in, for what is new since the last visit.
    let seq: Int
  }

  private struct Log {
    var entries: [Entry] = []
    var size = 0
    let first: Int
  }

  private var logs: [String: Log] = [:]
  private(set) var after = 0

  /// The conversation the agent writes now: the log that started last.
  var entries: [Entry] { logs.values.max { $0.first < $1.first }?.entries ?? [] }

  /// Adds chunks in order. False past a gap (the log was sent again from its start): read it all again.
  mutating func add(_ rows: [TraceRow]) -> Bool {
    for row in rows {
      after = row.seq
      // A tool's long output, on its own: the chat doesn't show it.
      if row.whole { continue }
      var log = row.offset == 0 ? Log(first: row.seq) : logs[row.path] ?? Log(first: row.seq)
      guard row.offset == log.size else { return false }
      log.size += row.text.utf8.count
      for (n, line) in row.text.split(separator: "\n").enumerated() {
        Self.read(line, id: "\(row.seq).\(n)", seq: row.seq, into: &log.entries)
      }
      logs[row.path] = log
    }
    return true
  }

  private struct Line: Decodable {
    struct Message: Decodable { let content: Content? }
    struct Attachment: Decodable { let type: String?; let prompt: Content? }
    let type: String?
    let isMeta: Bool?
    let isSidechain: Bool?
    let message: Message?
    let attachment: Attachment?
  }
  private struct Block: Decodable {
    let type: String
    let text: String?
    let id: String?
    let name: String?
    let tool_use_id: String?
    let is_error: Bool?
  }
  private enum Content: Decodable {
    case text(String), blocks([Block])
    init(from decoder: Decoder) throws {
      let value = try decoder.singleValueContainer()
      if let text = try? value.decode(String.self) { self = .text(text) } else { self = .blocks(try value.decode([Block].self)) }
    }
    var blocks: [Block] {
      switch self {
      case .text(let text): [Block(type: "text", text: text, id: nil, name: nil, tool_use_id: nil, is_error: nil)]
      case .blocks(let blocks): blocks
      }
    }
  }

  private static func read(_ line: Substring, id: String, seq: Int, into entries: inout [Entry]) {
    // A line of a kind or shape this app doesn't know shows nothing: the log is the agent's, and grows new ones.
    guard let line = try? JSONDecoder().decode(Line.self, from: Data(line.utf8)), line.isMeta != true, line.isSidechain != true else { return }
    let content = line.attachment?.type == "queued_command" ? line.attachment?.prompt : line.message?.content
    for (n, block) in (content?.blocks ?? []).enumerated() {
      let id = "\(id).\(n)"
      switch (line.type, block.type) {
      case ("assistant", "text"):
        if let text = block.text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty { entries.append(Entry(id: id, kind: .agent(text), seq: seq)) }
      case ("assistant", "tool_use"):
        let name = block.name ?? "tool"
        // Claude Code names an open file's tool mcp__session__<alias>_<tool>.
        let inSession = name.hasPrefix("mcp__session__")
        entries.append(Entry(id: block.id ?? id, kind: .step(tool: inSession ? String(name.dropFirst("mcp__session__".count)) : name, session: inSession, failed: nil), seq: seq))
      case ("user", "tool_result"):
        if let at = entries.lastIndex(where: { $0.id == block.tool_use_id }), case .step(let tool, let session, _) = entries[at].kind {
          entries[at].kind = .step(tool: tool, session: session, failed: block.is_error == true)
        }
      case ("user", "text"), ("attachment", "text"):
        for text in person(block.text ?? "") { entries.append(Entry(id: "\(id).\(entries.count)", kind: .person(text), seq: seq)) }
      default: break
      }
    }
  }

  /// The person's words in a user turn: the first message as it is, later ones from the session's channel, which wraps
  /// each in a <channel> tag. A channel event that isn't words (a file opened) is JSON, and isn't theirs.
  private static func person(_ text: String) -> [String] {
    guard text.contains("<channel ") else {
      let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
      // Claude Code's own notes to itself are user turns too.
      return text.isEmpty || text.hasPrefix("<") || text.hasPrefix("[Request interrupted") ? [] : [text]
    }
    return text.matches(of: /<channel ([^>]*)>([\s\S]*?)<\/channel>/).compactMap { found in
      let words = String(found.2).replacing("&lt;", with: "<").replacing("&gt;", with: ">").replacing("&quot;", with: "\"").replacing("&amp;", with: "&").trimmingCharacters(in: .whitespacesAndNewlines)
      let isData = (try? JSONSerialization.jsonObject(with: Data(words.utf8))) is [String: Any]
      return found.1.contains("server=\"session\"") && !isData && !words.isEmpty ? words : nil
    }
  }
}
