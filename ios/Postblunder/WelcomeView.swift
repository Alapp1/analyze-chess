import AuthenticationServices
import SwiftUI

/// First start: sign in, or go on without an account.
struct WelcomeView: View {
    @Environment(AppModel.self) private var model
    @State private var busy = false

    /// 1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6: the blunder everyone makes once.
    static let blunder = BoardState(fen: "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4", lastMove: ["g8", "f6"], check: nil, dests: [:])

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            BoardView(board: Self.blunder, label: .blunder)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 8) {
                Text("Postblunder").font(.largeTitle.bold())
                Text("Reviews of your Chess.com games, analyzed by Stockfish on your iPhone, plus endless puzzles.")
                    .foregroundStyle(.secondary)
            }
            .padding(20)
            Spacer(minLength: 0)
            VStack(spacing: 4) {
                SignInButton("Sign in or create account").buttonStyle(PrimaryButtonStyle())
                Button("Continue without an account") {
                    busy = true
                    Task {
                        do { try await model.continueAsGuest() } catch { model.problem = error.localizedDescription }
                        busy = false
                    }
                }
                .frame(minHeight: 44)
            }
            .disabled(busy)
            .padding(.horizontal, 20)
            .padding(.bottom, 8)
        }
    }
}

/// Opens postblunder.com's sign-in page over the app, and finishes when it sends the person back.
struct SignInButton: View {
    @Environment(AppModel.self) private var model
    @Environment(\.webAuthenticationSession) private var web
    @State private var busy = false
    private let title: String

    init(_ title: String) { self.title = title }

    var body: some View {
        Button(title) {
            busy = true
            Task {
                do {
                    let answer = try await web.authenticate(using: SignIn.start(), callback: .customScheme(SignIn.scheme), additionalHeaderFields: [:])
                    try await model.finishSignIn(answer)
                } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
                    // They closed it.
                } catch {
                    model.problem = error.localizedDescription
                }
                busy = false
            }
        }
        .disabled(busy)
    }
}

/// Which Chess.com player this is: looked up first, so a typo doesn't show someone else's games.
struct UsernameView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var found: FoundPlayer?
    @State private var error: String?
    @State private var busy = false
    @FocusState private var typing: Bool

    var body: some View {
        Form {
            Section {
                TextField("Username", text: $name)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .focused($typing)
                    .onSubmit(find)
                    .onChange(of: name) { found = nil; error = nil }
            } footer: {
                if let error { Text(error).foregroundStyle(Color.loss) } else { Text("Your games are public on Chess.com, so there’s no password to enter.") }
            }
            if let found {
                Section("Is this you?") {
                    LabeledContent(found.username, value: found.name ?? "")
                    Button("Yes, show my games") { save(found.username) }.fontWeight(.semibold)
                }
            } else {
                Button("Find player", action: find).disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .disabled(busy)
        .navigationTitle("Chess.com username")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { typing = true }
    }

    private func find() {
        run { found = try await model.findPlayer(name.trimmingCharacters(in: .whitespaces)) }
    }

    private func save(_ username: String) {
        run {
            try await model.saveUsername(username)
            dismiss()
        }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        busy = true
        error = nil
        Task {
            do { try await work() } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}
