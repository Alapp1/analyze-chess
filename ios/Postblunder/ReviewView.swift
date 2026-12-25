import SwiftUI

/// One game, move by move. Everything fits without scrolling; the buttons are where a thumb is.
struct ReviewView: View {
    let id: String
    @Environment(AppModel.self) private var model
    @State private var error: String?

    var body: some View {
        Group {
            if let review = model.review, review.id == id {
                ReviewContent(review: review)
            } else if let error {
                ContentUnavailableView {
                    Label("Can’t open this game", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error)
                } actions: {
                    Button("Try again") { Task { await open() } }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle(model.review.map { $0.id == id ? $0.title : "" } ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .task { await open() }
        .onChange(of: model.review?.progress != nil) { _, analyzing in keepAwake(analyzing) }
        .onDisappear {
            keepAwake(false)
            model.closeReview(id)
        }
    }

    private func open() async {
        error = nil
        do { try await model.openReview(id) } catch { self.error = error.localizedDescription }
    }

    /// iOS pauses apps when the screen locks, and the analysis with them.
    private func keepAwake(_ on: Bool) { UIApplication.shared.isIdleTimerDisabled = on }
}

struct ReviewContent: View {
    let review: ReviewState
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 0) {
            PlayersBar(players: review.players)
            EvalBar(whiteWin: review.whiteWin, text: review.evalText, orientation: review.orientation)
            BoardView(board: review.board, orientation: review.orientation, label: review.label, arrow: review.arrow) { model.playInReview($0) }
                .layoutPriority(1)
            // As many engine lines as there's room for. The comment always has its place: on the
            // smallest iPhones the board gives up a little width for it.
            ViewThatFits(in: .vertical) {
                about(lines: 3)
                about(lines: 2)
                about(lines: 1)
                about(lines: 0)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 62, maxHeight: .infinity, alignment: .topLeading)
            CountsStrip(counts: review.counts, players: review.players).padding(.horizontal, 12)
            MoveStrip(moves: review.moves, ply: review.ply) { model.go(to: $0) }.padding(.vertical, 6)
            controls
        }
        .overlay(alignment: .top) {
            if review.progress != nil { ProgressView(value: review.progressPart).tint(.honey) }
        }
    }

    private func about(lines: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            comment
            ForEach(Array(review.lines.prefix(lines).enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(line.score).fontWeight(.semibold).monospacedDigit()
                    Text(line.moves).foregroundStyle(.secondary).lineLimit(1)
                }
                .font(.subheadline)
            }
        }
    }

    private var comment: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                if let error = review.error {
                    Text(error).foregroundStyle(Color.loss)
                } else {
                    Text(review.comment.isEmpty ? review.headline : review.comment).fontWeight(.medium).lineLimit(2).minimumScaleFactor(0.8)
                }
                if let second = review.progress ?? review.opening {
                    Text(second).font(.subheadline).foregroundStyle(.secondary).lineLimit(1).monospacedDigit()
                }
            }
            Spacer(minLength: 0)
            if review.exploring { Button("Back to game") { model.go(to: review.ply) } }
        }
    }

    private var controls: some View {
        HStack(spacing: 0) {
            Button { model.goToKeyMove(-1) } label: { Text("‹ Key move").frame(maxWidth: .infinity, maxHeight: .infinity) }
                .disabled(!review.hasPreviousKeyMove)
                .accessibilityLabel("Previous key move")
            step(-1, "chevron.left", "Previous move").disabled(review.ply == 0 && !review.exploring)
            step(1, "chevron.right", "Next move").disabled(review.ply == review.total && !review.exploring)
            Button { model.goToKeyMove(1) } label: { Text("Key move ›").frame(maxWidth: .infinity, maxHeight: .infinity) }
                .disabled(!review.hasNextKeyMove)
                .accessibilityLabel("Next key move")
        }
        .font(.subheadline.weight(.medium))
        .frame(height: 52)
        .overlay(alignment: .top) { Divider() }
    }

    private func step(_ delta: Int, _ symbol: String, _ name: String) -> some View {
        Button { model.step(delta) } label: {
            Image(systemName: symbol).font(.title2.weight(.semibold)).frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(.rect)
        }
        .buttonRepeatBehavior(.enabled)
        .accessibilityLabel(name)
    }
}

