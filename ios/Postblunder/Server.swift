import Foundation
import Security

/// postblunder.com's API, for whoever is using the app: signed in with this phone's own token, or a
/// guest with the cookie the website would have given a browser.
final class Server: Sendable {
    static let address = URL(string: "https://postblunder.com")!
    private static let origin = "https://postblunder.com"

    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieAcceptPolicy = .never
        configuration.httpShouldSetCookies = false
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration)
    }()

    var isSignedIn: Bool { Secret.token.value != nil }

    /// `status` is 0 when there was no answer; `text` then says why.
    func request(_ method: String, _ path: String, body: String?) async -> (status: Int, text: String) {
        guard let url = URL(string: path, relativeTo: Self.address) else { return (0, "Bad address: \(path)") }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body.map { Data($0.utf8) }
        request.setValue(Self.origin, forHTTPHeaderField: "Origin") // the server refuses changes without it
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        if let token = Secret.token.value { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let guest = Secret.guest.value { request.setValue("guest=\(guest)", forHTTPHeaderField: "Cookie") }
        do {
            let (data, response) = try await session.data(for: request)
            guard let response = response as? HTTPURLResponse else { return (0, "No answer from the server.") }
            keepGuest(from: response)
            return (response.statusCode, String(decoding: data, as: UTF8.self))
        } catch let error as URLError where [.notConnectedToInternet, .networkConnectionLost, .dataNotAllowed].contains(error.code) {
            return (0, "You’re offline. Check your connection and try again.")
        } catch {
            return (0, "Can’t reach postblunder.com. Try again in a moment.")
        }
    }

    private func keepGuest(from response: HTTPURLResponse) {
        let headers = response.allHeaderFields as? [String: String] ?? [:]
        for cookie in HTTPCookie.cookies(withResponseHeaderFields: headers, for: Self.address) where cookie.name == "guest" {
            Secret.guest.value = cookie.value.isEmpty ? nil : cookie.value
        }
    }
}

/// Small secrets in the keychain. They survive deleting the app.
struct Secret {
    static let token = Secret(name: "token")
    static let guest = Secret(name: "guest")
    /// The sign-in that's under way (SignIn.swift).
    static let signIn = Secret(name: "sign-in")

    let name: String

    private var query: [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: "com.postblunder.app", kSecAttrAccount: name]
    }

    var value: String? {
        get {
            var found: CFTypeRef?
            guard SecItemCopyMatching(query.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found) == errSecSuccess else { return nil }
            return (found as? Data).map { String(decoding: $0, as: UTF8.self) }
        }
        nonmutating set {
            SecItemDelete(query as CFDictionary)
            guard let newValue else { return }
            let item = query.merging([kSecValueData: Data(newValue.utf8), kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlock]) { $1 }
            SecItemAdd(item as CFDictionary, nil)
        }
    }
}
