-- Does row-level security actually keep two accounts apart?
--
-- Run against a throwaway database that has had the migrations applied. Every
-- check raises on failure, so with ON_ERROR_STOP the job goes red rather than
-- printing something nobody reads.
--
-- This is the one part of the app where being wrong is not a bug but a breach:
-- a policy that leaks is somebody reading another group's money. It is also
-- the part no unit test can reach, because the rules live in the database.

\set ON_ERROR_STOP on

\set alice '11111111-1111-1111-1111-111111111111'
\set bob   '22222222-2222-2222-2222-222222222222'
\set gone  '33333333-3333-3333-3333-333333333333'
\set carol '44444444-4444-4444-4444-444444444444'

grant usage on schema public, auth to authenticated;
grant all on all tables in schema public to authenticated;
grant all on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

create or replace function expect(label text, got bigint, want bigint)
returns void language plpgsql as $$
begin
  if got is distinct from want then
    raise exception 'FAILED: % — expected %, got %', label, want, got;
  end if;
  raise notice 'ok: %', label;
end
$$;

-- A write the policies must refuse. A refused insert raises; so does an update
-- that would leave its row somewhere the writer can't put it.
create or replace function refused(label text, statement text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'FAILED: % — the write went through', label;
exception when insufficient_privilege then
  raise notice 'ok: %', label;
end
$$;

-- A statement a foreign key must refuse, because the account it names is gone
-- or still has rows.
create or replace function refused_by_key(label text, statement text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'FAILED: % — it went through', label;
exception when foreign_key_violation then
  raise notice 'ok: %', label;
end
$$;

-- ── Alice sets up a day, and keeps a private season of her own ──────────────

set role authenticated;
set request.jwt.claim.sub = :'alice';

insert into groups (id, name, created_at) values ('g1', 'Pine Hollow Society', 1);
insert into players (id, group_id, name, initials, color) values
  ('p1', 'g1', 'Jerry', 'JH', '#8BE0AE'),
  ('p2', 'g1', 'Sam',   'SM', '#E8C46A');
insert into courses (id, name, created_at) values ('c1', 'Pine Hollow', 1);
insert into tees (id, course_id, name, slope, rating) values ('t1', 'c1', 'Blue', 131, 71.8);
insert into tee_holes (tee_id, course_id, number, par, stroke_index, yards) values ('t1', 'c1', 1, 4, 5, 410);
insert into course_greens (course_id, number, middle_lat, middle_lng, source) values ('c1', 1, 45.5, -122.6, 'marked');
insert into course_features (course_id, id, kind, hole, points, source)
  values ('c1', 'osm:way/1', 'bunker', null, '[[45.5, -122.6], [45.5, -122.601], [45.501, -122.6]]', 'osm');
insert into course_hole_notes (course_id, number, text) values ('c1', 1, 'Blind tee shot, aim at the steeple.');
-- The tees as they stood before her last change (#377).
insert into course_versions (course_id, version, tees) values ('c1', 1, '[{"id": "t1", "name": "Blue", "slope": 130, "rating": 71.5, "holes": []}]');
update courses set version = 2 where id = 'c1';
-- Internal out of bounds, for hole 1 only. Only out of bounds may be limited to holes.
insert into course_features (course_id, id, kind, hole, points, holes, source)
  values ('c1', 'map:ob-1', 'outOfBounds', null, '[[45.5, -122.6], [45.6, -122.6]]', '{1}', 'map');
do $$ begin
  insert into course_features (course_id, id, kind, hole, points, holes, source)
    values ('c1', 'map:bunker', 'bunker', null, '[[45.5, -122.6], [45.5, -122.601], [45.501, -122.6]]', '{1}', 'map');
  raise exception 'FAILED: a bunker was limited to holes';
exception when check_violation then raise notice 'ok: only out of bounds is limited to holes';
end $$;
insert into outings (id, group_id, course_id, name, date, started_at, join_code)
  values ('o1', 'g1', 'c1', 'Saturday', 1, 1, 'ABC234');
insert into outing_field (outing_id, player_id) values ('o1', 'p1'), ('o1', 'p2');
insert into rounds (id, group_id, course_id, outing_id, name, started_at)
  values ('r1', 'g1', 'c1', 'o1', 'Group 1', 1);
insert into round_players (round_id, player_id, tee_order) values ('r1', 'p1', 0);
insert into scores (round_id, player_id, hole, strokes) values ('r1', 'p1', 0, 4);
insert into round_games (round_id, key, enabled, stake) values ('r1', 'nassau', true, 500);

-- Nothing to do with the outing. Bob must never see any of this.
insert into groups (id, name, created_at) values ('g9', 'Private fourball', 1);
insert into players (id, group_id, name, initials, color) values ('p9', 'g9', 'Pat', 'PT', '#8BE0AE');
insert into courses (id, name, created_at) values ('c9', 'Somewhere else', 1);
insert into course_greens (course_id, number, middle_lat, middle_lng, source) values ('c9', 1, 44.1, -121.3, 'marked');
insert into course_features (course_id, id, kind, hole, points, source)
  values ('c9', 'osm:way/9', 'water', null, '[[44.1, -121.3], [44.1, -121.301], [44.101, -121.3]]', 'osm');
insert into course_hole_notes (course_id, number, text) values ('c9', 1, 'Private note.');
insert into rounds (id, group_id, course_id, name, started_at)
  values ('r9', 'g9', 'c9', 'Private', 1);
insert into clubs (id, name, carry_yards, position) values ('k1', '7 iron', 150, 0);
insert into bag_settings (usual_score) values ('90s');
-- Her marks, on the shared round and on her own (#296).
insert into marks (id, round_id, hole, lat, lng, accuracy_m, marked_at, kind, club_id) values
  ('m1', 'r1', 1, 45.5, -122.6, 4.5, 1, 'full', 'k1'),
  ('m9', 'r9', 1, 44.1, -121.3, null, 2, 'partial', null);
do $$ begin
  insert into marks (id, round_id, hole, lat, lng, marked_at, kind) values ('m-bad', 'r9', 1, 44.1, -121.3, 3, 'full');
  raise exception 'FAILED: a full swing was marked with no club';
exception when check_violation then raise notice 'ok: a full swing names its club';
end $$;
-- Not shared: nobody holds its code.
insert into outings (id, group_id, course_id, name, date, started_at)
  values ('o9', 'g9', 'c9', 'Private day', 1, 1);
insert into scores (round_id, player_id, hole, strokes) values ('r9', 'p1', 0, 3);

-- ── A stranger, holding no code ─────────────────────────────────────────────

set request.jwt.claim.sub = :'bob';

select expect('stranger sees no outings',  (select count(*) from outings), 0);
select expect('stranger sees no groups',   (select count(*) from groups), 0);
select expect('stranger sees no players',  (select count(*) from players), 0);
select expect('stranger sees no rounds',   (select count(*) from rounds), 0);
select expect('stranger sees no scores',   (select count(*) from scores), 0);
-- The course library is everyone's to read (#378); a hole note is still its author's.
select expect('stranger reads every course',    (select count(*) from courses), 2);
select expect('stranger reads every tee',       (select count(*) from tees), 1);
select expect('stranger reads every card',      (select count(*) from tee_holes), 1);
select expect('stranger reads every green',     (select count(*) from course_greens), 2);
select expect('stranger reads every map',       (select count(*) from course_features), 3);
select expect('stranger reads who made a course', (select count(*) from courses where owner_id = :'alice'), 2);
select expect('stranger reads a course''s earlier versions', (select count(*) from course_versions), 1);
select expect('stranger sees no notes',    (select count(*) from course_hole_notes), 0);
select expect('stranger sees no bag',      (select count(*) from clubs), 0);
select expect('stranger sees no usual score', (select count(*) from bag_settings), 0);
select expect('stranger sees no marks',    (select count(*) from marks), 0);

-- Signed out, nothing: the library is for accounts. Granted here as Supabase grants it.
reset role;
grant usage on schema public to anon;
grant select on courses, tees, tee_holes, course_greens, course_features, course_versions to anon;
set role anon;
select expect('signed out reads no course', (select count(*) from courses), 0);
select expect('signed out reads no tee',    (select count(*) from tees), 0);
select expect('signed out reads no card',   (select count(*) from tee_holes), 0);
select expect('signed out reads no green',  (select count(*) from course_greens), 0);
select expect('signed out reads no map',    (select count(*) from course_features), 0);
select expect('signed out reads no version', (select count(*) from course_versions), 0);
set role authenticated;

-- ── The same stranger, now holding the code ─────────────────────────────────

select join_outing('abc234', 'p2', 'Sam');

select expect('guest sees the shared outing',  (select count(*) from outings where id = 'o1'), 1);
select expect('guest sees the shared round',   (select count(*) from rounds where id = 'r1'), 1);
select expect('guest sees the shared scores',  (select count(*) from scores where round_id = 'r1'), 1);
select expect('guest sees the course',         (select count(*) from courses where id = 'c1'), 1);
select expect('guest sees the tees',           (select count(*) from tees), 1);
select expect('guest sees the card',           (select count(*) from tee_holes), 1);
select expect('guest sees the shared greens',  (select count(*) from course_greens where course_id = 'c1'), 1);
select expect('guest sees the shared map',     (select count(*) from course_features where course_id = 'c1'), 2);
select expect('guest sees the shared notes',   (select count(*) from course_hole_notes where course_id = 'c1'), 1);
select expect('guest sees the field',          (select count(*) from players), 2);
select expect('guest sees the organiser group',(select count(*) from groups where id = 'g1'), 1);

-- and still nothing of the private season
select expect('guest sees no private group',  (select count(*) from groups where id = 'g9'), 0);
select expect('guest sees no private round',  (select count(*) from rounds where id = 'r9'), 0);
select expect('guest sees no private scores', (select count(*) from scores where round_id = 'r9'), 0);
select expect('guest reads her other course from the library', (select count(*) from courses where id = 'c9'), 1);
select expect('guest reads its greens from the library',       (select count(*) from course_greens where course_id = 'c9'), 1);
select expect('guest reads its map from the library',          (select count(*) from course_features where course_id = 'c9'), 1);
select expect('guest sees no private notes',  (select count(*) from course_hole_notes where course_id = 'c9'), 0);
select expect('guest sees no organiser bag',  (select count(*) from clubs), 0);
select expect('guest sees no organiser usual score', (select count(*) from bag_settings), 0);
select expect('guest sees no organiser marks, even on the shared round', (select count(*) from marks), 0);

-- ── What a guest may write ──────────────────────────────────────────────────

insert into scores (round_id, player_id, hole, strokes) values ('r1', 'p2', 0, 5);
update scores set strokes = 6 where round_id = 'r1' and player_id = 'p1' and hole = 0;
select expect('guest scored the shared card',
  (select count(*) from scores where round_id = 'r1' and player_id = 'p2'), 1);
update scores set strokes = null, picked_up = true where round_id = 'r1' and player_id = 'p2' and hole = 0;
select expect('guest marked a pick-up on the shared card',
  (select count(*) from scores where round_id = 'r1' and player_id = 'p2' and picked_up), 1);

-- ── What a guest may not ────────────────────────────────────────────────────

update round_games set stake = 999999 where round_id = 'r1';
update scores set strokes = 99 where round_id = 'r9';
delete from rounds where id = 'r9';
delete from rounds where id = 'r1';
delete from outings where id = 'o1';
update tee_holes set par = 3 where tee_id = 't1';
update tees set slope = 155 where id = 't1';
update course_greens set middle_lat = 0 where course_id = 'c1';
delete from course_greens where course_id = 'c1';
update course_features set kind = 'water' where course_id = 'c1';
delete from course_features where course_id = 'c1';
update course_hole_notes set text = 'Guest was here.' where course_id = 'c1';
delete from course_hole_notes where course_id = 'c1';
update clubs set carry_yards = 300;
delete from clubs;
-- A bag of his own is his to keep, and his alone.
insert into clubs (id, name, carry_yards, position) values ('k2', 'Driver', 260, 0);
select expect('guest sees only his own bag', (select count(*) from clubs), 1);
update bag_settings set usual_score = '70s';
insert into bag_settings (usual_score) values ('100s');
select expect('guest keeps a usual score of his own', (select count(*) from bag_settings), 1);
select refused('guest can''t write the organiser''s usual score', $q$
  insert into bag_settings (owner_id, usual_score) values ('11111111-1111-1111-1111-111111111111', '70s') $q$);
update marks set kind = 'green', club_id = null;
delete from marks;
-- Marks of his own on the shared round are his, and his alone.
insert into marks (id, round_id, hole, lat, lng, accuracy_m, marked_at, kind, club_id)
  values ('m-bob', 'r1', 1, 45.5, -122.6, 6, 3, 'full', 'k2');
select expect('guest sees only his own marks', (select count(*) from marks), 1);
select refused('guest can''t mark for the organiser', $q$
  insert into marks (id, owner_id, round_id, hole, lat, lng, marked_at, kind)
    values ('m-forged', '11111111-1111-1111-1111-111111111111', 'r1', 1, 45.5, -122.6, 4, 'green') $q$);
select refused('guest can''t hand his mark to the organiser', $q$
  update marks set owner_id = '11111111-1111-1111-1111-111111111111' where id = 'm-bob' $q$);
-- A refused insert raises, where a refused update or delete just finds no rows.
select refused('guest can''t draw on the shared course', $q$
  insert into course_features (course_id, id, kind, hole, points, source)
    values ('c1', 'map:guest', 'outOfBounds', null, '[[45.5, -122.6], [45.6, -122.6]]', 'map') $q$);
-- A hole note is its author's (#380): he notes any course, the organiser's holes included,
-- and never in her name.
insert into course_hole_notes (course_id, number, text) values ('c1', 1, 'Lay up short of the creek.');
insert into course_hole_notes (course_id, number, text) values ('c9', 1, 'His note on her other course.');
select expect('a golfer notes any course in the library', (select count(*) from course_hole_notes where owner_id = :'bob'), 2);
select expect('guest reads his own note and the organiser''s on the same hole',
  (select count(*) from course_hole_notes where course_id = 'c1' and number = 1), 2);
select expect('and none of hers on a course she hasn''t shared a day on',
  (select count(*) from course_hole_notes where course_id = 'c9' and owner_id = :'alice'), 0);
select refused('guest can''t write a note in the organiser''s name', $q$
  insert into course_hole_notes (owner_id, course_id, number, text)
    values ('11111111-1111-1111-1111-111111111111', 'c1', 2, 'Forged.') $q$);
select refused('guest can''t hand his note to the organiser', $q$
  update course_hole_notes set owner_id = '11111111-1111-1111-1111-111111111111' where owner_id = auth.uid() and course_id = 'c1' $q$);
select refused('guest can''t add a tee to the shared course', $q$
  insert into tees (id, course_id, name) values ('t-guest', 'c1', 'Guest') $q$);
select refused('guest can''t add a hole to the shared card', $q$
  insert into tee_holes (tee_id, course_id, number, par, stroke_index, yards) values ('t1', 'c1', 2, 4, 1, 400) $q$);
select refused('guest can''t mark a green on the shared course', $q$
  insert into course_greens (course_id, number, middle_lat, middle_lng, source) values ('c1', 2, 45.5, -122.6, 'marked') $q$);
select refused('guest can''t add to the organiser''s roster', $q$
  insert into players (id, group_id, name, initials, color) values ('p-guest', 'g1', 'Guest', 'GU', '#8BE0AE') $q$);
select refused('guest can''t press in the shared round', $q$
  insert into presses (id, round_id, by_player, against_player, start_hole, end_hole, stake) values ('x-guest', 'r1', 'p2', 'p1', 0, 8, 100) $q$);
select refused('guest can''t pick for the wolf in the shared round', $q$
  insert into wolf_picks (round_id, hole, wolf, partner) values ('r1', 1, 'p2', null) $q$);
select refused('guest can''t add a game to the shared round', $q$
  insert into round_games (round_id, key, enabled, stake) values ('r1', 'skins', true, 100) $q$);
select refused('guest can''t join a player to the shared round', $q$
  insert into round_players (round_id, player_id, tee_order) values ('r1', 'p2', 1) $q$);
select refused('guest can''t add to the shared field', $q$
  insert into outing_field (outing_id, player_id) values ('o1', 'p-guest') $q$);
select refused('guest can''t add a round to the shared outing', $q$
  insert into rounds (id, group_id, course_id, outing_id, name, started_at) values ('r-guest', 'g1', 'c1', 'o1', 'Group 2', 1) $q$);
select refused('guest can''t start a round on a private group and course', $q$
  insert into rounds (id, group_id, course_id, name, started_at) values ('r-guest-private', 'g9', 'c9', 'Private', 1) $q$);
select refused('guest can''t set up an outing on a private group and course', $q$
  insert into outings (id, group_id, course_id, name, date, started_at) values ('o-guest', 'g9', 'c9', 'Mine', 1, 1) $q$);
select refused('guest can''t join an outing without its code', $q$
  insert into outing_members (outing_id, user_id) values ('o9', auth.uid()) $q$);
select refused('guest can''t move his membership to another outing', $q$
  update outing_members set outing_id = 'o9' where outing_id = 'o1' and user_id = auth.uid() $q$);
select expect('guest sees no private outing', (select count(*) from outings where id = 'o9'), 0);

-- His own round and outing may be on the group and course he was shared, as
-- he'd play them again; a private player can't be put in his field.
insert into rounds (id, group_id, course_id, name, started_at) values ('r-bob', 'g1', 'c1', 'Rematch', 1);
insert into round_games (round_id, key, enabled, stake) values ('r-bob', 'skins', true, 100);
insert into outings (id, group_id, course_id, name, date, started_at) values ('o-bob', 'g1', 'c1', 'Rematch day', 1, 1);
insert into outing_field (outing_id, player_id) values ('o-bob', 'p2');
select expect('guest plays the shared group and course again', (select count(*) from rounds where id = 'r-bob'), 1);
-- Any course in the library, on a group of his own; but writing it stays with its creator.
insert into groups (id, name, created_at) values ('g-bob', 'His fourball', 1);
insert into rounds (id, group_id, course_id, name, started_at) values ('r-bob-c9', 'g-bob', 'c9', 'Her other course', 1);
insert into outings (id, group_id, course_id, name, date, started_at) values ('o-bob-c9', 'g-bob', 'c9', 'Away day', 1, 1);
select expect('a golfer plays any course in the library', (select count(*) from rounds where id = 'r-bob-c9'), 1);
select expect('and sets a day up on it', (select count(*) from outings where id = 'o-bob-c9'), 1);
update rounds set course_id = 'c1' where id = 'r-bob-c9';
update outings set course_id = 'c1' where id = 'o-bob-c9';
select expect('and moves his round to another course in the library', (select count(*) from rounds where id = 'r-bob-c9' and course_id = 'c1'), 1);
select expect('and his day', (select count(*) from outings where id = 'o-bob-c9' and course_id = 'c1'), 1);
update courses set name = 'Renamed by a stranger' where id = 'c9';
delete from course_greens where course_id = 'c9';
select refused('a golfer can''t add a tee to a course he didn''t create', $q$
  insert into tees (id, course_id, name) values ('t-bob-c9', 'c9', 'Bob') $q$);
select refused('a golfer can''t archive a version of a course he didn''t create', $q$
  insert into course_versions (course_id, version, tees) values ('c9', 1, '[{"id": "x"}]') $q$);
update course_versions set tees = '[{"id": "rewritten"}]' where course_id = 'c1';
delete from course_versions where course_id = 'c1';
select refused('nor take a course for his own', $q$
  insert into courses (id, owner_id, name, created_at) values ('c-forged', '11111111-1111-1111-1111-111111111111', 'Forged', 1) $q$);
select refused('guest can''t field a private player', $q$
  insert into outing_field (outing_id, player_id) values ('o-bob', 'p9') $q$);
-- Nor take a row of his own somewhere he couldn't put it.
insert into courses (id, name, created_at) values ('c-bob', 'His course', 1);
insert into course_greens (course_id, number, middle_lat, middle_lng, source) values ('c-bob', 1, 40, -120, 'marked');
select refused('guest can''t move his green to a private course', $q$
  update course_greens set course_id = 'c9' where course_id = 'c-bob' $q$);
select refused('guest can''t move his game into the shared round', $q$
  update round_games set round_id = 'r1' where round_id = 'r-bob' $q$);
-- A junk claim on the shared card is still his to make.
insert into junk (round_id, hole, player_id, kind) values ('r1', 0, 'p2', 'greenie');
select expect('guest claimed junk on the shared card', (select count(*) from junk where round_id = 'r1' and player_id = 'p2'), 1);

set request.jwt.claim.sub = :'alice';
select expect('shared card untouched',  (select par from tee_holes where tee_id = 't1' and number = 1), 4);
select expect('shared tee untouched',   (select slope from tees where id = 't1'), 131);
select expect('shared green untouched', (select count(*) from course_greens where course_id = 'c1' and middle_lat = 45.5), 1);
select expect('shared map untouched',   (select count(*) from course_features where course_id = 'c1' and kind = 'bunker'), 1);
select expect('guest drew nothing',     (select count(*) from course_features where id = 'map:guest'), 0);
select expect('shared note untouched',  (select count(*) from course_hole_notes where owner_id = :'alice' and course_id = 'c1' and number = 1 and text like 'Blind%'), 1);
select expect('no note in her name',    (select count(*) from course_hole_notes where course_id = 'c1' and number = 2), 0);
select expect('the organiser reads none of her guest''s notes', (select count(*) from course_hole_notes where owner_id = :'bob'), 0);
select expect('roster untouched',       (select count(*) from players where group_id = 'g1'), 2);
select expect('shared course untouched',(select count(*) from tees where course_id = 'c1'), 1);
select expect('no press of his',        (select count(*) from presses where round_id = 'r1'), 0);
select expect('no round of his in her outing', (select count(*) from rounds where outing_id = 'o1'), 1);
select expect('private green untouched',(select count(*) from course_greens where course_id = 'c9'), 1);
select expect('her other course keeps its name', (select count(*) from courses where id = 'c9' and name = 'Somewhere else'), 1);
select expect('her earlier version untouched', (select count(*) from course_versions where course_id = 'c1' and tees -> 0 ->> 'id' = 't1'), 1);
select expect('stake untouched',        (select stake from round_games where round_id = 'r1'), 500);
select expect('private score untouched',(select strokes from scores where round_id = 'r9'), 3);
select expect('private round survived', (select count(*) from rounds where id = 'r9'), 1);
select expect('shared round survived',  (select count(*) from rounds where id = 'r1'), 1);
select expect('outing survived',        (select count(*) from outings where id = 'o1'), 1);
select expect('bag untouched',          (select carry_yards from clubs where id = 'k1'), 150);
select expect('usual score untouched',  (select count(*) from bag_settings where usual_score = '90s'), 1);
select expect('sees only her own bag',  (select count(*) from clubs), 1);
select expect('marks untouched',        (select count(*) from marks where id = 'm1' and kind = 'full' and club_id = 'k1'), 1);
select expect('sees only her own marks, not his on her round', (select count(*) from marks), 2);
-- She changes her own, and his stays as he left it.
update marks set hole = 2;
delete from marks where id = 'm-bob';
select expect('changed her own marks',  (select count(*) from marks where hole = 2), 2);
set request.jwt.claim.sub = :'bob';
select expect('his mark untouched',     (select count(*) from marks where id = 'm-bob' and hole = 1), 1);
set request.jwt.claim.sub = :'alice';

-- The organiser joined her own outing when she shared it, which is the only
-- reason she can see what her guests wrote.
insert into outing_members (outing_id, user_id, role) values ('o1', :'alice', 'organiser')
  on conflict do nothing;
select expect('organiser sees the guest score',
  (select count(*) from scores where round_id = 'r1' and player_id = 'p2'), 1);

-- ── An account that no longer exists ────────────────────────────────────────
-- Its token stays valid for up to an hour after it's deleted, so policies that
-- only compare the row with auth.uid() would let it write.

set request.jwt.claim.sub = :'gone';
select refused_by_key('an unknown account can''t save a group', $q$
  insert into groups (id, name, created_at) values ('g-gone', 'Gone', 1) $q$);
select refused_by_key('an unknown account can''t save a course', $q$
  insert into courses (id, name, created_at) values ('c-gone', 'Gone', 1) $q$);
select refused_by_key('an unknown account can''t save a club', $q$
  insert into clubs (id, name, carry_yards, position) values ('k-gone', '7i', 150, 1) $q$);
select refused_by_key('an unknown account can''t save a mark', $q$
  insert into marks (id, round_id, hole, lat, lng, marked_at, kind) values ('m-gone', 'r1', 1, 45.5, -122.6, 5, 'green') $q$);
select refused_by_key('an unknown account can''t join an outing', $q$
  select join_outing('ABC234', null, 'Gone') $q$);

reset role;

select refused_by_key('an account that still owns rows can''t be deleted', $q$
  delete from auth.users where id = '11111111-1111-1111-1111-111111111111' $q$);
insert into auth.users (id) values (:'carol');
insert into outing_members (outing_id, user_id) values ('o1', :'carol');
select refused_by_key('an account that only holds a membership can''t be deleted', $q$
  delete from auth.users where id = '44444444-4444-4444-4444-444444444444' $q$);

-- Another guest of her day reads her notes on its course, and not a fellow guest's (#380).
set role authenticated;
set request.jwt.claim.sub = :'carol';
select expect('a guest reads the organiser''s note on the day''s course',
  (select count(*) from course_hole_notes where owner_id = :'alice' and course_id = 'c1'), 1);
select expect('and none of a fellow guest''s', (select count(*) from course_hole_notes where owner_id = :'bob'), 0);
set request.jwt.claim.sub = :'gone';
reset role;

-- Read from the catalog, so a new table without the key fails here.
select expect('every owner and member column refuses an unknown account', (
  select count(*)
  from pg_attribute a
  join pg_class t on t.oid = a.attrelid
  join pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'public' and t.relkind = 'r' and not a.attisdropped
    and a.attname in ('owner_id', 'user_id')
    and not exists (
      select 1 from pg_constraint k
      where k.conrelid = t.oid and k.contype = 'f'
        and k.confrelid = 'auth.users'::regclass
        and k.conkey = array[a.attnum]
        and k.confdeltype = 'a'
    )
), 0);

-- Deleting an account looks rows up by these columns, and so do the owner's
-- policies on every pull. Without an index each lookup reads the whole table, and
-- on a large enough one the deletion times out (#242). Read from the catalog, as
-- above, so a new table without the index fails here.
create or replace function led_by_index(tbl regclass, col name)
returns boolean language sql stable as $$
  select exists (
    select 1 from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = tbl and a.attname = col
  )
$$;

select expect('every owner and member column leads an index', (
  select count(*)
  from pg_attribute a
  join pg_class t on t.oid = a.attrelid
  join pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'public' and t.relkind = 'r' and not a.attisdropped
    and a.attname in ('owner_id', 'user_id')
    and not led_by_index(t.oid, a.attname)
), 0);

-- The columns delete_account_data moves onto a guest's copy, read from its own
-- list, so one added there without an index fails here too.
create temporary table rewritten as
  select m[1] as table_name, m[2] as column_name
  from regexp_matches(
    pg_get_functiondef('delete_account_data'::regproc),
    '\(''(\w+)'', ''(\w+)'', ''(?:player|tee|group|course)''\)', 'g') m;
select expect('the columns the deletion rewrites are read from it', (
  select (count(*) > 0)::int from rewritten), 1);
select expect('every column the deletion rewrites leads an index', (
  select count(*) from rewritten
  where not led_by_index(table_name::regclass, column_name)
), 0);

-- ── Move notices ────────────────────────────────────────────────────────────
-- What an organiser's deletion leaves each guest. Only the clean-up writes them.

insert into move_notices (user_id, kind, from_id, to_id) values
  (:'alice', 'group', 'g-gone', 'g-alices'),
  (:'bob', 'group', 'g-gone', 'g-bobs'),
  (:'bob', 'outing', 'o-gone', null);

set role authenticated;
set request.jwt.claim.sub = :'bob';
select expect('a guest reads their own notices', (select count(*) from move_notices), 2);
select expect('and only theirs', (select count(*) from move_notices where user_id = :'alice'), 0);
select refused('a client can''t write a notice', $q$
  insert into move_notices (kind, from_id, to_id) values ('group', 'g-other', 'g-mine') $q$);
select refused('a client can''t write one for someone else', $q$
  insert into move_notices (user_id, kind, from_id, to_id)
  values ('11111111-1111-1111-1111-111111111111', 'group', 'g-other', 'g-theirs') $q$);
update move_notices set to_id = 'g-changed' where kind = 'group';
delete from move_notices;
reset role;
select expect('a client can''t change or remove one', (
  select count(*) from move_notices where to_id is distinct from 'g-changed'), 3);

select refused_by_key('an account that only holds a notice can''t be deleted', $q$
  delete from auth.users where id = '22222222-2222-2222-2222-222222222222' $q$);

-- ── Changes from any golfer, and suggestions (#381) ─────────────────────────
-- Carol holds the admin role, granted as the service role grants it. Bob created none
-- of these courses: he goes through edit_course, never the course tables.

insert into admins (account) values (:'carol');

set role authenticated;
set request.jwt.claim.sub = :'bob';
select expect('a golfer isn''t the admin', is_admin()::int, 0);
select expect('and reads no one''s role', (select count(*) from admins), 0);

-- Filling a gap goes straight in, with a new version; changing a set value is a suggestion.
select edit_course('c9', '[{"kind": "course", "field": "location", "from": null, "to": {"lat": 44.1, "lng": -121.3}}]');
select expect('a gap he fills goes straight in', (select count(*) from courses where id = 'c9' and lat = 44.1), 1);
select expect('and moves the course to a new version', (select version from courses where id = 'c9'), 2);
select expect('archiving the tees as they stood', (select count(*) from course_versions where course_id = 'c9' and version = 1), 1);
select edit_course('c1', '[{"kind": "hole", "tee": "t1", "number": 1, "field": "par", "from": 4, "to": 5}, {"kind": "tee", "tee": "t1", "field": "name", "from": "Blue", "to": "Navy"}]');
select expect('a set value he changes waits as one suggestion', (select count(*) from course_suggestions where course_id = 'c1' and status = 'waiting' and jsonb_array_length(changes) = 2), 1);
select expect('and the course is unchanged', (select par from tee_holes where tee_id = 't1' and number = 1), 4);
select refused('he can''t make himself the admin', $q$
  insert into admins (account) values ('22222222-2222-2222-2222-222222222222') $q$);
-- A claimed gap over a set value isn't one: the server checks what's there.
select edit_course('c1', '[{"kind": "tee", "tee": "t1", "field": "slope", "from": null, "to": 99}]');
select expect('a forged gap over a set value waits as a suggestion', (select slope from tees where id = 't1'), 131);
select expect('replacing what is there', (select count(*) from course_suggestions where changes @> '[{"field": "slope", "from": 131, "to": 99}]'), 1);
-- An added tee goes straight in, owned with the course.
select edit_course('c9', '[{"kind": "newTee", "tee": {"id": "t-bob-new", "name": "Gold", "slope": null, "rating": null, "holes": [{"number": 1, "par": 3, "strokeIndex": 1, "yards": 150}]}}]');
select expect('a tee he adds goes straight in, the course''s', (select count(*) from tees where id = 't-bob-new' and owner_id = :'alice'), 1);
select expect('with its card', (select count(*) from tee_holes where tee_id = 't-bob-new'), 1);
select refused('he can''t write a suggestion directly', $q$
  insert into course_suggestions (id, course_id, changes) values ('s-forged', 'c1', '[{"kind": "course"}]') $q$);
select refused('nor approve one', $q$ select approve_suggestion((select id from course_suggestions limit 1)) $q$);
select refused('nor decline one', $q$ select decline_suggestion((select id from course_suggestions limit 1), 'No.') $q$);
update course_suggestions set status = 'approved';
select expect('nor mark one approved', (select count(*) from course_suggestions where status = 'approved'), 0);

set request.jwt.claim.sub = :'alice';
select expect('another golfer doesn''t see his suggestion', (select count(*) from course_suggestions), 0);

-- The admin approves it whole, with a new version, and declines another with a reason.
set request.jwt.claim.sub = :'carol';
select expect('the admin reads every waiting suggestion', (select count(*) from course_suggestions where status = 'waiting'), 2);
select approve_suggestion((select id from course_suggestions where course_id = 'c1' and changes @> '[{"field": "name"}]'));
select expect('approving applies every change', (select count(*) from tee_holes h join tees t on t.id = h.tee_id where t.name = 'Navy' and h.number = 1 and h.par = 5), 1);
select expect('as a new version', (select version from courses where id = 'c1'), 3);
select expect('and marks it approved', (select count(*) from course_suggestions where status = 'approved'), 1);

set request.jwt.claim.sub = :'bob';
select edit_course('c1', '[{"kind": "hole", "tee": "t1", "number": 1, "field": "par", "from": 4, "to": 3}]');
select edit_course('c1', '[{"kind": "tee", "tee": "t1", "field": "slope", "from": 131, "to": 120}]');
set request.jwt.claim.sub = :'carol';
select approve_suggestion((select id from course_suggestions where status = 'waiting' and changes @> '[{"field": "par"}]'));
select expect('a suggestion whose old value changed is refused, and keeps waiting with the conflict',
  (select count(*) from course_suggestions where status = 'waiting' and conflict like 'par changed since%'), 1);
select expect('and changes nothing', (select par from tee_holes where tee_id = 't1' and number = 1), 5);
select decline_suggestion((select id from course_suggestions where status = 'waiting' and changes @> '[{"field": "slope", "to": 120}]'), 'The card says 131.');
-- The admin's own change goes straight in, a set value included.
select edit_course('c9', '[{"kind": "course", "field": "name", "from": "Somewhere else", "to": "Renamed by the admin"}]');
select expect('the admin changes a set value directly', (select count(*) from courses where id = 'c9' and name = 'Renamed by the admin'), 1);

set request.jwt.claim.sub = :'bob';
select expect('he sees it declined, with the reason', (select count(*) from course_suggestions where status = 'declined' and reason = 'The card says 131.'), 1);

-- ── Searching the library (#383) ─────────────────────────────────────────────
select expect('a golfer finds a course someone else created by part of its name', (select count(*) from search_courses('pine holl')), 1);
select expect('with its tee names', (select count(*) from search_courses('pine holl') where tees = '{Navy}'), 1);
select expect('and its distance, when both ends have a location', (select round(km)::int from search_courses('renamed', 44.1, -121.3)), 0);
select expect('a typed wildcard is a letter', (select count(*) from search_courses('%')), 0);
reset role;
grant execute on function search_courses(text, double precision, double precision) to anon;
set role anon;
select expect('signed out, the search finds nothing', (select count(*) from search_courses('pine holl')), 0);
reset role;

-- ── Scorecard scans (#384) ───────────────────────────────────────────────────
-- Only the read-scorecard function counts them, with the service role.
select take_scorecard_scan(:'bob') from generate_series(1, 9);
select expect('the 10th scan of the day leaves none', take_scorecard_scan(:'bob'), 0);
select expect('and the 11th is refused', take_scorecard_scan(:'bob'), null);
select expect('without counting it', (select scans from scorecard_scans where account = :'bob'), 10);
select give_back_scorecard_scan(:'bob');
select expect('a scan given back can be taken again', take_scorecard_scan(:'bob'), 0);
select expect('another account has its own 10', take_scorecard_scan(:'alice'), 9);
-- This script grants every table and function to `authenticated` at the top, which
-- undoes the migration's revokes; the integration suite proves those on a real stack.
-- Here, with no policy on the table, row-level security alone still keeps it shut.
set role authenticated;
set request.jwt.claim.sub = :'bob';
select expect('a golfer reads no count, his own included', (select count(*) from scorecard_scans), 0);
update scorecard_scans set scans = 0;
delete from scorecard_scans;
reset role;
select expect('nor resets or deletes one', (select scans from scorecard_scans where account = :'bob'), 10);

-- ── A posted round keeps its course version (#379) ───────────────────────────
-- Her private round is on a course that has changed since. She can move it on
-- while it's being played, never once it's posted.
set role authenticated;
set request.jwt.claim.sub = :'alice';
update rounds set course_version = 2 where id = 'r9';
select expect('the organiser moves a round being played onto a newer version', (select course_version from rounds where id = 'r9'), 2);
update rounds set status = 'completed', completed_at = 2 where id = 'r9';
do $$ begin
  update rounds set course_version = 3 where id = 'r9';
  raise exception 'FAILED: a posted round moved to another course version';
exception when check_violation then raise notice 'ok: a posted round''s course version never changes';
end $$;
select expect('and it stays on the version it was posted on', (select course_version from rounds where id = 'r9'), 2);
update rounds set name = 'Renamed after posting' where id = 'r9';
select expect('while the rest of a posted round still saves', (select count(*) from rounds where id = 'r9' and name = 'Renamed after posting'), 1);
-- Reopened, it's being played again, and can move.
update rounds set status = 'active', completed_at = null, course_version = 3 where id = 'r9';
select expect('a reopened round moves again', (select course_version from rounds where id = 'r9'), 3);
reset role;

-- ── The admin deletes courses and merges duplicates (#382) ───────────────────
-- Alice typed the same course in twice. Her duplicate is on its second version, with a
-- round posted on the first, one being played on the second and one from before
-- versions; the course she keeps is on its first, with a round posted and one being
-- played. Each copy has notes, hers clashing on hole 1. A third entry is junk.
set role authenticated;
set request.jwt.claim.sub = :'alice';
insert into courses (id, name, created_at) values ('c-keep', 'Cedar Ridge', 1), ('c-dup', 'Cedar Ridge GC', 1), ('c-junk', 'asdf', 1);
insert into tees (id, course_id, name, slope, rating) values ('t-keep', 'c-keep', 'White', 120, 69.0), ('t-dup', 'c-dup', 'White', 121, 69.1);
insert into tee_holes (tee_id, course_id, number, par, stroke_index, yards) values ('t-dup', 'c-dup', 1, 4, 1, 400);
-- Only the duplicate has a map; both placed hole 1's green.
insert into course_greens (course_id, number, middle_lat, middle_lng, source) values
  ('c-keep', 1, 46.0, -122.0, 'marked'), ('c-dup', 1, 46.1, -122.1, 'marked'), ('c-dup', 2, 46.2, -122.2, 'marked');
insert into course_features (course_id, id, kind, hole, points, source)
  values ('c-dup', 'osm:way/77', 'water', null, '[[46.0, -122.0], [46.0, -122.001], [46.001, -122.0]]', 'osm');
insert into course_versions (course_id, version, tees) values ('c-dup', 1, '[{"id": "t-dup", "name": "White", "slope": 119, "rating": 68.8, "holes": []}]');
update courses set version = 2 where id = 'c-dup';
insert into course_versions (course_id, version, tees) values ('c-junk', 1, '[]');
insert into rounds (id, group_id, course_id, name, started_at, status, completed_at, course_version) values
  ('r-dup-posted', 'g9', 'c-dup', 'Posted on the duplicate', 1, 'completed', 2, 1),
  ('r-dup-playing', 'g9', 'c-dup', 'Playing the duplicate', 1, 'active', null, 2),
  ('r-dup-old', 'g9', 'c-dup', 'From before versions', 1, 'completed', 2, null),
  ('r-keep-posted', 'g9', 'c-keep', 'Posted on the kept one', 1, 'completed', 2, 1),
  ('r-keep-playing', 'g9', 'c-keep', 'Playing the kept one', 1, 'active', null, 1);
insert into outings (id, group_id, course_id, name, date, started_at) values ('o-dup', 'g9', 'c-dup', 'On the duplicate', 1, 1);
insert into course_hole_notes (course_id, number, text) values
  ('c-keep', 1, 'Aim left.'), ('c-keep', 2, 'Long.'), ('c-dup', 1, 'Wind off the lake.');
set request.jwt.claim.sub = :'bob';
insert into course_hole_notes (course_id, number, text) values ('c-dup', 3, 'Two-tier green.');

select refused('a golfer can''t delete a course', $q$ select delete_course('c-junk') $q$);
select refused('nor merge two', $q$ select merge_courses('c-dup', 'c-keep') $q$);
select expect('and both are still there', (select count(*) from courses where id in ('c-junk', 'c-dup')), 2);

set request.jwt.claim.sub = :'carol';
do $$ begin
  perform delete_course('c-dup');
  raise exception 'FAILED: a course with rounds on it was deleted';
exception when restrict_violation then raise notice 'ok: deleting a course with a round on it is refused';
end $$;
select delete_course('c-junk');
select expect('a course with no round goes', (select count(*) from courses where id = 'c-junk'), 0);
select expect('with its versions', (select count(*) from course_versions where course_id = 'c-junk'), 0);
select expect('and the library says it was removed', (select count(*) from course_removals where removed = 'c-junk' and kept is null), 1);

do $$ begin
  perform merge_courses('c-keep', 'c-keep');
  raise exception 'FAILED: a course merged into itself';
exception when check_violation then raise notice 'ok: a course can''t merge into itself';
end $$;
select merge_courses('c-dup', 'c-keep');
-- What moved, read whole, as no single golfer can.
reset role;
select expect('the duplicate goes', (select count(*) from courses where id = 'c-dup'), 0);
select expect('with its tees', (select count(*) from tees where course_id = 'c-dup'), 0);
select expect('every round on it moves to the kept course', (select count(*) from rounds where course_id = 'c-keep'), 5);
select expect('the kept course archives its own tees, then each of the duplicate''s versions', (select count(*) from course_versions where course_id = 'c-keep'), 3);
select expect('and moves to a version after them', (select version from courses where id = 'c-keep'), 4);
select expect('a posted round keeps the tees it was played on',
  (select (v.tees -> 0 ->> 'slope')::int from rounds r join course_versions v on v.course_id = r.course_id and v.version = r.course_version where r.id = 'r-dup-posted'), 119);
select expect('a round being played stays on the card it started on',
  (select (v.tees -> 0 ->> 'id' = 't-dup')::int from rounds r join course_versions v on v.course_id = r.course_id and v.version = r.course_version where r.id = 'r-dup-playing'), 1);
select expect('a round from before versions keeps the duplicate''s card as it stood',
  (select course_version from rounds where id = 'r-dup-old'), 3);
select expect('the kept course''s posted round stays where it was', (select course_version from rounds where id = 'r-keep-posted'), 1);
select expect('and its round being played moves up with it, on the same tees', (select course_version from rounds where id = 'r-keep-playing'), 4);
select expect('the outing moves', (select count(*) from outings where id = 'o-dup' and course_id = 'c-keep'), 1);
select expect('its greens fill the holes the kept course hadn''t placed', (select count(*) from course_greens where course_id = 'c-keep'), 2);
select expect('without moving a green the kept course has', (select round(middle_lat * 10)::bigint from course_greens where course_id = 'c-keep' and number = 1), 460);
select expect('and its map comes too', (select count(*) from course_features where course_id = 'c-keep' and id = 'osm:way/77'), 1);
select expect('a golfer''s notes on both join on the hole they share',
  (select count(*) from course_hole_notes where course_id = 'c-keep' and number = 1 and text = E'Aim left.\nWind off the lake.'), 1);
select expect('and another golfer''s note moves', (select count(*) from course_hole_notes where course_id = 'c-keep' and owner_id = :'bob' and number = 3), 1);
select expect('the library says where it went', (select count(*) from course_removals where removed = 'c-dup' and kept = 'c-keep' and kept_was = 1 and removed_was = 2), 1);
set role authenticated;
set request.jwt.claim.sub = :'carol';
do $$ begin
  perform merge_courses('c-dup', 'c-keep');
  raise exception 'FAILED: a removed course merged again';
exception when no_data_found then raise notice 'ok: a removed course can''t merge again';
end $$;

set request.jwt.claim.sub = :'bob';
select expect('every golfer reads what was removed', (select count(*) from course_removals), 2);
select refused('and can''t write it', $q$ insert into course_removals (removed, kept) values ('c1', 'c9') $q$);
set request.jwt.claim.sub = :'alice';
do $$ begin
  insert into courses (id, name, created_at) values ('c-dup', 'Back from a phone', 1);
  raise exception 'FAILED: a removed course came back';
exception when check_violation then raise notice 'ok: a removed course can''t be put back';
end $$;
do $$ begin
  update rounds set course_id = 'c9', course_version = 2 where id = 'r-keep-posted';
  raise exception 'FAILED: a posted round moved course outside a merge';
exception when check_violation then raise notice 'ok: outside a merge, a posted round still keeps its version';
end $$;
reset role;

-- ── The server's switches (#387) ───────────────────────────────────────────
-- Only the Edge Functions read them, with the service role. With no policy on the
-- table, row-level security alone keeps every golfer from reading or turning one on.
select expect('the online lookup starts off', (select count(*) from server_switches where name = 'golfcourseapi_lookup' and not enabled), 1);
set role authenticated;
set request.jwt.claim.sub = :'bob';
select expect('a golfer reads no switch', (select count(*) from server_switches), 0);
update server_switches set enabled = true;
select refused('nor adds one', $q$ insert into server_switches (name, enabled) values ('bobs_switch', true) $q$);
reset role;
select expect('nor turns one on', (select count(*) from server_switches where enabled), 0);
