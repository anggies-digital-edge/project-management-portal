-- ADE Portal: one small table that remembers which client boards you show.
-- Paste this whole file into Supabase > SQL Editor and click Run. Safe to run twice.
create table if not exists public.portal_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.portal_config enable row level security;

-- Only signed-in users can read or change it. New sign-ups are switched off,
-- so in practice that means only you.
drop policy if exists "signed in can manage" on public.portal_config;
create policy "signed in can manage" on public.portal_config
  for all to authenticated using (true) with check (true);

insert into public.portal_config (key, value)
values ('boards', '{"spaces":["3ec2a6a8f07281cd82bef534027b8131","3ed2a6a8f07281568552fb3a2bcc88f7","40a2a6a8f0728060ba6fd7f749711aee"]}')
on conflict (key) do nothing;
