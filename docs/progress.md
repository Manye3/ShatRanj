# Reading your progress

After an online match, choose **Training → Analyze my games → View progress**. Guests can try [a fictional example](https://play-shatranj.onrender.com/progress) that uses the same calculations. Signed-in reports use the session owner's training records. A player cannot choose a different username or read another person's results through this endpoint.

## Did I spot the move in a real game?

The engine examines up to the last 40 turns you played in each scanned game, even after finding a missed mate. The first search has a nominal budget of 1,800 nodes. A second pass at 10,000 nodes must also find a clear choice. A position qualifies if there is an immediate mate or a leading move worth at least −100 centipawns with a gap of at least 110 centipawns above the next move. A runner-up leading to a forced loss by mate also qualifies. Scores refer to the side making the decision.

A match means you chose the confirmed leading move or played another legal immediate mate. The four exclusive categories use the suggested move, in order of priority. A mating capture counts as mate in one. A checking capture counts as a capture. Other checks count as checks. Remaining moves fall under quiet moves. The stricter puzzle filter still requires a missed immediate mate or a centipawn loss of at least 160. A different move may also be playable.

The overall percentage divides matched choices by opportunities. A game with five choices carries five times the weight of a game with one. A dash means there was nothing to count. Zero means opportunities existed and none were matched. Each chart bar represents one game. Select a bar or use the previous and next buttons to see its date and counts.

## What changed?

The report includes the latest 20 games with the current analysis version, sorted by completion date. It compares equally sized recent and previous groups. For an odd count the oldest game remains in the total and chart but drops out of the comparison. The difference is the recent displayed percentage minus the previous one, in percentage points. It appears only when each group has at least three games and five chances. This is a display threshold. It does not establish statistical significance.

Select a theme to compare games completed through your first recorded practice of that theme in this sample with games completed later. The timestamp comes from a saved practice session. Finishing a match during practice can affect the split. A change may reflect different opponents or game difficulty. The report cannot determine what caused it.

Training focus uses the largest number of missed choices within the latest ten included games. A tie favors the more frequent opportunity. The suggestion applies to the whole report, even when inspecting one category.

## Do I remember the lesson?

Delayed recall counts repeat sessions separated by at least seven full days. A success means the first move was correct without a hint. A reveal or assisted solve counts as a completed review without an unaided success. Only directly observed gaps in the retained history of the included games count. Each study retains its last 20 sessions. The separate Training page still compares the latest practice attempts and schedules the next due puzzle.

## Existing players

Each request scans up to three games among the most recent twelve completed games with moves. The first scan after upgrading can add missing measurements to a previously studied game. Existing puzzles, attempts, hints and review dates stay intact. Games outside the scan window with no current analysis do not appear. Newly collected data uses a versioned index. Change the analysis version when changing engine budgets or the choice definition to avoid mixing incompatible samples.

## Coaching evidence

Each move in a stored variation has a board note. Replay notes use the same evaluator and can describe checks, captures, attacks, castling, promotion, en passant and stalemate. A geometric attack does not guarantee a legal capture. The optional puzzle coach receives the position, theme, line and candidate questions. It may return one option number. Invalid responses, timeouts and missing credentials use a local question. All puzzle answers come from server-side board calculations.

The separate free-form review coach and bot conversation can still use generated prose. The review filter rejects several kinds of conflicting move notation, unrelated square references and contradictory check claims. Treat the remaining text as advice. The [evaluation script](../server/evaluation/coach.js) checks 16 fixed observations and eight unwanted reply patterns. Its live option evaluates the selection path using eight public positions. It cannot grade long-term learning or replace human review.
