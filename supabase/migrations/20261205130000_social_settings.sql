create table public.follows (
  follower_id uuid not null references auth.users(id) on delete cascade,
  followed_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followed_id),
  check (follower_id <> followed_id)
);

create index follows_followed_idx on public.follows (followed_id, created_at desc);
alter table public.follows enable row level security;
grant select on public.follows to authenticated;
grant insert, delete on public.follows to authenticated;

create policy "Users can view follow relationships"
  on public.follows for select to authenticated
  using (
    follower_id = (select auth.uid())
    or followed_id = (select auth.uid())
  );

create policy "Users follow others as themselves"
  on public.follows for insert to authenticated
  with check (
    follower_id = (select auth.uid())
    and (select public.has_complete_profile())
  );

create policy "Users unfollow others as themselves"
  on public.follows for delete to authenticated
  using (follower_id = (select auth.uid()));

create table public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  default_post_visibility text not null default 'public'
    check (default_post_visibility in ('public', 'friends')),
  notify_followers boolean not null default true,
  notify_friends boolean not null default true,
  notify_friend_posts boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.user_settings enable row level security;
revoke all on public.user_settings from anon, authenticated;
grant select, insert on public.user_settings to authenticated;
grant update (
  default_post_visibility,
  notify_followers,
  notify_friends,
  notify_friend_posts,
  updated_at
) on public.user_settings to authenticated;

create policy "Users read their own settings"
  on public.user_settings for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Users create their own settings"
  on public.user_settings for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "Users update their own settings"
  on public.user_settings for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table public.posts
  add column visibility text not null default 'public'
    check (visibility in ('public', 'friends'));

create or replace function public.can_view_post(p_author_id uuid, p_visibility text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_visibility = 'public'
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

drop policy "Posts are public" on public.posts;
create policy "Posts are visible by their audience"
  on public.posts for select to anon, authenticated
  using (public.can_view_post(author_id, visibility));

drop policy "Post comments are public" on public.post_comments;
create policy "Comments are visible with their post"
  on public.post_comments for select to anon, authenticated
  using (
    exists (
      select 1
      from public.posts
      where id = post_id
        and public.can_view_post(author_id, visibility)
    )
  );

drop policy "Complete-profile users comment as themselves" on public.post_comments;
create policy "Complete-profile users comment on visible posts"
  on public.post_comments for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and (select public.has_complete_profile())
    and exists (
      select 1
      from public.posts
      where id = post_id
        and public.can_view_post(author_id, visibility)
    )
  );

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('new_follower', 'new_friend', 'friend_post')),
  post_id uuid references public.posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (recipient_id <> actor_id),
  check ((kind = 'friend_post') = (post_id is not null))
);

create index notifications_recipient_created_idx
  on public.notifications (recipient_id, created_at desc);
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

create policy "Users read their own notifications"
  on public.notifications for select to authenticated
  using (recipient_id = (select auth.uid()));

create policy "Users mark their own notifications read"
  on public.notifications for update to authenticated
  using (recipient_id = (select auth.uid()))
  with check (recipient_id = (select auth.uid()));

create or replace function public.notify_follow_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((
    select settings.notify_followers
    from public.user_settings settings
    where settings.user_id = new.followed_id
  ), true) then
    insert into public.notifications (recipient_id, actor_id, kind)
    values (new.followed_id, new.follower_id, 'new_follower');
  end if;

  if exists (
    select 1
    from public.follows reciprocal
    where reciprocal.follower_id = new.followed_id
      and reciprocal.followed_id = new.follower_id
  ) then
    if coalesce((
      select settings.notify_friends
      from public.user_settings settings
      where settings.user_id = new.follower_id
    ), true) then
      insert into public.notifications (recipient_id, actor_id, kind)
      values (new.follower_id, new.followed_id, 'new_friend');
    end if;
    if coalesce((
      select settings.notify_friends
      from public.user_settings settings
      where settings.user_id = new.followed_id
    ), true) then
      insert into public.notifications (recipient_id, actor_id, kind)
      values (new.followed_id, new.follower_id, 'new_friend');
    end if;
  end if;

  return new;
end;
$$;

create trigger notify_follow_activity_after_insert
  after insert on public.follows
  for each row execute function public.notify_follow_activity();

create or replace function public.notify_friend_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (recipient_id, actor_id, kind, post_id)
  select mine.followed_id, new.author_id, 'friend_post', new.id
  from public.follows mine
  join public.follows theirs
    on theirs.follower_id = mine.followed_id
   and theirs.followed_id = mine.follower_id
  left join public.user_settings settings on settings.user_id = mine.followed_id
  where mine.follower_id = new.author_id
    and mine.followed_id <> new.author_id
    and coalesce(settings.notify_friend_posts, true);
  return new;
end;
$$;

create trigger notify_friend_post_after_insert
  after insert on public.posts
  for each row execute function public.notify_friend_post();

drop policy "Post media is public" on public.post_media;
create policy "Post media is visible with its post"
  on public.post_media for select to anon, authenticated
  using (
    exists (
      select 1
      from public.posts
      where id = post_id
        and public.can_view_post(author_id, visibility)
    )
  );

drop policy "Users add media to their own posts" on public.post_media;
create policy "Users add media to their own posts"
  on public.post_media for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (select public.has_complete_profile())
    and exists (
      select 1
      from public.posts
      where id = post_id
        and author_id = (select auth.uid())
    )
  );

update storage.buckets
set public = false
where id = 'post-media';

drop policy "Post media files are public" on storage.objects;
drop policy "Users upload their own post media" on storage.objects;

create policy "Users upload media only to their own posts"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'post-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (storage.foldername(name))[2] = 'posts'
    and exists (
      select 1
      from public.posts
      where id::text = (storage.foldername(name))[3]
        and author_id = (select auth.uid())
    )
  );

create policy "Users read media only for visible posts"
  on storage.objects for select to anon, authenticated
  using (
    bucket_id = 'post-media'
    and exists (
      select 1
      from public.post_media media
      join public.posts on posts.id = media.post_id
      where media.file_path = name
        and public.can_view_post(posts.author_id, posts.visibility)
    )
  );

create policy "Users delete their own post media"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'post-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

alter publication supabase_realtime add table
  public.follows,
  public.user_settings,
  public.notifications;
