-- A posted round keeps its course version (#379, docs/adr/0001-one-course-record-with-versions.md).
--
-- The organiser can move a round that hasn't been posted onto its course's newest
-- version, as when a stroke-index fix is approved mid-round. Once posted, the round
-- settles from the version it was played on for good, so its result and the season
-- ledger never change when the course does. Reopening a round makes it one being
-- played again, which can move.

create or replace function posted_round_keeps_its_version()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.status = 'completed' and new.status = 'completed'
     and new.course_version is distinct from old.course_version then
    raise exception 'A posted round keeps the course version it was played on.'
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

create trigger posted_round_keeps_its_version
  before update of course_version on rounds
  for each row execute function posted_round_keeps_its_version();
