# ICS Polling POC

A backend that polls a clinic's **Practo calendar link every 15 minutes**, keeps MongoDB in sync,
and answers **"which slots are free?"** through one endpoint (groundwork for the Frontly AI agent).
Status page with a "Find free slots" section at `http://localhost:4000`.

It runs only on your own machine - nothing is hosted anywhere.

There are two ways to run it:

| Mode | `FEED_URL` in `backend/.env` | Data |
|---|---|---|
| **Real** | the clinic's Practo calendar link | live appointments, real patient names |
| **Test** | not set | anonymised sample (671 appointments, "Patient N"), served by the backend itself |

## Quick start

You need **Node 18+** and a **MongoDB** (local, or a free MongoDB Atlas cluster).

```bash
git clone https://github.com/LuvSharma05/Ics-Polling.git
cd Ics-Polling/backend
npm install
cp .env.example .env      # Windows: copy .env.example .env
# open .env: set MONGO_URI, and FEED_URL for real mode (leave it out for test mode)
npm start
```

Open http://localhost:4000. The first poll runs straight away, then every 15 minutes.
"Poll now" on the status page (or `&sync=true` on the endpoint) checks right away, at most once a
minute for a real link.

### The Practo link is a password

`https://ray.practo.com/api/calendar/token/<token>` shows every patient's appointments to anyone
who has it.

- Put it **only** in `backend/.env` (git ignores that file). Never in code, commits, chats or
  screenshots.
- The backend never prints or returns it: logs and the status page show
  `ray.practo.com/api/calendar/token/****`, and MongoDB stores only a hash of it.
- If it leaks, ask Practo for a new link and turn the old one off.
- Real mode stores real patient names in your MongoDB. With Atlas that database is in the cloud,
  so use a local MongoDB if the data must stay on this machine.

## Test mode (no Practo link)

Leave `FEED_URL` unset. The backend serves the anonymised sample at
`http://localhost:4000/local-feed/calendar.ics` and polls that. Try in **Find free slots**:

| Date | Period | Expected |
|---|---|---|
| 30 Dec 2026 | Morning | 09:00, 09:30, 11:30, 12:30 free |
| 31 Dec 2026 | Morning | 09:00, 09:30, 10:00, 10:30, 11:30 (+12:00) free |
| 17 Dec 2026 | Any | Closed: doctor on leave |
| 27 Dec 2026 | Any | Closed: Sunday |

Swap the sample to see change detection, then press "Poll now":

```bash
npm run demo:reexport   # same appointments, every UID new -> "re-export", nothing updated
npm run demo:change     # +30 Dec 09:00 booked, -30 Dec 11:00 cancelled, 31 Dec morning full
npm run demo:reset      # back to the original sample
```

Past slots are never offered, so dates before today show as "past" in the full day check.
Every result has a **Full day check** table listing each slot as free / booked (and by whom) /
lunch / past, so the answer can be verified by eye.

## Settings (`backend/.env`)

| Variable | Default | Notes |
|---|---|---|
| `MONGO_URI` | `mongodb://127.0.0.1:27017/ics_polling` | **Required** |
| `FEED_URL` | local sample feed | The Practo link for real mode |
| `DOCTOR` | (all) | `Nitesh Motwani` keeps only his appointments (Practo titles end in `(Dr.Nitesh Motwani)`) |
| `POLL_INTERVAL_SECONDS` | `900` | 15 minutes |
| `MIN_SYNC_GAP_SECONDS` | `60` real / `0` test | Limit for "Poll now" and `sync=true` |
| `PORT` | `4000` | |
| `SERVE_LOCAL_FEED` | `true` | Serves `local-feed/` for test mode |

Switching between real and test mode (or another doctor): run `npm run db:clear` first, so the two
data sets don't mix.

## Find free slots

```
GET /api/free-slots?date=2026-12-30&period=morning&limit=5[&sync=true]
```

- `period`: `morning` (09:00-13:00), `afternoon` (14:00-17:00), `evening` (17:00-20:00) or `any`
- `limit`: how many slots to return (default 5, max 50)
- `sync=true`: poll the feed first for the freshest answer

The answer has `slots` (IST times + UTC start), `totalFree`, `booked` (times only, no names),
`closed` (Sunday or a leave day), `alternatives` (when nothing is free: a later period the same day
and the next open day) and `asOf` (last successful read of the feed).

How it works: the 30-minute slots of the period (minus lunch, minus past slots) are checked against
the active appointments of that day; a slot that overlaps a booking is taken (capacity 1). An
"On Leave" entry closes the whole day. Hours, periods and capacity are fixed in `src/clinic.js`.

## Project layout

```
backend/
  src/index.js            <- Express app + starts scheduler
  src/config.js           <- settings from .env, masks the feed link
  src/scheduler.js        <- poll loop (no overlapping polls)
  src/services/fetchFeed.js   <- GET (browser-like headers, Practo blocks others) + sha256
  src/services/parseFeed.js   <- node-ical -> normalized events, doctor filter
  src/services/syncService.js <- hash checks, compare by fingerprint, insert/update/cancel
  src/services/freeSlots.js   <- free-slot finder
  src/clinic.js           <- fixed clinic hours, lunch, periods, capacity, leave rule
  src/models/             <- Event, SyncState (last hashes), SyncLog (history)
  src/routes/api.js       <- /api/status, /api/events, /api/free-slots, /api/clinic, POST /api/sync
  public/index.html       <- status page + "Find free slots"
  local-feed/calendar.ics <- the file served in test mode
  samples/                <- anonymised v1 / re-export / v2 versions of it
  scripts/demo.js         <- swap local-feed between the samples
```

## How change detection works

Practo puts the export time inside every UID, so the same appointment gets a new UID on each export.
Appointments are therefore matched by a **fingerprint**: start + end + title
(+ `#2`, `#3` for exact duplicates).

1. Fetch the feed -> sha256 of the body. Same as stored -> stop (**zero DB writes**).
   An HTML page (blocked / revoked link) or a calendar with no appointments is refused, and the
   stored data is kept.
2. Parse; keep only `DOCTOR`'s appointments; hash the sorted list of fingerprints + content.
   Same as stored -> only the export changed: remember the new body hash, log "re-export",
   update nothing.
3. New fingerprint -> insert. Known fingerprint with different content -> update.
   Fingerprint missing from the feed -> `status: cancelled`, `cancelReason: removed_from_feed`
   (never deleted; restored if it comes back). A moved appointment = 1 cancelled + 1 added; a
   corrected name ("pooja" -> "pooja sheth") likewise.
4. Practo only exports about the last 45 days, so appointments older than the first one in the
   file have just aged out - they are **not** marked cancelled.
5. Save both hashes + sync time + counts, and append a sync log entry.
