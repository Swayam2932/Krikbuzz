# How Krikbuzz Live works

One Node server does everything: it serves the web app, the API and the WebSocket, and runs the simulator. Postgres holds all the data. Redis is optional and connects several servers.

```
simulator -> Postgres (ball stored) -> event bus -> WebSocket hub -> every fan
                                          |
                                          +-> commentary, scoring of predictions, summary, alerts
```

| Folder | What is in it |
| --- | --- |
| `shared/` | Cricket rules, scorecard and simulator. The server and the browser run the same code |
| `server/` | API, hub, match runner, predictions, accounts |
| `server/ai/` | Model client, commentary, Ask the match, moderation, summaries, checks |
| `web/` | The React app |
| `scripts/archive/` | Turns Cricsheet matches into `cricket-data/` |

## The scorecard is never stored

Only balls are stored. The score, the batting card and the bowling figures are worked out from them by `shared/scoring.ts`, in the server and in the browser. A restarted server reads the balls back and carries on with the same score. The tests play 300 whole matches and compare the scorecard with every ball.

## How does a reconnecting fan get missed balls?

Every ball has a `seq` that goes up by exactly 1, and it is stored **before** it is sent. So any ball a fan has seen, or should have seen, can be read back.

1. The browser remembers the last `seq` it has, and reconnects with `since=<seq>`.
2. The server reads every later ball, from memory or, after a long absence, from Postgres.
3. While it reads, new balls are not sent to that fan. The server sends the missed balls, then any bowled during the read, then marks the fan as live. The last two steps happen without a pause in which another ball could be bowled, so there is no gap and nothing arrives twice.

A connection that goes silent for 12 seconds is closed and opened again. Waits between attempts grow and are random, so a stadium that loses its network does not come back in one instant.

## How is the AI stopped from inventing stats?

**Ask the match.** The model never writes the answer. It only turns the question into lookups from a fixed list, such as `top_scorer` or `batter: Dev Rathod`. Our code runs them on the stored balls and writes the sentence. A question that fits no lookup, or names a player who is not in the match, is refused. Even a model that has been tricked can only choose a different lookup. Our code also corrects a lookup that is close to the question but answers another one, such as one over for a question about the powerplay.

**Commentary.** The model sees one ball: bowler, batter, outcome, shot, area, length and score. It never sees career or innings totals. Each line is checked before anyone sees it. A line is dropped if it has a number that is not in the ball (as digits or as a word like "fifty"), contradicts the outcome, or names a player who was not involved.

**Innings summary.** Our code picks the facts and the model words them. Each highlight is checked against its own fact, so a number cannot move to the wrong player. If one fails, the plain facts are shown.

**What did I miss?** Works the same way on the match so far. A sentence is also dropped if it names a player its fact does not, or claims a winner while the match is still going on. Fans who ask within 30 seconds share one answer.

The checks catch wrong numbers, outcomes and names. They cannot judge every adjective, so a line may still be more excited than the ball deserved.

## Commentary never holds up the feed

A ball goes out first. Its line follows as a separate `commentary` message.

- **Fans watching:** the model writes a line for each ball.
- **Nobody watching, or the quota is spent:** the app uses a line the model wrote earlier for the same kind of ball, with the names filled in. This is what keeps an endless match affordable.
- **No AI at all:** the ball shows its plain description.

The model providers are tried in order: Gemini, a second Gemini model, Groq, OpenRouter. When a fan is waiting (Ask and chat checks) and a provider has not answered after 1.2 seconds, the next one is asked as well, and the first usable reply wins. The slow one then goes to the back of the queue for 10 seconds, and is still asked if no other can answer. On a free plan such as Groq's, the app reads the remaining quota from each reply. It fills the bank of reusable lines first, writes live lines only while more than 75% of a roomy quota is left, and always keeps at least half for questions and chat moderation.

`commentarySource` on each ball says which one it was: `live`, `bank` or `facts`.

## Predictions

- **Lock:** saving a prediction and checking that the over has no ball yet is one SQL statement. No timer or browser clock is involved.
- **One per fan per over:** a unique constraint in Postgres, so two requests at once cannot both win.
- **Scoring:** runs when the last ball of the over is stored. It can safely run twice, and runs again at start-up in case the server stopped in between.
- **Void:** if the innings ends before the over is bowled, the prediction does not count.

The next over, and the one after it, are open. That way a prediction sent just as an over starts still counts for an over nobody has seen.

## Replays

A replay takes its balls from `cricket-data/replays.json.gz` instead of the simulator (`shared/replay.ts`). Everything after that is the same: the ball is stored, sent, scored and answered from in the same way. The tests play each one to the end and compare it with the published scorecard.

