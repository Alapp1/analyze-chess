import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(Sound.setting) private var sound = true
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    NavigationLink { UsernameView() } label: { LabeledContent("Chess.com username", value: model.me?.username ?? "") }
                    Toggle("Sounds", isOn: $sound)
                }
                account
                Section {
                    Link("Privacy", destination: Server.address.appending(path: "privacy"))
                    Link("Source code", destination: URL(string: "https://github.com/Alapp1/postblunder")!)
                } header: {
                    Text("About")
                } footer: {
                    Text("Analysis by Stockfish 19. Puzzles from Lichess. Free software under the GPL, version 3 or later. Not affiliated with Chess.com.")
                }
            }
            .disabled(busy)
            .navigationTitle("Settings")
        }
    }

    @ViewBuilder private var account: some View {
        if model.me?.kind == "account" {
            Section("Account") {
                LabeledContent("Signed in as", value: model.me?.email ?? "")
                if let data = model.me?.guestData {
                    VStack(alignment: .leading, spacing: 2) {
                        Button("Move earlier progress to this account") { run { try await model.importGuestData() } }
                        Text("Before signing in you had \(data).").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                Link("Password, passkeys and deletion", destination: Server.address.appending(path: "account"))
                Button("Sign out") { run { try await model.signOut() } }
            }
        } else {
            Section {
                SignInButton("Sign in or create account")
            } header: {
                Text("Account")
            } footer: {
                Text("Your puzzle rating is kept for this iPhone only. An account keeps it on every device.")
            }
        }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        busy = true
        Task {
            do { try await work() } catch { model.problem = error.localizedDescription }
            busy = false
        }
    }
}
