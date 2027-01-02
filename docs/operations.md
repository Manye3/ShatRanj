# Operating ShatRanj

## Release one instance

One Node.js process owns the live rooms. Use Node 24, OpenSSL for local tests and a MongoDB 8 replica set. Keep the repository layout so both packages can load `shared/`. The service can serve the compiled site, REST endpoints and Socket.IO from the same HTTPS origin.

1. In a fresh release directory run `npm ci`, `npm run setup` and `npm run build`. Leave `VITE_SERVER_URL` empty. Use `npm run verify` in CI before release. Build once and keep that release directory immutable.
2. Supply configuration to the **server process** with a secret manager or a restricted environment file outside the release. The root start command reads the process environment and a root `.env` if present. The development command inside `server/` looks there instead. Never use `VITE_` for secrets.
3. Set `NODE_ENV=production`, `SERVE_CLIENT=true`, `CLIENT_URL=https://your-host` with the exact public port if nonstandard, `PORT`, `HOST`, a stable random `JWT_SECRET` and an authenticated replica-set `MONGO_URI` with a dedicated database. Grant the application the permissions it needs for application data, transactions and indexes. Keep the database off the public network.
4. For direct TLS supply both `TLS_CERT_FILE` (full certificate chain) and `TLS_KEY_FILE`. Use paths outside the release and restrict key access. Renew before expiry and restart to load the new files. For TLS at one ingress, leave both paths unset. Set `TRUSTED_PROXY_IP` to the exact IP of the forwarding hop. Bind the backend to a private interface, block direct external access and have the ingress overwrite `X-Forwarded-Proto` with `https` and replace `X-Forwarded-For` with the real client IP. Forward WebSocket upgrades and Socket.IO polling. HTTP probes for liveness and readiness may use the private backend. Other routes and socket handshakes require the configured hop and protocol. This setting is designed for one fixed hop. Managed platforms with changing addresses need separate ingress work.
5. Set a separate random `METRICS_TOKEN` of at least 32 characters. Configure process supervision to run `npm start` from the project root. Forward termination signals to Node. Do not run two owners or enable clustered workers. Size memory for the Node process, the search worker and one Stockfish child. For a small host, measure this with representative games before increasing concurrency.

### Training worker

One Node process schedules work while rated play is ready. Every accepted scan owns one of eight slots and contains up to three game references. MongoDB partial unique indexes reserve each active player and slot. A separate unique index covers player, analysis version and game. Index creation must succeed at startup. Existing studies require no migration. Players with requests lost by an older release can choose **Analyze my games** again.

The worker claims an item with a random token and a 15-second lease, renewed every five seconds. An expired token cannot complete work. An interrupted job becomes eligible again after expiry. Graceful shutdown returns the current item to the queue without spending an attempt. The replica set commits a study and its completion together. Local standalone development can reconcile a previously saved study on the next claim. Keep the entire database, including `scans` and `studies`, together when backing up or restoring.

Use the private metrics endpoint to compare waiting, running and retrying counts. Check `oldestWaitMs`, `lastWaitMs`, `lastGameMs`, `paused`, `workerErrors`, `recovered`, `retries` and `failures`. Wait is measured from the last turn and includes backoff. Three consecutive transient failures pause claims for five seconds. Investigate database access, memory and child process startup if errors keep rising. Invalid games have a separate failure reason and skip automatic retry. Preserve job documents to prevent automatic reselection.

For a class sharing one network, stagger login after sign-up. Both use one IP bucket with a burst of 24 and a refill of 16 per minute. The API-wide IP limit also applies. Respect the returned retry delay.

### Ownership and recovery

Only one process may accept rated play for a database. On startup it claims the `rated` record in `room_owners` using MongoDB time. It increments the generation, stamps existing rooms with that generation and restores them before becoming ready. Older records without a generation are adopted on the first start. Keep the ownership collection in backups. Never reset the generation or edit an active lease.

The owner renews its 12-second lease every three seconds. A failed renewal or elapsed local deadline suspends rated availability. A process whose generation has changed cannot renew. Production startup retries for one lease interval to cover a crash. A healthy incumbent causes the replacement to fail startup. Investigate the incumbent before retrying.

**Release procedure.** Stop admitting new games, wait for active and settling rooms to drain, back up the database, then stop the old process before starting the replacement. This applies to rollback as well. A legacy binary can bypass the generation checks. A host that starts a replacement before terminating the incumbent requires a planned stop and start or an explicit handoff. Check the build fingerprint and rated readiness after the switch. This setup does not provide automatic zero-downtime rolling releases.

