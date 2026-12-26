import AuthenticationServices
import SwiftUI

struct SettingsView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @Environment(\.webAuthenticationSession) private var sheet

  var body: some View {
    NavigationStack {
      List {
        if case .signedIn(let person) = model.access {
          Section("Signed in to Alto") {
            if let name = person.name { Text(name) }
            if let email = person.email { Text(email).foregroundStyle(.secondary) }
          }
        }
        Section("Your computers") {
          if model.hosts.isEmpty { Text("None").foregroundStyle(.secondary) }
          ForEach(model.hosts) { host in LabeledContent(host.name, value: host.online ? "Online" : "Offline") }
        }
        Section {
          Link("Privacy", destination: AltoServer.shared.origin.appending(path: "privacy"))
          Link("Terms", destination: AltoServer.shared.origin.appending(path: "terms"))
        } footer: { Text("\(AppModel.name) is a client for Alto, by AgentbaseAI Inc.") }
        Section {
          Button("Sign out", role: .destructive) {
            Task {
              await model.signOut(with: sheet)
              dismiss()
            }
          }
        }
      }
      .navigationTitle("Settings")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done", role: .confirm) { dismiss() } } }
    }
  }
}
