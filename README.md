# Wordmaster — a daily word game for Kwirth

A daily word-guessing game, served by [Kwirth](https://kwirthmagnify.dev) to anyone over HTTP, with an admin
console inside Kwirth and a public JSON API.

Every day there is one secret five-letter Spanish word, the same for every player. Players have six attempts.
After each attempt, every letter is marked as **in the right place** (green), **in the word but somewhere else**
(gold) or **not in the word** (slate). Friends can also play **party rooms**: in turns, each player proposes a word
for the others to guess.

- Kwirth: https://kwirthmagnify.dev — source at https://github.com/kwirthmagnify/kwirth
- Plugin source: https://github.com/jfvilas/kwirth (folder `plugins/wordmaster`)
- License: MIT. The Spanish dictionary that comes with it (RLA-ES) keeps its own license: see [Licenses](#licenses).

## What you get

| Part | Who uses it | Where |
|---|---|---|
| Game page | Anyone, no Kwirth login, made for phones | `<kwirth-root>/channel/wordmaster/` |
| Party rooms | Groups of friends, on the same page | `<kwirth-root>/channel/wordmaster/#/party` |
| Public JSON API (v1) | Integrators | `<kwirth-root>/channel/wordmaster/api/v1/…` |
| Admin console | Kwirth administrators | The `wordmaster` channel: dictionary, calendar, statistics, rooms, settings |

- **The word never reaches the browser before the game ends**: guesses are scored by the back.
- **Players have no accounts.** Their game and statistics live in their own browser; the server keeps only
  anonymous daily counters (no IP, no player). Party rooms keep the names the players chose, their words and
  results, and are deleted 30 days after they end.
- Data is stored in Kwirth's Postgres (its own database, `<prefix>wordmaster`), never in ConfigMaps.

## Requirements

- Kwirth with its SQL storage configured (Postgres).
- The path `<kwirth-root>/channel/wordmaster/` reachable by your players. Kwirth mounts it with **no
  authentication**: publish it through your ingress as you would any public page. Everything else of Kwirth keeps
  its login.
- Optional: the `swagger-ui` DCE, to try the API from a page (`/api/v1/docs`).

## Getting started

1. Install the plugin from Kwirth's extensions (`@jfvilas/kwirth-plugin-wordmaster`).
2. Open a `wordmaster` channel (it needs no cluster) and start it.
3. **Dictionary → Load RLA-ES**: imports the Spanish dictionary that comes with the plugin, about 3 000 base forms
   as solutions and 5 800 more forms (plurals, feminines, conjugations) as valid guesses. Or import your own lists
   (one word per line) with **Import**.
4. **⋮ → Settings**: the time zone (when the day changes), the date of game #1, the page title. The public URLs are
   at the top of the dialog, ready to copy.
5. Share `<kwirth-root>/channel/wordmaster/`.

## The admin console

| Tab | What you do |
|---|---|
| Dictionary | Search, import, export, delete; mark a word as a solution (the calendar only draws solutions). The DLE line checks the solutions against the RAE dictionary in the background (see below) |
| Calendar | The past and the next 30 days. A day's word is drawn at random on its first visit and never repeats; you may fix the word of a future day |
| Statistics | Games started, finished and won per day, and how many tries the winners needed, for a period you choose |
| Rooms | The party rooms (active first); cancel one |

Two scopes govern it: `wordmaster$view` (look) and `wordmaster$admin` (change). Kwirth's `admin` has both.

### Settings

| Setting | Default | Meaning |
|---|---|---|
| Public game enabled | on | Off: the page and the API answer that the game is closed (503) |
| Page title | `Wordmaster` | Title of the public page |
| Time zone (IANA) | `Europe/Madrid` | When the day changes for every player. Changing it may end today's game early |
| Date of game #1 | first run | The game numbers count from this day. Changing it renumbers every game |
| Requests per minute per player | 60 | Above it, the API answers 429 for the rest of the minute (per client IP) |
| Check the solutions against the DLE | on | One request every few seconds to `dle.rae.es` |
| Party rooms | on | Whether players may create rooms |
| Players per room | 20 | |
| Rooms per player a day | 3 | Per client IP, counted in memory (no IP is stored) |
| Active rooms at a time | 50 | |
| Days a finished room is kept | 30 | Then the room and everything in it is deleted |

### The DLE check

The plugin can ask the RAE dictionary (`dle.rae.es`) about each solution, so that a day never gets a word the
dictionary does not have. A word the DLE denies is never drawn; the confirmed ones are drawn first.

⚠️ The DLE is behind a bot protection that answers **403** to automated requests. The check then **pauses** and
says so in the console (*Check again* resumes it). The game does not stop: while no word is confirmed, the calendar
draws from the unchecked solutions.

## Party rooms

1. A player opens the page, **Play with friends**, writes their name, picks a mode and creates the room.
2. They share the **6-letter code** (to type) or the **link** (`…/channel/wordmaster/?room=<token>`, which fills it).
   Friends join until the host starts the room.
3. The turn order is drawn. On their turn, a player proposes a valid five-letter word; the others play it.
   Without a word in time, the turn is lost and that player sits out the next round.
4. Standings per round and in total; at the end, every word with who proposed it and its RAE link.

| Mode | How it is played | Who wins a round |
|---|---|---|
| All together | Live, the same round for everybody, 3 min at most | Won → fewer tries → less time |
| Time window | Rounds open as they are proposed; play them whenever before the window (4 h) closes. Your clock starts when you open a round | As above; not played counts as missed |
| Fastest wins | Live race: the round ends at the first right guess | Only the first one scores (1 point) |
| Fewest tries | Live, 3 min at most | Fewer tries; equal tries share the place |

Points per round: 1st = N, 2nd = N−1… (N = the players of the round); a miss, 0.
A player's identity in a room is an id kept in their browser: a reload keeps them in, another device is another
player. The host may take a player out and cancel the room.

## Public API

No authentication; rate limited per client. The full contract is at `/api/v1/openapi.json`, and with the
`swagger-ui` DCE installed you can try it at `/api/v1/docs`.

| Method | Path | Returns |
|---|---|---|
| `GET` | `/api/v1/today` | Date, game number, word length, max attempts. Never the word |
| `POST` | `/api/v1/guess` | Hints for the last guess; the solution only when the game is over |
| `GET` | `/api/v1/solution/{date}` | The word of a past day (403 for today and the future) |
| `POST` | `/api/v1/rooms` · `/api/v1/rooms/join` | Create or join a party room: your player id and the room |
| `GET` | `/api/v1/rooms/{token}` · `…/events` | The room as you see it; `events` streams it (server-sent events) |
| `POST` | `/api/v1/rooms/{token}/start` · `propose` · `rounds/{n}/open` · `rounds/{n}/guess` · `remove` · `cancel` | Play the room |

The game keeps no state on the server: send **every guess so far, the new one last**, with the day you are playing.

```bash
BASE=https://kwirth.example.com/channel/wordmaster/api/v1

curl -s $BASE/today
# {"date":"2026-12-12","number":42,"length":5,"maxAttempts":6}

curl -s -X POST $BASE/guess -H 'Content-Type: application/json' \
     -d '{"date":"2026-12-12","guesses":["perro","duque"]}'
# {"accepted":true,"hints":["correct","present","absent","absent","correct"],"over":false,"won":false}
```

The party API identifies the player by the id it returned, in the `x-wordmaster-player` header:

```bash
curl -s -X POST $BASE/rooms -H 'Content-Type: application/json' -d '{"name":"Ana","mode":"together"}'
# {"playerId":"…","room":{"token":"…","code":"QWERTY","status":"lobby",…}}

curl -s -X POST $BASE/rooms/join -H 'Content-Type: application/json' -d '{"room":"QWERTY","name":"Bea"}'
curl -s $BASE/rooms/<token> -H 'x-wordmaster-player: <playerId>'
```

Errors are always JSON: `{"error":"<code>","message":"…"}`, with `bad-request` (400), `forbidden` (403),
`not-found` (404), `day-over` / `conflict` (409), `rate-limited` / `limit-reached` (429), `disabled` / `not-ready` (503).

## Licenses

- Wordmaster's code: MIT.
- The bundled word lists come from **RLA-ES** (Recursos Lingüísticos Abiertos del Español, https://github.com/sbosio/rla-es),
  version 2.9, and are distributed under its own terms: **GPL-3.0-or-later, LGPL-3.0-or-later or MPL-1.1-or-later**,
  at your choice. Its license texts and README ship in the package, in `rla-es/`. The lists are derived from its
  hunspell dictionary by `tools/rla-es.mjs` (base forms as solutions, every other form as a valid guess).
- The DLE (Diccionario de la lengua española) belongs to the RAE; the plugin only links to its entries.
