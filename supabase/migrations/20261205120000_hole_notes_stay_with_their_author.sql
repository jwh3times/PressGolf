-- Hole notes stay with the golfer who wrote them (#380, docs/adr/0001-one-course-record-with-versions.md).
--
-- A course is the library's now, but a hole note is one golfer's, written for
-- their own group: "Blind tee shot, aim at the steeple." So a note is keyed by
-- course and account, and any golfer notes any course in the library. Its author
-- reads it, and so does a guest of an outing the author organises on that
-- course; nobody else does, whoever else plays the course. Deleting an account
-- already takes its notes, with every row it owns.

alter table course_hole_notes drop constraint course_hole_notes_pkey;
alter table course_hole_notes add primary key (course_id, owner_id, number);

-- Whether `author` organises an outing on `target_course` that this account is in.
-- Security definer, as `shared_course` is, so the outing and its members needn't be
-- readable for the policy to see them.
create or replace function organiser_shares_notes(author uuid, target_course text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from outings o
    join outing_members m on m.outing_id = o.id
    where o.owner_id = author and o.course_id = target_course and m.user_id = auth.uid()
  );
$$;

drop policy "owner writes" on course_hole_notes;
drop policy "owner updates" on course_hole_notes;
drop policy "guests read shared notes" on course_hole_notes;

create policy "owner writes" on course_hole_notes for insert with check (owner_id = auth.uid());
create policy "owner updates" on course_hole_notes for update
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "the organiser's guests read" on course_hole_notes for select
  using (organiser_shares_notes(owner_id, course_id));
