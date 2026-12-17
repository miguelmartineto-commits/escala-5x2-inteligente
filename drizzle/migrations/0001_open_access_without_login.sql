drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();

drop policy "Approved users manage employees" on public.employees;
drop policy "Approved users manage day marks" on public.day_marks;
drop policy "Approved users manage function settings" on public.function_settings;

grant select, insert, update, delete on public.employees, public.day_marks, public.function_settings to anon;

create policy "Anyone with the link manages employees" on public.employees for all to anon, authenticated
  using (true) with check (true);
create policy "Anyone with the link manages day marks" on public.day_marks for all to anon, authenticated
  using (true) with check (true);
create policy "Anyone with the link manages function settings" on public.function_settings for all to anon, authenticated
  using (true) with check (true);

comment on table public.profiles is 'DEPRECATED: the app runs without sign-in';
comment on table public.user_roles is 'DEPRECATED: the app runs without sign-in';