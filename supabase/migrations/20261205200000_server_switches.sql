-- Switches the Edge Functions read, to turn a server feature on or off without a new
-- app build (#387, spec #376).
--
-- The first is `golfcourseapi_lookup`: `course-lookup` looks courses up on
-- GolfCourseAPI.com only while it is on and the function's `GOLFCOURSEAPI_KEY` secret is
-- set. It starts off, and stays off until the maintainer has an account with the API
-- (docs/development.md). Turning it on is one statement in the dashboard's SQL editor:
--
--   update server_switches set enabled = true where name = 'golfcourseapi_lookup';
--
-- Only the functions read this table, with the service role: no policy lets a client
-- read or change it.

create table server_switches (
  name    text primary key,
  enabled boolean not null default false
);

alter table server_switches enable row level security;

insert into server_switches (name, enabled) values ('golfcourseapi_lookup', false);
