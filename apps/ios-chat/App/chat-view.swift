import SwiftUI

struct ChatView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.scenePhase) private var phase
  let session: AgentSession
  @Bindable var chat: Chat
  let open: (OpenFile) -> Void
  @State private var adding = false
  @FocusState private var writing: Bool

  private var working: Bool {
    guard let placed = model.placement(session.id) else { return false }
    return placed.host.online && ["working", "starting"].contains(placed.running.state)
  }

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 14) {
        let entries = chat.transcript.entries
        let firstNew = chat.seen > 0 ? entries.first { $0.seq > chat.seen && !$0.isPerson }?.id : nil
        ForEach(entries) { entry in
          if entry.id == firstNew { NewMark() }
          EntryView(entry: entry, files: session.files, open: show)
        }
        ForEach(Array(chat.sending.enumerated()), id: \.offset) { Bubble(text: $1).opacity(0.5).accessibilityHint("Sending") }
        if working { ProgressView().padding(.vertical, 4).accessibilityLabel("Working") }
        if let error = model.placement(session.id)?.running.error { Text(error).font(.footnote).foregroundStyle(.red) }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 12)
      .frame(maxWidth: 720)
      .frame(maxWidth: .infinity)
    }
    .defaultScrollAnchor(.bottom)
    .scrollDismissesKeyboard(.interactively)
    .overlay { if !chat.loaded { if let trouble = model.trouble { TroubleView(trouble: trouble) { await read() } } else { ProgressView() } } }
    .safeAreaInset(edge: .bottom) { composer }
    .sheet(isPresented: $adding) { AddFileView(session: session) }
    // As often as Alto's own Agents page asks, and only while this chat is in front.
    .task(id: phase) {
      while phase == .active, !Task.isCancelled {
        await read()
        try? await Task.sleep(for: .seconds(1.5))
      }
    }
    .onChange(of: phase) { _, now in if now == .background { chat.leave() } }
    .onDisappear { chat.leave() }
  }

  private func show(_ file: OpenFile) {
    writing = false
    open(file)
  }

  private func read() async {
    await chat.read()
    if phase == .active { chat.keepSeen() }
  }

  private var composer: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let error = chat.error { Text(error).font(.footnote).foregroundStyle(.red).padding(.horizontal, 8) }
      else if let trouble = model.trouble { Text("\(trouble == .offline ? "Can't reach Alto" : "Alto isn't answering"). Showing what was here.").font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 8) }
      let files = session.files.filter { $0.opened != nil }
      if !files.isEmpty {
        ScrollView(.horizontal) {
          HStack(spacing: 6) {
            ForEach(files) { file in
              Button { file.opened.map(show) } label: {
                Label(file.name, systemImage: "doc.text").font(.footnote).lineLimit(1).padding(.horizontal, 12).padding(.vertical, 8)
              }
              .glassEffect(.regular.interactive(), in: .capsule)
            }
          }
        }
        .scrollIndicators(.hidden)
        .scrollClipDisabled()
      }
      HStack(alignment: .bottom, spacing: 8) {
        Button("Add a file", systemImage: "plus") { adding = true }
          .labelStyle(.iconOnly)
          .frame(width: 44, height: 44)
          .glassEffect(.regular.interactive(), in: .circle)
        HStack(alignment: .bottom, spacing: 4) {
          TextField("Message", text: $chat.draft, axis: .vertical).lineLimit(1...6).focused($writing).padding(.leading, 16).padding(.vertical, 11)
          Button("Send", systemImage: "arrow.up") { Task { await chat.send() } }
            .labelStyle(.iconOnly)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(Color(.systemBackground))
            .frame(width: 32, height: 32)
            .background(Color(.label), in: .circle)
            .padding(6)
            .disabled(chat.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .opacity(chat.draft.isEmpty ? 0.3 : 1)
        }
        .glassEffect(.regular.interactive(), in: .rect(cornerRadius: 22))
      }
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 12)
    .padding(.bottom, 8)
  }
}

private extension Transcript.Entry {
  var isPerson: Bool { if case .person = kind { true } else { false } }
}

private struct EntryView: View {
  let entry: Transcript.Entry
  let files: [SessionFile]
  let open: (OpenFile) -> Void

