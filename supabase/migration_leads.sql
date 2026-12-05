-- World Class TKD Lead Funnel (v1). Additive only: new leads_* tables, functions, and RLS.
-- Does not change staff-site tables, auth, Turnstile, 2-step, or any testing_* data/functions.
-- Access is decided here by leads_my_schools() / leads_school_ok() / leads_can_read(), NOT by testing_my_schools().
--   owner              -> Hoover and Inverness (school switcher)
--   head_instructor, administrator, staff -> only the school(s) assigned on profiles.schools
--   disabled / no profile / unsigned-in -> nothing
-- This is a desk tool, so administrators and staff are allowed (unlike Kumdo / BBL / the hub).
-- 2-step (aal2) is not required. Timezone for "today" and inquiry months: America/Chicago.

create extension if not exists pgcrypto;


create table if not exists public.leads_access (
  user_id  uuid not null references auth.users(id) on delete cascade,
  school   text not null check (school in ('Inverness', 'Hoover')),
  note     text not null default '',
  added_at timestamptz not null default now(),
  added_by uuid default auth.uid(),
  primary key (user_id, school)
);
-- The staff site only stores schools on head instructors (wct_profile_guard clears it for every other role).
-- Desk administrators and staff are granted a school here, without changing staff-site profiles.

-- ---------- access helpers (separate from testing_*; do not replace testing_my_schools) ----------
create or replace function public.leads_is_owner() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner');
$$;

create or replace function public.leads_my_schools() returns text[]
  language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when p.role = 'owner' then array['Inverness', 'Hoover']::text[]
      when p.role = 'head_instructor' then
        coalesce((
          select array_agg(s order by s)
          from unnest(coalesce(p.schools, '{}'::text[])) s
          where s in ('Inverness', 'Hoover')
        ), '{}'::text[])
      when p.role in ('administrator', 'staff') then
        coalesce((
          select array_agg(a.school order by a.school)
          from public.leads_access a
          where a.user_id = p.id and a.school in ('Inverness', 'Hoover')
        ), '{}'::text[])
      else '{}'::text[]
    end
    from public.profiles p where p.id = auth.uid()
  ), '{}'::text[]);
$$;

create or replace function public.leads_school_ok(p_school text) returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce(p_school = any (public.leads_my_schools()), false);
$$;

create or replace function public.leads_can_read(p_school text) returns boolean
  language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.leads_school_ok(p_school);
$$;

create or replace function public.leads_actor_name() returns text
  language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim(p.display_name), ''), 'Staff')
    from public.profiles p where p.id = auth.uid();
$$;

-- Staff directory for the owner dropdown (id + display name only; no emails).
create or replace function public.leads_staff_for_school(p_school text)
returns table (id uuid, display_name text)
  language sql stable security definer set search_path = public as $$
  select p.id, coalesce(nullif(trim(p.display_name), ''), 'Staff') as display_name
  from public.profiles p
  where public.leads_school_ok(p_school)
    and p.role in ('owner', 'head_instructor', 'administrator', 'staff')
    and (
      p.role = 'owner'
      or (p.role = 'head_instructor' and p_school = any (coalesce(p.schools, '{}'::text[])))
      or (p.role in ('administrator', 'staff') and exists (
            select 1 from public.leads_access a where a.user_id = p.id and a.school = p_school))
    )
  order by (p.role = 'owner') desc, lower(coalesce(p.display_name, ''));
$$;

