import CryptoKit
import Foundation

/// Signing in happens on postblunder.com, where Google and passkeys work. The site sends the person
/// back with a code that only this phone can trade for a token, because only it knows the verifier
/// (packages/sync/src/app-auth.ts).
enum SignIn {
    static let scheme = "postblunder"
    private static let redirect = "postblunder://auth/callback"

    private struct Pending: Codable {
        let verifier: String
        let state: String
    }

    /// The page to open. Remembers what's needed to finish, even if iOS closes the app meanwhile:
    /// the link that confirms a new account opens in Safari and comes back from there.
    static func start() -> URL {
        let pending = Pending(verifier: random(), state: random())
        Secret.signIn.value = String(decoding: try! JSONEncoder().encode(pending), as: UTF8.self)
        let challenge = base64URL(Data(SHA256.hash(data: Data(pending.verifier.utf8))))
        return Server.address.appending(path: "app-login").appending(queryItems: [
            URLQueryItem(name: "redirect_uri", value: redirect),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "state", value: pending.state),
            URLQueryItem(name: "theme", value: "system"),
        ])
    }

    /// Finishes with the address the site sent the person back to. False when they chose Cancel there,
    /// or when it isn't an answer to the last sign-in started here.
    static func finish(_ url: URL, server: Server) async throws -> Bool {
        let answer = Dictionary((URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") }) { $1 }
        guard let kept = Secret.signIn.value,
              let pending = try? JSONDecoder().decode(Pending.self, from: Data(kept.utf8)),
              answer["state"] == pending.state,
              let code = answer["code"]
        else { return false }
        Secret.signIn.value = nil
        let body = try JSONEncoder().encode(["code": code, "code_verifier": pending.verifier, "redirect_uri": redirect])
        let (status, text) = await server.request("POST", "/api/app-auth/token", body: String(decoding: body, as: UTF8.self))
        struct Answer: Decodable {
            let token: String?
            let error: String?
        }
        let result = try? JSONDecoder().decode(Answer.self, from: Data(text.utf8))
        guard status == 200, let token = result?.token else {
            throw CoreError(message: status == 0 ? text : "Signing in didn’t finish. Try again.")
        }
        Secret.token.value = token
        return true
    }

    private static func random() -> String {
        base64URL(Data((0..<32).map { _ in UInt8.random(in: .min ... .max) }))
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString().replacing("+", with: "-").replacing("/", with: "_").replacing("=", with: "")
    }
}
