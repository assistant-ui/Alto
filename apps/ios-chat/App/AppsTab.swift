import SwiftUI

/// The apps the person has files in, each with its files. Not a store: nothing here is offered that they don't use.
struct AppsTab: View {
  @State private var file: OpenFile?
  @State private var files = Files()

  var body: some View {
    NavigationStack {
      Group {
        if let groups = files.groups {
          if groups.isEmpty { ContentUnavailableView("No files yet", systemImage: "square.grid.2x2", description: Text("Files you make in Alto show up here, under the app they open in.")) } else {
            List(groups) { group in
              Section(group.name) {
                ForEach(group.files) { one in
                  Button { file = one.opened } label: { FileRow(name: one.name) }.foregroundStyle(.primary)
                }
              }
            }
            .refreshable { await files.load() }
          }
        } else if let error = files.error {
          if files.offline { TroubleView { await files.load() } } else { ContentUnavailableView("Can't show your files", systemImage: "exclamationmark.triangle", description: Text(error)) }
        } else { ProgressView() }
      }
      .navigationTitle("Apps")
      .navigationDestination(item: $file) { FileView(file: $0) }
      .task { await files.load() }
    }
  }
}

private struct FileRow: View {
  let name: String
  var body: some View {
    HStack {
      Label(name, systemImage: "doc.text")
      Spacer()
      Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
    }
    .contentShape(.rect)
  }
}

/// The person's Drive, by app. App names come from Alto's catalog; an app that isn't in it goes by its DID's last part.
@Observable
final class Files {
  struct Group: Identifiable {
    let id: String
    let name: String
    let files: [DriveFile]
  }
  private(set) var groups: [Group]?
  private(set) var error: String?
  private(set) var offline = false

  func load() async {
    struct Drive: Decodable { let files: [DriveFile] }
    struct Catalog: Decodable {
      struct App: Decodable { let id: String; let name: String }
      let apps: [App]
    }
    do {
      let drive: Drive = try await AltoServer.shared.get("/api/cloud/drive")
      let catalog: Catalog? = try? await AltoServer.shared.get("/apps/catalog.json")
      let names = Dictionary((catalog?.apps ?? []).map { ($0.id, $0.name) }) { first, _ in first }
      groups = Dictionary(grouping: drive.files.filter { $0.trashed == nil }, by: \.app)
        .map { Group(id: $0, name: names[$0] ?? ($0.split(separator: ":").last.map(String.init) ?? $0), files: $1.reversed()) }
        .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
      error = nil
      offline = false
    } catch {
      self.error = error.localizedDescription
      offline = error.isOffline
    }
  }
}

/// Picks one of the person's files for a chat's agent to work in.
struct AddFileView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  let session: AgentSession
  @State private var files = Files()
  @State private var error: String?

  var body: some View {
    NavigationStack {
      List {
        if let error = error ?? files.error { Text(error).foregroundStyle(.red) }
        ForEach(files.groups ?? []) { group in
          Section(group.name) {
            ForEach(group.files) { file in
              let added = session.files.contains { $0.lw == file.id }
              Button {
                Task {
                  do {
                    try await model.add(file, to: session)
                    dismiss()
                  } catch { self.error = error.localizedDescription }
                }
              } label: { HStack { Text(file.name); Spacer(); if added { Image(systemName: "checkmark") } } }
              .foregroundStyle(.primary)
              .disabled(added)
            }
          }
        }
      }
      .overlay { if files.groups == nil, files.error == nil { ProgressView() } }
      .navigationTitle("Add a file")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", role: .cancel) { dismiss() } } }
      .task { await files.load() }
    }
  }
}
