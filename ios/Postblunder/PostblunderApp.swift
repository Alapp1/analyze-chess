import SwiftUI

@main
struct PostblunderApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .tint(.honeyText)
                // From Safari, after confirming a new account's email. Otherwise SignInButton gets the answer.
                .onOpenURL { url in
                    Task {
                        do { try await model.finishSignIn(url) } catch { model.problem = error.localizedDescription }
                    }
                }
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @State private var error: String?

    var body: some View {
        @Bindable var model = model
        Group {
            if let me = model.me {
                if me.kind == nil {
                    WelcomeView()
                } else if me.username == nil {
                    NavigationStack { UsernameView() }
                } else {
                    TabView {
                        Tab("Games", systemImage: "list.bullet") { GamesView() }
                        Tab("Puzzles", systemImage: "puzzlepiece") { PuzzlesView() }
                        Tab("Settings", systemImage: "gearshape") { SettingsView() }
                    }
                }
            } else if let error {
                ContentUnavailableView {
                    Label("Can’t start", systemImage: "wifi.slash")
                } description: {
                    Text(error)
                } actions: {
                    Button("Try again") { Task { await load() } }
                }
            } else {
                ProgressView()
            }
        }
        .task { await load() }
        .alert("Something went wrong", isPresented: Binding { model.problem != nil } set: { if !$0 { model.problem = nil } }) {
        } message: {
            Text(model.problem ?? "")
        }
    }

    private func load() async {
        error = nil
        do { try await model.load() } catch { self.error = error.localizedDescription }
    }
}
