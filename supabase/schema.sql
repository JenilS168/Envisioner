-- Envisioner Supabase Schema (User Accounts + Per-User Architectural Projects + Public Share Links)
-- Run this script once in your Supabase Dashboard -> SQL Editor (safe & idempotent).

create extension if not exists pgcrypto;

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_key text not null,
  project_name text not null default 'Untitled Project',
  active_floor_id text not null default 'floor-0',
  floor_count integer not null default 1,
  wall_count integer not null default 0,
  room_count integer not null default 0,
  total_area_sqm numeric(10, 2) not null default 0,
  is_public boolean not null default false,
  share_slug text unique,
  project_data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint projects_user_project_key_unique unique (user_id, project_key)
);

-- Additive migration for existing databases
alter table public.projects
  add column if not exists is_public boolean not null default false;

alter table public.projects
  add column if not exists share_slug text unique;

create index if not exists projects_user_updated_idx
  on public.projects (user_id, updated_at desc);

create index if not exists projects_share_slug_idx
  on public.projects (share_slug)
  where share_slug is not null;

create or replace function public.set_projects_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_projects_updated_at on public.projects;

create trigger trg_projects_updated_at
  before update on public.projects
  for each row
  execute function public.set_projects_updated_at();

-- Strict Row-Level Security: each signed-in user owns their private projects;
-- explicitly shared projects are readable by link-holders in read-only mode.
alter table public.projects enable row level security;

drop policy if exists "Users can read own projects" on public.projects;
create policy "Users can read own projects"
  on public.projects
  for select
  using (auth.uid() = user_id);

drop policy if exists "Public can read shared projects" on public.projects;
create policy "Public can read shared projects"
  on public.projects
  for select
  using (is_public = true and share_slug is not null);

drop policy if exists "Users can insert own projects" on public.projects;
create policy "Users can insert own projects"
  on public.projects
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own projects" on public.projects;
create policy "Users can update own projects"
  on public.projects
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own projects" on public.projects;
create policy "Users can delete own projects"
  on public.projects
  for delete
  using (auth.uid() = user_id);
