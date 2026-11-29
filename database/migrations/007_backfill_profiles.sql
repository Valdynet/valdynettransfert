-- Valdynet Transfert – repair script (safe to run at any time, idempotent).
-- Creates the profile + customer rows for any Supabase Auth user created BEFORE migration 001
-- (or while the on_auth_user_created trigger was missing). Existing rows are never changed.

insert into public.profiles (id, email, first_name, last_name, phone, country)
select u.id, u.email,
  left(coalesce(u.raw_user_meta_data->>'first_name', ''), 80),
  left(coalesce(u.raw_user_meta_data->>'last_name', ''), 80),
  left(u.raw_user_meta_data->>'phone', 30),
  left(u.raw_user_meta_data->>'country', 60)
from auth.users u
where u.email is not null and not exists (select 1 from public.profiles p where p.id = u.id);

insert into public.customers (profile_id)
select p.id from public.profiles p
where p.role = 'customer' and not exists (select 1 from public.customers c where c.profile_id = p.id);

-- Check that the trigger exists (expect one row):
--   select tgname from pg_trigger where tgname = 'on_auth_user_created';
