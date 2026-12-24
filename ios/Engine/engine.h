// Stockfish inside the app: UCI commands in, output lines out. Used from Swift (Core.swift).
#pragma once
#ifdef __cplusplus
extern "C" {
#endif

/// Starts the engine on a thread of its own. Call once. `on_line` is called from the engine's threads,
/// and the text is only valid during the call.
void engine_start(void (*on_line)(const char *line));

/// Sends one UCI command, without a line break.
void engine_send(const char *command);

#ifdef __cplusplus
}
#endif
