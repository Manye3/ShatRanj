# ShatRanj

[Play chess](https://play-shatranj.onrender.com/) · [Try a puzzle](https://play-shatranj.onrender.com/training) · [Review a PGN](https://play-shatranj.onrender.com/review)

ShatRanj turns missed tactics from your online games into private puzzles. Solve one, compare your move with the line you played, then come back a few days later to see what you remember.

White won the [sample game](docs/training.md#reproduce-a-personal-lesson) but missed mate on move four. [Can you find it?](https://play-shatranj.onrender.com/training) You can play as a guest.

![Training board comparing White’s move with the missed checkmate](docs/training.png)

## How it works

- **Bot play.** A [TypeScript minimax engine](shared/engine.mts) runs in a Web Worker. It uses alpha-beta pruning and piece-square tables. At depth four, a transposition table lets different move orders share a search result. The [16 opponents](https://play-shatranj.onrender.com/play-ai) share four difficulty levels. Their displayed ratings are illustrative.
- **Online play.** The [Node.js server](server/game/rooms.js) owns the clocks and validates moves. It saves the position in MongoDB before acknowledging a move over Socket.IO. Reconnecting players get the saved position and move history. Both players can opt into a WebRTC call.
- **Training.** Stockfish checks finished games for missed chances. The [progress report](docs/progress.md) tracks two questions separately. Can you solve the puzzle again? Do you spot the same tactic in a new game?

The React app loads from a CDN, so guest practice works while the server wakes up. Sign-in and multiplayer can take a minute or more after an idle period.

## Try it locally

Use Node.js 24 and npm. From the repository root, run `npm ci` and `npm run setup`. Start the API and client in separate terminals.

```sh
npm run dev --prefix server
npm run dev --prefix client
```

Open [localhost:5173](http://localhost:5173). Guest practice needs no database or AI key. For rated games, follow the [MongoDB setup](docs/development.md#play-a-rated-game).

## Verification

Run `npm run benchmark:search` to compare cached and uncached moves, scores and timings on 12 positions. The table saved 3,948 of 78,828 node visits (5.0%) without changing a move or score.

In a [local load test](docs/development.md#multiplayer-latency), 100 connected clients exchanged 3,600 moves across three runs. The 95th percentile for delivery to the opponent was 69.4 ms. See the [test prerequisites](docs/development.md#verification) before running `npm run verify`.

[One-minute tour](docs/walkthrough.md) · [Development guide](docs/development.md) · [Deployment and recovery](docs/operations.md) · [Release notes](docs/release.md)
