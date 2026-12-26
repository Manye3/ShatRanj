# From a missed move to the next game

## A one-minute tour

Open [ShatRanj](https://shatranj-i1dg.onrender.com/) or [start it locally](../README.md#try-it-locally). You can follow this tour as a guest. Allow an extra minute if the free demo is waking up.

| Time | What to do | What to look for |
| --- | --- | --- |
| 0–15 s | Choose **Try a training puzzle**. Play the queen from h5 to f7, or enter `h5f7` under **Keyboard moves**. | The position ends in checkmate. Compare the finish with the move originally played. |
| 15–35 s | Revisit the starting position and the played line. | The board and move notes agree. The engine supplies the line. Coaching is optional. |
| 35–50 s | Open **Explore sample progress** and choose **Mate in one**. | Change the selected game, then compare chances across two time windows. This sample uses fictional games. |
| 50–60 s | Open **Review** and choose **Find the finish**. Try `c3d5`. | The replay becomes a playable position. A legal move that misses mate gets a reply on the board. |

For the full loop, follow the [two-player script](training.md) with a replica set. Play a game with a missed tactic, scan it, use a hint and reload. Verify the hint persists and a solved puzzle gets a review date. Compare the player's empty history before the scan with the first real data point afterwards.

## Three design decisions to explain

- **Who decides the result?** The [room manager](../server/game/rooms.js) serializes play and the [storage layer](../server/game/storage.js) persists the position before acknowledgement. A result updates both players in a transaction. One server owns the active room. On a second server that guarantee would need coordinated ownership.
- **How reliable is the coach?** A bounded Stockfish search supplies candidate lines. The server checks the moves and computes board facts. A model can choose a follow-up question. Board answers and scoring still work without a provider. A short search can miss a tactic.
- **What counts as progress?** Repeat recall and opportunities in later games have different denominators. A player can memorize a puzzle and miss the same tactic in a match. [The report](progress.md) keeps the two measurements separate.

## Before a public demo

Use two fresh profiles and synthetic usernames. Close unrelated tabs and hide notifications. Keep credentials, connection strings and operational metrics off screen. Test audio only with explicit consent. Begin with the guest lesson if the session is short. Label any examples and measurements with their source and environment.
