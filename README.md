# ShatRanj

Play a timed game against a friend or practice against a browser-based chess engine. A completed online game includes a rating change, a downloadable PGN and move-by-move analysis.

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
| Workers | Keep minimax search off the browser UI thread and move API search and PGN parsing off the server event loop. |

The server serializes changes per room. It saves a snapshot before acknowledging a move. Independent active turns arriving in the same event-loop iteration can share one journaled majority write, capped at 64 rooms. An ambiguous or incomplete group result retries each room independently with the same snapshot. Final settlements stay in their own transactions. Clients receive the last move, position and revision, with the complete history sent on join or recovery. A game uses 1+0, 3+2 or 10+0. Clocks run during a disconnect. The earliest of flag fall and the 15-second grace deadline determines the outcome. Waiting rooms expire after 10 minutes. Finished rooms are available for rematches for 5 minutes. A rematch switches colors and gets a new round ID.

A terminal position enters `settling`. A transaction writes both players, the game and the finished snapshot together on a replica set. Startup retries pending results. Local standalone mode uses conditional, replay-safe updates but cannot provide multi-document atomicity. The service rejects account and rated requests while the database is unavailable. `/api/health` reports liveness separately from `/api/ready`.

## Optional coaching

Set `GEMINI_API_KEY` on the server for the Gemini compatibility endpoint. To use another compatible service, set `AI_BASE_URL` including its API prefix, `AI_MODEL`, and `AI_API_KEY` for remote services. `AI_EMBEDDING_MODEL` enables vector retrieval on a custom endpoint. HTTP is restricted to loopback. Keep credentials out of client variables.

The coach evaluates the selected move before requesting text. Without a question it matches known opening prefixes locally. An optional question of up to 240 characters uses hybrid lexical and vector retrieval when available. A separate embedding server can be configured with `AI_EMBEDDING_BASE_URL`, `AI_EMBEDDING_MODEL` and its own `AI_EMBEDDING_API_KEY`. The chat credential is never copied to that endpoint. The LangGraph path allows a model to request a static evaluation and relevant notes, with at most two chat completions. A provider outage returns a labelled local evaluation. Scores estimate material and placement. Numbered moves other than the chosen ply are filtered out of commentary. Check any strategic advice against the position. The four search depths and illustrative bot ratings have no official Elo calibration.

Enabling an external provider can send bot chat, board context, selected move evidence and strategy text to that service. Online player-to-player chat and video are separate. Sessions expire after seven days, and completed game records remain in history. The server keeps no archive of player chat or media. The default upstream request cap is 200 per UTC day per process, including embeddings. A restart resets it. Set a provider-side spending cap for public deployments.

## Verification

Install a MongoDB 8 `mongod` binary on PATH or set `MONGOD_BIN` to its absolute path. Tests launch disposable databases on loopback and clean up their own data directories. They use isolated test credentials, stubbed provider responses and synthetic media. Keep ports 4000 and 4173 available and use the default client API URL for browser tests.

```sh
npx playwright install chromium --only-shell
npm run verify
npm run benchmark
```

- `npm run verify` runs lint, frontend type checks, Node tests, a production build and Chromium scenarios. The [workflow](.github/workflows/ci.yml) also checks dependency advisories.
- `npm run benchmark` drives 25 pairs through 12 plies each, then repeats with a concurrent depth-four search. It checks receiver positions, persisted games, counters and index plans. The latency vector reports median, p95, p99 and maximum in milliseconds. Timings are local process measurements and depend on hardware and background load.
- [Game rules](server/game/match.js), [room lifecycle](server/game/rooms.js), [persistence](server/game/storage.js), [integration tests](server/test/integration.test.js) and [browser flows](tests/game.spec.cjs) cover the main design decisions.

### Evaluate coaching

Run `npm run evaluate` for the 24-case development set without a provider. The JSON includes ranking counts, latency, references, fallback mode and five API position checks. CI runs this offline check. Optional live evaluations make requests to the configured models and may incur charges. Supply settings in the shell that runs the root command.

```sh
npm run evaluate -- --live
npm run evaluate -- --live --holdout
```

The [separate evaluation set](server/evaluation/holdout.json) contains six legal opening lines and six natural-language questions. Each has one expected document. Read top-one accuracy alongside top-three coverage, token counts, provider failures and local responses. These metrics assess retrieval and integration. They cannot establish whether the generated reasoning is sound. Once used to tune retrieval, reserve a fresh set for measurement.

## Hosting boundaries

Deploy the client and server together. Include the repository's `shared/` directory with the API and the client build context. It contains the typed search engine and public opponent catalog. Use a single API process with one owner per room. Multiple API replicas require shared room ownership, session revocation, limits and signalling coordination. Configure `NODE_ENV=production`, `MONGO_URI` for a replica set, a stable secret and an exact HTTPS `CLIENT_URL` without a trailing slash. Build the frontend with `VITE_SERVER_URL` set to the public API origin. Keep the frontend and API on the same site for the session cookie. Support WebSocket upgrades and route client deep links to `index.html`.

Configure a trusted network boundary and address handling before using a proxy, since request limits use the client address seen by Express. Provide backups, monitoring and tested failover before public rated use. The video path uses STUN and can fail on restrictive networks without a TURN relay. A running game is owned by one process, so avoid overlapping deployments.
