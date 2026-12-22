# Krikbuzz Live

A live cricket match centre. A simulator bowls a ball every 2.7 seconds, forever, and every connected fan sees it at once. Fans can predict overs, chat, and ask questions that are answered from the match data.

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
| `POST /api/matches/:id/simulate` | admin | `{ action: "start" or "stop", balls }`. `balls` bowls up to 60 at once. The demo cannot be stopped |
| `WS /ws?matchId=&since=` | | Missed balls first, then live ones |

- **Overs count from 1.** The first over is `over: 1`, on balls and in predictions. The next one to predict is in `nextPrediction` on the match.
- **`since=0` means a first visit.** It returns the previous match and the current one, because the demo's full history has no end. Any other `since` returns every ball after it, for up to 3 days and 5,000 balls. If a gap is ever longer than that, `truncated` is `true`.

WebSocket messages have a `type`: `hello`, `ball`, `commentary`, `chat`, `over_result`, `leaderboard`, `summary` or `presence`. Only `ball` has a `seq`.

How it works, and why, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
