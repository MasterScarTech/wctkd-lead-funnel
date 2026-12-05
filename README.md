# WCTKD Lead Funnel (showcase copy)

A standalone pipeline board that takes a family from **first inquiry to signed (or did not sign)** at a two-location martial arts school. Staff drag a card across nine stages, log notes, and the owner reads a monthly conversion scoreboard per location.

> Built with Grok Bot. This is a sanitized showcase copy: no keys, no real leads, fresh git history. All hostnames, keys and IDs are placeholders (see `.env.example`). The demo rows in `supabase/migration_leads.sql` are fictional families with `@example.com` addresses and 555 phone numbers.

## The problem
Trial-class inquiries arrive from the website, walk-ins, referrals, Facebook and a membership system's lead webhook. Before this, follow-ups lived in texts and heads, no-shows slipped away, and nobody could answer "how many inquiries became signed students this month, and from which source?" for each location.

## What it does
- **One board per school** (Hoover / Inverness switcher). Nine stages: Lead, Contacted (not scheduled), Contacted (scheduled), No Showed, Showed, First Class, Second Class, Signed, Did not sign.
- **Grab-and-drop** cards between any stages (mouse, pen, or press-and-hold on touch), with a required reason for "Did not sign" and automatic rollback if a save fails.
- **Needs action today:** overdue follow-ups, intros and first classes today, no-shows waiting to be rebooked, plus an **Expected today** list.
- **Cards** carry student and parent names, contact info, program, source, staff owner, class time, next follow-up and dated notes.
- **Monthly scoreboard** as an inquiry cohort: Inquiry, Scheduled, Showed, Signed with counts and percentages, conversion bars and a source breakdown.
- **Archive and restore** with a reason; nothing auto-archives.
- **Webhook intake:** a Supabase Edge Function receives the membership system's "lead created" post, authenticated by a token stored only as a hash.
- **Access control in the database:** per-school Row Level Security, same staff login and Turnstile CAPTCHA as the school's other tools.

## Stack
Static HTML/CSS/vanilla JS (`site/`, no build step) on Cloudflare Pages; Supabase Postgres + RLS + Auth; a TypeScript Edge Function (`supabase/functions/leads-spark-webhook`); Python + Playwright tests (`tests/`); a small deploy script (`tools/deploy.sh`).

## Layout
```
site/        app (index.html, css/, js/ incl. drag.js)
supabase/    migration_leads.sql, migration_followup.sql, edge function
tests/       Playwright integration tests (reference; need your own Supabase project)
tools/       deploy.sh
docs/        OPERATIONS.md (original operations README)
```

## Run it yourself
1. Apply `supabase/migration_leads.sql` and `migration_followup.sql` to a Supabase project that has a `profiles` table with roles and schools.
2. Set your project URL, publishable key and Turnstile site key in `site/js/config.js`.
3. Deploy `site/` to Cloudflare Pages (`tools/deploy.sh`) or serve it locally.
4. Optional demo data: `select public.leads_seed_demo();`

## Provenance
Built by the school owner (6th degree black belt, 28 years teaching) with Grok Bot.
