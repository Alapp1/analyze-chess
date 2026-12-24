import SwiftUI

/// Endless rated puzzles.
struct PuzzlesView: View {
    @Environment(AppModel.self) private var model
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Group {
                if let puzzle = model.puzzle {
                    PuzzleContent(puzzle: puzzle)
                } else if let error {
                    ContentUnavailableView("Can’t load puzzles", systemImage: "wifi.slash", description: Text(error))
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .navigationTitle("Puzzles")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let puzzle = model.puzzle, !puzzle.themes.isEmpty {
                    Menu("Theme", systemImage: "line.3.horizontal.decrease") {
                        Picker("Theme", selection: Binding { puzzle.theme } set: { model.nextPuzzle(theme: $0) }) {
                            Text("Any theme").tag("")
                            ForEach(puzzle.themes) { Text($0.name).tag($0.id) }
                        }
                    }
                }
            }
        }
        .task(id: model.person) {
            do { try await model.openPuzzles() } catch { self.error = error.localizedDescription }
        }
    }
}

struct PuzzleContent: View {
    let puzzle: PuzzleState
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(puzzle.rating.map { String($0) } ?? " ").font(.title2.bold()).monospacedDigit()
                if let delta = puzzle.delta {
                    Text(delta).fontWeight(.semibold).foregroundStyle(delta.hasPrefix("+") ? Color.win : delta.hasPrefix("−") ? .loss : .secondary)
                }
                Spacer()
                Text(puzzle.record ?? "").font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 10)

            if let board = puzzle.board {
                BoardView(board: board, orientation: puzzle.orientation, hint: puzzle.hintSquare) { model.playInPuzzle($0) }
            } else {
                Rectangle().fill(.quaternary).aspectRatio(1, contentMode: .fit)
            }

            VStack(alignment: .leading, spacing: 4) {
                Text(puzzle.error ?? puzzle.prompt)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(puzzle.error != nil || puzzle.feedback == "wrong" ? Color.loss : puzzle.feedback == "solved" || puzzle.feedback == "correct" ? .win : .primary)
                if let note = puzzle.note { Text(note).foregroundStyle(.secondary) }
                if let rating = puzzle.puzzleRating {
                    Text("Rated \(rating, format: .number.grouping(.never)) · \(puzzle.motifs.joined(separator: ", "))")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(20)
            Spacer(minLength: 0)
            buttons.padding(.horizontal, 20).padding(.bottom, 12)
        }
        .onChange(of: puzzle.feedback) { _, feedback in
            if feedback == "solved" { Sound.play(.right) }
            if feedback == "wrong" { Sound.play(.wrong) }
        }
        .sensoryFeedback(trigger: puzzle.feedback) { _, feedback in
            feedback == "solved" ? .success : feedback == "wrong" ? .error : nil
        }
    }

    @ViewBuilder private var buttons: some View {
        if puzzle.done {
            VStack(spacing: 4) {
                Button("Next puzzle") { model.nextPuzzle() }.buttonStyle(PrimaryButtonStyle())
                HStack {
                    Button("Try again") { model.retryPuzzle() }.frame(maxWidth: .infinity, minHeight: 44)
                    if puzzle.canShowSolution { Button("Show solution") { model.showSolution() }.frame(maxWidth: .infinity, minHeight: 44) }
                }
            }
        } else if puzzle.error != nil {
            Button("Try another puzzle") { model.nextPuzzle() }.buttonStyle(PrimaryButtonStyle())
        } else if puzzle.canHint {
            Button("Hint") { model.showHint() }
                .frame(maxWidth: .infinity, minHeight: 44)
                .accessibilityHint("Shows which piece to move. Counts as a miss.")
        }
    }
}
