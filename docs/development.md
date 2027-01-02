# Development guide

Start with [local setup](../README.md#try-it-locally). These instructions use the development client on port 5173 and the API on port 4000. The [public guest site](https://play-shatranj.onrender.com/) uses a separate static build that runs practice, PGN review and sample progress locally.

## Try the review board

Open [Game review](http://localhost:5173/review) to explore Légal’s mate. Step through the example with the arrow keys while a replay control has focus. Home and End jump to the first position and the finish. **Find the finish** recreates the position before mate and accepts any legal checkmate. Play by clicking, dragging or typing coordinates such as `c3d5`.

You can import a single PGN of up to 32 KB by file or paste. A worker parses the main line in the browser. The full application sends the coach a rebuilt main line with the starting position, omitting player metadata and comments. On the static site, analysis stays in the browser. Review links for rated games use `/review/<game-id>`. Guest practice games can be exported when complete. Keep the downloaded PGN to revisit a practice game.

## Train from your games

Choose **Training → Analyze my games** after a rated game. Stockfish scans up to three games per request for missed mates and clear improvements. Try a move, ask for a hint or reveal the solution. Review the moves on the board and return to the original game at the relevant ply. Each player's practice attempts are private. The [selection rules](training.md) explain search budgets, scoring, alternative mates, retries, model access and limits.

## Measure progress

Choose **Training → View progress** for private game trends, a suggested training focus and recall after seven days. Select a theme to compare games before and after your first recorded practice in the sample. The report counts choices missed and found, including games with no puzzle. New accounts start empty. Earlier games need another scan to add measurements without resetting attempts. See [metric definitions and caveats](progress.md).

![Illustrative game trends with mate in one selected](progress.png)

## Play a rated game

1. Start MongoDB 8 locally. Use a replica set for transactional results. Standalone MongoDB is supported for development.
2. Copy `server/.env.example` to `server/.env`. Set `MONGO_URI=mongodb://127.0.0.1:27017/shatranj` for a local server. Generate a private value with the command below and put it in `JWT_SECRET`. Restart the API.
3. Check [readiness](http://localhost:4000/api/ready). A response of 200 indicates rated play is available.
4. Create an account, choose a time control and copy the room link. Open it in a separate browser profile and sign in as a second user. The second player returns to the invitation after signing in.
5. Try a reload during the game. Finish the game and open **Profile** to inspect or export the result.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Usernames are case-sensitive. Online usernames, ratings, records and game history are public. Bot games run outside rated history. New passwords require at least 15 characters and at most 72 UTF-8 bytes. Earlier cookies without a stored session require signing in again.

## How strong are the bots?

The [16 opponents](https://play-shatranj.onrender.com/play-ai) have individual commentary and share four search levels. The [worker](../client/src/ai/engine.worker.ts) receives only the position and search depth. Beginner looks one half-move ahead and picks a random legal move 30% of the time. Club, Advanced and Expert look ahead two, three and four half-moves respectively. Bots at the same deterministic level choose the same move from the same position. The numbers on the cards are illustrative. They have no measured relationship to human Elo. Only online matches between accounts affect player ratings.

## How a game works

| Layer | Responsibility |
| --- | --- |
| React, TypeScript and Vite | Render the board and clocks, collect clicks, drag-and-drop or keyboard moves, and replay finished games. |
| Express and Socket.IO | Authenticate the session and derive player identity on the server. Enforce seat ownership, round ID, revision, turn, deadline and legality. |
| Chess.js | Validate moves and reconstruct positions. The server appends SAN during play and writes complete PGN headers and a result at the end. |
| MongoDB and Mongoose | Store account and session records, the latest room snapshot and completed games. Index both sides of player history and ranking order. |
| WebRTC | Send media between players. Both players open Video and consent before the call starts. Socket.IO carries signalling. |
| Workers | Keep minimax search off the browser UI thread and move API search and PGN parsing off the server event loop. A separate process runs Stockfish for postgame lessons. |

The server serializes changes per room. It saves a snapshot before acknowledging a move. Up to 16 independent turns share a majority-journaled write. A full batch starts immediately. Smaller groups flush on the next event-loop turn. Up to four batches run concurrently, so unrelated rooms can finish while a slower batch is still saving. An ambiguous or incomplete group result retries each room independently with the same snapshot. Final settlements stay in their own transactions. Clients receive the last move, position and revision, with the complete history sent on join or recovery. A game uses 1+0, 3+2 or 10+0. Clocks run during a disconnect. The earliest of flag fall and the 15-second grace deadline determines the outcome. Waiting rooms expire after 10 minutes. Finished rooms are available for rematches for 5 minutes. A rematch switches colors and gets a new round ID.

A terminal position enters `settling`. A transaction writes both players, the game and the finished snapshot together on a replica set. Startup retries pending results. Local standalone mode uses conditional, replay-safe updates but cannot provide multi-document atomicity. The service rejects account and rated requests while the database is unavailable. `/api/health` reports liveness separately from `/api/ready`.

## Optional coaching

These settings apply to the full web service. The static site uses the local chess engine and bundled notes.

Set `GEMINI_API_KEY` on the server for the Gemini compatibility endpoint. To use another compatible service, set `AI_BASE_URL` including its API prefix, `AI_MODEL`, and `AI_API_KEY` for remote services. `AI_EMBEDDING_MODEL` enables vector retrieval on a custom endpoint. HTTP is restricted to loopback. Keep credentials out of client variables.

The coach evaluates the selected move before requesting text. Without a question it matches known opening prefixes locally. An optional question of up to 240 characters uses hybrid lexical and vector retrieval when available. A separate embedding server can be configured with `AI_EMBEDDING_BASE_URL`, `AI_EMBEDDING_MODEL` and its own `AI_EMBEDDING_API_KEY`. The chat credential is never copied to that endpoint. The LangGraph path allows a model to request a static evaluation and relevant notes, with at most two chat completions. A provider outage returns a labelled local evaluation. Scores estimate material and placement. Numbered moves other than the chosen ply are filtered out of commentary. Check any strategic advice against the position.

Enabling an external provider can send bot chat, board context, selected move evidence and strategy text to that service. Online player-to-player chat and video are separate. Sessions expire after seven days, and completed game records remain in history. The server keeps no archive of player chat or media. The default upstream request cap is 200 per UTC day per process, including embeddings. A restart resets it. Set a provider-side spending cap for public deployments.

## Verification

From the repository root, install the [project dependencies](../README.md#try-it-locally). The engine benchmark only needs those dependencies.

### Rated game regression checks

With the local test database configured, run `node --test server/test/authority.test.js server/test/checkpoints.test.js server/test/integration.test.js server/test/rules.test.js`. The process tests start a separate Node owner on disposable data and intentionally exercise a crash and lease expiry. A 70-room test loses a database reply after a successful write, checks every opponent sees one move, then plays the next turn. These checks never need an Atlas connection. See [ownership and recovery](operations.md#ownership-and-recovery) for the release order and clock rules.

### Search benchmark

The browser searches the selected depth locally. The optional `POST /api/ai/move` endpoint shares a bounded worker with review requests. It runs the same minimax search at increasing depths and returns the last completed depth when the server is short on CPU. The response includes `move`, `fen`, the completed `depth` in plies and `limited` to indicate an early stop. Queueing counts toward the eight-second request deadline. The worker reserves the final second for returning its result. A full queue, exhausted deadline or worker failure can still return HTTP 503.

Run `npm run benchmark:search` for two rounds, or `npm run benchmark:search -- 4` for four. Each round pairs cached and uncached depth-four searches on the same [12 positions](../server/test/search-benchmark.js). The benchmark alternates their order and asserts identical moves and scores. It records visited nodes, cache hits, entries, CPU time and elapsed milliseconds. Run it on an idle machine. Compare paired timings across positions because one slow search can dominate a total.

Only the Expert level caches non-leaf positions. For example, `1. Nf3 Nf6 2. Nc3` and `1. Nc3 Nf6 2. Nf3` give Black the same position with one half-move left to search at depth four. Each search uses its own table with a 4,096-entry limit. Cutoffs supply upper or lower bounds. The engine keeps the half-move clock when a fifty-move draw is possible and skips caching when the caller supplies prior history.

### Application tests

Install a MongoDB 8 `mongod` binary on PATH or set `MONGOD_BIN` to its absolute path. Tests launch disposable databases on loopback and clean up their own data directories. They use isolated test credentials, stubbed provider responses and synthetic media. Install OpenSSL on PATH, leave ports 4173 and 4175 available and leave VITE_SERVER_URL unset for browser tests. The test server serves the production build over HTTPS with a disposable local certificate.

```sh
npx playwright install chromium firefox webkit --only-shell
npm run verify
npm run test:ingress
npm run build:static --prefix client
npx playwright test --config=tests/static.config.cjs --browser=all
npm run benchmark
```

- `npm run verify` runs lint, frontend type checks, Node tests, a production build and Chromium scenarios. The [workflow](../.github/workflows/ci.yml) also checks dependency advisories.
- `npm run test:ingress` repeats the browser suite in Firefox and WebKit through a loopback HTTPS proxy with real WebSocket upgrades. Use a built site. Chromium uses synthetic video. Firefox simulates denied media and WebKit simulates an unsupported browser. See [field testing](field-test.md) for usability and physical-device checks.
- The static suite uses port 4187. It exercises guest play, local analysis and the handoff to online play with the backend unavailable.
- `npm run recovery` runs the [recovery drill](operations.md) after a build. It also needs mongodump and mongorestore on PATH.
- [Game rules](../server/game/match.js), [room lifecycle](../server/game/rooms.js), [persistence](../server/game/storage.js), [integration tests](../server/test/integration.test.js) and [browser flows](../tests/game.spec.cjs) cover the main design decisions.

### Multiplayer latency

Run `npm run benchmark -- --clients=100 --training --samples` with the local MongoDB setup above. The [load test](../server/test/benchmark.js) starts a disposable replica set and authenticates one Socket.IO client per player over WebSocket. The default is 50 players. Use an even number for `--clients`.

Each pair plays 12 half-moves and repeats with colors reversed. During the rematch the server also starts an Expert search and, with `--training`, a Stockfish scan. The timer starts at the sender just before `makeMove` and stops when the opponent receives a matching room, round, ply and revision. The test checks both live positions against chess.js. Outside the timed interval it replays every saved PGN and checks the moves, final position, players, result and draw agreement against the corresponding round. Sign-in, rendering and internet transit are outside the measurement.

Add `--paced` to stagger the room starts, vary the delay between moves from 75 to 225 ms and cycle through four openings. Each room then plays independently. Keep those samples separate from the synchronized results below.

`databaseWrites` measures elapsed time for room driver calls including batching at the driver and storage layers. `cpuMs` covers the Node process running both clients and server. It excludes the separate MongoDB and Stockfish processes. `movesPerSecond` includes the scripted 150 ms pauses, so it describes this workload rather than maximum throughput. Compare paired runs on the same host and inspect mixed and base results separately.

| Workload with 100 clients in 50 rooms | Deliveries | Median | p95 | p99 | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: |
| Play only | 3,600 | 98.30 ms | 144.60 ms | 163.03 ms | 180.39 ms |
| Play, Expert bot and Stockfish | 3,600 | 90.09 ms | 144.70 ms | 183.56 ms | 199.31 ms |
| Both rounds | 7,200 | 93.51 ms | 144.70 ms | 170.96 ms | 199.31 ms |

Six runs per version on a Windows laptop with an Intel Core i5-1335U, Node 24 and MongoDB 8. The previous 64-room writer measured 172.83 ms p95 and 196.61 ms p99 in the same series. A synchronized wave of 50 moves now uses four writes. Each room still waits for its own write before the server publishes the move.

The JSON field `ms` lists the four timing columns in order. Combine the `samplesMs` arrays for each workload, sort numerically and use nearest rank. The clients repeat one opening in synchronized waves. Host load affects the result. Internet transit, rendering and sustained production traffic require separate measurement.

### Sustained load and recovery

Build the client first. Both drills use disposable MongoDB replica sets and synthetic players on loopback. Run them separately from timed benchmarks.

| Command | What to check |
| --- | --- |
| `npm run test:soak` | Keep 100 authenticated WebSocket clients playing for an hour. Finish the rounds in progress, then replay every saved game and reconcile both player totals and the accepted analysis jobs. |
| `npm run test:soak -- --clients 10 --seconds 60 --move-ms 1000` | Check the setup quickly. This run cannot establish long-term stability. |
| `npm run test:resilience` | Run the reconnect, interrupted move, database outage, settlement rollback and delayed training drills. Allow several minutes for the real lease and queue deadlines. |

The [hour test](../server/test/soak.js) varies openings and clocks, alternates seats and mixes chat, draw offers, reconnects, logins, Expert searches and Stockfish analysis. It uses roughly three seconds per move. See the final `verified` record for pooled p50, p95, p99 and maximum times in milliseconds. Reconnect time includes the deliberate offline pause. The ten-second samples measure the application process separately from the players, MongoDB and Stockfish. Compare the heap lows and resident memory across multiple windows. Keep the raw log and the revision with each result.

On 2 January 2027, local build `3210b56d4dd4a6d3` ran for an hour plus 38 seconds to finish open rounds. All 4,966 games replayed correctly, 497 reconnects restored their seats and 112 analysis jobs produced 333 studies. Delivery across 59,592 moves took 21.02 ms at p95 and 30.78 ms at p99, with a maximum of 299.30 ms. These paced clients put less pressure on the write queue than the synchronized test above. Neither workload measures public network latency.

The [recovery drills](../server/test/resilience.js) add 20–60 ms of delay per forwarded TCP chunk in each direction. Three waves disconnect one seat in every room, then wait 250 ms before reconnecting. The database tests close actual loopback connections. They also force one transaction to abort before saving history and pause job claims for two minutes. Expect the two rejected actions in the server log. The tests check the subsequent recovery and [monitor events](operations.md#local-alerts).

### Evaluate coaching

Run `npm run evaluate:coach` to check board facts and unwanted model outputs. The optional `npm run evaluate:coach -- --live` exercises the model selection path on eight public positions.

Run `npm run evaluate` for the 24 development cases and `npm run evaluate -- --holdout` for the 12 held-out cases. Both run offline by default. The [evaluation](../server/evaluation/run.js) compares keyword ranking with the coach's retrieval method and checks that the local API returns the same first reference for every case.

Across 60 chess notes, the expected reference ranked first on 21 of 24 development cases and 10 of 12 held-out cases. Keyword search alone scored 18 of 24 and 7 of 12 respectively. The improvement came from matching opening moves in order. Natural-language questions use the same keyword ranking in both offline paths. Retrieval time, full API time and language model response time are separate measurements.

Live evaluations require a provider and may incur charges. Supply settings in the shell that runs the root command.

```sh
npm run evaluate -- --live
npm run evaluate -- --live --holdout
```

The [separate evaluation set](../server/evaluation/holdout.json) contains six legal opening lines and six natural-language questions. Each has one expected document. Read top-one accuracy alongside top-three coverage, token counts, provider failures and local responses. These metrics assess retrieval and integration. They cannot establish whether the generated reasoning is sound. Once used to tune retrieval, reserve a fresh set for measurement.

## Deployment

The full service uses Express, Socket.IO and a MongoDB replica set. One process owns active rooms and the analysis queue. Multiple instances need coordinated room ownership, session revocation, rate limiting and signalling. Calls use STUN by default. For restrictive networks, configure the [TURN relay](operations.md#optional-media-relay).

See the [operations guide](operations.md) for the static build, Render ingress, package validation, monitoring and rollback.
