# Krikbuzz Live

**Live site: [krikbuzz-live-9n1d.onrender.com](https://krikbuzz-live-9n1d.onrender.com/#/demo/live)**. It opens on the live match, and you can watch without an account.

A live cricket match centre. A simulator bowls a ball every 2.3 seconds, forever, and every connected fan sees it at once. Fans can predict overs, chat, and ask questions that are answered from the match data. Around it are pages of real cricket, for men and women: series, schedule, results with scorecards, teams, players and ICC rankings.

## Run it on your computer

You need Node 22 or newer. Nothing else: without `DATABASE_URL` the app uses a built-in Postgres.

```sh
npm install
npm run dev
```

Open http://localhost:5173. To add AI or an admin account, copy `.env.example` to `.env` and fill in what you need.

| Command | What it does |
| --- | --- |
| `npm run dev` | Server and web app, reloading on changes |
| `npm run build` then `npm start` | The production version, on http://localhost:3000 |
| `npm test` | Scoring, API contract, realtime and AI tests |
| `npm run check:ai` | Makes one real AI call of each kind with your keys |
| `npm run archive` | Downloads the latest real matches and rebuilds the series, results, teams and players |
| `npm run loadtest -- <url> 50 30` | Connects 50 fans for 30 seconds and checks delivery, speed and replay |

## Put it online

1. **Supabase**: create a project in Singapore. Press Connect and copy the **Session pooler** string, with your password in it.
2. **Gemini**: create an API key in Google AI Studio, on a project with billing on.
3. **Render**: push this folder to GitHub, then choose New > Blueprint and pick the repository. `render.yaml` sets everything up and asks for `DATABASE_URL`, `GEMINI_API_KEY` and `ADMIN_EMAIL`. Render creates the admin password, which you can read on the service's Environment page.
4. **Uptime pinger**: Render's free server sleeps after 15 minutes without visitors, which would stop the match. Have a free monitor open `https://<your app>/api/health` every 5 minutes.
5. Check the live site with `npm run loadtest -- https://<your app> 50 30`.

## API

Errors look like `{ "error": "What went wrong", "code": "short_code" }`. Send the token as `Authorization: Bearer <token>`.

| Endpoint | Login | Notes |
| --- | --- | --- |
| `GET /api/health` | | `{ "status": "ok" }` |
| `POST /api/auth/signup` | | `{ email, password, name }`. Password of 8 or more characters. Always creates a fan |
| `POST /api/auth/login` | | `{ email, password }` gives `{ token, user }` |
| `GET /api/matches` | | `{ matches: [...] }` |
| `GET /api/matches/:id/balls?since=` | | `{ balls: [...] }`, every ball after `since` |
| `POST /api/matches/:id/predictions` | fan | `{ innings, over, bucket }`. 409 when the over has started or is already predicted |
| `GET /api/matches/:id/leaderboard` | | `{ leaderboard: [...] }`. Add `?scope=round` for the current match only |
| `GET`, `POST /api/matches/:id/chat` | fan to post | `{ text }`. 429 over 5 messages in 10 seconds, 422 for abuse |
| `POST /api/matches/:id/ask` | | `{ question }` gives `{ answer, answered, basis }` |
| `GET /api/matches/:id/catch-up` | | "What did I miss?": `{ innings, overs, headline, highlights, source }` |
| `POST /api/matches/:id/simulate` | admin | `{ action: "start" or "stop", balls }`. `balls` bowls up to 60 at once. The demo cannot be stopped |
| `GET /api/series`, `/api/series/:id` | | `?gender=men or women&kind=&q=&page=`. One series has its matches, points table and top players |
| `GET /api/results`, `/api/results/:id` | | `?gender=&format=&top=1&team=&page=`. One result is a full scorecard |
| `GET /api/recent` | | Real matches of the last and next seven days |
| `GET /api/polls` | | Votes on who will win each of those matches, and your own if logged in |
| `POST /api/polls/:id` | fan | `{ team }`. Votes, or changes the vote. 409 once the match has started |
| `GET /api/search` | | `?q=`. Teams, players, series and matches together, with short names and close spellings |
| `GET /api/account` | fan | Profile, points and latest predictions |
| `POST /api/account/name`, `/password`, `/delete` | fan | `{name}`, `{current,next}`, `{password}` |
| `GET /api/teams`, `/api/teams/:id` | | `?gender=`. A team page has its record, strengths and weak spots, head to head, players and next matches |
| `GET /api/players`, `/api/players/:id` | | `?gender=&q=&page=` |
| `GET /api/rankings`, `/api/schedule` | | `?gender=` |
| `WS /ws?matchId=&since=` | | Missed balls first, then live ones |

- **Overs count from 1.** The first over is `over: 1`, on balls and in predictions. The next one to predict is in `nextPrediction` on the match.
- **`since=0` means a first visit.** It returns the previous match and the current one, because the demo's full history has no end. Any other `since` returns every ball after it, for up to 3 days and 5,000 balls. If a gap is ever longer than that, `truncated` is `true`.

WebSocket messages have a `type`: `hello`, `ball`, `commentary`, `chat`, `over_result`, `leaderboard`, `summary` or `presence`. Only `ball` has a `seq`.

## Replays of real India matches

Three real matches run beside the demo, ball by ball, and start again when they end: the T20 World Cup 2024 final against South Africa (`ind-rsa-2024`), the T20 World Cup 2021 match against Pakistan (`ind-pak-2021`) and the Champions Trophy 2025 semi-final against Australia (`ind-aus-2025`). They are marked as replays with their date, and have the same predictions, chat and Ask as the demo. A ball comes about every 4 seconds, and `since` reaches back 12 hours.

`npm run replays` builds them from Cricsheet into `cricket-data/replays.json.gz`. To add a match, add it to `PICKS` in `scripts/replays.ts`.

## Keep the real cricket pages up to date

These pages use saved data, so they need no live feed and no key. To refresh them, commit the changes to `cricket-data/` and deploy.

- **This week's matches:** nothing to do. The server reads them from Wikipedia every 30 minutes. `npm run recent` refreshes the saved copy it shows before the first read.
- **Series, results, teams and players:** run `npm run archive`. It takes about a minute and needs `unzip`, which Macs have.
- **Rankings and fixtures:** edit `cricket-data/rankings.json` and `cricket-data/fixtures.json`. Each table and series carries its date or source. Finished fixtures disappear from the page by themselves.

Flags are from [flag-icons](https://github.com/lipis/flag-icons) (MIT). Match data is from [Cricsheet](https://cricsheet.org), under the [Open Data Commons Attribution License](https://opendatacommons.org/licenses/by/1-0/). Rankings and fixtures were copied from Wikipedia ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)).

How it works, and why, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
