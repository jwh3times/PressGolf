-- The admin deletes courses and merges duplicates (#382, ADR 0001).
--
-- The maintainer keeps the course library clean. Deleting a course is refused while a
-- round or an outing is on it, so no round loses the course it was played on. Merging
-- two entries for the same real course moves every round, outing and hole note on the
-- removed one to the kept one, in one transaction, and the removed course goes. Its
-- greens and map fill what the kept course hasn't placed. Suggestions still waiting on
-- it go with it: they name its tees, which the kept course doesn't have.
--
-- A round keeps the tees it was played on: the kept course archives its own tees as
-- they stand, takes the removed course's versions after them, and moves to a version
-- after those, its tees unchanged. With the kept course on version K and the removed
-- one on M, the removed course's version v becomes the kept course's K + v, and the
-- kept course goes to K + M + 1. Its rounds being played on K move up with it, so
-- nothing reads as changed for them; posted ones stay on K, which holds the same tees.
--
-- `course_removals` tells phones what went, so a phone holding a removed course can
-- swap it for the kept one (or drop a deleted one) before it next pushes, and never
-- puts it back. A course merged and later merged again keeps a row for each step,
-- which a phone follows in turn.

create table course_removals (
  removed     text primary key check (length(removed) between 1 and 100),
  -- Null when the course was deleted. Not a foreign key: the kept course may go later.
  kept        text check (length(kept) between 1 and 100),
  -- The versions each course was on at the merge, so a phone can renumber its rounds.
  kept_was    integer check (kept_was >= 1),
  removed_was integer check (removed_was >= 1),
  removed_at  timestamptz not null default now(),
  check ((kept is null) = (kept_was is null) and (kept is null) = (removed_was is null))
);

create index course_removals_kept_idx on course_removals (kept);

-- Read by every signed-in account, which may hold any library course. Only the
-- functions below write it.
alter table course_removals enable row level security;
create policy "signed in reads what was removed" on course_removals for select to authenticated using (true);

-- A removed course never comes back, as from a phone that still holds it.
create or replace function removed_course_stays_removed()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (select 1 from course_removals where removed = new.id) then
    raise exception 'This course was removed from the library.' using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger removed_course_stays_removed
  before insert on courses
  for each row execute function removed_course_stays_removed();

-- As 20261205032540_posted_round_keeps_its_version.sql left it, and a merge may move a
-- posted round onto the kept course's version holding the tees it was played on.
create or replace function posted_round_keeps_its_version()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.status = 'completed' and new.status = 'completed'
     and new.course_version is distinct from old.course_version
     and not exists (select 1 from course_removals
                     where removed = old.course_id and kept = new.course_id) then
    raise exception 'A posted round keeps the course version it was played on.'
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger posted_round_keeps_its_version on rounds;
create trigger posted_round_keeps_its_version
  before update of course_id, course_version on rounds
  for each row execute function posted_round_keeps_its_version();

create or replace function delete_course(target text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Only the admin deletes a course.' using errcode = '42501';
  end if;
  perform 1 from courses where id = target for update;
  if not found then
    raise exception 'That course isn''t in the library.' using errcode = 'P0002';
  end if;
  if exists (select 1 from rounds where course_id = target) or exists (select 1 from outings where course_id = target) then
    raise exception 'Rounds are played on this course, so it can''t be deleted. Merge it into another instead.'
      using errcode = '23001';
  end if;
  insert into course_removals (removed) values (target);
  -- Its tees, cards, versions, greens, map, notes and suggestions go with it.
  delete from courses where id = target;
end
$$;

create or replace function merge_courses(remove_id text, keep_id text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  kept_now integer;
  removed_now integer;
  kept_owner uuid;
begin
  if not is_admin() then
    raise exception 'Only the admin merges courses.' using errcode = '42501';
  end if;
  if remove_id = keep_id then
    raise exception 'A course can''t be merged into itself.' using errcode = '23514';
  end if;
  -- Locked in id order, so two merges of the same pair can't wait on each other.
  perform 1 from courses where id in (remove_id, keep_id) order by id for update;
  select version, owner_id into kept_now, kept_owner from courses where id = keep_id;
  select version into removed_now from courses where id = remove_id;
  if kept_now is null or removed_now is null then
    raise exception 'Both courses must be in the library.' using errcode = 'P0002';
  end if;

  -- First, so the posted rounds below may move.
  insert into course_removals (removed, kept, kept_was, removed_was)
  values (remove_id, keep_id, kept_now, removed_now);

  -- The kept course's tees as they stand, then each of the removed course's versions.
  insert into course_versions (course_id, owner_id, version, tees)
  values (keep_id, kept_owner, kept_now, course_tees_json(keep_id))
  on conflict (course_id, version) do nothing;
  insert into course_versions (course_id, owner_id, version, tees)
  select keep_id, kept_owner, kept_now + version, tees from course_versions where course_id = remove_id;
  insert into course_versions (course_id, owner_id, version, tees)
  values (keep_id, kept_owner, kept_now + removed_now, course_tees_json(remove_id))
  on conflict (course_id, version) do nothing;
  update courses set version = kept_now + removed_now + 1, updated_at = now() where id = keep_id;

  update rounds set course_version = kept_now + removed_now + 1
  where course_id = keep_id and status = 'active' and course_version = kept_now;
  -- A round from before versions played the removed course as it stood.
  update rounds set course_id = keep_id, course_version = kept_now + coalesce(course_version, removed_now)
  where course_id = remove_id;
  update outings set course_id = keep_id where course_id = remove_id;

  -- Its greens and map, where the kept course has none of its own.
  update course_greens set course_id = keep_id
  where course_id = remove_id and number not in (select number from course_greens where course_id = keep_id);
  update course_features set course_id = keep_id
  where course_id = remove_id and id not in (select id from course_features where course_id = keep_id);

  -- A golfer with a note on the same hole of both keeps both, when they fit in one.
  update course_hole_notes k set text = k.text || E'\n' || r.text
  from course_hole_notes r
  where k.course_id = keep_id and r.course_id = remove_id
    and r.owner_id = k.owner_id and r.number = k.number
    and k.text <> r.text and char_length(k.text) + 1 + char_length(r.text) <= 280;
  insert into course_hole_notes (course_id, owner_id, number, text)
  select keep_id, owner_id, number, text from course_hole_notes where course_id = remove_id
  on conflict (course_id, owner_id, number) do nothing;

  -- Its tees, cards, versions, greens, map, notes and suggestions go with it.
  delete from courses where id = remove_id;
end
$$;

revoke execute on function delete_course(text), merge_courses(text, text) from public, anon;
grant execute on function delete_course(text), merge_courses(text, text) to authenticated;
