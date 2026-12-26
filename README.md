# ShatRanj

**React · TypeScript · Node.js · Express · Socket.IO · MongoDB · WebRTC · Stockfish**

Play a timed game against a friend or practice against 16 bots. ShatRanj turns missed chances in completed online games into private puzzles, schedules a second attempt and tracks whether you spot similar opportunities in later matches.

[Play ShatRanj](https://play-shatranj.onrender.com/) · [One-minute walkthrough](docs/walkthrough.md) · [Minimax engine](shared/engine.mts) · [Match lifecycle](server/game/rooms.js) · [Training pipeline](docs/training.md) · [Browser tests](tests/game.spec.cjs)

![Training board comparing a missed mate with the move played](docs/training.png)

**Try it without an account.** Solve the [training puzzle](https://play-shatranj.onrender.com/training), compare the two lines, then open [game review](https://play-shatranj.onrender.com/review). [Sample progress](https://play-shatranj.onrender.com/progress) uses fictional games. For a private lesson from your own online match, follow the [two-player walkthrough](docs/training.md).

Practice, puzzles and PGN review run in your browser. The match server starts in the background. Sign-in and multiplayer can take a little longer after 15 minutes of inactivity.

[Local setup](#try-it-locally) · [How a game works](#how-a-game-works) · [Verification](#verification) · [Deploy and recover](docs/operations.md) · [Release notes](docs/release.md)

## Engineering highlights

| Area | How it works |
| --- | --- |
| Custom chess engine | A shared TypeScript minimax search uses alpha-beta pruning, capture and check ordering, piece-square tables and four depths. Browser and Node.js workers keep search off the main thread. |
| Multiplayer | React and Socket.IO clients recover from interruptions using a server-owned clock, move history and revision number. WebRTC calls require both players to opt in. |
| Match integrity | Express checks sessions and MongoDB transactions commit both Elo changes with the final result. Move checkpoints are persisted before acknowledgement. |
| Personal practice | Stockfish checks missed opportunities after the game. The dashboard separates delayed recall from choices in future games. |
| Coaching | Local board facts work without an API key. Optional retrieval-augmented generation and LangGraph tools add commentary to the selected move. |
| Verification | Playwright covers Chromium, Firefox and WebKit. The [load test](server/test/benchmark.js) checks board agreement between 50 local clients while the engine and training worker run. |

### How strong are the bots?

The [16 opponents](https://play-shatranj.onrender.com/play-ai) have individual commentary and share four search levels. The [worker](client/src/ai/engine.worker.ts) receives only the position and search depth. Beginner looks one half-move ahead and picks a random legal move 30% of the time. Club, Advanced and Expert look ahead two, three and four half-moves respectively. Bots at the same deterministic level choose the same move from the same position. The numbers on the cards are illustrative. They have no measured relationship to human Elo. Only online matches between accounts affect player ratings.

## Try it locally

Use Node.js 24 and npm. Run these commands from the repository root.

```sh
npm ci
npm run setup
```

Start the API and client in separate terminals.

```sh
npm run dev --prefix server
npm run dev --prefix client
```

Open [localhost:5173](http://localhost:5173) and choose **Play vs AI**. With no environment file, bot moves run locally and the API supplies the opponent list, scripted commentary and static position analysis. No provider key is required.

### Try the review board

Open [Game review](http://localhost:5173/review) to explore Légal’s mate. Step through the example with the arrow keys while a replay control has focus. Home and End jump to the first position and the finish. **Find the finish** recreates the position before mate and accepts any legal checkmate. Play by clicking, dragging or typing coordinates such as `c3d5`.

You can import a single PGN of up to 32 KB by file or paste. A worker parses the main line in the browser. The coach receives a rebuilt main line with the starting position and no player metadata or original comments. Review links for rated games use `/review/<game-id>`. Guest practice games can be exported when complete. Keep the downloaded PGN to revisit a practice game.

### Train from your games

Choose **Training → Analyze my games** after a rated game. Stockfish scans up to three games per request for missed mates and clear improvements. Try a move, ask for a hint or reveal the solution. Review the moves on the board and return to the original game at the relevant ply. Each player's practice attempts are private. The [selection rules](docs/training.md) explain search budgets, scoring, alternative mates, retries, model access and limits.

### Measure progress

Choose **Training → View progress** for private game trends, a suggested training focus and recall after seven days. Select a theme to compare games before and after your first recorded practice in the sample. The report counts choices missed and found, including games with no puzzle. New accounts start empty. Earlier games need another scan to add measurements without resetting attempts. See [metric definitions and caveats](docs/progress.md).

![Illustrative game trends with mate in one selected](docs/progress.png)

### Play a rated game

1. Start MongoDB 8 locally. Use a replica set for transactional results. Standalone MongoDB is supported for development.
2. Copy `server/.env.example` to `server/.env`. Set `MONGO_URI=mongodb://127.0.0.1:27017/shatranj` for a local server. Generate a private value with the command below and put it in `JWT_SECRET`. Restart the API.
3. Check [readiness](http://localhost:4000/api/ready). A response of 200 indicates rated play is available.
4. Create an account, choose a time control and copy the room link. Open it in a separate browser profile and sign in as a second user. The second player returns to the invitation after signing in.
5. Try a reload during the game. Finish the game and open **Profile** to inspect or export the result.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Usernames are case-sensitive. Online usernames, ratings, records and game history are public. Bot games run outside rated history. New passwords require at least 15 characters and at most 72 UTF-8 bytes. Earlier cookies without a stored session require signing in again.

## How a game works

| Layer | Responsibility |
| --- | --- |
| React, TypeScript and Vite | Render the board and clocks, collect clicks, drag-and-drop or keyboard moves, and replay finished games. |
| Express and Socket.IO | Authenticate the session and derive player identity on the server. Enforce seat ownership, round ID, revision, turn, deadline and legality. |
| Chess.js | Validate moves and reconstruct positions. The server appends SAN during play and writes complete PGN headers and a result at the end. |
| MongoDB and Mongoose | Store account and session records, the latest room snapshot and completed games. Index both sides of player history and ranking order. |
| WebRTC | Send media between players. Both players open Video and consent before the call starts. Socket.IO carries signalling. |
| Workers | Keep minimax search off the browser UI thread and move API search and PGN parsing off the server event loop. A separate process runs Stockfish for postgame lessons. |

The server serializes changes per room. It saves a snapshot before acknowledging a move. Independent active turns arriving in the same event-loop iteration can share one journaled majority write, capped at 64 rooms. An ambiguous or incomplete group result retries each room independently with the same snapshot. Final settlements stay in their own transactions. Clients receive the last move, position and revision, with the complete history sent on join or recovery. A game uses 1+0, 3+2 or 10+0. Clocks run during a disconnect. The earliest of flag fall and the 15-second grace deadline determines the outcome. Waiting rooms expire after 10 minutes. Finished rooms are available for rematches for 5 minutes. A rematch switches colors and gets a new round ID.

A terminal position enters `settling`. A transaction writes both players, the game and the finished snapshot together on a replica set. Startup retries pending results. Local standalone mode uses conditional, replay-safe updates but cannot provide multi-document atomicity. The service rejects account and rated requests while the database is unavailable. `/api/health` reports liveness separately from `/api/ready`.

## Optional coaching

Set `GEMINI_API_KEY` on the server for the Gemini compatibility endpoint. To use another compatible service, set `AI_BASE_URL` including its API prefix, `AI_MODEL`, and `AI_API_KEY` for remote services. `AI_EMBEDDING_MODEL` enables vector retrieval on a custom endpoint. HTTP is restricted to loopback. Keep credentials out of client variables.

The coach evaluates the selected move before requesting text. Without a question it matches known opening prefixes locally. An optional question of up to 240 characters uses hybrid lexical and vector retrieval when available. A separate embedding server can be configured with `AI_EMBEDDING_BASE_URL`, `AI_EMBEDDING_MODEL` and its own `AI_EMBEDDING_API_KEY`. The chat credential is never copied to that endpoint. The LangGraph path allows a model to request a static evaluation and relevant notes, with at most two chat completions. A provider outage returns a labelled local evaluation. Scores estimate material and placement. Numbered moves other than the chosen ply are filtered out of commentary. Check any strategic advice against the position.

Enabling an external provider can send bot chat, board context, selected move evidence and strategy text to that service. Online player-to-player chat and video are separate. Sessions expire after seven days, and completed game records remain in history. The server keeps no archive of player chat or media. The default upstream request cap is 200 per UTC day per process, including embeddings. A restart resets it. Set a provider-side spending cap for public deployments.

## Verification

Install a MongoDB 8 `mongod` binary on PATH or set `MONGOD_BIN` to its absolute path. Tests launch disposable databases on loopback and clean up their own data directories. They use isolated test credentials, stubbed provider responses and synthetic media. Install OpenSSL on PATH, leave ports 4173 and 4175 available and leave VITE_SERVER_URL unset for browser tests. The test server serves the production build over HTTPS with a disposable local certificate.

```sh
npx playwright install chromium firefox webkit --only-shell
npm run verify
npm run test:ingress
npm run benchmark
```

- `npm run verify` runs lint, frontend type checks, Node tests, a production build and Chromium scenarios. The [workflow](.github/workflows/ci.yml) also checks dependency advisories.
- `npm run test:ingress` repeats the browser suite in Firefox and WebKit through a loopback HTTPS proxy with real WebSocket upgrades. Use a built site. Chromium uses synthetic video. Firefox simulates denied media and WebKit simulates an unsupported browser. See [field testing](docs/field-test.md) for usability and physical-device checks.
- `npm run recovery` runs the [recovery drill](docs/operations.md) after a build. It also needs mongodump and mongorestore on PATH.
- `npm run benchmark` drives 25 pairs through 12 plies each, then repeats with a concurrent depth-four search. It checks receiver positions, persisted games, counters and index plans. Add `-- --training` to scan a finished game during the rematch. The latency vector reports median, p95, p99 and maximum in milliseconds. Timings are local process measurements and depend on hardware and background load.
- [Game rules](server/game/match.js), [room lifecycle](server/game/rooms.js), [persistence](server/game/storage.js), [integration tests](server/test/integration.test.js) and [browser flows](tests/game.spec.cjs) cover the main design decisions.

### Evaluate coaching

Run `npm run evaluate:coach` to check board facts and unwanted model outputs. The optional `npm run evaluate:coach -- --live` exercises the model selection path on eight public positions.

Run `npm run evaluate` for the 24-case development set without a provider. The JSON includes ranking counts, latency, references, fallback mode and five API position checks. CI runs this offline check. Optional live evaluations make requests to the configured models and may incur charges. Supply settings in the shell that runs the root command.

```sh
npm run evaluate -- --live
npm run evaluate -- --live --holdout
```

The [separate evaluation set](server/evaluation/holdout.json) contains six legal opening lines and six natural-language questions. Each has one expected document. Read top-one accuracy alongside top-three coverage, token counts, provider failures and local responses. These metrics assess retrieval and integration. They cannot establish whether the generated reasoning is sound. Once used to tune retrieval, reserve a fresh set for measurement.

## Hosting boundaries

Build with `npm run build` and serve one instance with `npm start`, `SERVE_CLIENT=true`, production configuration, HTTPS and a MongoDB replica set. Leave `VITE_SERVER_URL` unset for same-origin deployment. Use `npm run package:release` to prepare a versioned runtime directory. Production requires direct TLS files or an explicitly trusted ingress IP. The [operator guide](docs/operations.md) covers health, authenticated metrics, certificate handling, backup, restore and rollback. Browser-only practice works with no database. Guest coaching and the opponent list still use the API.

One process owns the live rooms and analysis queue. Multiple replicas require coordinated room ownership, revocation, limits and signalling. Calls use STUN by default. For restrictive networks, configure the [optional TURN relay](docs/operations.md#optional-media-relay) with short-lived credentials.
