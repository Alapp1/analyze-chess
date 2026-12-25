import Foundation
import SQLite3

/// Finished reviews, evaluated positions and pasted games, kept on the phone as text under a key.
/// Used only from Core's queue.
final class Storage: @unchecked Sendable {
    private var db: OpaquePointer?
    private static let copied = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    init() {
        let folder = URL.applicationSupportDirectory
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        guard sqlite3_open(folder.appending(path: "reviews.db").path, &db) == SQLITE_OK else { return }
        sqlite3_exec(db, "PRAGMA journal_mode = WAL", nil, nil, nil)
        sqlite3_exec(db, "CREATE TABLE IF NOT EXISTS kept (store TEXT, key TEXT, value TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (store, key)) WITHOUT ROWID", nil, nil, nil)
        // Positions only matter until their game is finished.
        sqlite3_exec(db, "DELETE FROM kept WHERE store = 'position' AND at < unixepoch() - 7 * 86400", nil, nil, nil)
    }

    func get(_ store: String, _ key: String) -> String? {
        run("SELECT value FROM kept WHERE store = ? AND key = ?", store, key)
    }

    func put(_ store: String, _ key: String, _ value: String) {
        run("INSERT OR REPLACE INTO kept (store, key, value, at) VALUES (?, ?, ?, unixepoch())", store, key, value)
    }

    @discardableResult
    private func run(_ sql: String, _ values: String...) -> String? {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else { return nil }
        defer { sqlite3_finalize(statement) }
        for (i, value) in values.enumerated() { sqlite3_bind_text(statement, Int32(i + 1), value, -1, Self.copied) }
        guard sqlite3_step(statement) == SQLITE_ROW, let text = sqlite3_column_text(statement, 0) else { return nil }
        return String(cString: text)
    }
}
