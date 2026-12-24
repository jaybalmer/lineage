-- Private bucket for password-protected magazine previews
-- (src/magazine-preview/README.md). No storage policies on purpose: only the
-- service role key can read or write it.
insert into storage.buckets (id, name, public)
values ('magazine-previews', 'magazine-previews', false)
on conflict (id) do nothing;
