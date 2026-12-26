# Personal progress, coaching and release checks

See the [project overview](../README.md) for the current release and setup guide.

## New in this candidate

- A [one-minute walkthrough](walkthrough.md) covers replay, tactics and the progress sample. The home page links to the sample and a skip link bypasses the navigation.
- During an account outage, a retry preserves the current invitation or private progress URL. A confirmed guest session can still see the sample.
- The local proxy rehearsal repeats browser workflows over HTTPS and WSS in Firefox and WebKit. A dropped socket test reconnects mid-game without reloading. Test media includes permission denial and an unsupported browser.
- Optional [TURN credentials](operations.md#optional-media-relay) support calls behind restrictive networks. Use the [field test](field-test.md) to check actual devices and networks.

- A [progress dashboard](progress.md) compares real-game choices with practice results. Guests see a labeled fictional sample. Existing studies can acquire the new measurements without losing attempts.
- Board explanations cover both the engine and played lines. The puzzle coach can ask a model to select a question. Server-computed facts supply every answer. Review commentary remains optional and advisory.
- A release packager, preflight, HTTPS monitor and optional previous-build rollback extend the deployment rehearsal. Production startup requires direct TLS or an explicitly trusted proxy IP. Check [configuration](operations.md) before upgrading.
- The workflow tests the packaged runtime with production dependencies. It does not automatically publish a release.

## What to try

- Solve a [guest lesson](https://play-shatranj.onrender.com/training) with the keyboard or board. Replay both the missed opportunity and the alternative.
- Use the [two-player example](training.md) to generate a puzzle from a real match. Reload after a hint, solve the puzzle and inspect the next review. Follow the replay link to the original move.
- Play against a browser bot, import a PGN, invite a friend or try the video controls. Coaching works with local facts when a language model is unavailable.

## Engineering changes

- Added private training records keyed by player and completed game. Practice updates use a version check to reject stale attempts. Drills are separate from Elo and public match history.
- Moved tactical analysis into a bounded Stockfish child process with no API credentials. The application validates displayed lines with chess.js. No model chooses the solution or determines practice scores.
- Added optional same-origin web hosting, direct TLS, an application fingerprint, authenticated operational counters and a [restore rehearsal](operations.md). Asset filenames carry content hashes. API responses and the HTML entry point bypass long-term caching.
- Extended the browser suite to use the built client over local HTTPS, secure sessions and WebSockets. Added regression coverage for switching from desktop to phone width during a lesson.

## Upgrading

Install from all three lockfiles. The server package now includes Stockfish.js for analysis. Keep the package installed on the server. No frontend engine download is required for practice puzzles. See [engine provenance](training.md#engine-provenance) before redistributing server packages.

No existing results are rewritten. Startup creates the training indexes. A new user has no training records until they initiate a scan. Build the client and server together. For single-origin hosting, unset `VITE_SERVER_URL` at build time, enable `SERVE_CLIENT` at runtime and set the public HTTPS origin exactly. Split deployments must set the client API URL explicitly.

## Verification

Run these commands from a fresh installation with the [test prerequisites](development.md#verification).

```sh
npm run verify
npm run test:ingress
npm run evaluate
npm run evaluate:coach
npm run recovery
npm run benchmark -- --training
```

The benchmark checks 25 concurrent pairs over 12 plies, then repeats after rematches while a bot search and postgame analysis run. It measures local move submission through receipt of the opponent's position. Record conditions and the full distribution when comparing runs.

## Limits to keep visible

The training queue and live room ownership are process-local. An interrupted scan must be requested again. The search is bounded, so tactical opportunities can be missed. A successful browser test with synthetic video cannot establish connectivity between real devices on different networks. Confirm the actual domain, public certificate, backup policy, monitor delivery, media relay and deployment revision before announcing a hosted release.
