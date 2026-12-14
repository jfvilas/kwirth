# Wordmaster — a daily word game for Kwirth

A daily word-guessing game, served by [Kwirth](https://kwirthmagnify.dev) to anyone over HTTP, with an admin
console inside Kwirth and a public JSON API.

Every day there is one secret five-letter Spanish word, the same for every player. Players have six attempts.
After each attempt, every letter is marked as **in the right place** (green), **in the word but somewhere else**
(gold) or **not in the word** (slate). Friends can also play **party rooms**: matches of several rounds and modes,
live, with the standings after every round.

<p>
<img src="https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/wordmaster/docs/screenshots/landing.png" alt="The page" width="260">
<img src="https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/wordmaster/docs/screenshots/game.png" alt="A game" width="260">
</p>

- Kwirth: https://kwirthmagnify.dev — source at https://github.com/kwirthmagnify/kwirth
- Plugin source: https://github.com/jfvilas/kwirth (folder `plugins/wordmaster`)
- License: MIT. The Spanish word lists that come with it (RLA-ES and Wiktionary) keep their own licenses: see
  [Licenses](#licenses).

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
  results, and are deleted 30 days after they end (a setting).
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
3. The dictionary is already there: when Wordmaster starts with an empty dictionary, it loads the two lists that
   come with it. **RLA-ES**: some 4 700 words; the ones the Spanish Wiktionary gives as a lemma (no plural, no
   conjugation) and at least as common as the settings say (Zipf 2 by default: about 2 000 words — acebo, ácaro,
   avena) are the **solutions**, the rest valid guesses. **Wiktionary**: about 2 700 more words that RLA-ES lacks
   (pesto, biota…), as **valid guesses only**. Neither brings verb conjugations: of a verb, only its infinitive.
   You may add your own lists (one word per line) with **Import**, and mark or unmark any word as a solution by
   hand: the table says **by hand** beside it, and that mark stays whatever comes after (Regenerate, the loads, an
   import).

   - **Dictionary → Load RLA-ES** and **Load Wiktionary** load them again, after updating the plugin to a version
     with newer lists (RLA-ES follows the RAE, which updates once a year). They only add and update words: they
     never delete one nor take a mark away.
   - **Dictionary → Regenerate solutions** applies the setting's frequency both ways to RLA-ES's candidates: the
     ones as common are solutions, the rest no longer, except a mark set by hand. Your imported words and
     Wiktionary's keep their marks; the calendar does not change.
4. **⋮ → Settings**: the time zone (when the day changes), the date of game #1, the page title. The public URLs are
   at the top of the dialog, ready to copy.
5. Share `<kwirth-root>/channel/wordmaster/`.

## The admin console

| Tab | What you do |
|---|---|
| Dictionary | Search, and show the solutions, the valid guesses or every word; import, export, delete; mark a word as a solution by hand (the calendar only draws solutions); look a word up in the RAE dictionary; load the bundled lists again; regenerate the solutions with the frequency of the settings |
| Calendar | Two tables: the next 30 days on the left, the ones already played on the right (today first). A day's word is drawn at random on its first visit and never repeats; you may fix the word of a future day |
| Statistics | Games started, finished and won per day, with the day's word, and how many tries the winners needed, for a period you choose |
| Rooms | The party rooms (open first), whether a match is being played; close one |

Two scopes govern it: `wordmaster$view` (look) and `wordmaster$admin` (change). Kwirth's `admin` has both.

### Settings

| Setting | Default | Meaning |
|---|---|---|
| Public game enabled | on | Off: the page and the API answer that the game is closed (503) |
| Page title | `Wordmaster` | Title of the public page |
| Time zone (IANA) | `Europe/Madrid` | When the day changes for every player. Changing it may end today's game early |
| Date of game #1 | first run | The game numbers count from this day. Changing it renumbers every game |
| Requests per minute per player | 60 | Above it, the API answers 429 for the rest of the minute (per client IP) |
| Minimum frequency of a solution (Zipf) | 2 | 0 to 7. 3 is once per million words, 2 once per ten million. Applied by *Regenerate solutions* (and by the loads) |
| Party rooms | on | Whether players may create rooms |
| Players per room | 20 | |
| Rooms per player a day | 3 | Per client IP, counted in memory (no IP is stored) |
| Open rooms at a time | 50 | |
| Days a closed room is kept | 30 | Then the room and everything in it is deleted |

## Party rooms

1. A player opens the page, **Play with friends**, writes their name and creates a **room**.
2. They share the **6-letter code** (to type) or the **link** (`…/channel/wordmaster/?room=<token>`, which fills it).
   Friends join whenever the room is open; who comes in during a match plays from the next one.
3. The host sets up a **match**: how many rounds of each mode (Base, Fewest tries, Fastest, Your word) and which
   Shrinking rounds (the ones with 6, 5, 4, 3 or 2 tries), from 1 to 50 rounds in all; and the time of a round,
   the time to propose a word and the pause between rounds. Then they **launch** it, for everybody in the room.
   The host may launch with nobody else in the room and play alone; Your word needs two players at least.
4. The match is played to its end with no further set-up: the modes go in blocks (Base, Fewest tries, Fastest,
   Shrinking, Your word). Every round is live: it ends when everybody has finished or its time is over. After each
   one, everybody sees the **standings** for the pause; then the next one starts by itself.
5. At the end, the final standings and every round's word with its RAE link. The room stays open: the host may
   set up and launch another match (as the last one, to begin with), or close the room.

| Mode | The word | Tries | Points |
|---|---|---|---|
| Base | Drawn by Wordmaster | 6 | The same for every winner: N |
| Fewest tries | Drawn by Wordmaster | 6 | By place: fewer tries, more points |
| Fastest | Drawn by Wordmaster | 6 | By place: sooner, more points (only the time counts) |
| Shrinking | Drawn by Wordmaster | The ones the host chose: 6, 5, 4, 3, 2 | By place: fewer tries, more points |
| Your word | A player writes it, in turns (checked against the word list, no suggestions); they sit that round out | 6 | As Base: the same for every winner, N |

Points by place: 1st = N, 2nd = N−1… (N = the players of the round); a miss, 0; ties share the place. A proposer
who gives no word in time loses the turn and sits out the next round. Wordmaster's words are solutions never used
as a word of the day, nor already played in the room.

A player's identity in a room is an id kept in their browser: a reload keeps them in, another device is another
player. **Your rooms**, on the party page, lists the open rooms that browser is in: open one to go back to it, or
✕ to leave it (the host closes it instead). The host may take a player out, stop a match and, once a match has
been played, close the room. A room with no match for a day closes by itself.

<img src="https://raw.githubusercontent.com/jfvilas/kwirth/master/plugins/wordmaster/docs/screenshots/room.png" alt="A room: the match set-up" width="300">

On the board, a tap on a tile of the row being typed puts the next letter there (the arrow keys move too).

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
| `POST` | `/api/v1/rooms/{token}/matches` · `matches/current/cancel` | The host launches a match (its set-up) or stops it |
| `POST` | `/api/v1/rooms/{token}/propose` · `rounds/{n}/guess` | Play the match |
| `POST` | `/api/v1/rooms/{token}/leave` · `remove` · `close` | A guest leaves; the host takes a player out or closes the room |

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
curl -s -X POST $BASE/rooms -H 'Content-Type: application/json' -d '{"name":"Ana"}'
# {"playerId":"…","room":{"token":"…","code":"QWERTY","status":"open",…}}

curl -s -X POST $BASE/rooms/join -H 'Content-Type: application/json' -d '{"room":"QWERTY","name":"Bea"}'
curl -s $BASE/rooms/<token> -H 'x-wordmaster-player: <playerId>'

# the host launches a match: 3 Base rounds, 2 Your word rounds and Shrinking with 6 and 4 tries
curl -s -X POST $BASE/rooms/<token>/matches -H 'Content-Type: application/json' -H 'x-wordmaster-player: <hostId>' \
     -d '{"rounds":{"base":3,"fewest":0,"fastest":0,"shrinking":0,"proposed":2},"shrinking":[6,4]}'
```

Errors are always JSON: `{"error":"<code>","message":"…"}`, with `bad-request` (400), `forbidden` (403),
`not-found` (404), `day-over` / `conflict` (409), `rate-limited` / `limit-reached` (429), `disabled` / `not-ready` (503).

## Licenses

- Wordmaster's code: MIT.
- The bundled word lists come from **RLA-ES** (Recursos Lingüísticos Abiertos del Español, https://github.com/sbosio/rla-es),
  version 2.9, and are distributed under its own terms: **GPL-3.0-or-later, LGPL-3.0-or-later or MPL-1.1-or-later**,
  at your choice. Its license texts and README ship in the package, in `rla-es/`. The lists are derived from its
  hunspell dictionary by `tools/rla-es.mjs` (every form of 5 letters, no verb conjugation).
- Which of them may be a solution comes from the **Spanish Wiktionary** (a lemma, not a plural, not a proper noun),
  and how common each is from **wordfreq** by **Robyn Speer** (https://github.com/rspeer/wordfreq), whose data is
  under **CC BY-SA 4.0** (attribution in `wordfreq/`); the threshold is a setting.
- The second list (valid guesses only) comes from the **Spanish Wiktionary** (https://es.wiktionary.org, by its
  contributors), through the **wiktextract** extraction published by **kaikki.org**, and is distributed under
  **CC BY-SA 4.0**. Its license text and attribution ship in the package, in `wiktionary/`. It is derived by
  `tools/wiktionary.mjs` (Spanish words of 5 letters without proper nouns, abbreviations, affixes, verb
  conjugations, participles, or the words RLA-ES already gives).
- The DLE (Diccionario de la lengua española) belongs to the RAE; the plugin only links to its entries.