  var body: some View {
    switch entry.kind {
    case .person(let text): Bubble(text: text)
    case .agent(let text): AgentText(text: text)
    case .step(let tool, let inSession, let failed):
      if inSession, let (file, tool) = used(tool), let opened = file.opened {
        FileCard(name: file.name, detail: Deed(tool).words(failed: failed)) { open(opened) }
      } else {
        Label(Deed(tool).elsewhere(failed: failed), systemImage: failed == true ? "exclamationmark.circle" : "gearshape").font(.footnote).foregroundStyle(.secondary)
      }
    }
  }

  /// The open file a session's tool is of, and the tool's own name: the longest alias it starts with.
  private func used(_ tool: String) -> (SessionFile, String)? {
    files.filter { tool.hasPrefix("\($0.alias)_") }.max { $0.alias.count < $1.alias.count }.map { ($0, String(tool.dropFirst($0.alias.count + 1))) }
  }
}

/// What a tool did, in words. Its name is all the log says, and each app names its own, so only a name that starts with
/// a word everybody means the same by says more than that it was used.
struct Deed {
  private enum Kind { case read, change, search, remove, other }
  private let tool: String
  private let kind: Kind

  init(_ tool: String) {
    self.tool = tool
    kind = switch tool.lowercased().prefix(while: \.isLetter) {
    case "read", "get", "list", "view": .read
    case "write", "edit", "update", "set", "replace", "append", "add", "create", "insert": .change
    case "search", "find", "grep", "glob": .search
    case "delete", "remove": .remove
    default: .other
    }
  }

  /// Under the file it was done in.
  func words(failed: Bool?) -> String {
    switch (kind, failed) {
    case (.read, nil): "Reading"
    case (.read, false?): "Read"
    case (.read, true?): "Couldn't read it"
    case (.search, nil): "Searching"
    case (.search, false?): "Searched"
    case (.search, true?): "Couldn't search it"
    case (.other, nil), (.change, nil), (.remove, nil): "Working in it"
    case (.change, false?): "Changed"
    case (.change, true?): "Couldn't change it"
    case (.remove, false?): "Removed something"
    case (.remove, true?): "Couldn't remove something"
    case (.other, false?): "Used"
    case (.other, true?): "Something didn't work"
    }
  }

  /// On a line of its own: the agent's own tools, on its computer.
  func elsewhere(failed: Bool?) -> String {
    let did = switch tool {
    case "Bash": "Ran a command"
    case "Read": "Read a file"
    case "Edit", "Write", "NotebookEdit": "Changed a file"
    case "Grep", "Glob": "Searched files"
    case "WebSearch": "Searched the web"
    case "WebFetch": "Read a web page"
    case "Task", "Agent": "Asked another agent"
    default: "Used a tool"
    }
    return failed == true ? "\(did), which didn't work" : did
  }
}

private struct Bubble: View {
  let text: String
  var body: some View {
    Text(text)
      .textSelection(.enabled)
      .padding(.horizontal, 14)
      .padding(.vertical, 9)
      .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 20))
      .frame(maxWidth: .infinity, alignment: .trailing)
      .padding(.leading, 48)
  }
}

/// An agent's words: Markdown within lines, and code between fences as code.
private struct AgentText: View {
  let text: String

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(Array(text.components(separatedBy: "```").enumerated()), id: \.offset) { n, part in
        if n % 2 == 1 {
          ScrollView(.horizontal) { Text(part.drop { $0 != "\n" }.trimmingCharacters(in: .newlines)).font(.footnote.monospaced()).padding(12) }
            .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 12))
        } else if !part.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          Text((try? AttributedString(markdown: part.trimmingCharacters(in: .newlines), options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(part))
        }
      }
    }
    .textSelection(.enabled)
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct FileCard: View {
  let name: String
  let detail: String
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      HStack(spacing: 12) {
        Image(systemName: "doc.text").font(.title3).padding(8).frame(minWidth: 40, minHeight: 40).background(Color(.tertiarySystemFill), in: .rect(cornerRadius: 10))
        VStack(alignment: .leading, spacing: 1) {
          Text(name).lineLimit(1)
          Text(detail).font(.footnote).foregroundStyle(.secondary)
        }
        Spacer(minLength: 8)
        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
      }
      .padding(10)
      .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 16))
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityHint("Opens the file")
  }
}

private struct NewMark: View {
  var body: some View {
    HStack {
      VStack { Divider() }
      Text("New").font(.caption.weight(.medium)).foregroundStyle(.secondary)
      VStack { Divider() }
    }
  }
}