private struct PlayersBar: View {
    let players: [ReviewState.Player]

    var body: some View {
        HStack(spacing: 16) {
            ForEach(players, id: \.color) { player in
                HStack(spacing: 6) {
                    SideMark(side: player.color)
                    Text(player.name).lineLimit(1)
                    Spacer(minLength: 0)
                    Text(player.accuracy).fontWeight(.semibold).monospacedDigit()
                }
                .frame(maxWidth: .infinity)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(player.name), \(player.color.rawValue), accuracy \(player.accuracy)")
            }
        }
        .font(.subheadline)
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
    }
}

/// Who's ahead: the reviewed player's side grows from the left.
struct EvalBar: View {
    let whiteWin: Double?
    let text: String
    let orientation: Side
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let white = (whiteWin ?? 50) / 100
        let mine = orientation == .white ? white : 1 - white
        let whiteAhead = white >= 0.5
        GeometryReader { space in
            Rectangle().fill(orientation == .white ? .black : .white)
            Rectangle().fill(orientation == .white ? .white : .black).frame(width: space.size.width * mine)
        }
        .frame(height: 18)
        .overlay(alignment: mine >= 0.5 ? .leading : .trailing) {
            Text(text).font(.caption2.bold()).monospacedDigit().foregroundStyle(whiteAhead ? .black : .white).padding(.horizontal, 6)
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.3), value: whiteWin)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text.isEmpty ? "Not evaluated yet" : "\(whiteAhead ? "White" : "Black") is ahead, \(text)")
    }
}

/// How many moves of each kind both players made. All of them, always in view.
struct CountsStrip: View {
    let counts: [ReviewState.Count]
    let players: [ReviewState.Player]

    var body: some View {
        HStack(spacing: 0) {
            VStack(spacing: 5) {
                Color.clear.frame(height: 20)
                ForEach(players, id: \.color) { SideMark(side: $0.color).frame(height: 15) }
            }
            .frame(width: 22)
            ForEach(counts) { count in
                VStack(spacing: 5) {
                    LabelBadge(label: count.label)
                    Text("\(count.mine)").frame(height: 15)
                    Text("\(count.theirs)").frame(height: 15)
                }
                .font(.footnote.weight(.medium))
                .monospacedDigit()
                .opacity(count.mine + count.theirs == 0 ? 0.4 : 1)
                .frame(maxWidth: .infinity)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(count.name): \(count.mine) and \(count.theirs)")
            }
        }
    }
}

/// The game's moves on one line, with the one on the board kept in the middle.
struct MoveStrip: View {
    let moves: [ReviewState.Move]
    let ply: Int
    let onTap: (Int) -> Void

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView(.horizontal) {
                LazyHStack(spacing: 2) {
                    ForEach(moves) { move in
                        Button { onTap(move.ply) } label: {
                            HStack(spacing: 4) {
                                if move.ply % 2 == 1 { Text("\(move.ply / 2 + 1).").foregroundStyle(.secondary) }
                                Text(move.san).fontWeight(move.ply == ply ? .bold : .medium)
                                if let label = move.label { Circle().fill(label.color).frame(width: 7, height: 7) }
                            }
                            .padding(.horizontal, 7)
                            .frame(minHeight: 36)
                            .background(move.ply == ply ? AnyShapeStyle(.fill) : AnyShapeStyle(.clear), in: .rect(cornerRadius: 6))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 14)
            }
            .scrollIndicators(.hidden)
            .frame(height: 36)
            .font(.subheadline)
            .onChange(of: ply, initial: true) { _, ply in
                withAnimation(.easeOut(duration: 0.15)) { scroll.scrollTo(max(1, ply), anchor: .center) }
            }
        }
    }
}
