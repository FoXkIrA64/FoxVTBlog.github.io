alter table public.posts
  alter column body set default '',
  drop constraint posts_body_check,
  add constraint posts_body_check
    check (char_length(body) <= 2000);

create table public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  file_path text not null unique
    check (
      char_length(file_path) <= 2048
      and file_path like user_id::text || '/posts/%'
    ),
  media_type text not null check (media_type in ('image', 'video')),
  position integer not null check (position between 0 and 3),
  created_at timestamptz not null default now(),
  unique (post_id, position)
);

alter table public.post_media enable row level security;
grant select on public.post_media to anon, authenticated;
grant insert, delete on public.post_media to authenticated;

create policy "Post media is public"
  on public.post_media for select to anon, authenticated
  using (true);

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

create policy "Users remove media from their own posts"
  on public.post_media for delete to authenticated
  using (user_id = (select auth.uid()));

grant delete on public.posts to authenticated;
create policy "Users delete their own posts"
  on public.posts for delete to authenticated
  using (author_id = (select auth.uid()));

insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
values (
  'post-media',
  'post-media',
  true,
  52428800,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/webm',
    'video/quicktime'
  ]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Post media files are public"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'post-media');

create policy "Users upload their own post media"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'post-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "Users delete their own post media"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'post-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

alter publication supabase_realtime add table public.post_media;