**During a game.** Each checkpoint must match the owner generation, prior round, phase and revision. The active-move writer sends up to four batches of 16 independent rooms concurrently. Each batch still requires a journaled majority acknowledgement. Watch database connection usage and write latency during bursts. Transactional settlement keeps its own write path. A missing reply triggers a majority read. Only an exact match confirms the transition. Otherwise that room retries the guarded change before accepting later actions. If the database stays unavailable, preserve the records and restore connectivity. Investigate repeated failures using the private room counters, including `checkpointFailures`, `recovered` and `settlementFailures`. A settling game persists until the transaction has updated both players and the game history. Standalone MongoDB is for local development and cannot provide atomic multi-document writes.

**Clocks.** The server orders a valid move or reconnect at entry to its room queue. Client timestamps are ignored. A deadline is exclusive. The earlier of flag and disconnect expiry wins, with flag first on a tie. Simultaneous abandonment is a draw. Restart keeps existing deadlines and assigns one shared 15-second window to previously connected seats. The game clock continues across downtime. This platform automatically ends games on chess.js draw detection, including threefold repetition and the fifty-move rule. Timeout awards a draw against a bare king or a position classified as insufficient material by chess.js. It does not search all possible mating sequences in blocked positions.

**Scaling decision.** The local 100-client exercise is a test workload, not a production capacity limit. Measure write latency, event-loop delay and memory under sustained traffic before adding servers. To split ownership, first coordinate player reservations across rooms, route both seats to the correct owner, then fence each partition and test takeover during a delayed write. A broadcast adapter alone cannot protect a room checkpoint.

### Render web service

Run one Node.js web service on the repository root. Set Node 24, `NODE_ENV=production`, `SERVE_CLIENT=true`, a dedicated `MONGO_URI`, `JWT_SECRET` and a separate `METRICS_TOKEN`. Use the platform port. With Render's web runtime and HTTPS origin, the application accepts the immediate forwarding hop only, checks the Host and requires the forwarded HTTPS protocol. Leave `CLIENT_URL` unset for the default onrender.com domain. Leave `TRUSTED_PROXY_IP` and both TLS paths unset on Render. Use the exact public origin if switching to a custom domain.

Build with `npm ci --include=dev --prefix server && npm ci --include=dev --prefix client && npm run build && npm run package:release`. Start with `node server/server.js` and configure `/api/ready` as the health check. Keep Atlas access limited to the service's current outbound ranges and give its database user read/write privileges only on the application database. Check the running fingerprint against the build log. Free instances can sleep after inactivity. Drain active games and disable new matches before a manual rollout because rolling replacement can temporarily overlap room owners.

### Static guest site

