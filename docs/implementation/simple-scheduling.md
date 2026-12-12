# Simple scheduling (13/12/2026)

Replaces every earlier release-plan design (the abandoned one is on the local branch
`archive/scheduling-ops-complex`, commit `c16b58b`, kept for reference only). No new role.

## 1. Admin opens / locks a movie

- `movies.schedule_open` (default `false`). Only `PATCH /admin/movies/:id/schedule {open}`
  (ADMIN) changes it; audit `movie.schedule_opened` / `movie.schedule_locked` (who, when,
  before/after). Setting the same state again writes nothing.
- Locked: no new showtime on any path (single create, admin create, bulk preview/apply, copy a
  day) → `422 MOVIE_LOCKED` (copy: a `MOVIE_LOCKED` problem, nothing created). Moving an existing
  showtime, UC-M02 reassign, selling and check-in are untouched.
- Showtime forms list `GET /manager/cinemas/schedulable-movies` (open, not ENDED).
- Admin list: `GET /admin/movies?scheduleOpen=true|false&q=` (the public list ignores the filter).
- **Migration rule:** a movie with at least one showtime (any status) before the migration is
  open; one that never had a showtime is locked. The seed opens the imported movies still on show.

## 2–3. Bulk schedule (manager, one cinema)

`POST /manager/cinemas/:cinemaId/showtimes/bulk/preview` (writes nothing) then
`POST …/showtimes/bulk` (all or nothing).

- Form: movie, rooms (one or more of the cinema), `fromDate..toDate` (≤ 14 days), `perDay`,
  `firstStart` (HH:mm), audio, `adsMinutes` (default 15, 0–30), `cleanupMinutes` (default 15, 10–40).
- Cycle = ads + film + cleaning, rounded up to 5 min. The first start is rounded up to 5 min.
- k rooms: showtime i of the day goes to room `i mod k` as its `(i div k)`-th, each room runs one
  cycle apart, and room j starts `j × offset` later, `offset = max(10, floor5(cycle / k))`: the
  rooms spread over a cycle and never start within 10 minutes of each other while `k × 10 ≤ cycle`.
  Example: 120-min film, 15 + 15, one room, 5 from 09:00 → 09:00 11:30 14:00 16:30 19:00; two rooms,
  6 a day → 09:00 / 10:15 / 11:30 / 12:45 / 14:00 / 15:15 alternating.
- Each planned showtime is marked: **errors** `SHOWTIME_OVERLAP` (existing or another planned one in
  the room), `PAST`, `ROOM_NOT_ACTIVE`, `OUTSIDE_RELEASE_WINDOW`; **warnings** `TOO_CLOSE` (another
  room of the cinema starts < 10 min apart, existing or planned), `AFTER_CLOSING` (the film ends
  after `cinemas.closing_minutes` of its cinema day; a start before 06:00 belongs to the day before).
- Apply takes the (edited) list of `{roomId, startsAt}`, locks every room, re-reads the movie
  (`FOR SHARE`), re-checks; any error → `409 BULK_SCHEDULE_CONFLICTS` with every item checked and
  nothing created. Saving twice: the second request finds the first one's showtimes in the same
  rooms and gets 409, so nothing is duplicated. Audit `showtime.bulk_created`.
- `cinemas.closing_minutes`: minutes after 00:00 of the cinema day (1440 = midnight, 1500 = 01:00),
  600–1800, default 1440; set in the admin cinema form.

## 4. Ads minutes

- `showtimes.ads_minutes`. `starts_at` (printed on the ticket) is the ads start; the film starts
  `ads_minutes` later; `ends_at = starts_at + ads + film + cleaning` (overlap constraint unchanged).
- Bulk stores the form's value; single create stores 15; copy keeps the source's value (15 for an
  old one).
- **Old rows (NULL):** read as 15 for the film start shown to managers (`filmStartsAt`), but their
  stored `ends_at` is kept: on the dev DB, 82 of the 100 upcoming old showtimes would overlap the
  next one if 15 minutes were added. Moving an old showtime keeps its old length (no ads reserved).
- Door opening (25 min before) and counter sales still go by `starts_at`.

## 5. Manager screen: one "Điều phối lịch" tab

- The manager menu has no "Suất chiếu"; `/manager/cinemas/:id/showtimes[/new]` redirect (query kept) to
  `…/schedule[/new]`. "Điều phối lịch" sits in the "Vận hành" group. The admin keeps `/admin/showtimes`.
- Toolbar, sticky under the header on desktop: row 1 day (dd/MM/yyyy field), movie search, room
  filter, grid / list; row 2 the day, "N gợi ý điều phối" (popover with the hints in full; a hint
  highlights its showtimes), "Chú thích" (popover), density "Thoáng" (default, 1.1 px a minute) /
  "Gọn", then "Tạo hàng loạt" (main), "Tạo suất lẻ" (the existing form at `schedule/new`), "Sao chép
  lịch" (drawer). Hints: ≥ 2 upcoming unsold showtimes of a movie; over 80 % per UC-M02.
- Grid (≥ 1024 px): one column per room (seats and day fill in its header, sticky under the
  toolbar), 08:00–24:00 stretched to fit. A block shows start–end, title and sold/seats only; it
  drops lines it cannot hold rather than cut them. Fill: unsold (grey), selling (light blue), over
  80 % (blue). Grey ads on top and hatched cleaning at the end are background only. Booked: green
  left edge and "Có khách đặt" when it fits. Running: a play mark. Past: background faded, text kept.
  Tooltip on hover / focus with the times; red line at the current time; amber edge for starts
  < 10 min apart across rooms (warning only). Under 1024 px, or by choice: a list per room with
  "Trống X phút" between showtimes and the same signals.
- A showtime opens in a drawer (Esc, X or a click outside closes it): times, occupancy, change room
  (UC-M02), time and audio (locked with the reason once anyone booked), cancel.
- Bulk preview: dashed blocks on the grid (right part of the column) with the server's marks; click
  one to move or drop it; the form folds away and reopens with its values.

## Not in this round (future)

Per-cinema movie plans, distributor commitments, draft/published state, a separate sales-open
time, 3D / special room formats, private hire showtimes.
