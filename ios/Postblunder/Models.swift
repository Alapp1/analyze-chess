import Foundation

// What the shared code sends (ios/bridge). The names match the TypeScript ones.

enum Side: String, Codable, Sendable {
    case white, black
}

enum MoveLabel: String, Codable, Sendable {
    case brilliant, great, best, excellent, good, book, inaccuracy, mistake, miss, blunder
}

struct Me: Codable, Equatable, Sendable {
    /// "guest" or "account". Nil until the person has chosen how to start.
    let kind: String?
    let email: String?
    let username: String?
    /// What a guest had before signing in, e.g. "12 puzzles and 2 saved lines".
    let guestData: String?
}

struct FoundPlayer: Codable, Sendable {
    let username: String
    let name: String?
}

struct GameRow: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let opponent: String
    let opponentRating: Int
    let color: Side
    let outcome: String
    let detail: String
    let accuracy: String?
    let status: String
}

struct Month: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let name: String
}

struct ImportedGame: Codable, Sendable {
    let id: String
}

struct BoardState: Codable, Equatable, Sendable {
    let fen: String
    let lastMove: [String]
    let check: String?
    let dests: [String: [String]]
}

struct ReviewState: Codable, Equatable, Sendable {
    struct Player: Codable, Equatable, Sendable {
        let name: String
        let rating: Int
        let color: Side
        let accuracy: String
    }
    struct Line: Codable, Equatable, Sendable {
        let score: String
        let moves: String
    }
    struct Move: Codable, Equatable, Identifiable, Sendable {
        let ply: Int
        let san: String
        let label: MoveLabel?
        var id: Int { ply }
    }
    struct Count: Codable, Equatable, Identifiable, Sendable {
        let label: MoveLabel
        let name: String
        let mine: Int
        let theirs: Int
        var id: MoveLabel { label }
    }

    let id: String
    let title: String
    let headline: String
    let opening: String?
    let board: BoardState
    let orientation: Side
    let players: [Player]
    let whiteWin: Double?
    let evalText: String
    let lines: [Line]
    let label: MoveLabel?
    let comment: String
    let arrow: [String]
    let moves: [Move]
    let ply: Int
    let total: Int
    let exploring: Bool
    let counts: [Count]
    let progress: String?
    let progressPart: Double
    let error: String?
    let hasPreviousKeyMove: Bool
    let hasNextKeyMove: Bool
}

struct PuzzleState: Codable, Equatable, Sendable {
    struct Theme: Codable, Equatable, Identifiable, Sendable {
        let id: String
        let name: String
    }

    let board: BoardState?
    let orientation: Side
    let feedback: String
    let prompt: String
    let note: String?
    let rating: Int?
    let delta: String?
    let record: String?
    let hintSquare: String?
    let canHint: Bool
    let canShowSolution: Bool
    let done: Bool
    let puzzleRating: Int?
    let motifs: [String]
    let theme: String
    let themes: [Theme]
    let error: String?
}
