import Foundation
@preconcurrency import JavaScriptCore

struct CoreError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// Runs the chess code shared with the website (ios/bridge, bundled as core.js) and connects it to
/// Stockfish, the server and the database. All JavaScript runs on `queue`.
final class Core: @unchecked Sendable {
    static let shared = Core()

    let server = Server()
    /// What the screens should show now, by the part it's for. Called on `queue`.
    var onEmit: (@Sendable (_ name: String, _ json: String) -> Void)?

    private let queue = DispatchQueue(label: "core", qos: .userInitiated)
    private let storage = Storage()
    private var context: JSContext!
    private var engineRunning = false

    private init() {
        queue.async { self.start() }
    }

    /// Calls one of the methods in ios/bridge/main.ts.
    func call<T: Decodable>(_ name: String, _ arguments: any Encodable & Sendable...) async throws -> T {
        let json = try await run(name, arguments)
        return try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    /// For taps on an open screen: nothing to wait for, and they must arrive in the order they're made.
    func post(_ name: String, _ argument: (any Encodable)? = nil) {
        let json = argument.flatMap { try? JSONEncoder().encode($0) }.map { String(decoding: $0, as: UTF8.self) }
        queue.async {
            let done: @convention(block) (JSValue, JSValue) -> Void = { _, _ in }
            self.function("call").call(withArguments: [name, "[\(json ?? "")]", JSValue(object: done, in: self.context)!])
        }
    }

    /// The same as `call`, when there's nothing to get back.
    func tell(_ name: String, _ arguments: any Encodable & Sendable...) async throws {
        _ = try await run(name, arguments)
    }

    private func run(_ name: String, _ arguments: [any Encodable & Sendable]) async throws -> String {
        let parts = try arguments.map { String(decoding: try JSONEncoder().encode($0), as: UTF8.self) }
        return try await withCheckedThrowingContinuation { continuation in
            queue.async {
                let done: @convention(block) (JSValue, JSValue) -> Void = { json, error in
                    if let text = json.isNull ? nil : json.toString() {
                        continuation.resume(returning: text)
                    } else {
                        continuation.resume(throwing: CoreError(message: error.toString() ?? "Something went wrong."))
                    }
                }
                self.function("call").call(withArguments: [name, "[\(parts.joined(separator: ","))]", JSValue(object: done, in: self.context)!])
            }
        }
    }

    private func function(_ name: String) -> JSValue {
        context.objectForKeyedSubscript(name)
    }

    private func start() {
        context = JSContext()
        context.exceptionHandler = { _, error in
            print("core.js:", error?.toString() ?? "unknown error", error?.objectForKeyedSubscript("stack")?.toString() ?? "")
        }
        let host = JSValue(newObjectIn: context)!
        func provide(_ name: String, _ block: Any) {
            host.setObject(block, forKeyedSubscript: name as NSString)
        }

        let http: @convention(block) (String, String, JSValue, JSValue) -> Void = { [weak self] method, path, body, done in
            guard let self else { return }
            let text = body.isNull ? nil : body.toString()
            Task {
                let answer = await self.server.request(method, path, body: text)
                self.queue.async { done.call(withArguments: [answer.status, answer.text]) }
            }
        }
        let get: @convention(block) (String, String) -> Any = { [storage] store, key in
            if let value = storage.get(store, key) { value } else { NSNull() }
        }
        let put: @convention(block) (String, String, String) -> Void = { [storage] store, key, value in
            storage.put(store, key, value)
        }
        let engine: @convention(block) (String) -> Void = { [weak self] command in
            self?.sendToEngine(command)
        }
        let after: @convention(block) (Double, JSValue) -> Void = { [weak self] ms, run in
            self?.queue.asyncAfter(deadline: .now() + ms / 1000) { run.call(withArguments: []) }
        }
        let uuid: @convention(block) () -> String = { UUID().uuidString.lowercased() }
        let emit: @convention(block) (String, String) -> Void = { [weak self] name, json in
            self?.onEmit?(name, json)
        }
        provide("http", http)
        provide("get", get)
        provide("put", put)
        provide("engine", engine)
        provide("after", after)
        provide("uuid", uuid)
        provide("emit", emit)
        context.setObject(host, forKeyedSubscript: "host" as NSString)

        guard let url = Bundle.main.url(forResource: "core", withExtension: "js"), let source = try? String(contentsOf: url, encoding: .utf8) else {
            fatalError("core.js is missing: run `bun run ios`")
        }
        context.evaluateScript(source, withSourceURL: url)
        // Two cores stay free, for the screen and the rest of the phone.
        let threads = max(1, min(4, ProcessInfo.processInfo.activeProcessorCount - 2))
        function("start").call(withArguments: [threads, 64])
    }

    private func sendToEngine(_ command: String) {
        if !engineRunning {
            engineRunning = true
            // A C function can't hold on to `self`, so it goes through `shared`.
            engine_start { line in
                guard let line else { return }
                let text = String(cString: line)
                Core.shared.queue.async { Core.shared.function("engineSaid").call(withArguments: [text]) }
            }
        }
        engine_send(command)
    }
}
