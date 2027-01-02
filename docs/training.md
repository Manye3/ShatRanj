# From a game to a lesson

## Reproduce a personal lesson

1. Register two separate accounts in separate browser profiles and share an online room link.
2. Play `1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. a3`. Black can resign to end this demonstration. White missed an immediate mate on move four, even though White won the recorded game.
3. As White, open **Train from my games** and choose **Analyze my games**. Try the original move, ask for a hint, reload, then play `h5f7`. The result should count as assisted. Inspect the played and engine lines and jump to move four in the replay.
4. Choose **Continue training**. A new review is due after a day. The guest example uses the same starting position and has no saved progress.

## Why the engine runs after play

The training service only accepts an authenticated request to scan finished games. The client cannot submit a position or choose another player's ID. A scan checks up to three records needing analysis among the latest twelve completed games with moves. It inspects up to the last forty turns for the signed-in side. A unique index on player and game stores one analysis, including games without a suitable puzzle. This keeps engine work off the move and settlement paths.

## What happens after you request analysis

MongoDB saves the selected games before the server accepts a scan. Reloading or restarting keeps that selection. One worker rotates between players after each game. Stockfish 18 Lite runs in an isolated process with a 45-second limit per game. Due puzzles remain playable during analysis.

| Authenticated request | Result |
| --- | --- |
| `POST /api/training/scan` | 202 with a new or existing scan ID. A 200 with `idle` means no eligible games remain. |
| `GET /api/training/scans/:scanId` | Progress and failure counts for the signed-in player. Unknown or private IDs return 404. |
| `POST /api/training/scans/:scanId/retry` | Reopens only failures in a failed or partially completed scan. |

The client polls the small status response at increasing intervals and refreshes the dashboard as results arrive. A completed game counts even without a puzzle. A malformed game is set aside immediately so it cannot block older games. Retry it after correcting the saved game. A transient error gets up to three attempts with increasing delays and jitter. Successful studies and practice history survive a retry.

Eight players can have active scans. A full queue returns 503. A player over their request limit receives 429. Both include `Retry-After` in seconds. See [operating the worker](operations.md#training-worker) for recovery details.

## Selecting a puzzle

The [analyzer](../server/training/analyze.js) compares two root moves at a nominal 1,800 nodes, then confirms candidates at 10,000 nodes. It repeats the confirmation search restricted to the move actually played. Both scores refer to the player at the same starting position. Only completed depth information without upper or lower bounds is considered. The node budgets are search settings, not exact work measurements.

The first missed mate in one found in reverse chronological order takes priority. Otherwise the system selects the largest eligible loss. The engine preference must be at least 110 centipawns above the second choice or the second choice must allow a forced loss by mate. The chosen move must score at least −100 centipawns and improve on the played centipawn score by at least 160. A shallow search can miss a defense. These thresholds cannot prove that a winning move is unique.

The server replays up to six plies of both lines with chess.js. It accepts the stored first move or any legal immediate mate. Other legal alternatives are described as different from the engine line. Only the opening position and exercise metadata are returned before an attempt. After completion, players can compare moves and request a follow-up question. A configured model receives the position, line, theme and a short list of questions. Only a valid selection number is accepted. The application calculates the answer from the board and can show a question without a model. See [progress metrics and coaching](progress.md) for the tracking window and the scope of the model checks.

## Measuring progress

A single conditional database update checks puzzle ownership, due time and version. A stale tab cannot count a solved puzzle twice. Hints and failed attempts survive refresh. A reveal or assisted solution resets the unassisted streak and returns after one day. Consecutive first-try solves schedule reviews after 3, 7, 14 and then 30 days. First-try totals compare up to ten recent completed sessions with the preceding ten. Each puzzle retains up to twenty session results. The focus suggestion uses the most frequent theme among assisted and revealed sessions in that window. Repeated puzzles measure recall. These counts alone cannot establish a rating improvement.

## Engine provenance

The server installs [Stockfish.js](https://github.com/nmrugg/stockfish.js) through the locked [18.0.0 package](https://www.npmjs.com/package/stockfish/v/18.0.0). The file header credits Chess.com, LLC and the [Stockfish contributors](https://github.com/official-stockfish/Stockfish) and specifies GPLv3. This repository contains the integration and dependency lock. It does not bundle the engine in the frontend or vendor the binaries. Before distributing a packaged server, container or engine binary, review the upstream license, notices and corresponding source requirements.
