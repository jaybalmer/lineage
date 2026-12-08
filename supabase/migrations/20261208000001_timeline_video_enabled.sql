-- Member show/hide switch for the automatic Timeline video button on the rider
-- card. Only members (annual, lifetime, founding) get the button; this flag lets
-- a member hide it from visitors. Default true so every member keeps it until
-- they turn it off at /me/settings/public-timeline.
alter table public.profiles
  add column if not exists timeline_video_enabled boolean not null default true;
