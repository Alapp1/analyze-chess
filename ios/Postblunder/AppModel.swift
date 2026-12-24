import SwiftUI

/// What the screens show, and what they can ask for.
@MainActor @Observable
final class AppModel {
    private(set) var me: Me?
    private(set) var review: ReviewState?
    private(set) var puzzle: PuzzleState?
    /// Goes up when the games list has to be loaded again from nothing: another person or username.
    private(set) var person = 0
    /// Shown in an alert, for things without a place of their own on the screen.
    var problem: String?

    private let core = Core.shared

    init() {
        core.onEmit = { [weak self] name, json in
            let data = Data(json.utf8)
            // Decoded here, off the main thread. Emitted in order, so shown in order.
            let review = name == "review" ? try? JSONDecoder().decode(ReviewState.self, from: data) : nil
            let puzzle = name == "puzzle" ? try? JSONDecoder().decode(PuzzleState.self, from: data) : nil
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    if let review { self?.review = review }
                    if let puzzle { self?.puzzle = puzzle }
                }
            }
        }
    }

    // MARK: Who's using the app

    func load() async throws {
        let me: Me = try await core.call("me")
        // The server no longer knows this phone's token: signed out elsewhere, or expired.
        if me.kind != "account" { Secret.token.value = nil }
        become(me)
    }

    private func become(_ new: Me) {
        if new.username != me?.username || new.kind != me?.kind {
            person += 1
            puzzle = nil
        }
        me = new
    }

    func continueAsGuest() async throws {
        become(try await core.call("guest"))
    }

    func finishSignIn(_ url: URL) async throws {
        guard try await SignIn.finish(url, server: core.server) else { return }
        become(try await core.call("signedIn"))
    }

    func signOut() async throws {
        try await core.tell("signOut")
        Secret.token.value = nil
        try await load()
    }

    func importGuestData() async throws {
        become(try await core.call("importGuest"))
        puzzle = nil
        person += 1
    }

    func findPlayer(_ name: String) async throws -> FoundPlayer {
        try await core.call("findPlayer", name)
    }

    func saveUsername(_ name: String) async throws {
        become(try await core.call("saveUsername", name))
    }

    // MARK: Games

    func recentGames() async throws -> [GameRow] { try await core.call("recentGames") }
    func months() async throws -> [Month] { try await core.call("months") }
    func games(in month: Month) async throws -> [GameRow] { try await core.call("monthGames", month.id) }

    func importGame(_ pgn: String) async throws -> String {
        let game: ImportedGame = try await core.call("importPgn", pgn)
        return game.id
    }

    func openReview(_ id: String) async throws {
        if review?.id != id { review = nil }
        try await core.tell("openReview", id)
    }

    func closeReview(_ id: String) { core.post("closeReview", id) }
    func go(to ply: Int) { core.post("go", ply) }
    func step(_ delta: Int) { core.post("step", delta) }
    func goToKeyMove(_ direction: Int) { core.post("keyMove", direction) }
    func playInReview(_ uci: String) { core.post("playInReview", uci) }

    // MARK: Puzzles

    func openPuzzles() async throws { try await core.tell("openPuzzles") }
    func nextPuzzle() { core.post("nextPuzzle") }
    func nextPuzzle(theme: String) { core.post("nextPuzzle", theme) }
    func retryPuzzle() { core.post("retryPuzzle") }
    func playInPuzzle(_ uci: String) { core.post("playInPuzzle", uci) }
    func showHint() { core.post("hint") }
    func showSolution() { core.post("solution") }
}
