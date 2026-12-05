alter table public.profiles
  add column username text,
  add column custom_css text not null default ''
    check (char_length(custom_css) <= 2000);

update public.profiles
set username = 'user_' || replace(id::text, '-', '');

update public.profiles
set gender = 'Prefiero no indicarlo'
where trim(gender) = '';

alter table public.profiles
  alter column username set not null,
  alter column display_name set default '',
  drop constraint profiles_display_name_check,
  add constraint profiles_display_name_check
    check (char_length(display_name) <= 40),
  add constraint profiles_username_check
    check (username ~ '^[a-z0-9_]{3,40}$'),
  add constraint profiles_gender_required
    check (char_length(trim(gender)) between 1 and 50);

create unique index profiles_username_unique on public.profiles (username);

create table public.profile_private (
  user_id uuid primary key references auth.users(id) on delete cascade,
  birth_date date
);

insert into public.profile_private (user_id, birth_date)
select id, birth_date
from public.profiles
where birth_date is not null
on conflict (user_id) do update
set birth_date = excluded.birth_date;

alter table public.profiles drop column birth_date;

alter table public.profile_private enable row level security;
revoke all on public.profile_private from anon, authenticated;
grant select, insert, update on public.profile_private to authenticated;

create policy "Users read their private profile details"
  on public.profile_private for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Users create their private profile details"
  on public.profile_private for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "Users update their private profile details"
  on public.profile_private for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function public.reject_future_profile_birth_date()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.birth_date is not null and new.birth_date > current_date then
    raise exception 'La fecha de nacimiento no puede ser futura.';
  end if;
  return new;
end;
$$;

create trigger validate_profile_birth_date
  before insert or update of birth_date on public.profile_private
  for each row execute function public.reject_future_profile_birth_date();

create view public.profile_public
with (security_barrier = true)
as
select
  p.id,
  p.username,
  p.display_name,
  p.bio,
  p.education,
  p.work,
  p.gender,
  p.photo_url,
  p.background_url,
  p.font,
  p.custom_css,
  case
    when pp.birth_date is null or pp.birth_date > current_date then null
    else extract(year from age(current_date, pp.birth_date))::integer
  end as age
from public.profiles p
left join public.profile_private pp on pp.user_id = p.id;

revoke all on public.profile_public from public;
grant select on public.profile_public to anon, authenticated;

create or replace function public.has_complete_profile()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.profile_private pp on pp.user_id = p.id
    where p.id = (select auth.uid())
      and char_length(trim(p.username)) between 3 and 24
      and char_length(trim(p.gender)) between 1 and 50
      and pp.birth_date is not null
      and pp.birth_date <= current_date
  );
$$;

revoke all on function public.has_complete_profile() from public;
grant execute on function public.has_complete_profile() to authenticated;

drop policy "Signed-in users publish their own posts" on public.posts;
create policy "Complete-profile users publish their own posts"
  on public.posts for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and (select public.has_complete_profile())
  );

drop policy "Signed-in users comment as themselves" on public.post_comments;
create policy "Complete-profile users comment as themselves"
  on public.post_comments for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and (select public.has_complete_profile())
  );

drop policy "Signed-in users comment on featured post" on public.featured_comments;
create policy "Complete-profile users comment on featured post"
  on public.featured_comments for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and (select public.has_complete_profile())
  );

drop policy "Only site admin creates featured post" on public.featured_posts;
create policy "Only complete-profile site admin creates featured post"
  on public.featured_posts for insert to authenticated
  with check (
    (select public.is_site_admin())
    and (select public.has_complete_profile())
    and author_id = (select auth.uid())
  );

drop policy "Only site admin updates featured post" on public.featured_posts;
create policy "Only complete-profile site admin updates featured post"
  on public.featured_posts for update to authenticated
  using (
    (select public.is_site_admin())
    and (select public.has_complete_profile())
  )
  with check (
    (select public.is_site_admin())
    and (select public.has_complete_profile())
    and author_id = (select auth.uid())
  );

create table public.profile_media (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_path text not null unique
    check (
      char_length(file_path) <= 2048
      and file_path like user_id::text || '/media/%'
    ),
  caption text not null default '' check (char_length(caption) <= 300),
  created_at timestamptz not null default now()
);

alter table public.profile_media enable row level security;
grant select on public.profile_media to anon, authenticated;
grant insert, delete on public.profile_media to authenticated;
grant all on public.profile_private, public.profile_media to service_role;

create policy "Profile media is public"
  on public.profile_media for select to anon, authenticated
  using (true);
create policy "Users add their own profile media"
  on public.profile_media for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (select public.has_complete_profile())
  );
create policy "Users remove their own profile media"
  on public.profile_media for delete to authenticated
  using (user_id = (select auth.uid()));

create index profile_media_user_created_idx
  on public.profile_media (user_id, created_at desc);
