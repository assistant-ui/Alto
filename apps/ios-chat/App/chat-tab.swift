import SwiftUI

/// The open chat, with the other ones in a sidebar that slides in from the left.
struct ChatTab: View {
  @Environment(AppModel.self) private var model
  @State private var sidebar = false
  @State private var starting = false
  @State private var settings = false
  @State private var file: OpenFile?

  var body: some View {
    NavigationStack {
      Group {
        if let session = model.open, let chat = model.openChat {
          ChatView(session: session, chat: chat) { file = $0 }.id(session.id)
        } else if model.loaded { NoChat { starting = true } } else if let trouble = model.trouble { TroubleView(trouble: trouble) { await model.refresh() } } else { ProgressView() }
      }
      .navigationTitle(model.open?.name ?? "Chat")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button("Chats", systemImage: "line.3.horizontal") { show(true) }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button("New chat", systemImage: "square.and.pencil") { starting = true }.disabled(model.hosts.isEmpty)
        }
      }
      .navigationDestination(item: $file) { FileView(file: $0) }
      // It floats over the whole screen, so over the sidebar too.
      .toolbar(sidebar ? .hidden : .automatic, for: .tabBar)
    }
    .overlay { if sidebar { drawer } }
    .sheet(isPresented: $starting) { NewChatView() }
    .sheet(isPresented: $settings) { SettingsView() }
  }

  private func show(_ on: Bool) { withAnimation(.snappy(duration: 0.25)) { sidebar = on } }

  private var drawer: some View {
    ZStack(alignment: .leading) {
      Color.black.opacity(0.25).ignoresSafeArea().onTapGesture { show(false) }.accessibilityLabel("Close chats").accessibilityAddTraits(.isButton)
      VStack(alignment: .leading, spacing: 0) {
        Text("Chats").font(.title2.weight(.semibold)).padding(.horizontal, 20).padding(.vertical, 12)
        ScrollView {
          VStack(spacing: 2) {
            ForEach(model.sessions) { session in
              Button {
                model.openID = session.id
                show(false)
              } label: { SessionRow(session: session, selected: session.id == model.openID) }
              .buttonStyle(.plain)
            }
          }
          .padding(.horizontal, 8)
        }
        Divider()
        Button {
          show(false)
          settings = true
        } label: {
          Label(person, systemImage: "person.crop.circle").frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .padding(20)
      }
      .frame(width: 300)
      .background(Color(.systemBackground).ignoresSafeArea())
      .transition(.move(edge: .leading))
      .gesture(DragGesture(minimumDistance: 20).onEnded { if $0.translation.width < -50 { show(false) } })
    }
  }

  private var person: String {
    if case .signedIn(let person) = model.access { person.name ?? person.email ?? "Settings" } else { "Settings" }
  }
}

private struct SessionRow: View {
  @Environment(AppModel.self) private var model
  let session: AgentSession
  let selected: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(session.name).lineLimit(1)
      Text(AgentState.text(model.placement(session.id))).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 12)
    .padding(.vertical, 9)
    .background(selected ? Color(.secondarySystemFill) : .clear, in: .rect(cornerRadius: 12))
    .contentShape(.rect)
  }
}

enum AgentState {
  static func text(_ placement: (host: Host, running: Host.Running)?) -> String {
    guard let (host, running) = placement else { return "" }
    if !host.online { return "\(host.name) is offline" }
    let state = switch running.state {
    case "starting": "Starting"
    case "working": "Working"
    case "idle": "Ready"
    case "error": "Couldn't start"
    default: "Stopped"
    }
    return "\(state) on \(host.name)"
  }
}

private struct NoChat: View {
  @Environment(AppModel.self) private var model
  let start: () -> Void

  var body: some View {
    if model.hosts.isEmpty {
      ContentUnavailableView {
        Label("No host yet", systemImage: "desktopcomputer")
      } description: {
        Text("Your agents run on your Mac. Alto for Mac is coming soon: once it is out, get it at alto-os.com/agents there, sign in, and your chats show up here.")
      }
    } else {
      ContentUnavailableView {
        Label("No chats", systemImage: "bubble.left")
      } description: {
        Text("Ask an agent on your Mac to do something.")
      } actions: { Button("New chat", action: start).buttonStyle(.bordered) }
    }
  }
}

struct NewChatView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var prompt = ""
  @State private var hostID: String?
  @State private var busy = false
  @State private var error: String?
  @FocusState private var focused: Bool

  private var online: [Host] { model.hosts.filter(\.online) }
  private var host: Host? { online.first { $0.id == hostID } ?? online.first }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("What should the agent do?", text: $prompt, axis: .vertical).lineLimit(4...10).focused($focused)
        } footer: { if let error { Text(error).foregroundStyle(.red) } }
        Section {
          if online.isEmpty { Text("None of your hosts is online. Open Alto on one, or start Alto Agent Host, then try again.").foregroundStyle(.secondary) } else {
            Picker("Runs on", selection: Binding(get: { host?.id }, set: { hostID = $0 })) {
              ForEach(online) { Text($0.name).tag(Optional($0.id)) }
            }
          }
        }
      }
      .navigationTitle("New chat")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel", role: .cancel) { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Start") {
            guard let host else { return }
            busy = true
            Task {
              do {
                try await model.begin(on: host, prompt: prompt)
                dismiss()
              } catch { self.error = error.localizedDescription }
              busy = false
            }
          }
          .disabled(busy || host == nil || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .onAppear { focused = true }
    }
  }
}
