-- Lead Funnel: Future Follow Up. Additive only (new leads_followup_funnels table, new columns on leads_leads,
-- new leads_* functions/triggers/policies). Nothing outside leads_* is touched.

create table if not exists public.leads_followup_funnels (
  id          uuid primary key default gen_random_uuid(),
  school      text not null check (school in ('Inverness', 'Hoover')),
  title       text not null check (length(trim(title)) > 0),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists leads_followup_funnels_title_uq on public.leads_followup_funnels (school, lower(trim(title)));

alter table public.leads_leads
  add column if not exists followup_funnel_id uuid references public.leads_followup_funnels(id) on delete restrict,
  add column if not exists followup_date date,
  add column if not exists followup_note text not null default '',
  add column if not exists followup_parked_at timestamptz;
create index if not exists leads_leads_followup_idx on public.leads_leads (school, followup_funnel_id, followup_date) where followup_funnel_id is not null;

-- Who may create / rename / delete funnels: owner, head instructors, administrators for a school they can access.
create or replace function public.leads_can_manage_followup(p_school text) returns boolean
  language sql stable security definer set search_path = public as $$
  select public.leads_school_ok(p_school)
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('owner', 'head_instructor', 'administrator'));
$$;
revoke all on function public.leads_can_manage_followup(text) from public, anon;
grant execute on function public.leads_can_manage_followup(text) to authenticated;

create or replace function public.leads_followup_funnels_guard() returns trigger
  language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.leads_leads l where l.followup_funnel_id = old.id) then
      raise exception 'This follow-up funnel still has leads in it. Move them first.' using errcode = '23503';
    end if;
    return old;
  end if;
  new.title := trim(new.title);
  new.updated_at := now();
  if tg_op = 'UPDATE' then new.school := old.school; end if;
  return new;
end $$;
drop trigger if exists leads_followup_funnels_guard on public.leads_followup_funnels;
create trigger leads_followup_funnels_guard before insert or update or delete on public.leads_followup_funnels
  for each row execute function public.leads_followup_funnels_guard();

-- A parked lead needs a date and a funnel from its own school; an unparked lead carries no follow-up data.
create or replace function public.leads_leads_followup_check() returns trigger
  language plpgsql set search_path = public as $$
begin
  if new.followup_funnel_id is null then
    new.followup_date := null;
    new.followup_note := '';
    new.followup_parked_at := null;
  else
    if new.followup_date is null then
      raise exception 'A follow-up date is required.' using errcode = '23514';
    end if;
    if not exists (select 1 from public.leads_followup_funnels f where f.id = new.followup_funnel_id and f.school = new.school) then
      raise exception 'That follow-up funnel belongs to a different school.' using errcode = '23514';
    end if;
    new.followup_note := trim(coalesce(new.followup_note, ''));
    if tg_op = 'INSERT' or old.followup_funnel_id is null then new.followup_parked_at := coalesce(new.followup_parked_at, now()); end if;
  end if;
  return new;
end $$;
drop trigger if exists leads_leads_followup_check on public.leads_leads;
create trigger leads_leads_followup_check before insert or update on public.leads_leads
  for each row execute function public.leads_leads_followup_check();

alter table public.leads_followup_funnels enable row level security;
drop policy if exists leads_followup_funnels_select on public.leads_followup_funnels;
drop policy if exists leads_followup_funnels_insert on public.leads_followup_funnels;
drop policy if exists leads_followup_funnels_update on public.leads_followup_funnels;
drop policy if exists leads_followup_funnels_delete on public.leads_followup_funnels;
create policy leads_followup_funnels_select on public.leads_followup_funnels for select to authenticated using (public.leads_can_read(school));
create policy leads_followup_funnels_insert on public.leads_followup_funnels for insert to authenticated with check (public.leads_can_manage_followup(school));
create policy leads_followup_funnels_update on public.leads_followup_funnels for update to authenticated using (public.leads_can_manage_followup(school)) with check (public.leads_can_manage_followup(school));
create policy leads_followup_funnels_delete on public.leads_followup_funnels for delete to authenticated using (public.leads_can_manage_followup(school));
revoke all on table public.leads_followup_funnels from public, anon;
grant select, insert, update, delete on table public.leads_followup_funnels to authenticated;

insert into public.leads_followup_funnels (school, title, sort_order)
select s.school, t.title, t.ord
from (values ('Inverness'), ('Hoover')) as s(school)
cross join (values ('Too young', 1), ('Too busy', 2), ('Not the right season', 3)) as t(title, ord)
on conflict do nothing;
