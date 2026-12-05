# World Class Lead Funnel

Standalone desk app for the path from inquiry to signed (or did not sign) at World Class Tae Kwon Do. Membership, SMS, and family texting stay in Spark — this app does not include a texting tool.

**Live:** https://leads.example.com (preview fallback https://leads-example.pages.dev)

The staff site, staff 2-step, Turnstile widget hostnames, and all `testing_*` data are untouched.

## What it does

One board per school, with a Hoover / Inverness switcher. Staff work one school at a time. The scoreboard and archive are also per school.

Nine stages, left to right: Lead; Contacted — not scheduled; Contacted — scheduled; No Showed; Showed; First Class; Second Class; Signed; Did not sign.

- **Add lead** drops a new card into Lead.
- **Grab and drop:** grab any card and drop it on any stage column: the next stage, skipping ahead, or back. The card follows the pointer, the column under it highlights (blue; red for Did not sign, which still asks for a reason), and the move saves on drop. A save that fails puts the card back and shows an error. Mouse and pen pick up after a few pixels of movement; on touch, press and hold briefly, then drag (a quick swipe still scrolls the board). Esc cancels a drag. The board scrolls sideways when a held card nears its edge. Clicking a card still opens it, and the Stage select / Move-to buttons in the card stay as a fallback (and keyboard path).
- Dropping on Did not sign opens the required-reason prompt; Cancel leaves the card where it was. Dropping on No Showed is an explicit move (sets a follow-up date of today if none); the usual no-show bounce-back with a note and reschedule date is still the **Mark no-show** button in the card. Dropping on a scheduled or class stage without a time saves the move and reminds you to add the time.
- Cards carry student and parent names, phone, email, program, source, school, staff owner, stage, intro/class time, next follow-up, and dated notes.
- A no-show usually returns the family to Contacted — not scheduled, with a note and a reschedule date. The No Showed column can hold families not yet rebooked.
- **Signed** closes the card. After enrollment, archive it. Membership then lives in Spark.
- Moving to Did not sign, or archiving a family who never reschedules, requires a reason.
- Archive + Restore with a reason. Restore puts the lead back on the active board in its last stage. There is no auto-archive.

v1 also includes (approved after the sketches):

1. **Needs action today** above the board (overdue follow-ups, intros and first classes today, no-shows waiting to be rescheduled).
2. **Source breakdown** on the monthly scoreboard.
3. **Staff owner** on each lead.
4. **Required reason** when a family does not sign, or no-shows and never reschedules.
5. **Expected today** list of intros and classes for that school.

The monthly scoreboard is an **inquiry cohort**: that month's new leads (America/Chicago) and how far *that same group* has moved. Inquiry is 100%. Scheduled is a count and % of inquiries. Showed is a count and % of scheduled. Signed is a count and % of showed, and the overall close rate from inquiry. Conversion-from-inquiry bars sit under the cards, with a source breakdown on the same page.

## Access

Sign-in is the same World Class Staff login + Turnstile as the other example.com ops apps. **No 2-step** on this app. Access is decided by `leads_my_schools()` (not `testing_my_schools()`, which is left alone so the hub and testing apps keep their rules).

| Role (staff site) | What they can use |
|---|---|
| Owner | Hoover and Inverness, via the switcher |
| Head instructor | Only the school(s) assigned on the staff site (`profiles.schools`) |
| Administrator or staff | Only the school(s) listed for them on `leads_access` |
| No school assignment, or disabled | Refused |
| Not signed in | Login form only |

This is a desk tool, so administrators and staff are allowed (unlike Kumdo, BBL, and the current hub). The staff site only stores school assignments on head instructors (`wct_profile_guard` clears `profiles.schools` for every other role), so this app does not change that rule. Desk assignments for administrators and staff live on the additive `leads_access` table (user + school). There is no assignment UI in v1; an owner can add a row in the database. Row Level Security enforces the school boundary; the switcher only shows schools the login may use.

## Stack

- Static HTML/CSS/JS in `site/` (no build step), Cloudflare Pages project `leads`, production branch `main` only. Never deployed to `staff-example`.
- Same Supabase project as the staff site. New tables and functions are all prefixed `leads_*` (`supabase/migration_leads.sql`, idempotent and additive). Staff-site tables, auth, and `testing_*` data are not modified.
- Brand colors match the other ops apps: red `#D03040`, blue `#20C0F0`, white, black. The navy/gold in the sketches was mockup-only.
- Timezone: America/Chicago.

## Demo data

A small fictional dataset is loaded by `select public.leads_seed_demo();` (already applied). Names, phones, and `@example.com` addresses are sample families from the approved sketches, plus a few extras so "needs action today," "expected today," and the November 2026 scoreboard have something to show at both schools. They are tagged `is_demo = true`. They are not real students.

To reload after a wipe (it is a no-op while demo rows already exist):

```sql
-- as a database admin, after deleting is_demo rows if you really want a reset
select public.leads_seed_demo();
```

## Preview sign-in limitation

The staff Turnstile widget allows `example.com`, `staff.example.com`, and `staff-example.pages.dev`, but not `*.pages.dev`. Sign-in on https://leads-example.pages.dev will probably fail the "I am human" check until the custom domain is attached. Live checks use headed Chrome (`DISPLAY=:8`) with a hostname workaround that serves the pages.dev files under `leads.example.com`. Do not add `*.pages.dev` to the widget.

## Deploy

```bash
tools/deploy.sh
```

Needs wrangler 4 in `/tmp/wr4` and a wrangler login. This only updates `leads` production (`main`). It does not add a custom domain or change DNS.

## Tests

```bash
DISPLAY=:8 python3 tests/stage_v1.py
DISPLAY=:8 python3 tests/stage_drag.py                        # grab-and-drop
DISPLAY=:8 LF_LOCAL_SITE=../site python3 tests/stage_drag.py  # unreleased local files under the real hostname
```

`stage_v1.py` has a few date-specific checks against the demo seed (written for Nov 11, 2026); "Expected today" names can drift on other days.

Creates temporary example.com logins, covers the v1 success criteria, writes screenshots under `screenshots/`, then deletes the temp users, invites, profiles, credentials file, and leftover test leads (`LF Test …`). Demo families are kept.
