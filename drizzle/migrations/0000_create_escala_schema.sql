create type public.app_role as enum ('admin', 'member');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  created_at timestamptz not null default now()
);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  role public.app_role not null,
  unique (user_id, role)
);

grant select on public.profiles to authenticated;
grant all on public.profiles to service_role;
grant select, insert, delete on public.user_roles to authenticated;
grant all on public.user_roles to service_role;

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$$;

create or replace function public.has_access(_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id)
$$;

revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role;
revoke execute on function public.has_access(uuid) from public, anon;
grant execute on function public.has_access(uuid) to authenticated, service_role;

create policy "Own profile or admin reads profiles" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.has_role((select auth.uid()), 'admin')));

create policy "Own roles or admin reads roles" on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.has_role((select auth.uid()), 'admin')));
create policy "Admin grants roles" on public.user_roles for insert to authenticated
  with check ((select public.has_role((select auth.uid()), 'admin')));
create policy "Admin revokes roles" on public.user_roles for delete to authenticated
  using ((select public.has_role((select auth.uid()), 'admin')) and user_id <> (select auth.uid()));

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, coalesce(new.email, ''))
  on conflict (id) do nothing;
  if not exists (select 1 from public.user_roles where role = 'admin') then
    insert into public.user_roles (user_id, role) values (new.id, 'admin')
    on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  registration text not null unique,
  job_function text not null,
  schedule jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.day_marks (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('folga', 'ferias', 'atestado')),
  created_at timestamptz not null default now(),
  unique (employee_id, day)
);
create index day_marks_day_idx on public.day_marks (day);

create table public.function_settings (
  job_function text primary key,
  min_per_day integer not null default 1 check (min_per_day >= 0)
);

grant select, insert, update, delete on public.employees, public.day_marks, public.function_settings to authenticated;
grant all on public.employees, public.day_marks, public.function_settings to service_role;

alter table public.employees enable row level security;
alter table public.day_marks enable row level security;
alter table public.function_settings enable row level security;

create policy "Approved users manage employees" on public.employees for all to authenticated
  using ((select public.has_access((select auth.uid()))))
  with check ((select public.has_access((select auth.uid()))));
create policy "Approved users manage day marks" on public.day_marks for all to authenticated
  using ((select public.has_access((select auth.uid()))))
  with check ((select public.has_access((select auth.uid()))));
create policy "Approved users manage function settings" on public.function_settings for all to authenticated
  using ((select public.has_access((select auth.uid()))))
  with check ((select public.has_access((select auth.uid()))));