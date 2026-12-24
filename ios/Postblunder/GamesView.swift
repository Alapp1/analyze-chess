import SwiftUI

/// The newest games first: the one just played is usually the one to look at.
struct GamesView: View {
    @Environment(AppModel.self) private var model
    @State private var path = NavigationPath()
    @State private var pasting = false

    struct Review: Hashable { let id: String }

    var body: some View {
        NavigationStack(path: $path) {
            GameList(emptyText: "Play one on Chess.com, then pull down to refresh.") { try await model.recentGames() } footer: {
                NavigationLink("Older games") { MonthsView() }
            }
            .id(model.person)
            .navigationTitle("Games")
            .navigationDestination(for: Review.self) { ReviewView(id: $0.id) }
            .toolbar {
                Button("Paste a game", systemImage: "doc.on.clipboard") { pasting = true }
            }
            .sheet(isPresented: $pasting) {
                PasteView { id in path.append(Review(id: id)) }
            }
        }
        .onChange(of: model.person) { path = NavigationPath() }
    }
}

struct MonthsView: View {
    @Environment(AppModel.self) private var model
    @State private var months: [Month]?
    @State private var error: String?

    var body: some View {
        List(months ?? []) { month in
            NavigationLink(month.name) {
                GameList(emptyText: "No games this month.") { try await model.games(in: month) } footer: { EmptyView() }
                    .navigationTitle(month.name)
                    .navigationBarTitleDisplayMode(.inline)
            }
        }
        .overlay {
            if let error { ContentUnavailableView("Can’t load the months", systemImage: "wifi.slash", description: Text(error)) } else if months == nil { ProgressView() }
        }
        .navigationTitle("Older games")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            do { months = try await model.months() } catch { self.error = error.localizedDescription }
        }
    }
}

private struct GameList<Footer: View>: View {
    let emptyText: String
    let load: () async throws -> [GameRow]
    @ViewBuilder let footer: Footer
    @State private var games: [GameRow]?
    @State private var error: String?

    var body: some View {
        List {
            if let error, games != nil { Text(error).foregroundStyle(Color.loss) }
            ForEach(games ?? []) { game in
                NavigationLink(value: GamesView.Review(id: game.id)) { GameRowView(game: game) }
            }
            if games != nil { footer }
        }
        .listStyle(.plain)
        .overlay {
            if games == nil {
                if let error {
                    ContentUnavailableView {
                        Label("Can’t load your games", systemImage: "wifi.slash")
                    } description: {
                        Text(error)
                    } actions: {
                        Button("Try again") { Task { await refresh() } }
                    }
                } else {
                    ProgressView()
                }
            } else if games?.isEmpty == true {
                ContentUnavailableView("No games yet", systemImage: "list.bullet", description: Text(emptyText)).allowsHitTesting(false)
            }
        }
        // Also runs on coming back from a review, whose accuracy is known now.
        .task { await refresh() }
        .refreshable { await refresh() }
    }

    private func refresh() async {
        error = nil
        do { games = try await load() } catch { self.error = error.localizedDescription }
    }
}

struct GameRowView: View {
    let game: GameRow

    var body: some View {
        HStack(spacing: 12) {
            SideMark(side: game.color)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(game.opponent).fontWeight(.medium).lineLimit(1)
                    Text("\(game.opponentRating, format: .number.grouping(.never))").foregroundStyle(.secondary).layoutPriority(1)
                }
                Text(game.detail).font(.subheadline).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 2) {
                Text(game.outcome.capitalized)
                    .fontWeight(.medium)
                    .foregroundStyle(game.outcome == "win" ? Color.win : game.outcome == "loss" ? .loss : .secondary)
                if let accuracy = game.accuracy {
                    Text("\(accuracy)%").font(.subheadline).monospacedDigit().foregroundStyle(.secondary)
                } else if !game.status.isEmpty {
                    Text(game.status).font(.subheadline).foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, 2)
    }
}

/// A game from anywhere else, as PGN text.
private struct PasteView: View {
    let onImport: (String) -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var pgn = ""
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextEditor(text: $pgn)
                        .font(.body.monospaced())
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .frame(minHeight: 180)
                } header: {
                    Text("PGN")
                } footer: {
                    if let error { Text(error).foregroundStyle(Color.loss) } else { Text("Copy a game’s PGN from Lichess or another app, then paste it here.") }
                }
                PasteButton(payloadType: String.self) { texts in
                    if let text = texts.first { Task { @MainActor in pgn = text } }
                }
            }
            .navigationTitle("Paste a game")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Review") {
                        Task {
                            do {
                                let id = try await model.importGame(pgn)
                                dismiss()
                                onImport(id)
                            } catch { self.error = error.localizedDescription }
                        }
                    }
                    .disabled(pgn.isEmpty)
                }
            }
        }
    }
}
