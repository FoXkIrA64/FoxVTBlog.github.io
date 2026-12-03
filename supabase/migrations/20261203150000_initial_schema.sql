create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  bio text not null default '' check (char_length(bio) <= 300),
  photo_url text not null default '' check (char_length(photo_url) <= 2048),
  background_url text not null default '' check (char_length(background_url) <= 2048),
  font text not null default 'Arial'
    check (font in ('Arial', 'Georgia', 'Verdana', 'Trebuchet MS', 'Courier New')),
  updated_at timestamptz not null default now()
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create table public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);

create table public.site_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create or replace function public.is_site_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.site_admins
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_site_admin() from public;
grant execute on function public.is_site_admin() to authenticated;

create table public.featured_posts (
  id text primary key check (id = 'main'),
  author_id uuid references auth.users(id) on delete set null,
  body text not null check (char_length(body) between 1 and 2000),
  updated_at timestamptz not null default now()
);

insert into public.featured_posts (id, body)
values (
  'main',
  'Bienvenidos a la publicación principal de FoxKira64. Aquí se compartirán novedades y pensamientos; puedes dejar un comentario.'
);

create table public.featured_comments (
  id uuid primary key default gen_random_uuid(),
  featured_id text not null default 'main'
    references public.featured_posts(id) on delete cascade
    check (featured_id = 'main'),
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);

create table public.spotify_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  refresh_token text not null,
  updated_at timestamptz not null default now()
);

create table public.spotify_oauth_states (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);

create table public.spotify_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  connected boolean not null default false,
  now_playing jsonb,
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.post_comments enable row level security;
alter table public.site_admins enable row level security;
alter table public.featured_posts enable row level security;
alter table public.featured_comments enable row level security;
alter table public.spotify_tokens enable row level security;
alter table public.spotify_oauth_states enable row level security;
alter table public.spotify_profiles enable row level security;

grant usage on schema public to anon, authenticated, service_role;
grant select on public.profiles, public.posts, public.post_comments,
  public.featured_posts, public.featured_comments, public.spotify_profiles
  to anon, authenticated;
grant insert, update on public.profiles to authenticated;
grant insert on public.posts, public.post_comments, public.featured_comments
  to authenticated;
grant insert, update on public.featured_posts to authenticated;
grant all on public.profiles, public.posts, public.post_comments,
  public.site_admins, public.featured_posts, public.featured_comments,
  public.spotify_tokens, public.spotify_oauth_states, public.spotify_profiles
  to service_role;
revoke all on public.site_admins, public.spotify_tokens, public.spotify_oauth_states
  from anon, authenticated;
revoke insert, update, delete on public.spotify_profiles from anon, authenticated;

create policy "Profiles are public"
  on public.profiles for select to anon, authenticated
  using (true);
create policy "Users create their own profile"
  on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
create policy "Users update their own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "Posts are public"
  on public.posts for select to anon, authenticated
  using (true);
create policy "Signed-in users publish their own posts"
  on public.posts for insert to authenticated
  with check (author_id = (select auth.uid()));

create policy "Post comments are public"
  on public.post_comments for select to anon, authenticated
  using (true);
create policy "Signed-in users comment as themselves"
  on public.post_comments for insert to authenticated
  with check (author_id = (select auth.uid()));

create policy "Featured post is public"
  on public.featured_posts for select to anon, authenticated
  using (true);
create policy "Only site admin creates featured post"
  on public.featured_posts for insert to authenticated
  with check (
    (select public.is_site_admin())
    and author_id = (select auth.uid())
  );
create policy "Only site admin updates featured post"
  on public.featured_posts for update to authenticated
  using ((select public.is_site_admin()))
  with check (
    (select public.is_site_admin())
    and author_id = (select auth.uid())
  );

create policy "Featured comments are public"
  on public.featured_comments for select to anon, authenticated
  using (true);
create policy "Signed-in users comment on featured post"
  on public.featured_comments for insert to authenticated
  with check (author_id = (select auth.uid()));

create policy "Spotify profile is public"
  on public.spotify_profiles for select to anon, authenticated
  using (true);

insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
values (
  'profile-media',
  'profile-media',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Profile images are public"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'profile-media');
create policy "Users upload their own profile images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'profile-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Users update their own profile images"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'profile-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'profile-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Users delete their own profile images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'profile-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

alter publication supabase_realtime add table
  public.profiles,
  public.posts,
  public.post_comments,
  public.featured_posts,
  public.featured_comments,
  public.spotify_profiles;
