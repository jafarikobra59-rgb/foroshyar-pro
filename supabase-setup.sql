create table if not exists public.app_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default pg_catalog.now()
);

alter table public.app_data enable row level security;
grant select, insert, update on public.app_data to authenticated;

drop policy if exists "Users can read their own app data" on public.app_data;
create policy "Users can read their own app data"
  on public.app_data for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own app data" on public.app_data;
create policy "Users can insert their own app data"
  on public.app_data for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own app data" on public.app_data;
create policy "Users can update their own app data"
  on public.app_data for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create or replace function public.set_foroshyar_app_data_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists set_foroshyar_app_data_updated_at on public.app_data;
create trigger set_foroshyar_app_data_updated_at
  before update on public.app_data
  for each row execute function public.set_foroshyar_app_data_updated_at();
