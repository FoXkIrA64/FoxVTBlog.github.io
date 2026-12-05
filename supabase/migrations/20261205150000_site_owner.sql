alter table public.site_admins
  add column if not exists site_role text not null default 'admin'
    check (site_role in ('owner', 'admin'));

create unique index if not exists site_admins_single_owner_idx
  on public.site_admins (site_role)
  where site_role = 'owner';

insert into public.site_admins (user_id, site_role)
values ('a4ec52b9-e873-473d-9970-94b75ea7ca2f', 'owner')
on conflict (user_id) do update
set site_role = excluded.site_role;

insert into public.profiles (id, display_name, username, gender)
values (
  'a4ec52b9-e873-473d-9970-94b75ea7ca2f',
  'FoxKira64',
  case
    when exists (
      select 1 from public.profiles
      where username = 'foxkira64'
        and id <> 'a4ec52b9-e873-473d-9970-94b75ea7ca2f'
    ) then 'owner_a4ec52b9e873473d'
    else 'foxkira64'
  end,
  'Prefiero no indicarlo'
)
on conflict (id) do update
set display_name = excluded.display_name,
    updated_at = now();

create or replace view public.profile_public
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
  end as age,
  admins.site_role
from public.profiles p
left join public.profile_private pp on pp.user_id = p.id
left join public.site_admins admins on admins.user_id = p.id;

revoke all on public.profile_public from public;
grant select on public.profile_public to anon, authenticated;

create or replace function public.can_view_post(p_author_id uuid, p_visibility text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select public.is_site_admin())
    or p_visibility = 'public'
    or p_author_id = (select auth.uid())
    or exists (
      select 1
      from public.follows mine
      join public.follows theirs
        on theirs.follower_id = mine.followed_id
       and theirs.followed_id = mine.follower_id
      where mine.follower_id = (select auth.uid())
        and mine.followed_id = p_author_id
    );
$$;

revoke all on function public.can_view_post(uuid, text) from public;
grant execute on function public.can_view_post(uuid, text) to anon, authenticated;

grant delete on public.post_comments, public.featured_comments to authenticated;

drop policy if exists "Site admins delete any post" on public.posts;
create policy "Site admins delete any post"
  on public.posts for delete to authenticated
  using ((select public.is_site_admin()));

drop policy if exists "Site admins delete any post comment" on public.post_comments;
create policy "Site admins delete any post comment"
  on public.post_comments for delete to authenticated
  using ((select public.is_site_admin()));

drop policy if exists "Site admins delete any featured comment" on public.featured_comments;
create policy "Site admins delete any featured comment"
  on public.featured_comments for delete to authenticated
  using ((select public.is_site_admin()));

drop policy if exists "Site admins delete any post media record" on public.post_media;
create policy "Site admins delete any post media record"
  on public.post_media for delete to authenticated
  using ((select public.is_site_admin()));

drop policy if exists "Site admins delete any profile media record" on public.profile_media;
create policy "Site admins delete any profile media record"
  on public.profile_media for delete to authenticated
  using ((select public.is_site_admin()));

drop policy if exists "Site admins delete site media files" on storage.objects;
create policy "Site admins delete site media files"
  on storage.objects for delete to authenticated
  using (
    (select public.is_site_admin())
    and bucket_id in ('post-media', 'profile-media')
  );
