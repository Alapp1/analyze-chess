import AVFoundation

/// The website's sounds (packages/web/src/sound.ts), made the same way: nothing to download or
/// license. They follow the phone's silent switch, and other audio keeps playing.
@MainActor
enum Sound {
    case move, capture, right, wrong

    static let setting = "sound"
    static var isOn: Bool { UserDefaults.standard.object(forKey: setting) as? Bool ?? true }

    static func play(_ sound: Sound) {
        guard isOn else { return }
        Player.shared.play(sound)
    }

    private final class Player {
        static let shared = Player()
        private static let rate = 44_100.0
        private let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1)!
        private let engine = AVAudioEngine()
        /// Two, so that a puzzle's result sounds along with its last move.
        private let nodes = [AVAudioPlayerNode(), AVAudioPlayerNode()]
        private var sounds: [Sound: AVAudioPCMBuffer] = [:]

        private init() {
            try? AVAudioSession.sharedInstance().setCategory(.ambient)
            for node in nodes {
                engine.attach(node)
                engine.connect(node, to: engine.mainMixerNode, format: format)
            }
        }

        func play(_ sound: Sound) {
            // iOS stops the engine for calls and when headphones change.
            if !engine.isRunning { try? engine.start() }
            guard engine.isRunning else { return }
            let buffer = sounds[sound] ?? make(sound)
            sounds[sound] = buffer
            let node = nodes[sound == .move || sound == .capture ? 0 : 1]
            node.scheduleBuffer(buffer, at: nil, options: .interrupts)
            node.play()
        }

        private func make(_ sound: Sound) -> AVAudioPCMBuffer {
            var samples = [Float](repeating: 0, count: Int(Self.rate * 0.6))
            switch sound {
            case .move:
                knock(&samples, at: 0, volume: 0.35, pitch: 220)
            case .capture: // the taken piece, then the one replacing it
                knock(&samples, at: 0, volume: 0.4, pitch: 330)
                knock(&samples, at: 0.055, volume: 0.5, pitch: 190)
            case .right:
                note(&samples, at: 0.08, pitch: 659, volume: 0.14, seconds: 0.16) { sin($0) }
                note(&samples, at: 0.19, pitch: 988, volume: 0.14, seconds: 0.32) { sin($0) }
            case .wrong:
                let triangle: (Double) -> Double = { asin(sin($0)) * 2 / .pi }
                note(&samples, at: 0.08, pitch: 233, volume: 0.2, seconds: 0.18, wave: triangle)
                note(&samples, at: 0.22, pitch: 175, volume: 0.2, seconds: 0.3, wave: triangle)
            }
            let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count))!
            buffer.frameLength = buffer.frameCapacity
            buffer.floatChannelData![0].update(from: samples, count: samples.count)
            return buffer
        }

        /// A volume that starts at once and fades away.
        private func fade(_ t: Double, _ volume: Double, _ seconds: Double) -> Double {
            volume * pow(0.0001 / volume, t / seconds)
        }

        private func note(_ samples: inout [Float], at start: Double, pitch: Double, volume: Double, seconds: Double, wave: (Double) -> Double) {
            let first = Int(start * Self.rate)
            for i in 0..<Int(seconds * Self.rate) {
                let t = Double(i) / Self.rate
                samples[first + i] += Float(wave(2 * .pi * pitch * t) * fade(t, volume, seconds))
            }
        }

        /// A piece set down on a wooden board: a click of filtered noise over a low thump.
        private func knock(_ samples: inout [Float], at start: Double, volume: Double, pitch: Double) {
            let first = Int(start * Self.rate)
            // A band-pass filter around seven times the pitch.
            let w = 2 * .pi * pitch * 7 / Self.rate
            let alpha = sin(w) / 2
            var (x1, x2, y1, y2) = (0.0, 0.0, 0.0, 0.0)
            for i in 0..<Int(0.04 * Self.rate) {
                let x = Double.random(in: -1...1)
                let y = (alpha * x - alpha * x2 + 2 * cos(w) * y1 - (1 - alpha) * y2) / (1 + alpha)
                (x1, x2, y1, y2) = (x, x1, y, y1)
                samples[first + i] += Float(y * fade(Double(i) / Self.rate, volume, 0.04))
            }
            var phase = 0.0
            for i in 0..<Int(0.09 * Self.rate) {
                let t = Double(i) / Self.rate
                phase += 2 * .pi * pitch * pow(0.5, min(1, t / 0.08)) / Self.rate
                samples[first + i] += Float(sin(phase) * fade(t, volume * 0.8, 0.09))
            }
        }
    }
}