-- ---------- tables ----------
create table if not exists public.leads_leads (
  id                uuid primary key default gen_random_uuid(),
  school            text not null check (school in ('Inverness', 'Hoover')),
  student_name      text not null check (length(trim(student_name)) > 0),
  parent_name       text not null default '',
  phone             text not null default '',
  email             text not null default '',
  program           text not null default '',
  source            text not null default '',
  owner_id          uuid,
  owner_name        text not null default '',
  stage             text not null default 'lead' check (stage in (
                      'lead',
                      'contacted_not_scheduled',
                      'contacted_scheduled',
                      'no_showed',
                      'showed',
                      'first_class',
                      'second_class',
                      'signed',
                      'did_not_sign'
                    )),
  scheduled_at      timestamptz,
  scheduled_kind    text not null default '' check (scheduled_kind in ('', 'intro', 'first_class', 'second_class', 'trial', 'class')),
  follow_up_on      date,
  inquired_at       timestamptz not null default now(),
  ever_scheduled    boolean not null default false,
  ever_showed       boolean not null default false,
  ever_signed       boolean not null default false,
  outcome_reason    text not null default '',
  archived          boolean not null default false,
  archive_reason    text not null default '',
  archive_detail    text not null default '',
  archived_at       timestamptz,
  archived_by       uuid,
  archived_by_name  text not null default '',
  created_at        timestamptz not null default now(),
  created_by        uuid default auth.uid(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid default auth.uid(),
  is_demo           boolean not null default false
);

create index if not exists leads_leads_school_idx on public.leads_leads (school, archived, stage);
create index if not exists leads_leads_inquired_idx on public.leads_leads (school, inquired_at);
create index if not exists leads_leads_follow_idx on public.leads_leads (school, follow_up_on) where archived = false;

create table if not exists public.leads_notes (
  id               uuid primary key default gen_random_uuid(),
  lead_id          uuid not null references public.leads_leads(id) on delete cascade,
  school           text not null check (school in ('Inverness', 'Hoover')),
  body             text not null check (length(trim(body)) > 0),
  kind             text not null default 'note' check (kind in ('note', 'system')),
  created_at       timestamptz not null default now(),
  created_by       uuid default auth.uid(),
  created_by_name  text not null default ''
);
create index if not exists leads_notes_lead_idx on public.leads_notes (lead_id, created_at desc);

-- Keep school on a note in sync with its lead (for RLS).
create or replace function public.leads_notes_school() returns trigger
  language plpgsql set search_path = public as $$
declare v_school text;
begin
  select school into v_school from public.leads_leads where id = new.lead_id;
  if v_school is null then raise exception 'Unknown lead'; end if;
  new.school := v_school;
  if new.created_by is null then new.created_by := auth.uid(); end if;
  if trim(coalesce(new.created_by_name, '')) = '' then
    new.created_by_name := coalesce(public.leads_actor_name(), 'Staff');
  end if;
  return new;
end $$;
drop trigger if exists leads_notes_school on public.leads_notes;
create trigger leads_notes_school before insert or update on public.leads_notes
  for each row execute function public.leads_notes_school();

-- Stamp actor, milestones, required reasons. Do not unset ever_* flags (inquiry-cohort model).
create or replace function public.leads_leads_before() returns trigger
  language plpgsql set search_path = public as $$
declare v_owner text;
begin
  new.student_name := trim(new.student_name);
  new.parent_name := trim(coalesce(new.parent_name, ''));
  new.phone := trim(coalesce(new.phone, ''));
  new.email := trim(coalesce(new.email, ''));
  new.program := trim(coalesce(new.program, ''));
  new.source := trim(coalesce(new.source, ''));
  new.owner_name := trim(coalesce(new.owner_name, ''));
  new.outcome_reason := trim(coalesce(new.outcome_reason, ''));
  new.archive_reason := trim(coalesce(new.archive_reason, ''));
  new.archive_detail := trim(coalesce(new.archive_detail, ''));
  new.scheduled_kind := coalesce(new.scheduled_kind, '');

  if new.owner_id is not null then
    select coalesce(nullif(trim(p.display_name), ''), 'Staff') into v_owner
      from public.profiles p where p.id = new.owner_id;
    if v_owner is not null then new.owner_name := v_owner; end if;
  end if;

  if new.stage in ('contacted_scheduled', 'showed', 'first_class', 'second_class', 'signed')
     or new.scheduled_at is not null then
    new.ever_scheduled := true;
  end if;
  if new.stage in ('showed', 'first_class', 'second_class', 'signed') then
    new.ever_showed := true;
    new.ever_scheduled := true;
  end if;
  if new.stage = 'signed' then
    new.ever_signed := true;
    new.ever_showed := true;
    new.ever_scheduled := true;
  end if;
  if tg_op = 'UPDATE' then
    if old.ever_scheduled then new.ever_scheduled := true; end if;
    if old.ever_showed then new.ever_showed := true; end if;
    if old.ever_signed then new.ever_signed := true; end if;
  end if;

  if new.stage = 'did_not_sign' and new.outcome_reason = '' then
    raise exception 'A reason is required when a family does not sign' using errcode = '23514';
  end if;

  if new.archived then
    if new.archive_reason = '' then
      raise exception 'A reason is required to archive a lead' using errcode = '23514';
    end if;
    if new.archive_reason in ('Did not sign', 'No-show / no reschedule') and new.archive_reason = '' then
      raise exception 'A reason is required for this archive' using errcode = '23514';
    end if;
    if new.archived_at is null then new.archived_at := now(); end if;
    if new.archived_by is null then new.archived_by := auth.uid(); end if;
    if trim(new.archived_by_name) = '' then
      new.archived_by_name := coalesce(public.leads_actor_name(), 'Staff');
    end if;
  else
    -- restore
    if tg_op = 'UPDATE' and old.archived and not new.archived then
      new.archived_at := null;
      new.archived_by := null;
      new.archived_by_name := '';
      -- keep archive_reason as history? clear so a later archive requires a fresh reason
      new.archive_reason := '';
      new.archive_detail := '';
    end if;
  end if;

  new.updated_at := now();
  new.updated_by := auth.uid();
  if tg_op = 'INSERT' and new.created_by is null then new.created_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists leads_leads_before on public.leads_leads;
create trigger leads_leads_before before insert or update on public.leads_leads
  for each row execute function public.leads_leads_before();

create or replace function public.leads_stage_label(p_stage text) returns text
  language sql immutable as $$
  select case p_stage
    when 'lead' then 'Lead'
    when 'contacted_not_scheduled' then 'Contacted — not scheduled'
    when 'contacted_scheduled' then 'Contacted — scheduled'
    when 'no_showed' then 'No Showed'
    when 'showed' then 'Showed'
    when 'first_class' then 'First Class'
    when 'second_class' then 'Second Class'
    when 'signed' then 'Signed'
    when 'did_not_sign' then 'Did not sign'
    else coalesce(p_stage, '')
  end;
$$;

create or replace function public.leads_leads_after() returns trigger
  language plpgsql set search_path = public as $$
declare v_name text;
begin
  if tg_op = 'UPDATE' and old.stage is distinct from new.stage then
    v_name := coalesce(public.leads_actor_name(), 'Staff');
    insert into public.leads_notes (lead_id, school, body, kind, created_by_name)
    values (
      new.id, new.school,
      'Moved from ' || public.leads_stage_label(old.stage) || ' to ' || public.leads_stage_label(new.stage) || '.',
      'system', v_name
    );
  end if;
  if tg_op = 'UPDATE' and (not old.archived) and new.archived then
    v_name := coalesce(public.leads_actor_name(), 'Staff');
    insert into public.leads_notes (lead_id, school, body, kind, created_by_name)
    values (
      new.id, new.school,
      'Archived' || case when new.archive_reason <> '' then ' · ' || new.archive_reason else '' end
        || case when new.archive_detail <> '' then ' — ' || new.archive_detail else '' end || '.',
      'system', v_name
    );
  end if;
  if tg_op = 'UPDATE' and old.archived and not new.archived then
    v_name := coalesce(public.leads_actor_name(), 'Staff');
    insert into public.leads_notes (lead_id, school, body, kind, created_by_name)
    values (new.id, new.school, 'Restored to the active board in ' || public.leads_stage_label(new.stage) || '.', 'system', v_name);
  end if;
  return new;
end $$;
drop trigger if exists leads_leads_after on public.leads_leads;
create trigger leads_leads_after after update on public.leads_leads
  for each row execute function public.leads_leads_after();

-- ---------- RLS ----------
alter table public.leads_leads enable row level security;
alter table public.leads_notes enable row level security;

drop policy if exists leads_leads_select on public.leads_leads;
drop policy if exists leads_leads_insert on public.leads_leads;
drop policy if exists leads_leads_update on public.leads_leads;
drop policy if exists leads_leads_delete on public.leads_leads;
create policy leads_leads_select on public.leads_leads for select to authenticated using (public.leads_can_read(school));
create policy leads_leads_insert on public.leads_leads for insert to authenticated with check (public.leads_school_ok(school));
create policy leads_leads_update on public.leads_leads for update to authenticated using (public.leads_school_ok(school)) with check (public.leads_school_ok(school));
create policy leads_leads_delete on public.leads_leads for delete to authenticated using (public.leads_school_ok(school));

drop policy if exists leads_notes_select on public.leads_notes;
drop policy if exists leads_notes_insert on public.leads_notes;
drop policy if exists leads_notes_update on public.leads_notes;
drop policy if exists leads_notes_delete on public.leads_notes;
create policy leads_notes_select on public.leads_notes for select to authenticated using (public.leads_can_read(school));
create policy leads_notes_insert on public.leads_notes for insert to authenticated with check (public.leads_school_ok(school));
create policy leads_notes_update on public.leads_notes for update to authenticated using (public.leads_school_ok(school)) with check (public.leads_school_ok(school));
create policy leads_notes_delete on public.leads_notes for delete to authenticated using (public.leads_school_ok(school));

revoke all on function public.leads_is_owner(), public.leads_my_schools(), public.leads_school_ok(text),
  public.leads_can_read(text), public.leads_actor_name(), public.leads_staff_for_school(text),
  public.leads_stage_label(text) from public, anon;
grant execute on function public.leads_is_owner(), public.leads_my_schools(), public.leads_school_ok(text),
  public.leads_can_read(text), public.leads_actor_name(), public.leads_staff_for_school(text),
  public.leads_stage_label(text) to authenticated;

revoke all on table public.leads_leads, public.leads_notes from public, anon;
grant select, insert, update, delete on table public.leads_leads, public.leads_notes to authenticated;

alter table public.leads_access enable row level security;
drop policy if exists leads_access_select on public.leads_access;
drop policy if exists leads_access_write on public.leads_access;
create policy leads_access_select on public.leads_access for select to authenticated
  using (user_id = auth.uid() or public.leads_is_owner());
create policy leads_access_write on public.leads_access for all to authenticated
  using (public.leads_is_owner()) with check (public.leads_is_owner());
revoke all on table public.leads_access from public, anon;
grant select, insert, update, delete on table public.leads_access to authenticated;

-- ---------- fictional demo seed (idempotent; example.com only; no real families) ----------
create or replace function public.leads_seed_demo() returns void
  language plpgsql security definer set search_path = public as $$
declare
  -- Chicago wall times stored as timestamptz
  t_nov11_1615 timestamptz := timestamptz '2026-11-11 16:15:00-06';
  t_nov11_1645 timestamptz := timestamptz '2026-11-11 16:45:00-06';
  t_nov11_1715 timestamptz := timestamptz '2026-11-11 17:15:00-06';
  t_nov11_1800 timestamptz := timestamptz '2026-11-11 18:00:00-06';
  t_nov12_1645 timestamptz := timestamptz '2026-11-12 16:45:00-06';
  t_nov17_1700 timestamptz := timestamptz '2026-11-17 17:00:00-06';
begin
  -- Only seed when this school has no demo rows yet.
  if not exists (select 1 from public.leads_leads where school = 'Hoover' and is_demo) then
    insert into public.leads_leads (
      school, student_name, parent_name, phone, email, program, source, owner_name,
      stage, scheduled_at, scheduled_kind, follow_up_on, inquired_at, is_demo, outcome_reason,
      archived, archive_reason, archive_detail, archived_at
    ) values
    -- Active Hoover board (sample families from the approved sketch, plus a few extras for today/scoreboard)
    ('Hoover','Maya Chen','Lisa Chen','(205) 555-0101','maya.chen@example.com','Little Tigers','Website','Front Desk',
      'lead', null, '', null, timestamptz '2026-11-07 15:12:00-06', true, '', false, '', '', null),
    ('Hoover','Jordan Hale','Chris Hale','(205) 555-0102','jordan.hale@example.com','Kids','Walk-in','Front desk',
      'lead', null, '', null, timestamptz '2026-11-09 16:40:00-06', true, '', false, '', '', null),
    ('Hoover','Ava Brooks','Danielle Brooks','(205) 555-0103','ava.brooks@example.com','Little Tigers','Birthday party','Front Desk',
      'contacted_not_scheduled', null, '', date '2026-11-11', timestamptz '2026-11-03 11:00:00-06', true, '', false, '', '', null),
    ('Hoover','Eli Nguyen','Mai Nguyen','(205) 555-0104','eli.nguyen@example.com','Kids','Referral','Front Desk',
      'contacted_not_scheduled', null, '', date '2026-11-08', timestamptz '2026-11-02 18:20:00-06', true, '', false, '', '', null),
    ('Hoover','Noah Patel','Priya Patel','(205) 555-0148','priya.patel@example.com','Kids','Website','Front Desk',
      'contacted_scheduled', t_nov12_1645, 'intro', null, timestamptz '2026-11-07 15:12:00-06', true, '', false, '', '', null),
    ('Hoover','Sofia Reyes','Ana Reyes','(205) 555-0106','sofia.reyes@example.com','Little Tigers','Website','Front desk',
      'contacted_scheduled', t_nov11_1645, 'intro', null, timestamptz '2026-11-05 10:00:00-06', true, '', false, '', '', null),
    ('Hoover','Liam Foster','Brett Foster','(205) 555-0107','liam.foster@example.com','Kids','Facebook','Front Desk',
      'no_showed', null, '', date '2026-11-11', timestamptz '2026-11-01 09:30:00-06', true, '', false, '', '', null),
    ('Hoover','Emma Walsh','Katie Walsh','(205) 555-0108','emma.walsh@example.com','Teens','Referral','Front Desk',
      'showed', timestamptz '2026-11-10 17:30:00-06', 'intro', date '2026-11-12', timestamptz '2026-11-04 13:00:00-06', true, '', false, '', '', null),
    ('Hoover','Caleb Ortiz','Rosa Ortiz','(205) 555-0109','caleb.ortiz@example.com','Kids','Birthday party','Front desk',
      'first_class', t_nov11_1715, 'first_class', null, timestamptz '2026-10-28 14:00:00-05', true, '', false, '', '', null),
    ('Hoover','Harper Diaz','Miguel Diaz','(205) 555-0110','harper.diaz@example.com','Little Tigers','Website','Front Desk',
      'second_class', t_nov11_1800, 'second_class', null, timestamptz '2026-11-02 12:10:00-06', true, '', false, '', '', null),
    ('Hoover','Owen Bennett','Sarah Bennett','(205) 555-0111','owen.bennett@example.com','Kids','Walk-in','Front Desk',
      'signed', timestamptz '2026-11-09 17:00:00-06', 'class', null, timestamptz '2026-11-01 11:45:00-06', true, '', false, '', '', null),
    ('Hoover','Zoe Grant','Tina Grant','(205) 555-0112','zoe.grant@example.com','Teens','Website','Front Desk',
      'did_not_sign', null, '', date '2027-01-05', timestamptz '2026-11-03 16:00:00-06', true, 'Waiting until January', false, '', '', null),
    -- Extra Nov inquiries (off the open board / already archived) so the scoreboard has a fuller cohort
    ('Hoover','Grace Ellison','Tom Ellison','(205) 555-0113','grace.ellison@example.com','Kids','Walk-in','Front Desk',
      'signed', timestamptz '2026-11-08 16:30:00-06', 'class', null, timestamptz '2026-11-02 09:00:00-06', true, '',
      true, 'Enrolled', '', timestamptz '2026-11-11 12:00:00-06'),
    ('Hoover','Nina Vasquez','Elena Vasquez','(205) 555-0114','nina.vasquez@example.com','Teens','Website','Front desk',
      'did_not_sign', null, '', null, timestamptz '2026-11-04 15:00:00-06', true, 'Waiting until January',
      true, 'Waiting', 'Until January', timestamptz '2026-11-10 16:00:00-06'),
    ('Hoover','Marcus Hale','Jen Hale','(205) 555-0115','marcus.hale@example.com','Kids','Referral','Front Desk',
      'no_showed', null, '', null, timestamptz '2026-11-03 10:20:00-06', true, '',
      true, 'No-show / no reschedule', 'Did not return calls', timestamptz '2026-11-04 18:00:00-06'),
    ('Hoover','Theo Parks','Amy Parks','(205) 555-0116','theo.parks@example.com','Kids','Birthday party','Front Desk',
      'showed', timestamptz '2026-11-06 16:00:00-06', 'intro', date '2026-11-13', timestamptz '2026-11-01 14:00:00-06', true, '', false, '', '', null),
    ('Hoover','Ruby Singh','Dev Singh','(205) 555-0117','ruby.singh@example.com','Little Tigers','Website','Front desk',
      'contacted_scheduled', t_nov17_1700, 'trial', null, timestamptz '2026-11-08 11:00:00-06', true, '', false, '', '', null),
    ('Hoover','Leo Martin','Jill Martin','(205) 555-0118','leo.martin@example.com','Kids','Walk-in','Front Desk',
      'signed', timestamptz '2026-11-07 17:00:00-06', 'class', null, timestamptz '2026-11-03 09:40:00-06', true, '', false, '', '', null);

    -- October leftover on archive (not in the November cohort)
    insert into public.leads_leads (
      school, student_name, parent_name, phone, email, program, source, owner_name,
      stage, inquired_at, is_demo, archived, archive_reason, archived_at
    ) values
    ('Hoover','Riley Thompson','Pat Thompson','(205) 555-0119','riley.thompson@example.com','Little Tigers','Website','Front Desk',
      'contacted_not_scheduled', timestamptz '2026-10-12 10:00:00-05', true, true, 'Stale / no reply', timestamptz '2026-10-28 12:00:00-05'),
    ('Hoover','Chloe Park','Min Park','(205) 555-0120','chloe.park@example.com','Kids','Referral','Front Desk',
      'signed', timestamptz '2026-10-02 11:00:00-05', true, true, 'Enrolled', timestamptz '2026-10-15 16:00:00-05');
  end if;

  if not exists (select 1 from public.leads_leads where school = 'Inverness' and is_demo) then
    insert into public.leads_leads (
      school, student_name, parent_name, phone, email, program, source, owner_name,
      stage, scheduled_at, scheduled_kind, follow_up_on, inquired_at, is_demo, outcome_reason,
      archived, archive_reason, archived_at
    ) values
    ('Inverness','Quinn Adler','Sam Adler','(205) 555-0201','quinn.adler@example.com','Kids','Website','Front desk',
      'lead', null, '', null, timestamptz '2026-11-08 13:00:00-06', true, '', false, '', null),
    ('Inverness','Bea Lang','Nora Lang','(205) 555-0202','bea.lang@example.com','Little Tigers','Walk-in','Front desk',
      'contacted_not_scheduled', null, '', date '2026-11-11', timestamptz '2026-11-06 15:30:00-06', true, '', false, '', null),
    ('Inverness','Milo Hart','Eve Hart','(205) 555-0203','milo.hart@example.com','Kids','Birthday party','Front desk',
      'contacted_scheduled', t_nov11_1615, 'intro', null, timestamptz '2026-11-04 10:00:00-06', true, '', false, '', null),
    ('Inverness','Sasha Green','Paul Green','(205) 555-0204','sasha.green@example.com','Teens','Referral','Front desk',
      'showed', timestamptz '2026-11-09 17:00:00-06', 'intro', date '2026-11-14', timestamptz '2026-11-02 16:45:00-06', true, '', false, '', null),
    ('Inverness','Ivy Cole','Dana Cole','(205) 555-0205','ivy.cole@example.com','Kids','Website','Front desk',
      'signed', timestamptz '2026-11-08 16:00:00-06', 'class', null, timestamptz '2026-11-01 12:00:00-06', true, '', false, '', null),
    ('Inverness','Wes Porter','Kim Porter','(205) 555-0206','wes.porter@example.com','Kids','Walk-in','Front desk',
      'did_not_sign', null, '', null, timestamptz '2026-11-05 11:20:00-06', true, 'Scheduling conflict',
      true, 'Did not sign', timestamptz '2026-11-09 15:00:00-06');
  end if;

  -- Cohort flags for families who left Scheduled / Showed (stage alone would not set these)
  update public.leads_leads
     set scheduled_at = timestamptz '2026-11-09 16:30:00-06',
         scheduled_kind = 'intro',
         ever_scheduled = true
   where school = 'Hoover' and is_demo and student_name = 'Liam Foster' and scheduled_at is null;
  update public.leads_leads
     set scheduled_at = timestamptz '2026-11-03 16:00:00-06',
         scheduled_kind = 'intro',
         ever_scheduled = true
   where school = 'Hoover' and is_demo and student_name = 'Marcus Hale' and ever_scheduled = false;
  update public.leads_leads
     set ever_scheduled = true, ever_showed = true
   where is_demo and student_name in ('Zoe Grant', 'Nina Vasquez', 'Wes Porter')
     and ever_showed = false;

  -- Notes for a few demo cards (skip if that lead already has notes)
  insert into public.leads_notes (lead_id, school, body, kind, created_by_name, created_at)
  select l.id, l.school, n.body, n.kind, n.who, n.at
  from public.leads_leads l
  join (values
    ('Hoover','Maya Chen','Asked about Saturday morning classes.','note','Front desk', timestamptz '2026-11-07 15:12:00-06'),
    ('Hoover','Jordan Hale','Picked up a flyer after watching class.','note','Front desk', timestamptz '2026-11-09 16:40:00-06'),
    ('Hoover','Ava Brooks','Left voicemail yesterday. Wants a weekday afternoon.','note','Front Desk', timestamptz '2026-11-10 17:20:00-06'),
    ('Hoover','Eli Nguyen','Interested, evenings only. Call after 6.','note','Front Desk', timestamptz '2026-11-06 18:05:00-06'),
    ('Hoover','Noah Patel','Filled out the website trial form. Looking for after-school times.','note','Front desk', timestamptz '2026-11-07 15:12:00-06'),
    ('Hoover','Noah Patel','Called and booked the intro for Thursday at 4:45. Mom will bring a water bottle and asked about uniforms if he likes the class.','note','Front Desk', timestamptz '2026-11-08 10:04:00-06'),
    ('Hoover','Sofia Reyes','Intro scheduled for today at 4:45 PM.','note','Front desk', timestamptz '2026-11-10 11:00:00-06'),
    ('Hoover','Liam Foster','Missed Monday intro. Offered Wednesday at 4:30.','note','Front Desk', timestamptz '2026-11-10 09:15:00-06'),
    ('Hoover','Emma Walsh','Loved class. Dad asking about tuition tonight.','note','Front Desk', timestamptz '2026-11-10 18:10:00-06'),
    ('Hoover','Caleb Ortiz','First group class Wednesday 5:15. Check in after.','note','Front desk', timestamptz '2026-11-10 14:00:00-06'),
    ('Hoover','Harper Diaz','Second class tonight. Enrollment packet ready.','note','Front Desk', timestamptz '2026-11-11 09:30:00-06'),
    ('Hoover','Owen Bennett','Signed 1–2×/week this evening.','note','Front Desk', timestamptz '2026-11-09 18:20:00-06'),
    ('Hoover','Zoe Grant','Waiting until January. Follow up Jan 5.','note','Front Desk', timestamptz '2026-11-10 16:40:00-06'),
    ('Inverness','Quinn Adler','Website form, asked about after-school Kids class.','note','Front desk', timestamptz '2026-11-08 13:00:00-06'),
    ('Inverness','Bea Lang','Walked in after watching Little Tigers. Call back today.','note','Front desk', timestamptz '2026-11-10 16:00:00-06'),
    ('Inverness','Milo Hart','Intro today at 4:15 PM.','note','Front desk', timestamptz '2026-11-10 11:30:00-06')
  ) as n(school, student, body, kind, who, at)
    on l.school = n.school and l.student_name = n.student and l.is_demo
  where not exists (select 1 from public.leads_notes x where x.lead_id = l.id and x.body = n.body);
end $$;

revoke all on function public.leads_seed_demo() from public, anon, authenticated;
-- Seed is run from the migration (postgres), not from the browser.
