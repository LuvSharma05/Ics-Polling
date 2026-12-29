# ICS Polling POC

A backend that polls a hosted Practo `.ics` feed on an interval, keeps MongoDB in sync, and
answers **"which slots are free?"** through one endpoint (groundwork for the Frontly AI agent).
Status page with a "Find free slots" section at `http://localhost:4000`.

The feed is an **anonymised** Practo export for one doctor (671 appointments, patients renamed
"Patient N"). Never commit or deploy a real Practo export: it contains patient names.

## How to test (quick start)

The feed is already live at https://ics-polling1-feed.vercel.app/calendar.ics, so you only run
the backend. You need **Node 18+** and a **MongoDB** (local, or a free MongoDB Atlas cluster).

```bash
git clone https://github.com/LuvSharma05/Ics-Polling.git
cd Ics-Polling/backend
npm install
cp .env.example .env      # Windows: copy .env.example .env
# open .env and set MONGO_URI to your MongoDB - nothing else needs changing
npm start
```

Open http://localhost:4000. After the first poll (a few seconds) the 671 appointments appear.

Try in **Find free slots**:

| Date | Period | Expected |
|---|---|---|
| 30 Dec 2026 | Morning | 09:00, 09:30, 11:30, 12:30 free |
| 31 Dec 2026 | Morning | 09:00, 09:30, 10:00, 10:30, 11:30 (+12:00) free |
| 17 Dec 2026 | Any | Closed: doctor on leave |
| 27 Dec 2026 | Any | Closed: Sunday |

Past slots are never offered, so dates before today show as "past" in the full day check.
Every result has a **Full day check** table listing each slot as free / booked (and by whom) /
lunch / past, so the answer can be verified by eye. In **Appointments in database**, filter by
date or patient, or click "check free slots for this day".

The same answer as JSON: http://localhost:4000/api/free-slots?date=2026-12-30&period=morning&limit=5

> Testers: do not run the `demo:*:deploy` scripts - they push to GitHub and change the shared
> Vercel feed for everyone.

## Project layout

```
feed/                     <- deploy THIS folder to Vercel
  public/calendar.ics     <- the live feed (what gets served)
  samples/calendar.v1.ics       <- original anonymised export (671 appointments)
  samples/calendar.reexport.ics <- same appointments, every UID/DTSTAMP new
  samples/calendar.v2.ics       <- new export + 1 booked, 1 cancelled, 31 Dec morning filled
  vercel.json             <- text/calendar content type + no-cache headers
backend/
  src/index.js            <- Express app + starts scheduler
  src/scheduler.js        <- poll loop (no overlapping polls)
  src/services/fetchFeed.js   <- GET + sha256 hash
  src/services/parseFeed.js   <- node-ical -> normalized events + per-event hash
  src/services/syncService.js <- hash checks, compare by fingerprint, insert/update/cancel
  src/services/freeSlots.js   <- free-slot finder
  src/clinic.js           <- fixed clinic hours, lunch, periods, capacity, leave rule
  src/models/             <- Event, SyncState (last hashes), SyncLog (history)
  src/routes/api.js       <- /api/status, /api/events, /api/free-slots, /api/clinic, POST /api/sync
  public/index.html       <- status page + "Find free slots"
  scripts/demo.js         <- swap the feed between v1 / re-export / v2
```

## Run locally

See **How to test** above. Settings live in `backend/.env` (copied from `.env.example`):

| Variable | Default | Change it? |
|---|---|---|
| `MONGO_URI` | `mongodb://127.0.0.1:27017/ics_polling` | **Yes**, to your MongoDB |
| `FEED_URL` | the Vercel feed | No |
| `PORT` | `4000` | Only if 4000 is taken |
| `POLL_INTERVAL_SECONDS` | `15` | Optional |
| `SERVE_LOCAL_FEED` | `true` | No |

Offline: set `FEED_URL=http://localhost:4000/local-feed/calendar.ics` and the backend polls its
own copy of `feed/public/calendar.ics` (same anonymised file).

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

## Demo

```bash
npm run db:clear             # start clean, then npm start: +671 added
npm run demo:reexport:deploy # same appointments, all UIDs new -> "re-export", nothing updated
npm run demo:change:deploy   # +30 Dec 09:00 booked, -30 Dec 11:00 cancelled, 31 Dec morning full
npm run demo:reset:deploy    # back to v1

# Local only (FEED_URL pointing at /local-feed): swap the file, no push
npm run demo:change | demo:reexport | demo:reset
```

Try on the status page: 30 Dec morning before and after `demo:change` (09:00 goes, 11:00 comes
back), 31 Dec morning after `demo:change` (full -> alternatives), 17 Dec (leave), 27 Dec (Sunday).

## Host the feed on Vercel

1. Deploy the `feed` folder (Vercel dashboard: import repo and set **Root Directory = `feed`**,
   framework preset **Other**; or run `npx vercel` inside `feed/`).
2. Check `https://<your-project>.vercel.app/calendar.ics` downloads the file.
3. In `backend/.env` set `FEED_URL=https://<your-project>.vercel.app/calendar.ics`
   (and optionally `SERVE_LOCAL_FEED=false`), then restart the backend.
4. For the live demo, edit `feed/public/calendar.ics` (or copy `samples/calendar.v2.ics` over it)
   and redeploy.

## Rules when editing the .ics

- Appointments are matched by start + end + title, so changing any of those = old one
  cancelled + new one added. UIDs may change freely (Practo changes them on every export).
- Only use anonymised names.
- To delete: remove the whole `BEGIN:VEVENT ... END:VEVENT` block (or set `STATUS:CANCELLED`).
- Keep CRLF line endings (VS Code: bottom-right "LF/CRLF" switch).

## How change detection works

Practo puts the export time inside every UID, so the same appointment gets a new UID on each
export. Appointments are therefore matched by a **fingerprint**: start + end + title
(+ `#2`, `#3` for exact duplicates).

1. Fetch feed -> sha256 of the body. Same as stored -> stop (**zero DB writes**).
2. Parse; hash the sorted list of fingerprints + content. Same as stored -> it is only a
   re-export: remember the new body hash, log "re-export", update nothing.
3. New fingerprint -> insert. Known fingerprint with different content -> update.
   Fingerprint missing from the feed -> `status: cancelled`, `cancelReason: removed_from_feed`
   (never deleted; restored if it comes back). A moved appointment = 1 cancelled + 1 added.
4. Save both hashes + sync time + counts, and append a sync log entry.
