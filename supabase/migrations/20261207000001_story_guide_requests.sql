-- Story Guide first testers, Piece B: Request access.
-- One row per account that asked for the guide. Deleted when the switch is
-- turned on (the "ready" email goes out on that delete). Server routes only.
create table if not exists public.story_guide_requests (
  user_id uuid primary key references auth.users(id) on delete cascade,
  requested_at timestamptz not null default now()
);
alter table public.story_guide_requests enable row level security;
