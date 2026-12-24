import SwiftUI
import UIKit

extension Color {
    private static func adaptive(light: UInt32, dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(rgb: dark) : UIColor(rgb: light) })
    }

    init(rgb: UInt32) { self.init(UIColor(rgb: rgb)) }

    // The website's colors (packages/web/src/styles.css): keep them in step.
    static let boardLight = Color(rgb: 0xE6C79C)
    static let boardDark = Color(rgb: 0xA8744C)
    /// Behind a primary button's text.
    static let honey = Color(rgb: 0xE9B562)
    static let onHoney = Color(rgb: 0x1F1608)
    /// The same honey where it's the text: darker on a light background, so it can be read.
    static let honeyText = adaptive(light: 0x7A4E00, dark: 0xE9B562)
    static let win = adaptive(light: 0x2F6309, dark: 0x97CC5C)
    static let loss = adaptive(light: 0x9A2013, dark: 0xFF8272)
}

private extension UIColor {
    convenience init(rgb: UInt32) {
        self.init(red: CGFloat(rgb >> 16 & 0xFF) / 255, green: CGFloat(rgb >> 8 & 0xFF) / 255, blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
    }
}

extension MoveLabel {
    /// As in LABEL_META (packages/web/src/viewmodel.ts).
    var color: Color {
        switch self {
        case .brilliant: Color(rgb: 0x0F97CF)
        case .great: Color(rgb: 0x4F74E3)
        case .best: Color(rgb: 0x81B64C)
        case .excellent: Color(rgb: 0x96BC4B)
        case .good: Color(rgb: 0x95B776)
        case .book: Color(rgb: 0xA88865)
        case .inaccuracy: Color(rgb: 0xC99400)
        case .mistake: Color(rgb: 0xEA7317)
        case .miss: Color(rgb: 0xDD5597)
        case .blunder: Color(rgb: 0xD62839)
        }
    }

    /// Chess notation where there is some, otherwise a system symbol.
    var glyph: Text {
        switch self {
        case .brilliant: Text("!!")
        case .great: Text("!")
        case .best: Text(Image(systemName: "star.fill"))
        case .excellent: Text(Image(systemName: "hand.thumbsup.fill"))
        case .good: Text(Image(systemName: "checkmark"))
        case .book: Text(Image(systemName: "book.fill"))
        case .inaccuracy: Text("?!")
        case .mistake: Text("?")
        case .miss: Text(Image(systemName: "xmark"))
        case .blunder: Text("??")
        }
    }
}

/// A move label as a colored disc.
struct LabelBadge: View {
    let label: MoveLabel
    var size: CGFloat = 20

    var body: some View {
        label.glyph
            .font(.system(size: size * 0.55, weight: .heavy, design: .rounded))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(label.color, in: .circle)
            .accessibilityLabel(label.rawValue)
    }
}

/// Which pieces someone played: a small square, as on a score sheet.
struct SideMark: View {
    let side: Side

    var body: some View {
        RoundedRectangle(cornerRadius: 3)
            .fill(side == .white ? .white : .black)
            .strokeBorder(.gray, lineWidth: 1)
            .frame(width: 13, height: 13)
            .accessibilityLabel(side.rawValue)
    }
}

/// The one thing to do on a screen.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .fontWeight(.semibold)
            .foregroundStyle(Color.onHoney)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(Color.honey, in: .rect(cornerRadius: 12))
            .opacity(configuration.isPressed ? 0.75 : isEnabled ? 1 : 0.5)
    }
}