- **Nothing is made up.** The source does not say which shot was played or where the ball went, so those fields stay empty. Commentary comes only from reusable AI lines for that outcome, and a line that names a shot, an area or a length is refused.
- **It cannot crowd out the demo.** A replay bowls about every 4 seconds, keeps its balls for 12 hours, writes no live commentary, and asks the model for an innings summary only while someone is watching.
- **The ending is known.** A fan can look up the real scorecard, so points on a replay prove less than points on the demo. Each match has its own leaderboard.

## The real cricket pages

The demo is simulated, with invented teams and players. Series, results, teams, players and rankings are real, and the two never mix: they have separate types, routes and storage, and Ask the match reads only the match it is asked about.

`scripts/archive` reads every match on Cricsheet, ball by ball, and works out scorecards, points tables, net run rate and career figures. The result is about 8 MB of compressed files in `cricket-data/`, which ship with the code. Postgres is not involved, so these pages cannot slow the live match or fill the free database. Lists stay in memory (about 15 MB), and a scorecard or profile is read from disk when someone opens it.

This week's results come from Wikipedia while the server runs. `server/recent.ts` reads the season page, the tours on it with a match near today, and the big leagues, every 30 minutes and one request at a time. `server/wiki.ts` turns the match templates into scores and results. They fill the gap between the end of the archive and today on Matches, Results, team results and search. If a read fails, the last good copy stays and the server tries again after 5 minutes. A past match with no result written up is left out, not guessed.

Fans can vote on who will win a match to come (`server/polls.ts`). Votes are stored in Postgres under the match number in its scorecard link, so they stay with the match when the list is read again. A match with no link yet uses its date and teams, and those votes still count once the link appears. The server closes a poll at the start time. Wikipedia gives that in local time, so `server/zones.ts` finds the time zone from the ground or the host. If the time or place is unknown, the poll closes at the earliest moment the match could start.

Every search box uses the same rules, in `shared/search.ts`. A word matches the start of a word in the name, a short name ("ind", "rcb", "wi") or the initials, and "vs" is ignored. When nothing fits, spellings one or two letters away are tried. The words of each entry are kept in memory, so one search over all matches and players takes about 10 to 30 ms.

`scripts/archive/teams.ts` works out each team page from the last 12 months: wins by format, batting first and chasing, home and away tours, and runs per over in each stage of the innings. Full members are compared with full members and clubs with their own league. Strengths and weak spots are fixed rules over those figures, with no AI, and each needs at least five matches (a run against one opponent needs four) so that a small sample is not called a pattern.

What the data lacks is said on the pages. Cricsheet withholds Afghanistan's matches, has no abandoned matches in which no ball was bowled, and misses some older ones. So a career total can be below the official one, and a points table can differ from it.

## Several servers

Any server can hold fans. One holds a 6-second lease in Postgres, and only that one bowls. If it dies, another takes over in about 6 to 8 seconds and continues from the last stored ball. The key `(match_id, seq)` makes a double ball impossible even if two servers try. With `REDIS_URL`, events travel over Redis pub/sub and chat limits are shared. If a server misses a ball, it sees the gap in `seq` and reads it from Postgres.

## What breaks first at 100,000 fans?

**Sending.** Each ball is about 600 bytes, so 100,000 fans means 60 MB in one burst, every 2.3 seconds, from a single Node process on one CPU core. The one-second promise fails long before memory or the database does. Postgres hardly notices, because it sees one insert per ball however many fans there are.

In order, the fixes are:

1. **More hub servers** behind a load balancer, joined by Redis. This already works and was tested with two. How many fans one server can hold has to be measured on the real hardware.
2. **Smaller messages.** A ball could be about 100 bytes if names were sent once.
3. **Reconnect storms.** If a server restarts, all its fans ask for a replay together. Recent balls already come from memory, and waits are random. At this size the replay should come from a CDN, as files of 50 balls that never change.
4. **Chat.** 100,000 people talking is unreadable and multiplies messages. It would need rooms or sampling.

## Known limits

- Render's free server is one small instance that sleeps without a pinger. A deploy or restart pauses the match for a few seconds. Nothing is lost, but the 3-second rhythm breaks for that moment.
- Free Supabase is 500 MB. Balls older than 3 days, or 12 hours on a replay, are deleted to stay inside it. Predictions and results are kept.
- Without a working AI key, chat is checked by a word list only.
- Wicket alerts are sent at most once a minute and stop after two hours, because the demo never ends. On an iPhone they work only after adding the app to the Home Screen.
