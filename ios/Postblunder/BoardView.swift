import SwiftUI

/// A chessboard as wide as its space. Moves are made by dragging a piece, or by tapping it and then a square.
struct BoardView: View {
    let board: BoardState
    var orientation: Side = .white
    /// Drawn on the square the last move went to.
    var label: MoveLabel?
    /// From and to squares.
    var arrow: [String] = []
    /// A piece to point out.
    var hint: String?
    var onMove: ((String) -> Void)?

    @State private var pieces: [Piece] = []
    @State private var selected: String?
    @State private var drag: (from: String, at: CGPoint)?
    @State private var promotion: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    struct Piece: Identifiable, Equatable {
        let id: Int
        /// "wK" to "bP", also the picture's name.
        let kind: String
        var square: String
    }

    var body: some View {
        GeometryReader { space in
            let cell = min(space.size.width, space.size.height) / 8
            ZStack(alignment: .topLeading) {
                Canvas { context, _ in drawSquares(context, cell) }
                ForEach(pieces) { piece in
                    let lifted = drag?.from == piece.square
                    Image(piece.kind)
                        .resizable()
                        .frame(width: cell, height: cell)
                        .scaleEffect(lifted ? 1.5 : 1)
                        .position(lifted ? CGPoint(x: drag!.at.x, y: drag!.at.y - cell * 0.5) : center(piece.square, cell))
                        .zIndex(lifted ? 1 : 0)
                }
                Canvas { context, _ in drawMarks(context, cell) }.zIndex(2)
                if let label, let to = board.lastMove.last {
                    let size = max(20, cell * 0.46)
                    let corner = center(to, cell)
                    LabelBadge(label: label, size: size)
                        .position(x: min(corner.x + cell * 0.42, cell * 8 - size / 2), y: max(corner.y - cell * 0.42, size / 2))
                        .zIndex(3)
                }
            }
            .frame(width: cell * 8, height: cell * 8)
            .contentShape(.rect)
            .gesture(touch(cell), isEnabled: onMove != nil)
        }
        .aspectRatio(1, contentMode: .fit)
        .onAppear { pieces = Self.pieces(in: board.fen, after: []) }
        .onChange(of: board.fen) { old, new in
            selected = nil
            drag = nil
            let before = Self.count(old), after = Self.count(new)
            if !board.lastMove.isEmpty { Sound.play(after < before ? .capture : .move) }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.15)) {
                pieces = Self.pieces(in: new, after: pieces)
            }
        }
        .confirmationDialog("Promote to", isPresented: Binding { promotion != nil } set: { if !$0 { promotion = nil } }, titleVisibility: .visible, presenting: promotion) { move in
            Button("Queen") { onMove?(move + "q") }
            Button("Rook") { onMove?(move + "r") }
            Button("Bishop") { onMove?(move + "b") }
            Button("Knight") { onMove?(move + "n") }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Chessboard, \(board.fen.contains(" w ") ? "White" : "Black") to move")
    }

    // MARK: Touch

    private func touch(_ cell: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { touch in
                guard drag == nil else { return drag!.at = touch.location }
                guard let from = square(at: touch.startLocation, cell), board.dests[from] != nil else { return }
                // Less than this is a tap.
                guard hypot(touch.translation.width, touch.translation.height) > 6 else { return }
                selected = from
                drag = (from, touch.location)
            }
            .onEnded { touch in
                let from = drag?.from ?? selected
                let wasDragged = drag != nil
                drag = nil
                guard let to = square(at: touch.location, cell) else { return selected = nil }
                if let from, board.dests[from]?.contains(to) == true {
                    selected = nil
                    move(from, to)
                } else if wasDragged || selected == to {
                    selected = nil
                } else {
                    selected = board.dests[to] == nil ? nil : to
                }
            }
    }

    private func move(_ from: String, _ to: String) {
        let isPawn = pieces.first { $0.square == from }?.kind.last == "P"
        if isPawn, to.hasSuffix("8") || to.hasSuffix("1") { promotion = from + to } else { onMove?(from + to) }
    }

    // MARK: Drawing

    private func column(_ square: String) -> (x: Int, y: Int) {
        let file = Int(square.utf8.first!) - 97
        let rank = Int(square.utf8.last!) - 49
        return orientation == .white ? (file, 7 - rank) : (7 - file, rank)
    }

    private func center(_ square: String, _ cell: CGFloat) -> CGPoint {
        let (x, y) = column(square)
        return CGPoint(x: (CGFloat(x) + 0.5) * cell, y: (CGFloat(y) + 0.5) * cell)
    }

    private func square(at point: CGPoint, _ cell: CGFloat) -> String? {
        let x = Int(floor(point.x / cell)), y = Int(floor(point.y / cell))
        guard (0..<8).contains(x), (0..<8).contains(y) else { return nil }
        return orientation == .white ? Self.name(file: x, rank: 7 - y) : Self.name(file: 7 - x, rank: y)
    }

    private static func name(file: Int, rank: Int) -> String {
        "\(Character(UnicodeScalar(UInt8(97 + file))))\(rank + 1)"
    }

    private func drawSquares(_ context: GraphicsContext, _ cell: CGFloat) {
        func rect(_ x: Int, _ y: Int) -> CGRect { CGRect(x: CGFloat(x) * cell, y: CGFloat(y) * cell, width: cell, height: cell) }
        for y in 0..<8 {
            for x in 0..<8 { context.fill(Path(rect(x, y)), with: .color((x + y) % 2 == 0 ? .boardLight : .boardDark)) }
        }
        for square in board.lastMove {
            let (x, y) = column(square)
            context.fill(Path(rect(x, y)), with: .color(Color(rgb: 0xFFDC46).opacity(0.6)))
        }
        if let check = board.check {
            let middle = center(check, cell)
            let glow = Gradient(colors: [.red, .red.opacity(0.7), .red.opacity(0)])
            let (x, y) = column(check)
            context.fill(Path(rect(x, y)), with: .radialGradient(glow, center: middle, startRadius: 0, endRadius: cell * 0.62))
        }
        for square in [selected, hint].compactMap({ $0 }) {
            let (x, y) = column(square)
            context.fill(Path(rect(x, y)), with: .color(Color(rgb: 0x15781B).opacity(0.5)))
        }
        // Files along the bottom, ranks down the right side.
        for i in 0..<8 {
            let file = Text(String(Self.name(file: orientation == .white ? i : 7 - i, rank: 0).first!))
            let rank = Text("\(orientation == .white ? 8 - i : i + 1)")
            let size = max(8, cell * 0.2)
            context.draw(file.font(.system(size: size, weight: .bold)).foregroundStyle(i % 2 == 0 ? Color.boardLight : .boardDark), at: CGPoint(x: CGFloat(i) * cell + 3, y: cell * 8 - 1), anchor: .bottomLeading)
            context.draw(rank.font(.system(size: size, weight: .bold)).foregroundStyle(i % 2 == 0 ? Color.boardLight : .boardDark), at: CGPoint(x: cell * 8 - 3, y: CGFloat(i) * cell + 2), anchor: .topTrailing)
        }
    }

    private func drawMarks(_ context: GraphicsContext, _ cell: CGFloat) {
        for target in selected.flatMap({ board.dests[$0] }) ?? [] {
            let middle = center(target, cell)
            let taken = pieces.contains { $0.square == target }
            let radius = taken ? cell * 0.44 : cell * 0.15
            let circle = Path(ellipseIn: CGRect(x: middle.x - radius, y: middle.y - radius, width: radius * 2, height: radius * 2))
            if taken {
                context.stroke(circle, with: .color(Color(rgb: 0x14551E).opacity(0.6)), lineWidth: cell * 0.09)
            } else {
                context.fill(circle, with: .color(Color(rgb: 0x14551E).opacity(0.6)))
            }
        }
        if arrow.count == 2 { drawArrow(context, cell) }
    }

    /// Straight, or an L for a knight, long side first.
    private func drawArrow(_ context: GraphicsContext, _ cell: CGFloat) {
        let start = center(arrow[0], cell), tip = center(arrow[1], cell)
        let across = abs(tip.x - start.x) / cell, down = abs(tip.y - start.y) / cell
        var corner = start
        if across > 0.5, down > 0.5, abs(across + down - 3) < 0.1 {
            corner = across > down ? CGPoint(x: tip.x, y: start.y) : CGPoint(x: start.x, y: tip.y)
        }
        let length = hypot(tip.x - corner.x, tip.y - corner.y)
        let (dx, dy) = ((tip.x - corner.x) / length, (tip.y - corner.y) / length)
        let head = cell * 0.42, half = cell * 0.26
        let base = CGPoint(x: tip.x - dx * head, y: tip.y - dy * head)
        var shaft = Path()
        shaft.move(to: start)
        if corner != start { shaft.addLine(to: corner) }
        shaft.addLine(to: base)
        var point = Path()
        point.move(to: tip)
        point.addLine(to: CGPoint(x: base.x - dy * half, y: base.y + dx * half))
        point.addLine(to: CGPoint(x: base.x + dy * half, y: base.y - dx * half))
        point.closeSubpath()
        // One layer, so the parts don't show through each other.
        context.drawLayer { layer in
            layer.opacity = 0.8
            let green = GraphicsContext.Shading.color(Color(rgb: 0x15781B))
            layer.stroke(shaft, with: green, lineWidth: cell * 0.16)
            layer.fill(point, with: green)
        }
    }

    // MARK: Pieces

    private static func count(_ fen: String) -> Int { fen.prefix { $0 != " " }.count { $0.isLetter } }

    /// The pieces of a position. Each keeps its identity from `before` where it can, so that it slides
    /// to its new square: first those that stayed, then the nearest of the same kind.
    static func pieces(in fen: String, after before: [Piece]) -> [Piece] {
        var wanted: [(kind: String, square: String)] = []
        for (row, text) in fen.prefix(while: { $0 != " " }).split(separator: "/").enumerated() {
            var file = 0
            for c in text {
                if let empty = c.wholeNumberValue {
                    file += empty
                } else {
                    wanted.append(((c.isUppercase ? "w" : "b") + c.uppercased(), name(file: file, rank: 7 - row)))
                    file += 1
                }
            }
        }
        var free = before
        var placed: [Piece] = []
        var moved: [(kind: String, square: String)] = []
        for want in wanted {
            if let i = free.firstIndex(where: { $0.kind == want.kind && $0.square == want.square }) { placed.append(free.remove(at: i)) } else { moved.append(want) }
        }
        func distance(_ a: String, _ b: String) -> Int {
            abs(Int(a.utf8.first!) - Int(b.utf8.first!)) + abs(Int(a.utf8.last!) - Int(b.utf8.last!))
        }
        var next = (before.map(\.id).max() ?? 0) + 1
        for want in moved {
            let nearest = free.indices.filter { free[$0].kind == want.kind }.min { distance(free[$0].square, want.square) < distance(free[$1].square, want.square) }
            if let nearest {
                var piece = free.remove(at: nearest)
                piece.square = want.square
                placed.append(piece)
            } else {
                placed.append(Piece(id: next, kind: want.kind, square: want.square))
                next += 1
            }
        }
        return placed.sorted { $0.id < $1.id }
    }
}
