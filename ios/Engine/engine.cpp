// Runs Stockfish's own UCI loop on a thread. It reads std::cin and writes std::cout, which an app
// doesn't have a use for, so both are replaced with buffers connected to the functions in engine.h.
// Stockfish's source stays unchanged. setup.sh builds this together with it.
#include "engine.h"

#include <pthread.h>

#include <condition_variable>
#include <deque>
#include <iostream>
#include <memory>
#include <mutex>
#include <streambuf>
#include <string>

#include "attacks.h"
#include "position.h"
#include "tune.h"
#include "uci.h"

namespace {

/// Commands waiting to be read. Reading waits until there is one.
class Commands : public std::streambuf {
   public:
    void add(std::string command) {
        {
            std::lock_guard lock(mutex);
            waiting.push_back(std::move(command));
        }
        arrived.notify_one();
    }

   private:
    int_type underflow() override {
        std::unique_lock lock(mutex);
        arrived.wait(lock, [this] { return !waiting.empty(); });
        current = std::move(waiting.front());
        waiting.pop_front();
        setg(current.data(), current.data(), current.data() + current.size());
        return traits_type::to_int_type(current[0]);
    }

    std::mutex mutex;
    std::condition_variable arrived;
    std::deque<std::string> waiting;
    std::string current;
};

/// Passes on what the engine writes, a line at a time.
class Lines : public std::streambuf {
   public:
    void (*on_line)(const char*) = nullptr;

   private:
    void add(char c) {
        if (c == '\n') {
            on_line(line.c_str());
            line.clear();
        } else {
            line += c;
        }
    }
    int_type overflow(int_type c) override {
        std::lock_guard lock(mutex);
        if (c != traits_type::eof()) add(static_cast<char>(c));
        return traits_type::not_eof(c);
    }
    std::streamsize xsputn(const char* text, std::streamsize n) override {
        std::lock_guard lock(mutex);
        for (std::streamsize i = 0; i < n; i++) add(text[i]);
        return n;
    }

    std::mutex mutex;
    std::string line;
};

Commands commands;
Lines lines;

/// The same steps as Stockfish's main().
void* run(void*) {
    using namespace Stockfish;
    Attacks::init();
    Position::init();
    static char name[] = "stockfish";
    static char* argv[] = {name, nullptr};
    auto uci = std::make_unique<UCIEngine>(CommandLine(1, argv));
    Tune::init(uci->engine_options());
    uci->loop();
    return nullptr;
}

}  // namespace

void engine_start(void (*on_line)(const char*)) {
    lines.on_line = on_line;
    std::cin.rdbuf(&commands);
    std::cout.rdbuf(&lines);
    pthread_attr_t attributes;
    pthread_attr_init(&attributes);
    pthread_attr_setstacksize(&attributes, 8 << 20);  // secondary threads get 512 KB otherwise
    pthread_t thread;
    pthread_create(&thread, &attributes, run, nullptr);
    pthread_detach(thread);
    pthread_attr_destroy(&attributes);
}

void engine_send(const char* command) { commands.add(std::string(command) + "\n"); }
