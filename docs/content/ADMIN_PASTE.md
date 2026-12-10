# Admin paste sheet — route intros and pickup notes

Every row below is one textarea in **Admin → Transfer routes → [route] → Edit**.
Nothing here is in the database yet: this file is the source, the admin screen is the destination.

`[CONFIRM]` means **do not publish that sentence until the fact is checked** — delete it, or
replace it with what is actually true.

> **Paste into the LIVE site's admin, never into a local dev database.**
> `pnpm --filter @rg/server db:seed:demo` overwrites `transfer_routes`, so a dev-box paste is
> blanked by the next demo re-seed. These draft files are the source of record until the copy
> is in the live admin.

| #   | Admin screen            | Route                                                        | Field label                      | Draft file and section                                              |
| --- | ----------------------- | ------------------------------------------------------------ | -------------------------------- | ------------------------------------------------------------------- |
| 1   | Admin → Transfer routes | Mactan Airport → Cebu City                                   | Intro (forward direction)        | `drafts/routes/mactan-airport-to-cebu-city.md` § Forward / Intro    |
| 2   | Admin → Transfer routes | Mactan Airport → Cebu City                                   | Pickup notes (forward direction) | same file § Forward / Pickup notes                                  |
| 3   | Admin → Transfer routes | Mactan Airport → Cebu City                                   | Intro (reverse direction)        | same file § Reverse / Intro                                         |
| 4   | Admin → Transfer routes | Mactan Airport → Cebu City                                   | Pickup notes (reverse direction) | same file § Reverse / Pickup notes                                  |
| 5   | Admin → Transfer routes | Mactan Airport → Hagnaya Port                                | Intro (forward direction)        | `drafts/routes/mactan-airport-to-hagnaya-port.md` § Forward / Intro |
| 6   | Admin → Transfer routes | Mactan Airport → Hagnaya Port                                | Pickup notes (forward direction) | same file § Forward / Pickup notes                                  |
| 7   | Admin → Transfer routes | Mactan Airport → Hagnaya Port                                | Intro (reverse direction)        | same file § Reverse / Intro                                         |
| 8   | Admin → Transfer routes | Mactan Airport → Hagnaya Port                                | Pickup notes (reverse direction) | same file § Reverse / Pickup notes                                  |
| 9   | Admin → Transfer routes | Mactan Airport → Moalboal                                    | Intro (forward direction)        | `drafts/routes/mactan-airport-to-moalboal.md` § Forward / Intro     |
| 10  | Admin → Transfer routes | Mactan Airport → Moalboal                                    | Pickup notes (forward direction) | same file § Forward / Pickup notes                                  |
| 11  | Admin → Transfer routes | Mactan Airport → Moalboal                                    | Intro (reverse direction)        | same file § Reverse / Intro                                         |
| 12  | Admin → Transfer routes | Mactan Airport → Moalboal                                    | Pickup notes (reverse direction) | same file § Reverse / Pickup notes                                  |
| 13  | Admin → Transfer routes | Cebu Pier 1 → Moalboal                                       | Intro (forward direction)        | `drafts/routes/cebu-pier-1-to-moalboal.md` § Forward / Intro        |
| 14  | Admin → Transfer routes | Cebu Pier 1 → Moalboal                                       | Pickup notes (forward direction) | same file § Forward / Pickup notes                                  |
| 15  | Admin → Transfer routes | Cebu Pier 1 → Moalboal                                       | Intro (reverse direction)        | same file § Reverse / Intro                                         |
| 16  | Admin → Transfer routes | Cebu Pier 1 → Moalboal                                       | Pickup notes (reverse direction) | same file § Reverse / Pickup notes                                  |
| 17  | Admin → Transfer routes | Mactan Airport → Oslob                                       | Intro (forward direction)        | `drafts/routes/mactan-airport-to-oslob.md` § Forward / Intro        |
| 18  | Admin → Transfer routes | Mactan Airport → Oslob                                       | Pickup notes (forward direction) | same file § Forward / Pickup notes                                  |
| 19  | Admin → Transfer routes | Mactan Airport → Oslob                                       | Intro (reverse direction)        | same file § Reverse / Intro                                         |
| 20  | Admin → Transfer routes | Mactan Airport → Oslob                                       | Pickup notes (reverse direction) | same file § Reverse / Pickup notes                                  |
| 21  | Admin → Transfer routes | Mactan Airport → Badian (slug `badian`)                      | Intro (forward direction)        | `drafts/routes/badian.md` § Forward / Intro                         |
| 22  | Admin → Transfer routes | Mactan Airport → Badian (slug `badian`)                      | Pickup notes (forward direction) | same file § Forward / Pickup notes                                  |
| 23  | Admin → Transfer routes | Mactan Airport → Badian (reverse slug `badian-return`)       | Intro (reverse direction)        | same file § Reverse / Intro                                         |
| 24  | Admin → Transfer routes | Mactan Airport → Badian (reverse slug `badian-return`)       | Pickup notes (reverse direction) | same file § Reverse / Pickup notes                                  |
| 25  | Admin → Transfer routes | Mactan Airport → Balamban (slug `balamban`, no reverse page) | Intro (forward direction)        | `drafts/routes/balamban.md` § Intro                                 |
| 26  | Admin → Transfer routes | Mactan Airport → Balamban (slug `balamban`, no reverse page) | Pickup notes (forward direction) | same file § Pickup notes                                            |

Rows 21–24 are the odd pair: the reverse slug is `badian-return`, not a place-name swap. Do not
rename it — a separate task is handling the rename with 301 redirects. Rows 25–26 are the whole of
`balamban`: `reverse_enabled = false` on that row, so there are no "reverse direction" fields to
paste into — do not invent two more rows for it.
