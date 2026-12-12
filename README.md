# Wordmaster — Kwirth plugin

> 🚧 **Work in progress.** Nothing is published yet. Product definition: [docs/plan/PRD.md](docs/plan/PRD.md) ·
> engineering plan: [docs/plan/PLAN.md](docs/plan/PLAN.md).

A daily word-guessing game, served by Kwirth to anyone over HTTP.

Every day there is one secret five-letter Spanish word, the same for every player. Players have six attempts.
After each attempt, every letter is marked as **in the right place**, **in the word but somewhere else**, or
**not in the word**.

## What you get

| Part | Who uses it | Where |
|---|---|---|
| Game page | Anyone, no Kwirth login | `<kwirth-root>/channel/wordmaster/` |
| Public JSON API (v1) | Integrators | `<kwirth-root>/channel/wordmaster/api/v1/…` |
| Admin console | Kwirth administrators | A channel inside Kwirth: dictionary, calendar, statistics, settings |

- The solution never reaches the browser before the game ends: guesses are scored by the back.
- Players have no accounts. Their progress lives in their own browser; the server keeps only anonymous
  daily counters.
- Data is stored in Postgres (database `kwirth_wordmaster`), not in ConfigMaps.

## Public API (planned)

| Method | Path | Returns |
|---|---|---|
| `GET` | `/api/v1/today` | Date, game number, word length, max attempts. Never the word |
| `POST` | `/api/v1/guess` | Per-letter hints; the solution only when the game is over |
| `GET` | `/api/v1/solution/{date}` | The solution of a past day (403 for today and the future) |
| `GET` | `/api/v1/openapi.json` | The API contract |

```bash
curl -s https://kwirth.example.com/channel/wordmaster/api/v1/today
curl -s -X POST https://kwirth.example.com/channel/wordmaster/api/v1/guess \
     -H 'Content-Type: application/json' -d '{"guess":"duque"}'
```

## Configuration (planned)

| Setting | Default | Meaning |
|---|---|---|
| Time zone | `Europe/Madrid` | When the day changes |
| Start date | install date | Day of game #1 |
| Page title | `Wordmaster` | Title of the public page |
| Public game enabled | on | Off: the page and the API answer 503 |

## License

MIT
