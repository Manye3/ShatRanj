# ShatRanj

[Play chess](https://play-shatranj.onrender.com/) · [Try a puzzle](https://play-shatranj.onrender.com/training) · [Review a PGN](https://play-shatranj.onrender.com/review) · [One-minute tour](docs/walkthrough.md)

ShatRanj is a multiplayer chess app that turns missed tactics into private puzzles. Compare your move with Stockfish’s line, then revisit the position a few days later.

In the [sample game](docs/training.md#reproduce-a-personal-lesson), White played `4. a3` and missed mate in one. **[Can you find it?](https://play-shatranj.onrender.com/training)**

[![Guest puzzle with White to move on turn four.](docs/training.png)](https://play-shatranj.onrender.com/training)

## Playing and learning

- **Play a friend.** Share a room link for a rated game, chat between moves or start a WebRTC video call with both players’ consent. Clocks run during disconnects. Rejoining restores the board and move history.
- **Practice against a bot.** Choose from [16 bots](https://play-shatranj.onrender.com/play-ai) at four difficulty levels. Ratings are illustrative. The [TypeScript engine](shared/engine.mts) uses minimax, alpha-beta pruning and piece-square tables. At depth four, a transposition table reuses results across move orders.
- **Review a game.** Replay a PGN with the arrow keys or play the last move of [Légal’s mate](https://play-shatranj.onrender.com/review) yourself.
- **Train from your games.** After a rated game, choose **Training → Analyze my games**. Stockfish scans for missed tactics. Solve a new puzzle unaided on your first try and it returns in three days. The [progress report](docs/progress.md) tracks seven-day recall and how often you spot similar tactics in later games.

Guest play runs in your browser. Sign-in and multiplayer can take a minute or more while the free server wakes up.

## Tech stack

| Area | Tools |
| --- | --- |
| Web | React, TypeScript, Vite, Tailwind CSS, Web Workers |
| Multiplayer | Node.js, Express, Socket.IO, WebRTC, chess.js |
| Data and analysis | MongoDB, Mongoose, Stockfish 18 Lite, LangGraph |
| Testing and hosting | Node.js test runner, Playwright, GitHub Actions, Render |

## Architecture

```mermaid
flowchart TB
    accTitle: ShatRanj architecture
    accDescr: Browser workers handle guest play. The server coordinates games, storage, analysis and coaching.
    UI["React client"] <--> Local["Web Workers<br/>Search and PGN parsing"]
    UI <-->|HTTPS and Socket.IO| Server["Node.js and Express<br/>Rooms and clocks"]
    Server <--> DB[("MongoDB")]
    Server <--> Queue["Training worker"]
    Queue <--> DB
    Queue --> Engine["Stockfish<br/>Postgame analysis"]
    Server -.-> Coach["AI coach<br/>(optional)"]
```

The [server](server/game/rooms.js) checks each move in order, verifies whose turn it is and saves the position before acknowledging it. [Batching writes](server/game/checkpoints.js) lets independent games share a database round trip. On a MongoDB replica set, the game result and both players’ ratings commit together.

The API and Socket.IO share a [revocable session](server/middleware/auth.js) via an `HttpOnly` cookie marked `Secure` in production. Signing out disconnects that session’s sockets.

### AI coaching

The coach recognizes `1. e4 c5` as the Sicilian Defense by matching moves in order. Ask “Why play c5 in the Sicilian Defense?” and the [retriever](server/utils/vectorDb.js) searches 60 chess notes using keywords and optional embeddings.

The optional [LangGraph workflow](server/utils/agentTools.js) gives the model two tools for retrieval-augmented generation (RAG). It can compare board evaluations and look up relevant notes. Without a provider, the coach explains moves from the board.

## Benchmarks and tests

| Local benchmark | Result |
| --- | --- |
| [Move delivery](docs/development.md#multiplayer-latency) | **144.70 ms p95** and **170.96 ms p99** from sender to opponent across 7,200 local moves with 100 concurrent clients. |
| [One-hour load test](docs/development.md#sustained-load-and-recovery) | **100 simulated players** completed 4,966 games with 497 reconnects. All 59,592 moves matched the saved games on replay. |
| [Training recovery](docs/training.md#what-happens-after-you-request-analysis) | After a forced worker exit, the running scan and the queued scan completed with one study each. |
| [Minimax search](docs/development.md#search-benchmark) | **5% fewer node visits** across 12 positions. All moves and scores matched the uncached search. |
| [Offline retrieval](docs/development.md#evaluate-coaching) | The expected note ranked first in **31/36 cases**, up from 25/36 with keywords alone. |

[GitHub Actions](.github/workflows/ci.yml) runs lint, type checks, server tests and Playwright flows in Chromium, Firefox and WebKit. It also exercises guest play with the server offline and rehearses [backup and recovery](docs/operations.md).

## Try it locally

With Node.js 24, run `npm ci` and `npm run setup` from the project root. Start each service in a separate terminal.

```sh
npm run dev --prefix server
npm run dev --prefix client
```

Open [localhost:5173](http://localhost:5173). Guest practice needs no database or AI key. See the [development guide](docs/development.md) for rated games, optional coaching and the prerequisites for `npm run verify`.
