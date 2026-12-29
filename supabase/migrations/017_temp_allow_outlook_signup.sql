-- Temporary: allow new auth signups from @outlook.com as well as @onitio.com.
-- Grandfathered exception: anton.liampa@outlook.com (existing admin).
-- Sign-in for existing users is unaffected (trigger is BEFORE INSERT only).
-- To restore onitio-only signups, re-run 005_signup_domain_allowlist.sql
-- and set ALLOW_OUTLOOK_SIGNUP to false in src/lib/allowedSignupEmail.ts.

create or replace function public.enforce_signup_email_domain()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  email_norm text := lower(trim(coalesce(new.email, '')));
  local_part text := split_part(email_norm, '@', 1);
  domain text := split_part(email_norm, '@', 2);
begin
  if email_norm = 'anton.liampa@outlook.com' then
    return new;
  end if;

  -- Exact domain only (rejects mail.onitio.com, mail.outlook.com, and multi-@ addresses).
  if local_part <> ''
     and domain in ('onitio.com', 'outlook.com')
     and split_part(email_norm, '@', 3) = '' then
    return new;
  end if;

  raise exception 'Signups are limited to @onitio.com and @outlook.com email addresses.'
    using errcode = 'check_violation';
end;
$$;

drop trigger if exists enforce_signup_email_domain on auth.users;
create trigger enforce_signup_email_domain
  before insert on auth.users
  for each row
  execute function public.enforce_signup_email_domain();