Share [play-shatranj.onrender.com](https://play-shatranj.onrender.com/). This Render Static Site serves a separate build of the same React app. Guest games, explanations, sample analytics and PGN imports run locally. Sign-in, private training, multiplayer, public profiles and saved game links open on the web service. Its session cookie and WebSocket stay first-party. Visitors who already have a session there can choose **Play Online** to resume.

1. Use the repository root, Node 24 and `npm ci --include=dev --prefix client && npm run build:static --prefix client`. Publish `client/out`. The static build needs no secrets. Keep the web service's `client/dist` separate.
2. Rewrite only `/online-ready` to the web service's public `/api/ready` URL. Set `Cache-Control: no-store` for that path. No authentication, user data, API writes or WebSockets go through this rewrite. Allow the CDN to cache versioned assets.
3. Rewrite `/play-ai`, `/training`, `/review`, `/progress`, `/login`, `/lobby`, `/game/:id`, `/profile/:user` and `/review/:id` to `/index.html`. Missing chunks must return 404. Apply the same frame, script and worker restrictions as the web service. Only same-origin connections are needed on the static site.
4. Run `npx playwright test --config=tests/static.config.cjs --browser=all` after building. Set `STATIC_SITE_URL` to test the deployed CDN. The tests simulate a sleeping backend and verify that leaving the connection screen cancels navigation. Run `node tests/availability.cjs` separately to check a real handoff.
5. Deploy the web service and static site manually when their respective builds change. If the web origin changes, update the readiness rewrite, `client/src/lib/online.ts`, browser tests and availability check together. Keep the previous build available for rollback.

### Prepare a release directory

In the source checkout, build and test with a clean environment. Leave `VITE_SERVER_URL` unset. Run `npm run package:release` to create `dist/releases/<revision>/` from the compiled site, server and shared runtime files. Only declared runtime paths are packaged. Keep the printed revision outside the package. It identifies content and is not a digital signature. Verify archive checksums through a trusted channel.

In that directory, use Node 24 and install the locked dependencies on the target OS. Set the environment above and `EXPECTED_REVISION` to the identifier printed at packaging. Supply `METRICS_TOKEN` for preflight and monitoring. The packaged runtime is launched directly from the release directory.

```sh
npm ci --omit=dev --prefix server
node server/ops/preflight.js
node server/server.js
```

The preflight checks configuration, the asset entry point, build identity, Stockfish installation and the database handshake without starting the room manager. Direct TLS checks cover certificate dates, hostname and key compatibility. Check chain trust externally. The database still needs working permissions for indexes and transactions. Validate with the synthetic two-player flow before enabling traffic. If bootstrap fails, inspect the failing check without logging the environment or the URI.

After startup, run `node server/ops/probe.js` from a trusted monitor with only `CLIENT_URL`, `EXPECTED_REVISION` and `METRICS_TOKEN`. The probe requires valid HTTPS and refuses redirects. A failed check produces a nonzero exit. Connect this exit code to the monitoring service. Track the emitted failure counts between runs. The probe omits user identifiers and credentials. It cannot verify a complete match.

### Check before admitting players

- Request `/api/health` for liveness, uptime, content revision and rated availability. Check `/api/ready` for a 200 response. It returns 503 if the rated service is disconnected or draining. Readiness checks connection state. Exercise an actual match to verify the transaction path.
- Match the 16-character build identifier on the home page with the API, server startup and metrics. It hashes application server files, the backend dependency lock, shared code and built client files. It is independent of Git history. Record the release directory, Git revision if committed, package versions, time, fingerprint and backup identifier.
- Check `/training` and a direct `/review` load. Missing asset and API paths must give 404. Confirm an invite in separate browser profiles, a WSS connection, an acknowledged move, reconnect, resignation and saved history. Check microphone and camera permissions separately from synthetic CI media.
- Scrape `GET /api/metrics` from a private monitor using an Authorization header with the Bearer scheme. Omit this credential from logs. Without a configured token no metrics route is registered. Inspect the room phases, reconnect count, outstanding writes, checkpoint and settlement failures, coaching use, training queue, failures, open sockets, process RSS and HTTP 5xx counts. Counters reset on restart. RSS excludes child processes.
- Alert on repeated failures of readiness, any increasing persistence failure count, stuck settlements, training failures or sustained queue growth. Record certificate expiry and backup age separately. Confirm the receiving account's GitHub Actions notification settings. Test notification delivery separately.

### Public availability check

[Live availability](https://github.com/Manye3/ShatRanj/actions/workflows/availability.yml) runs at 03:17 and 15:17 UTC and supports manual runs. It uses no application credentials. It tolerates a cold start, checks rated readiness, reads one leaderboard page without logging player details, opens the home page in Chromium, solves a guest puzzle and loads the review page. Reproduce it from the source checkout with `node tests/availability.cjs` after installing the root dependencies and Chromium. Update the origin in that file if the demo moves.

A failing run appears in Actions. Check the startup, database and browser steps before considering a restart. A green run describes a point in time. Schedules can be delayed, and GitHub disables scheduled workflows in public repositories after 60 days without repository activity. A service with an uptime objective needs independent monitoring and an always-on instance.

When a tab has gone 14 minutes without API traffic, the client checks for a responsive server before the next page load, request or new game connection. It shares the check across callers and retries only the health read during startup. There is no background keep-alive or automatic replay of writes.

## Recovery and rollback

From the source root, run `npm run recovery` after building. To test the packaged directory, install its server dependencies as shown above, then run `npm run recovery:release` from the source root. Optionally set `PREVIOUS_RELEASE` to a trusted, separately installed prior release directory for an application rollback and re-upgrade. This executes that release against the disposable database. Never pass a directory from an untrusted source. It needs `mongod`, `mongodump`, `mongorestore` and OpenSSL. Set `MONGOD_BIN` for a nonstandard database server path. It generates a private temporary certificate, starts a disposable replica set, boots a production server process, registers two synthetic players, finishes a match over WSS, analyzes it, solves a puzzle, restarts, backs up, restores and switches back. It never accepts a target database URL.

For a real release, prefer managed encrypted snapshots and point-in-time recovery. Set a recovery point target and retention period with the operator. For a small scheduled maintenance window the offline alternative is as follows.

1. Stop new traffic. Allow rated games and settlement retries to finish. Check for zero active and settling rooms. Shut down the sole writer gracefully. Clocks and disconnect deadlines continue across downtime. A backup of a live match could settle it on restart.
2. Use the MongoDB tools on a trusted host with restricted configuration files for credentials. Back up the dedicated application database with the writer stopped. Exclude `sessions` to force a fresh sign-in after restore. Hold the archive in encrypted storage with limited retention. It contains password hashes, games and private training history. Verify an independent copy and its checksum.
3. Restore into a **new, empty database** of a compatible version. Never restore over a live target. The example assumes the source database is named `shatranj` and the destination connection is scoped to the target cluster. Replace both config paths and the archive path. The archive path must be unused.

```sh
mongodump --config=/secure/backup.yml --db=shatranj --excludeCollection=sessions --gzip --archive=/secure/release.archive
mongorestore --config=/secure/restore.yml --gzip --archive=/secure/release.archive --nsInclude='shatranj.*' --nsFrom='shatranj.*' --nsTo='shatranj_recovered.*' --stopOnError
```

4. Point the candidate release at the restored database with traffic disabled. Check indexes, readiness, expected record counts, a synthetic login, ratings, history, PGN and scheduled practice. Verify that a cookie issued before the restore fails. Record elapsed time and any missing writes. Cut traffic over only after validation.
5. For an application rollback, stop the candidate before starting the previous immutable release. Reuse the current database only after checking schema compatibility. For a failed restore rehearsal before user traffic resumes, switch the connection back to the untouched original. If new writes were accepted, keep both copies and reconcile them before switching. Repeat the health and game checks.

See the MongoDB reference for [dump options](https://www.mongodb.com/docs/database-tools/mongodump/) and [namespace mapping](https://www.mongodb.com/docs/database-tools/mongorestore/).

### Local alerts

Use `npm run monitor` from a trusted checkout with the same environment as the one-shot probe. The [monitor](../ops/watch.cjs) polls the HTTPS service every 30 seconds after each check and writes JSON lines to standard output. It runs separately from the app. Run it only against an instance you intend to monitor continuously. Polling can prevent a free service from sleeping.

- `poll` records each check. An unavailable, malformed or mismatched response raises `probe`. Missing data cannot clear other alerts.
- The first valid sample sets the baseline. Increases in checkpoint, settlement or analysis failure counts raise alerts. Two consecutive samples with pending settlements also raise an alert. A queue wait of at least two minutes raises `training-wait`.
- Each condition emits one `alert` on entry and a `clear` when it stops. A counter alert clears when the count stops rising. Verify the affected operation separately. Pending settlements are aggregate counts and may refer to different games.

Restarting the monitor resets its baseline. Forward events to your own alert receiver and check for missing polls there. The local tests check event generation and recovery only. No notification service is configured by these commands.

## Optional media relay

Calls use Google's STUN service by default. A direct peer connection can disclose network addresses to the other player. A relay may carry encrypted media and see connection metadata. Explain this and the chosen providers to users before enabling public calls.

To support networks that block direct connections, configure a separately operated [coturn REST service](https://github.com/coturn/coturn/blob/master/README.turnserver). Enable shared-secret authentication, match the server and relay clocks, and set both variables in the server's private environment.

- `TURN_URLS` accepts one to four comma-separated TURN URIs. For example, `turn:relay.example.org:3478?transport=udp,turns:relay.example.org:5349?transport=tcp`. Use real hosts with a trusted certificate for TLS.
- `TURN_SECRET` is a dedicated random secret of at least 32 characters shared only with the relay. Omit both variables for direct connections. Never set these as Vite variables.

The app issues a 30-minute credential to a seated player during a video invitation. Each seat can request one credential per invitation. The browser requests it after local media permission. The server also limits requests per player. The credential remains valid until expiry even if a call ends. Apply quotas and bandwidth limits at the relay, prevent access to internal destinations and monitor usage. Do not store credentials, SDP, ICE messages or device addresses in logs.

Use two consenting test devices on different networks. Verify a direct call, a denied call and a call with direct transport blocked. Confirm a relay candidate pair in the browser's WebRTC diagnostics. Verify two-way media, end the call and check camera shutdown. Keep a failed relay test visible as a deployment limitation. The automated suite checks issuance and synthetic local calls without contacting a relay.

## Release decision

1. Compare the built fingerprint with `EXPECTED_REVISION`. Use one server process, a fresh production dependency install and a disposable replica set for the rehearsal. Run `npm run test:ingress` in the source checkout after building. The loopback fixture exercises forwarding, polling and WebSocket upgrades. It does not certify an external proxy.
2. Before serving users, run preflight and the probe on the intended HTTPS origin. Check DNS, certificate chain, WebSocket upgrades, alert delivery, access restrictions and restore access. Check a missing asset returns 404. Keep prior hashed chunks available at the edge during an upgrade where possible. An old open tab may need to reload.
3. Run the [field test](field-test.md) on the intended devices with disposable data. Check provider limits, privacy disclosures, backup retention and ownership of incident response. Record the build, deployment time, previous release and last known good backup.
4. Stop the rollout if readiness, secure sign-in, rated settlement or rejoin fails. Drain the writer and follow the recovery steps above. Recheck ratings, game count and training state after rollback.
