import AuthenticationServices
import SwiftUI

@main
struct AltoChatApp: App {
  @State private var model = AppModel()

  var body: some Scene {
    WindowGroup { RootView().environment(model).tint(.primary) }
  }
}

struct RootView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.scenePhase) private var phase

  var body: some View {
    Group {
      switch model.access {
      case .loading: Color(.systemBackground).ignoresSafeArea()
      case .signedOut: SignInView()
      case .unreachable(let trouble): TroubleView(trouble: trouble) { await model.start() }
      case .signedIn: MainView()
      }
    }
    .task { await model.start() }
    .onChange(of: phase) { _, now in
      if now == .active, case .signedIn = model.access { Task { await model.refresh() } }
    }
  }
}

struct MainView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.scenePhase) private var phase

  var body: some View {
    TabView {
      Tab("Chat", systemImage: "bubble.left") { ChatTab() }
      Tab("Apps", systemImage: "square.grid.2x2") { AppsTab() }
    }
    // The list of chats and what each agent is doing, while the app is in front.
    .task(id: phase) {
      while phase == .active, !Task.isCancelled {
        try? await Task.sleep(for: .seconds(10))
        await model.refresh()
      }
    }
  }
}

struct SignInView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.webAuthenticationSession) private var sheet
  @State private var busy = false
  @State private var code = ""

  var body: some View {
    @Bindable var model = model
    VStack(spacing: 12) {
      Spacer()
      Text(AppModel.name).font(.largeTitle.weight(.semibold))
      Text("Chat with your agents, and open the files they work on.")
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
      Spacer()
      if let error = model.signInError { Text(error).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center) }
      Button {
        busy = true
        Task {
          await model.signIn(with: sheet)
          busy = false
        }
      } label: {
        Text("Sign in with Alto").frame(maxWidth: .infinity).foregroundStyle(Color(.systemBackground))
      }
      .buttonStyle(.glassProminent)
      .controlSize(.extraLarge)
      .disabled(busy)
      Link("Privacy", destination: AltoServer.shared.origin.appending(path: "privacy")).font(.footnote).foregroundStyle(.secondary).padding(.top, 4)
    }
    .padding(24)
    .alert("Code from the sign-in", isPresented: $model.asksCode) {
      TextField("Paste the code", text: $code)
      Button("Sign in") { Task { await model.finish(code) } }
      Button("Cancel", role: .cancel) {}
    }
  }
}

/// Why there is nothing to show, and what the person can do about it.
struct TroubleView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.webAuthenticationSession) private var sheet
  var trouble = Trouble.offline
  let retry: () async -> Void
  @State private var busy = false

  private var words: (title: String, icon: String, detail: String) {
    switch trouble {
    case .offline: ("Can't reach Alto", "wifi.slash", "Check your internet connection, then try again.")
    case .noAccess(let why): ("No access", "lock", why)
    case .refused(let why): ("That didn't work", "exclamationmark.triangle", why)
    case .signedOut, .unanswered: ("Alto isn't answering", "exclamationmark.triangle", "Try again in a moment.")
    }
  }

  var body: some View {
    ContentUnavailableView {
      Label(words.title, systemImage: words.icon)
    } description: {
      Text(words.detail)
    } actions: {
      Group {
        Button("Try again") { run(retry) }
        if case .noAccess = trouble { Button("Use another account") { run { await model.signOut(with: sheet) } } }
      }
      .buttonStyle(.bordered)
      .disabled(busy)
    }
  }

  private func run(_ work: @escaping () async -> Void) {
    busy = true
    Task {
      await work()
      busy = false
    }
  }
}
