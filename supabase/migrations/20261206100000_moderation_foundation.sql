-- Upgrade the inspected empty legacy moderation schema in place; abort rather than infer or discard existing data.
do $$
declare
  moderation_table_count integer;
  required_column record;
begin
  if to_regclass('public.staff_roles') is not null then
    raise exception 'Unexpected pre-existing staff_roles table; migration stopped.';
  end if;

  select count(*) into moderation_table_count
  from pg_class relation
  join pg_namespace namespace_row on namespace_row.oid = relation.relnamespace
  where namespace_row.nspname = 'public'
    and relation.relname in (
      'moderation_cases',
      'moderation_reports',
      'moderation_flags',
      'moderation_evidence',
      'moderation_audit_log'
    )
    and relation.relkind = 'r';

  if moderation_table_count not in (0, 5) then
    raise exception 'Unexpected partial legacy moderation schema; migration stopped.';
  end if;

  if moderation_table_count = 5 then
    if exists (select 1 from public.moderation_cases limit 1)
      or exists (select 1 from public.moderation_reports limit 1)
      or exists (select 1 from public.moderation_flags limit 1)
      or exists (select 1 from public.moderation_evidence limit 1)
      or exists (select 1 from public.moderation_audit_log limit 1) then
      raise exception 'Legacy moderation data exists; migration stopped to preserve it.';
    end if;

    for required_column in
      select * from (values
        ('moderation_cases', 'final_decision'),
        ('moderation_reports', 'disposition'),
        ('moderation_reports', 'reason'),
        ('moderation_reports', 'target_id'),
        ('moderation_flags', 'target_id'),
        ('moderation_evidence', 'file_path'),
        ('moderation_audit_log', 'actor_role')
      ) as required(table_name, column_name)
    loop
      if not exists (
        select 1
        from information_schema.columns schema_column
        where schema_column.table_schema = 'public'
          and schema_column.table_name = required_column.table_name
          and schema_column.column_name = required_column.column_name
      ) then
        raise exception 'Legacy moderation schema differs from the inspected baseline.';
      end if;
    end loop;
  end if;
end;
$$;

create table if not exists public.staff_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role_code text not null check (role_code in (
    'trainee_moderator',
    'junior_moderator',
    'senior_moderator',
    'head_moderator',
    'moderation_director'
  )),
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  check ((revoked_at is null) = (revoked_by is null))
);

create unique index if not exists staff_roles_one_active_role_per_user_idx
  on public.staff_roles (user_id)
  where revoked_at is null;
create index if not exists staff_roles_role_active_idx
  on public.staff_roles (role_code, user_id)
  where revoked_at is null;

comment on column public.staff_roles.role_code is
  'Moderation roles only. Owner/Admin remain sourced from site_admins. Ranks: trainee, junior, senior, head, director.';

create table if not exists public.moderation_cases (
  id uuid primary key default gen_random_uuid(),
  target_id text not null,
  target_type text not null check (target_type in (
    'post',
    'post_comment',
    'featured_post',
    'featured_comment'
  )),
  target_uuid uuid,
  target_text_id text,
  subject_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'open'
    check (status in ('open', 'in_review', 'escalated', 'resolved', 'closed')),
  severity text not null default 'medium'
    check (severity in ('low', 'medium', 'high', 'critical')),
  classification text check (classification in (
    'hate_discrimination',
    'harassment_bullying',
    'threats_violence',
    'explicit_sexual_content',
    'sexual_exploitation',
    'doxxing_privacy',
    'spam_scams',
    'dangerous_content',
    'illegal_content',
    'community_manipulation'
  )),
  classification_note text not null default ''
    check (char_length(classification_note) <= 4000),
  classified_by uuid references auth.users(id) on delete set null,
  classified_at timestamptz,
  assigned_to uuid references auth.users(id) on delete set null,
  is_training boolean not null default false,
  decision_code text check (decision_code in (
    'no_violation',
    'violation_confirmed',
    'insufficient_evidence',
    'duplicate',
    'out_of_scope'
  )),
  decision_note text not null default ''
    check (char_length(decision_note) <= 4000),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  opened_by uuid references auth.users(id) on delete set null,
  summary text not null default '',
  final_decision text,
  created_by uuid references auth.users(id) on delete set null,
  retention_until timestamptz,
  legal_hold boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (target_type = 'featured_post'
      and target_uuid is null
      and target_text_id = 'main')
    or (
      target_type <> 'featured_post'
      and target_uuid is not null
      and target_text_id is null
    )
  ),
  check ((decision_code is null) = (decided_by is null)),
  check ((decision_code is null) = (decided_at is null)),
  check ((status in ('resolved', 'closed')) = (decision_code is not null))
);

create table if not exists public.moderation_reports (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.moderation_cases(id) on delete set null,
  reporter_id uuid references auth.users(id) on delete set null,
  target_type text not null check (target_type in (
    'post',
    'post_comment',
    'featured_post',
    'featured_comment'
  )),
  target_uuid uuid,
  target_text_id text,
  target_id text not null,
  subject_user_id uuid references auth.users(id) on delete set null,
  category text not null check (category in (
    'hate_discrimination',
    'harassment_bullying',
    'threats_violence',
    'explicit_sexual_content',
    'sexual_exploitation',
    'doxxing_privacy',
    'spam_scams',
    'dangerous_content',
    'illegal_content',
    'community_manipulation'
  )),
  reason text not null,
  disposition text not null default 'pending',
  description text not null default '' check (char_length(description) <= 2000),
  status text not null default 'new'
    check (status in ('new', 'triaged', 'linked', 'dismissed')),
  moderator_note text not null default ''
    check (char_length(moderator_note) <= 4000),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  retention_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (target_type = 'featured_post'
      and target_uuid is null
      and target_text_id = 'main')
    or (
      target_type <> 'featured_post'
      and target_uuid is not null
      and target_text_id is null
    )
  )
);

create table if not exists public.moderation_flags (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.moderation_cases(id) on delete set null,
  target_type text not null check (target_type in (
    'post',
    'post_comment',
    'featured_post',
    'featured_comment'
  )),
  target_uuid uuid,
  target_text_id text,
  target_id text not null,
  subject_user_id uuid references auth.users(id) on delete set null,
  category text not null check (category in (
    'hate_discrimination',
    'harassment_bullying',
    'threats_violence',
    'explicit_sexual_content',
    'sexual_exploitation',
    'doxxing_privacy',
    'spam_scams',
    'dangerous_content',
    'illegal_content',
    'community_manipulation'
  )),
  detector text not null check (char_length(detector) between 1 and 120),
  detector_version text not null default ''
    check (char_length(detector_version) <= 120),
  confidence numeric(5, 4) check (confidence between 0 and 1),
  signals jsonb not null default '{}'::jsonb
    check (
      jsonb_typeof(signals) = 'object'
      and octet_length(signals::text) <= 8192
    ),
  review_status text not null default 'pending'
    check (review_status in ('pending', 'confirmed', 'false_positive', 'escalated')),
  review_note text not null default ''
    check (char_length(review_note) <= 4000),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    (target_type = 'featured_post'
      and target_uuid is null
      and target_text_id = 'main')
    or (
      target_type <> 'featured_post'
      and target_uuid is not null
      and target_text_id is null
    )
  )
);

create table if not exists public.moderation_evidence (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.moderation_cases(id) on delete set null,
  file_path text not null unique
    check (char_length(file_path) <= 1024),
  source text not null default 'platform'
    check (source in ('platform', 'report', 'automated_flag', 'external')),
  created_by uuid references auth.users(id) on delete set null,
  content_type text not null check (char_length(content_type) <= 120),
  byte_size bigint not null check (byte_size between 1 and 52428800),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-fA-F]{64}$'),
  added_by uuid references auth.users(id) on delete set null,
  retention_until timestamptz,
  legal_hold boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.moderation_audit_log (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.moderation_cases(id) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null check (actor_role in (
    'user',
    'owner',
    'admin',
    'trainee_moderator',
    'junior_moderator',
    'senior_moderator',
    'head_moderator',
    'moderation_director',
    'system'
  )),
  action text not null,
  entity_type text not null,
  entity_id text not null,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

alter table public.moderation_cases
  add column if not exists target_type text,
  add column if not exists target_uuid uuid,
  add column if not exists target_text_id text,
  add column if not exists target_id text,
  add column if not exists classification text,
  add column if not exists classification_note text not null default '',
  add column if not exists classified_by uuid references auth.users(id) on delete set null,
  add column if not exists classified_at timestamptz,
  add column if not exists is_training boolean not null default false,
  add column if not exists decision_code text,
  add column if not exists opened_by uuid references auth.users(id) on delete set null,
  add column if not exists retention_until timestamptz,
  add column if not exists legal_hold boolean not null default false,
  add column if not exists summary text not null default '',
  add column if not exists final_decision text,
  add column if not exists created_by uuid references auth.users(id) on delete set null;

alter table public.moderation_reports
  add column if not exists category text,
  add column if not exists target_uuid uuid,
  add column if not exists target_text_id text,
  add column if not exists target_id text,
  add column if not exists reason text,
  add column if not exists disposition text not null default 'pending',
  add column if not exists status text not null default 'new',
  add column if not exists retention_until timestamptz;

alter table public.moderation_flags
  add column if not exists target_uuid uuid,
  add column if not exists target_text_id text,
  add column if not exists target_id text,
  add column if not exists retention_until timestamptz;

alter table public.moderation_evidence
  add column if not exists added_by uuid references auth.users(id) on delete set null,
  add column if not exists retention_until timestamptz,
  add column if not exists legal_hold boolean not null default false;

alter table public.moderation_cases
  alter column target_type set not null,
  alter column target_id set not null;
alter table public.moderation_reports
  alter column category set not null,
  alter column target_id set not null,
  alter column reason set not null;
alter table public.moderation_flags
  alter column target_id set not null;

comment on column public.moderation_reports.category is
  'Category codes: hate/discrimination, harassment/bullying, threats/violence, explicit sexual content, sexual exploitation, doxxing/privacy, spam/scams, dangerous content, illegal content, community manipulation.';

do $$
declare
  constraint_row record;
begin
  for constraint_row in
    select conname, conrelid::regclass as table_name
    from pg_constraint
    where contype = 'c'
      and conrelid in (
        'public.moderation_cases'::regclass,
        'public.moderation_reports'::regclass,
        'public.moderation_flags'::regclass,
        'public.moderation_audit_log'::regclass
      )
  loop
    execute format(
      'alter table %s drop constraint %I',
      constraint_row.table_name,
      constraint_row.conname
    );
  end loop;
end;
$$;

alter table public.moderation_cases
  add constraint moderation_cases_status_check
    check (status in ('open', 'in_review', 'escalated', 'resolved', 'closed')),
  add constraint moderation_cases_severity_check
    check (severity in ('low', 'medium', 'high', 'critical')),
  add constraint moderation_cases_target_type_check
    check (target_type in ('post', 'post_comment', 'featured_post', 'featured_comment')),
  add constraint moderation_cases_target_reference_check
    check (
      (target_type = 'featured_post'
        and target_uuid is null
        and target_text_id = 'main'
        and target_id = 'main')
      or (
        target_type <> 'featured_post'
        and target_uuid is not null
        and target_text_id is null
        and target_id = target_uuid::text
      )
    ),
  add constraint moderation_cases_classification_check
    check (classification is null or classification in (
      'hate_discrimination',
      'harassment_bullying',
      'threats_violence',
      'explicit_sexual_content',
      'sexual_exploitation',
      'doxxing_privacy',
      'spam_scams',
      'dangerous_content',
      'illegal_content',
      'community_manipulation'
    )),
  add constraint moderation_cases_classification_note_check
    check (char_length(classification_note) <= 4000),
  add constraint moderation_cases_summary_check
    check (char_length(summary) <= 2000),
  add constraint moderation_cases_decision_code_check
    check (decision_code is null or decision_code in (
      'no_violation',
      'violation_confirmed',
      'insufficient_evidence',
      'duplicate',
      'out_of_scope'
    )),
  add constraint moderation_cases_final_decision_check
    check (final_decision is null or final_decision in (
      'no_violation',
      'violation_confirmed',
      'insufficient_evidence',
      'duplicate',
      'out_of_scope'
    )),
  add constraint moderation_cases_decision_note_check
    check (char_length(decision_note) <= 4000),
  add constraint moderation_cases_decision_fields_check
    check (
      (decision_code is null) = (decided_by is null)
      and (decision_code is null) = (decided_at is null)
      and (decision_code is null) = (final_decision is null)
      and (decision_code is null or decision_code = final_decision)
      and ((status in ('resolved', 'closed')) = (decision_code is not null))
    );

alter table public.moderation_reports
  add constraint moderation_reports_target_type_check
    check (target_type in ('post', 'post_comment', 'featured_post', 'featured_comment')),
  add constraint moderation_reports_target_reference_check
    check (
      (target_type = 'featured_post'
        and target_uuid is null
        and target_text_id = 'main'
        and target_id = 'main')
      or (
        target_type <> 'featured_post'
        and target_uuid is not null
        and target_text_id is null
        and target_id = target_uuid::text
      )
    ),
  add constraint moderation_reports_category_check
    check (category in (
      'hate_discrimination',
      'harassment_bullying',
      'threats_violence',
      'explicit_sexual_content',
      'sexual_exploitation',
      'doxxing_privacy',
      'spam_scams',
      'dangerous_content',
      'illegal_content',
      'community_manipulation'
    )),
  add constraint moderation_reports_reason_check
    check (reason in (
      'hate_discrimination',
      'harassment_bullying',
      'threats_violence',
      'explicit_sexual_content',
      'sexual_exploitation',
      'doxxing_privacy',
      'spam_scams',
      'dangerous_content',
      'illegal_content',
      'community_manipulation'
    )),
  add constraint moderation_reports_category_reason_check
    check (category = reason),
  add constraint moderation_reports_status_check
    check (status in ('new', 'triaged', 'linked', 'dismissed')),
  add constraint moderation_reports_disposition_check
    check (disposition in ('pending', 'new', 'triaged', 'linked', 'dismissed')),
  add constraint moderation_reports_status_disposition_check
    check (
      (status = 'new' and disposition in ('new', 'pending'))
      or (status <> 'new' and status = disposition)
    ),
  add constraint moderation_reports_case_link_check
    check (case_id is null or status = 'linked'),
  add constraint moderation_reports_description_check
    check (char_length(description) <= 2000),
  add constraint moderation_reports_moderator_note_check
    check (char_length(moderator_note) <= 4000),
  add constraint moderation_reports_review_fields_check
    check ((reviewed_by is null) = (reviewed_at is null));

alter table public.moderation_flags
  add constraint moderation_flags_target_type_check
    check (target_type in ('post', 'post_comment', 'featured_post', 'featured_comment')),
  add constraint moderation_flags_target_reference_check
    check (
      (target_type = 'featured_post'
        and target_uuid is null
        and target_text_id = 'main'
        and target_id = 'main')
      or (
        target_type <> 'featured_post'
        and target_uuid is not null
        and target_text_id is null
        and target_id = target_uuid::text
      )
    ),
  add constraint moderation_flags_category_check
    check (category in (
      'hate_discrimination',
      'harassment_bullying',
      'threats_violence',
      'explicit_sexual_content',
      'sexual_exploitation',
      'doxxing_privacy',
      'spam_scams',
      'dangerous_content',
      'illegal_content',
      'community_manipulation'
    )),
  add constraint moderation_flags_detector_check
    check (char_length(detector) between 1 and 120),
  add constraint moderation_flags_detector_version_check
    check (char_length(detector_version) <= 120),
  add constraint moderation_flags_confidence_check
    check (confidence between 0 and 1),
  add constraint moderation_flags_signals_check
    check (jsonb_typeof(signals) = 'object' and octet_length(signals::text) <= 8192),
  add constraint moderation_flags_review_status_check
    check (review_status in ('pending', 'confirmed', 'false_positive', 'escalated')),
  add constraint moderation_flags_review_note_check
    check (char_length(review_note) <= 4000),
  add constraint moderation_flags_review_fields_check
    check ((reviewed_by is null) = (reviewed_at is null));

alter table public.moderation_audit_log
  add constraint moderation_audit_log_actor_role_check
    check (actor_role in (
      'user',
      'owner',
      'admin',
      'trainee_moderator',
      'junior_moderator',
      'senior_moderator',
      'head_moderator',
      'moderation_director',
      'system'
    )),
  add constraint moderation_audit_log_details_check
    check (jsonb_typeof(details) = 'object');

alter table public.moderation_evidence
  alter column case_id drop not null,
  drop constraint if exists moderation_evidence_case_id_fkey,
  add constraint moderation_evidence_case_id_fkey
    foreign key (case_id) references public.moderation_cases(id) on delete set null,
  add constraint moderation_evidence_case_path_check
    check (
      case_id is null
      or file_path like case_id::text || '/%'
    );

comment on column public.moderation_cases.final_decision is
  'Legacy compatibility mirror of decision_code; values are review findings only, never sanctions.';
comment on column public.moderation_cases.retention_until is
  'Optional retention policy date; no automatic deletion is configured.';
comment on column public.moderation_reports.reason is
  'Legacy compatibility mirror of category.';
comment on column public.moderation_reports.disposition is
  'Legacy compatibility field; status is canonical.';
comment on column public.moderation_reports.retention_until is
  'Optional retention policy date; no automatic deletion is configured.';
comment on column public.moderation_flags.retention_until is
  'Optional retention policy date; no automatic deletion is configured.';
comment on column public.moderation_evidence.file_path is
  'Object key inside the private moderation-evidence bucket.';
comment on column public.moderation_evidence.retention_until is
  'Optional retention policy date; no automatic deletion is configured.';

drop index if exists public.moderation_reports_pending_created_idx;

create index if not exists moderation_cases_status_created_idx
  on public.moderation_cases (status, created_at desc);
create index if not exists moderation_cases_subject_created_idx
  on public.moderation_cases (subject_user_id, created_at desc);
create index if not exists moderation_cases_assigned_status_idx
  on public.moderation_cases (assigned_to, status);
create index if not exists moderation_cases_target_idx
  on public.moderation_cases (target_type, target_uuid, target_text_id);
create index if not exists moderation_reports_case_created_idx
  on public.moderation_reports (case_id, created_at desc);
create index if not exists moderation_reports_reporter_created_idx
  on public.moderation_reports (reporter_id, created_at desc);
create index if not exists moderation_reports_subject_created_idx
  on public.moderation_reports (subject_user_id, created_at desc);
create index moderation_reports_pending_created_idx
  on public.moderation_reports (created_at desc)
  where status in ('new', 'triaged');
create index if not exists moderation_reports_target_idx
  on public.moderation_reports (target_type, target_uuid, target_text_id);
create index if not exists moderation_flags_case_created_idx
  on public.moderation_flags (case_id, created_at desc);
create index if not exists moderation_flags_subject_created_idx
  on public.moderation_flags (subject_user_id, created_at desc);
create index if not exists moderation_flags_pending_created_idx
  on public.moderation_flags (created_at desc)
  where review_status = 'pending';
create index if not exists moderation_flags_target_idx
  on public.moderation_flags (target_type, target_uuid, target_text_id);
create index if not exists moderation_evidence_case_created_idx
  on public.moderation_evidence (case_id, created_at desc);
create index if not exists moderation_audit_case_created_idx
  on public.moderation_audit_log (case_id, created_at desc);
create index if not exists moderation_audit_entity_created_idx
  on public.moderation_audit_log (entity_type, entity_id, created_at desc);

create index if not exists staff_roles_one_active_role_per_user_idx
  on public.staff_roles (user_id)
  where revoked_at is null;
create index if not exists staff_roles_role_active_idx
  on public.staff_roles (role_code, user_id)
  where revoked_at is null;



alter table public.staff_roles enable row level security;
alter table public.moderation_reports enable row level security;
alter table public.moderation_flags enable row level security;
alter table public.moderation_cases enable row level security;
alter table public.moderation_evidence enable row level security;
alter table public.moderation_audit_log enable row level security;

revoke all on public.staff_roles, public.moderation_reports,
  public.moderation_flags, public.moderation_cases,
  public.moderation_evidence, public.moderation_audit_log
  from public, anon, authenticated, service_role;
grant insert on public.moderation_flags, public.moderation_evidence
  to service_role;

do $$
declare
  policy_row record;
begin
  for policy_row in
    select policyname, tablename
    from pg_policies
    where schemaname = 'public'
      and tablename in (
        'staff_roles',
        'moderation_reports',
        'moderation_flags',
        'moderation_cases',
        'moderation_evidence',
        'moderation_audit_log'
      )
  loop
    execute format(
      'drop policy %I on public.%I',
      policy_row.policyname,
      policy_row.tablename
    );
  end loop;
end;
$$;

create policy "No direct anonymous access to staff roles"
  on public.staff_roles as restrictive for all to anon using (false) with check (false);
create policy "No direct authenticated access to staff roles"
  on public.staff_roles as restrictive for all to authenticated using (false) with check (false);
create policy "No direct anonymous access to moderation reports"
  on public.moderation_reports as restrictive for all to anon using (false) with check (false);
create policy "No direct authenticated access to moderation reports"
  on public.moderation_reports as restrictive for all to authenticated using (false) with check (false);
create policy "No direct anonymous access to moderation flags"
  on public.moderation_flags as restrictive for all to anon using (false) with check (false);
create policy "No direct authenticated access to moderation flags"
  on public.moderation_flags as restrictive for all to authenticated using (false) with check (false);
create policy "No direct anonymous access to moderation cases"
  on public.moderation_cases as restrictive for all to anon using (false) with check (false);
create policy "No direct authenticated access to moderation cases"
  on public.moderation_cases as restrictive for all to authenticated using (false) with check (false);
create policy "No direct anonymous access to moderation evidence"
  on public.moderation_evidence as restrictive for all to anon using (false) with check (false);
create policy "No direct authenticated access to moderation evidence"
  on public.moderation_evidence as restrictive for all to authenticated using (false) with check (false);
create policy "No direct anonymous access to moderation audit"
  on public.moderation_audit_log as restrictive for all to anon using (false) with check (false);
create policy "No direct authenticated access to moderation audit"
  on public.moderation_audit_log as restrictive for all to authenticated using (false) with check (false);

insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
values (
  'moderation-evidence',
  'moderation-evidence',
  false,
  52428800,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'application/pdf',
    'text/plain'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Deny client access to moderation evidence objects"
  on storage.objects;
create policy "Deny client access to moderation evidence objects"
  on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id <> 'moderation-evidence')
  with check (bucket_id <> 'moderation-evidence');

do $$
begin
  if to_regprocedure('public.submit_moderation_report(text,text,text,text)') is not null then
    execute 'revoke all on function public.submit_moderation_report(text,text,text,text) from public, anon, authenticated';
  end if;
  if to_regprocedure('public.manage_moderation_staff(uuid,text)') is not null then
    execute 'revoke all on function public.manage_moderation_staff(uuid,text) from public, anon, authenticated';
  end if;
  if to_regprocedure('public.is_moderation_staff_member(uuid)') is not null then
    execute 'revoke all on function public.is_moderation_staff_member(uuid) from public, anon, authenticated';
  end if;
  if to_regprocedure('public.track_moderation_decision()') is not null then
    execute 'revoke all on function public.track_moderation_decision() from public, anon, authenticated, service_role';
  end if;
  if to_regprocedure('public.track_moderation_flag_review()') is not null then
    execute 'revoke all on function public.track_moderation_flag_review() from public, anon, authenticated, service_role';
  end if;
  if to_regprocedure('public.track_moderation_report_review()') is not null then
    execute 'revoke all on function public.track_moderation_report_review() from public, anon, authenticated, service_role';
  end if;
end;
$$;

create or replace function public.current_moderation_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select admins.site_role
      from public.site_admins admins
      where admins.user_id = (select auth.uid())
    ),
    (
      select staff.role_code
      from public.staff_roles staff
      where staff.user_id = (select auth.uid())
        and staff.revoked_at is null
      order by staff.granted_at desc
      limit 1
    ),
    'user'
  );
$$;

create or replace function public.is_moderation_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.current_moderation_role() <> 'user';
$$;

create or replace function public.moderation_permission(p_permission text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  site_role text;
  moderation_role text;
begin
  select admins.site_role into site_role
  from public.site_admins admins
  where admins.user_id = (select auth.uid());

  select staff.role_code into moderation_role
  from public.staff_roles staff
  where staff.user_id = (select auth.uid())
    and staff.revoked_at is null
  order by staff.granted_at desc
  limit 1;

  if site_role = 'owner' then
    return p_permission in (
      'view_cases',
      'view_sensitive_cases',
      'triage',
      'resolve_ordinary',
      'resolve_complex',
      'resolve_critical',
      'assign_cases',
      'appoint_director',
      'manage_moderation_team'
    );
  end if;

  if site_role = 'admin' then
    return p_permission in (
      'view_cases',
      'view_sensitive_cases',
      'triage',
      'resolve_ordinary',
      'resolve_complex',
      'assign_cases',
      'appoint_director'
    )
    or (
      moderation_role = 'moderation_director'
      and p_permission = 'manage_moderation_team'
    );
  end if;

  if moderation_role = 'moderation_director' then
    return p_permission in (
      'view_cases',
      'view_sensitive_cases',
      'triage',
      'resolve_ordinary',
      'resolve_complex',
      'assign_cases',
      'manage_moderation_team'
    );
  end if;

  if moderation_role = 'head_moderator' then
    return p_permission in (
      'view_cases',
      'view_sensitive_cases',
      'triage',
      'resolve_ordinary',
      'resolve_complex',
      'assign_cases'
    );
  end if;

  if moderation_role = 'senior_moderator' then
    return p_permission in (
      'view_cases',
      'view_sensitive_cases',
      'triage',
      'resolve_ordinary',
      'assign_cases'
    );
  end if;

  if moderation_role = 'junior_moderator' then
    return p_permission in ('view_cases', 'view_sensitive_cases', 'triage');
  end if;

  if moderation_role = 'trainee_moderator' then
    return p_permission = 'view_cases';
  end if;

  return false;
end;
$$;

revoke all on function public.current_moderation_role() from public;
revoke all on function public.is_moderation_staff() from public;
revoke all on function public.moderation_permission(text) from public;
grant execute on function public.current_moderation_role() to authenticated;
grant execute on function public.is_moderation_staff() to authenticated;
grant execute on function public.moderation_permission(text) to authenticated;

create or replace function public.get_my_moderation_roles()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  site_role text;
  moderation_role text;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication is required.';
  end if;

  select admins.site_role into site_role
  from public.site_admins admins
  where admins.user_id = (select auth.uid());

  select staff.role_code into moderation_role
  from public.staff_roles staff
  where staff.user_id = (select auth.uid())
    and staff.revoked_at is null
  order by staff.granted_at desc
  limit 1;

  return jsonb_build_object(
    'site_role', site_role,
    'moderation_role', moderation_role
  );
end;
$$;

revoke all on function public.get_my_moderation_roles() from public;
grant execute on function public.get_my_moderation_roles() to authenticated;

create or replace function public.submit_moderation_report(
  p_target_type text,
  p_target_uuid uuid,
  p_target_text_id text,
  p_category text,
  p_description text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  reporter uuid := (select auth.uid());
  target_found boolean := false;
  target_author uuid;
  report_id uuid;
  target_id_value text;
  description_value text := coalesce(trim(p_description), '');
begin
  if reporter is null then
    raise exception 'Authentication is required to submit a report.';
  end if;
  if p_category is null or p_category not in (
    'hate_discrimination',
    'harassment_bullying',
    'threats_violence',
    'explicit_sexual_content',
    'sexual_exploitation',
    'doxxing_privacy',
    'spam_scams',
    'dangerous_content',
    'illegal_content',
    'community_manipulation'
  ) then
    raise exception 'Unsupported report category.';
  end if;
  if char_length(description_value) > 2000 then
    raise exception 'Report description is too long.';
  end if;

  if p_target_type = 'post' and p_target_uuid is not null
    and p_target_text_id is null then
    select true, post.author_id into target_found, target_author
    from public.posts post
    where post.id = p_target_uuid
      and public.can_view_post(post.author_id, post.visibility);
  elsif p_target_type = 'post_comment' and p_target_uuid is not null
    and p_target_text_id is null then
    select true, comment.author_id into target_found, target_author
    from public.post_comments comment
    join public.posts post on post.id = comment.post_id
    where comment.id = p_target_uuid
      and public.can_view_post(post.author_id, post.visibility);
  elsif p_target_type = 'featured_comment' and p_target_uuid is not null
    and p_target_text_id is null then
    select true, comment.author_id into target_found, target_author
    from public.featured_comments comment
    where comment.id = p_target_uuid;
  elsif p_target_type = 'featured_post' and p_target_uuid is null
    and p_target_text_id = 'main' then
    select true, featured.author_id into target_found, target_author
    from public.featured_posts featured
    where featured.id = 'main';
  else
    raise exception 'Unsupported or malformed report target.';
  end if;

  if not coalesce(target_found, false) then
    raise exception 'Report target was not found or is not visible.';
  end if;
  target_id_value := coalesce(p_target_uuid::text, p_target_text_id);
  if target_author is not null and target_author = reporter then
    raise exception 'You cannot report your own content.';
  end if;

  insert into public.moderation_reports (
    reporter_id,
    target_type,
    target_uuid,
    target_text_id,
    target_id,
    subject_user_id,
    category,
    reason,
    disposition,
    description
  )
  values (
    reporter,
    p_target_type,
    p_target_uuid,
    p_target_text_id,
    target_id_value,
    target_author,
    p_category,
    p_category,
    'pending',
    description_value
  )
  returning id into report_id;

  return report_id;
end;
$$;

revoke all on function public.submit_moderation_report(text, uuid, text, text, text)
  from public;
grant execute on function public.submit_moderation_report(text, uuid, text, text, text)
  to authenticated;

create or replace function public.list_my_moderation_reports()
returns table (
  report_id uuid,
  target_type text,
  category text,
  status text,
  submitted_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication is required.';
  end if;

  return query
  select report.id, report.target_type, report.category, report.status, report.created_at
  from public.moderation_reports report
  where report.reporter_id = (select auth.uid())
  order by report.created_at desc;
end;
$$;

revoke all on function public.list_my_moderation_reports() from public;
grant execute on function public.list_my_moderation_reports() to authenticated;

create or replace function public.list_moderation_intake(
  p_limit integer default 50,
  p_offset integer default 0
)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  show_sensitive boolean;
begin
  if not (select public.moderation_permission('view_cases')) then
    raise exception 'You are not authorized to view moderation intake.';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100
    or p_offset is null or p_offset < 0 then
    raise exception 'Invalid pagination arguments.';
  end if;

  show_sensitive := (select public.moderation_permission('view_sensitive_cases'));

  return query
  select intake.item
  from (
    select
      jsonb_build_object(
        'record_type', 'report',
        'id', report.id,
        'target_type', report.target_type,
        'target_uuid', case when show_sensitive then report.target_uuid else null end,
        'target_text_id', case when show_sensitive then report.target_text_id else null end,
        'category', report.category,
        'status', report.status,
        'reporter_id', case when show_sensitive then report.reporter_id else null end,
        'subject_user_id', case when show_sensitive then report.subject_user_id else null end,
        'description', case when show_sensitive then report.description else null end,
        'created_at', report.created_at
      ) as item,
      report.created_at as item_created_at
    from public.moderation_reports report
    where report.case_id is null
      and report.status in ('new', 'triaged')
    union all
    select
      jsonb_build_object(
        'record_type', 'flag',
        'id', flag.id,
        'target_type', flag.target_type,
        'target_uuid', case when show_sensitive then flag.target_uuid else null end,
        'target_text_id', case when show_sensitive then flag.target_text_id else null end,
        'category', flag.category,
        'review_status', flag.review_status,
        'subject_user_id', case when show_sensitive then flag.subject_user_id else null end,
        'detector', case when show_sensitive then flag.detector else null end,
        'confidence', case when show_sensitive then flag.confidence else null end,
        'signals', case when show_sensitive then flag.signals else null end,
        'created_at', flag.created_at
      ) as item,
      flag.created_at as item_created_at
    from public.moderation_flags flag
    where flag.case_id is null
      and flag.review_status in ('pending', 'escalated')
  ) intake
  order by intake.item_created_at desc
  limit p_limit offset p_offset;
end;
$$;

revoke all on function public.list_moderation_intake(integer, integer) from public;
grant execute on function public.list_moderation_intake(integer, integer)
  to authenticated;

create or replace function public.review_moderation_report(
  p_report_id uuid,
  p_status text,
  p_note text default ''
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  report_status text;
begin
  if not (select public.moderation_permission('triage')) then
    raise exception 'Your moderation role cannot review reports.';
  end if;
  if p_status is null or p_status not in ('triaged', 'dismissed') then
    raise exception 'Unsupported report review status.';
  end if;
  if char_length(coalesce(p_note, '')) > 4000 then
    raise exception 'Report review note is too long.';
  end if;

  if p_status = 'dismissed'
    and not (select public.moderation_permission('resolve_ordinary')) then
    raise exception 'Your moderation rank cannot dismiss reports.';
  end if;

  select report.status into report_status
  from public.moderation_reports report
  where report.id = p_report_id
  for update;
  if not found or report_status in ('linked', 'dismissed') then
    raise exception 'Open moderation report was not found.';
  end if;

  update public.moderation_reports
  set status = p_status,
      disposition = p_status,
      moderator_note = coalesce(p_note, ''),
      reviewed_by = (select auth.uid()),
      reviewed_at = now()
  where id = p_report_id;
end;
$$;

revoke all on function public.review_moderation_report(uuid, text, text)
  from public;
grant execute on function public.review_moderation_report(uuid, text, text)
  to authenticated;

create or replace function public.assign_moderation_case(
  p_case_id uuid,
  p_assigned_to uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.moderation_permission('assign_cases')) then
    raise exception 'Your moderation role cannot assign cases.';
  end if;
  if p_assigned_to is not null
    and not (
      exists (
        select 1 from public.site_admins
        where user_id = p_assigned_to
      )
      or exists (
        select 1 from public.staff_roles
        where user_id = p_assigned_to
          and revoked_at is null
      )
    ) then
    raise exception 'Cases can only be assigned to active staff.';
  end if;

  update public.moderation_cases
  set assigned_to = p_assigned_to
  where id = p_case_id;
  if not found then
    raise exception 'Moderation case was not found.';
  end if;
end;
$$;

revoke all on function public.assign_moderation_case(uuid, uuid) from public;
grant execute on function public.assign_moderation_case(uuid, uuid)
  to authenticated;

create or replace function public.list_moderation_cases(
  p_limit integer default 50,
  p_offset integer default 0
)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  show_sensitive boolean;
begin
  if not (select public.moderation_permission('view_cases')) then
    raise exception 'You are not authorized to view moderation cases.';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100
    or p_offset is null or p_offset < 0 then
    raise exception 'Invalid pagination arguments.';
  end if;

  show_sensitive := (select public.moderation_permission('view_sensitive_cases'));

  return query
  select jsonb_build_object(
    'case', jsonb_build_object(
      'id', moderation_case.id,
      'target_type', moderation_case.target_type,
      'target_uuid', case when show_sensitive
        then moderation_case.target_uuid else null end,
      'target_text_id', case when show_sensitive
        then moderation_case.target_text_id else null end,
      'subject_user_id', case when show_sensitive
        then moderation_case.subject_user_id else null end,
      'status', moderation_case.status,
      'severity', moderation_case.severity,
      'classification', moderation_case.classification,
      'classification_note', case when show_sensitive
        then moderation_case.classification_note else null end,
      'assigned_to', case when show_sensitive
        then moderation_case.assigned_to else null end,
      'is_training', moderation_case.is_training,
      'decision_code', case when show_sensitive
        then moderation_case.decision_code else null end,
      'decision_note', case when show_sensitive
        then moderation_case.decision_note else null end,
      'created_at', moderation_case.created_at,
      'updated_at', moderation_case.updated_at
    ),
    'reports', coalesce((
      select jsonb_agg(
        case when show_sensitive then jsonb_build_object(
          'id', report.id,
          'reporter_id', report.reporter_id,
          'subject_user_id', report.subject_user_id,
          'target_type', report.target_type,
          'target_uuid', report.target_uuid,
          'target_text_id', report.target_text_id,
          'category', report.category,
          'description', report.description,
          'status', report.status,
          'moderator_note', report.moderator_note,
          'created_at', report.created_at
        ) else jsonb_build_object(
          'id', report.id,
          'target_type', report.target_type,
          'category', report.category,
          'status', report.status,
          'created_at', report.created_at
        ) end
        order by report.created_at
      )
      from public.moderation_reports report
      where report.case_id = moderation_case.id
    ), '[]'::jsonb),
    'flags', coalesce((
      select jsonb_agg(
        case when show_sensitive then jsonb_build_object(
          'id', flag.id,
          'target_type', flag.target_type,
          'target_uuid', flag.target_uuid,
          'target_text_id', flag.target_text_id,
          'category', flag.category,
          'detector', flag.detector,
          'detector_version', flag.detector_version,
          'confidence', flag.confidence,
          'signals', flag.signals,
          'review_status', flag.review_status,
          'review_note', flag.review_note,
          'created_at', flag.created_at
        ) else jsonb_build_object(
          'id', flag.id,
          'category', flag.category,
          'review_status', flag.review_status,
          'created_at', flag.created_at
        ) end
        order by flag.created_at
      )
      from public.moderation_flags flag
      where flag.case_id = moderation_case.id
    ), '[]'::jsonb),
    'evidence', case when show_sensitive then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', evidence.id,
        'object_key', evidence.file_path,
        'content_type', evidence.content_type,
        'byte_size', evidence.byte_size,
        'sha256', evidence.sha256,
        'created_at', evidence.created_at
      ) order by evidence.created_at)
      from public.moderation_evidence evidence
      where evidence.case_id = moderation_case.id
    ), '[]'::jsonb) else '[]'::jsonb end
  )
  from public.moderation_cases moderation_case
  order by moderation_case.created_at desc
  limit p_limit offset p_offset;
end;
$$;

revoke all on function public.list_moderation_cases(integer, integer) from public;
grant execute on function public.list_moderation_cases(integer, integer)
  to authenticated;

create or replace function public.open_moderation_case(
  p_report_id uuid default null,
  p_flag_id uuid default null,
  p_severity text default 'medium'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  case_id_value uuid;
  target_type_value text;
  target_uuid_value uuid;
  target_text_id_value text;
  target_id_value text;
  subject_user_value uuid;
  report_case_id uuid;
  report_target_type text;
  report_target_uuid uuid;
  report_target_text_id text;
  report_subject_user_id uuid;
  report_status text;
  flag_case_id uuid;
  flag_target_type text;
  flag_target_uuid uuid;
  flag_target_text_id text;
  flag_subject_user_id uuid;
  flag_review_status text;
begin
  if not (select public.moderation_permission('triage')) then
    raise exception 'Your moderation role cannot open cases.';
  end if;
  if p_report_id is null and p_flag_id is null then
    raise exception 'A report or automated flag is required.';
  end if;
  if p_severity is null or p_severity not in ('low', 'medium', 'high', 'critical') then
    raise exception 'Unsupported case severity.';
  end if;

  if p_report_id is not null then
    select report.case_id, report.target_type, report.target_uuid,
      report.target_text_id, report.subject_user_id, report.status
    into report_case_id, report_target_type, report_target_uuid,
      report_target_text_id, report_subject_user_id, report_status
    from public.moderation_reports report
    where report.id = p_report_id
    for update;
    if not found then
      raise exception 'Moderation report was not found.';
    end if;
    if report_case_id is not null then
      raise exception 'Moderation report is already linked to a case.';
    end if;
    if report_status = 'dismissed' then
      raise exception 'Dismissed reports cannot be opened as cases.';
    end if;
  end if;

  if p_flag_id is not null then
    select flag.case_id, flag.target_type, flag.target_uuid,
      flag.target_text_id, flag.subject_user_id, flag.review_status
    into flag_case_id, flag_target_type, flag_target_uuid,
      flag_target_text_id, flag_subject_user_id, flag_review_status
    from public.moderation_flags flag
    where flag.id = p_flag_id
    for update;
    if not found then
      raise exception 'Automated flag was not found.';
    end if;
    if flag_case_id is not null then
      raise exception 'Automated flag is already linked to a case.';
    end if;
    if flag_review_status = 'false_positive' then
      raise exception 'False-positive flags cannot be opened as cases.';
    end if;
  end if;

  if p_report_id is not null and p_flag_id is not null
    and (
      report_target_type is distinct from flag_target_type
      or report_target_uuid is distinct from flag_target_uuid
      or report_target_text_id is distinct from flag_target_text_id
      or (
        report_subject_user_id is not null
        and flag_subject_user_id is not null
        and report_subject_user_id is distinct from flag_subject_user_id
      )
    ) then
    raise exception 'The report and flag do not refer to the same target.';
  end if;

  target_type_value := coalesce(report_target_type, flag_target_type);
  target_uuid_value := coalesce(report_target_uuid, flag_target_uuid);
  target_text_id_value := coalesce(report_target_text_id, flag_target_text_id);
  target_id_value := coalesce(target_uuid_value::text, target_text_id_value);
  subject_user_value := coalesce(report_subject_user_id, flag_subject_user_id);

  insert into public.moderation_cases (
    target_type,
    target_uuid,
    target_text_id,
    target_id,
    subject_user_id,
    severity,
    opened_by,
    created_by
  )
  values (
    target_type_value,
    target_uuid_value,
    target_text_id_value,
    target_id_value,
    subject_user_value,
    p_severity,
    (select auth.uid()),
    (select auth.uid())
  )
  returning id into case_id_value;

  if p_report_id is not null then
    update public.moderation_reports
    set case_id = case_id_value,
        status = 'linked',
        disposition = 'linked',
        reviewed_by = (select auth.uid()),
        reviewed_at = now()
    where id = p_report_id;
  end if;

  if p_flag_id is not null then
    update public.moderation_flags
    set case_id = case_id_value
    where id = p_flag_id;
  end if;

  return case_id_value;
end;
$$;

revoke all on function public.open_moderation_case(uuid, uuid, text) from public;
grant execute on function public.open_moderation_case(uuid, uuid, text)
  to authenticated;

create or replace function public.classify_moderation_case(
  p_case_id uuid,
  p_category text,
  p_note text default ''
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  case_status text;
begin
  if not (select public.moderation_permission('triage')) then
    raise exception 'Your moderation role cannot classify cases.';
  end if;
  if p_category is null or p_category not in (
    'hate_discrimination',
    'harassment_bullying',
    'threats_violence',
    'explicit_sexual_content',
    'sexual_exploitation',
    'doxxing_privacy',
    'spam_scams',
    'dangerous_content',
    'illegal_content',
    'community_manipulation'
  ) then
    raise exception 'Unsupported classification.';
  end if;
  if char_length(coalesce(p_note, '')) > 4000 then
    raise exception 'Classification note is too long.';
  end if;

  select moderation_case.status into case_status
  from public.moderation_cases moderation_case
  where moderation_case.id = p_case_id
  for update;
  if not found then
    raise exception 'Moderation case was not found.';
  end if;
  if case_status in ('resolved', 'closed') then
    raise exception 'Resolved cases cannot be reclassified.';
  end if;

  update public.moderation_cases
  set classification = p_category,
      classification_note = coalesce(p_note, ''),
      classified_by = (select auth.uid()),
      classified_at = now()
  where id = p_case_id;
end;
$$;

revoke all on function public.classify_moderation_case(uuid, text, text) from public;
grant execute on function public.classify_moderation_case(uuid, text, text)
  to authenticated;

create or replace function public.review_moderation_flag(
  p_flag_id uuid,
  p_review_status text,
  p_note text default ''
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.moderation_permission('triage')) then
    raise exception 'Your moderation role cannot review automated flags.';
  end if;
  if p_review_status is null or p_review_status not in (
    'confirmed',
    'false_positive',
    'escalated'
  ) then
    raise exception 'Unsupported flag review status.';
  end if;
  if char_length(coalesce(p_note, '')) > 4000 then
    raise exception 'Flag review note is too long.';
  end if;

  if p_review_status in ('confirmed', 'false_positive')
    and not (select public.moderation_permission('resolve_ordinary')) then
    raise exception 'Your moderation role must escalate this flag for review.';
  end if;

  update public.moderation_flags
  set review_status = p_review_status,
      review_note = coalesce(p_note, ''),
      reviewed_by = (select auth.uid()),
      reviewed_at = now()
  where id = p_flag_id
    and review_status = 'pending';
  if not found then
    raise exception 'Pending automated flag was not found.';
  end if;
end;
$$;

revoke all on function public.review_moderation_flag(uuid, text, text) from public;
grant execute on function public.review_moderation_flag(uuid, text, text)
  to authenticated;

create or replace function public.review_moderation_case(
  p_case_id uuid,
  p_status text,
  p_decision_code text default null,
  p_decision_note text default ''
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  case_severity text;
  current_status text;
begin
  if not (select public.moderation_permission('triage')) then
    raise exception 'Your moderation role cannot review cases.';
  end if;
  if p_status is null or p_status not in (
    'in_review',
    'escalated',
    'resolved',
    'closed'
  ) then
    raise exception 'Unsupported case status.';
  end if;
  if p_status in ('resolved', 'closed') and p_decision_code not in (
    'no_violation',
    'violation_confirmed',
    'insufficient_evidence',
    'duplicate',
    'out_of_scope'
  ) then
    raise exception 'A supported human review decision is required.';
  end if;
  if p_status in ('resolved', 'closed') and p_decision_code is null then
    raise exception 'A supported human review decision is required.';
  end if;
  if p_status not in ('resolved', 'closed') and p_decision_code is not null then
    raise exception 'Only resolved cases can have a final review decision.';
  end if;
  if char_length(coalesce(p_decision_note, '')) > 4000 then
    raise exception 'Decision note is too long.';
  end if;

  select moderation_case.severity, moderation_case.status
  into case_severity, current_status
  from public.moderation_cases moderation_case
  where moderation_case.id = p_case_id
  for update;
  if not found then
    raise exception 'Moderation case was not found.';
  end if;

  if current_status in ('resolved', 'closed')
    and p_status not in ('resolved', 'closed')
    and not (select public.moderation_permission('resolve_complex')) then
    raise exception 'Only senior moderation staff may reopen resolved cases.';
  end if;

  if p_status in ('resolved', 'closed') then
    if case_severity = 'critical'
      and (select public.current_moderation_role()) <> 'owner' then
      raise exception 'Critical cases require owner review.';
    elsif case_severity = 'high'
      and not (select public.moderation_permission('resolve_complex')) then
      raise exception 'High-severity cases require senior review.';
    elsif case_severity in ('low', 'medium')
      and not (select public.moderation_permission('resolve_ordinary')) then
      raise exception 'Your moderation rank cannot resolve ordinary cases.';
    end if;
  end if;

  update public.moderation_cases
  set status = p_status,
      decision_code = case
        when p_status in ('resolved', 'closed') then p_decision_code
        else null
      end,
      final_decision = case
        when p_status in ('resolved', 'closed') then p_decision_code
        else null
      end,
      decision_note = case
        when p_status in ('resolved', 'closed') then coalesce(p_decision_note, '')
        else ''
      end,
      decided_by = case
        when p_status in ('resolved', 'closed') then (select auth.uid())
        else null
      end,
      decided_at = case
        when p_status in ('resolved', 'closed') then now()
        else null
      end
  where id = p_case_id;
end;
$$;

revoke all on function public.review_moderation_case(uuid, text, text, text)
  from public;
grant execute on function public.review_moderation_case(uuid, text, text, text)
  to authenticated;

create or replace function public.list_moderation_case_audit(p_case_id uuid)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  show_sensitive boolean;
begin
  if not (select public.moderation_permission('view_cases')) then
    raise exception 'You are not authorized to view moderation history.';
  end if;
  if not exists (
    select 1 from public.moderation_cases
    where id = p_case_id
  ) then
    raise exception 'Moderation case was not found.';
  end if;

  show_sensitive := (select public.moderation_permission('view_sensitive_cases'));

  return query
  select case when show_sensitive then jsonb_build_object(
    'id', audit.id,
    'actor_id', audit.actor_id,
    'actor_role', audit.actor_role,
    'action', audit.action,
    'entity_type', audit.entity_type,
    'entity_id', audit.entity_id,
    'details', audit.details,
    'created_at', audit.created_at
  ) else jsonb_build_object(
    'actor_role', audit.actor_role,
    'action', audit.action,
    'created_at', audit.created_at
  ) end
  from public.moderation_audit_log audit
  where audit.case_id = p_case_id
    or (
      audit.entity_type = 'moderation_reports'
      and audit.entity_id in (
        select report.id::text
        from public.moderation_reports report
        where report.case_id = p_case_id
      )
    )
    or (
      audit.entity_type = 'moderation_flags'
      and audit.entity_id in (
        select flag.id::text
        from public.moderation_flags flag
        where flag.case_id = p_case_id
      )
    )
  order by audit.created_at;
end;
$$;

revoke all on function public.list_moderation_case_audit(uuid) from public;
grant execute on function public.list_moderation_case_audit(uuid)
  to authenticated;

create or replace function public.list_moderation_staff_audit(
  p_limit integer default 50,
  p_offset integer default 0
)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (
    (select public.moderation_permission('manage_moderation_team'))
    or (select public.moderation_permission('appoint_director'))
  ) then
    raise exception 'You are not authorized to view staff-role history.';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100
    or p_offset is null or p_offset < 0 then
    raise exception 'Invalid pagination arguments.';
  end if;

  return query
  select jsonb_build_object(
    'id', audit.id,
    'actor_id', audit.actor_id,
    'actor_role', audit.actor_role,
    'action', audit.action,
    'details', audit.details,
    'created_at', audit.created_at
  )
  from public.moderation_audit_log audit
  where audit.entity_type = 'staff_roles'
  order by audit.created_at desc
  limit p_limit offset p_offset;
end;
$$;

revoke all on function public.list_moderation_staff_audit(integer, integer)
  from public;
grant execute on function public.list_moderation_staff_audit(integer, integer)
  to authenticated;

create or replace function public.manage_moderation_staff_role(
  p_user_id uuid,
  p_role_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_site_role text;
  actor_moderation_role text;
  current_target_role text;
begin
  if (select auth.uid()) is null or p_user_id is null then
    raise exception 'Authenticated actor and target user are required.';
  end if;

  select admins.site_role into actor_site_role
  from public.site_admins admins
  where admins.user_id = (select auth.uid());
  select staff.role_code into actor_moderation_role
  from public.staff_roles staff
  where staff.user_id = (select auth.uid())
    and staff.revoked_at is null
  order by staff.granted_at desc
  limit 1;

  if p_role_code is null or p_role_code not in (
    'trainee_moderator',
    'junior_moderator',
    'senior_moderator',
    'head_moderator',
    'moderation_director',
    'remove'
  ) then
    raise exception 'Unsupported moderation role.';
  end if;

  select staff.role_code into current_target_role
  from public.staff_roles staff
  where staff.user_id = p_user_id
    and staff.revoked_at is null
  for update;

  if p_role_code = 'moderation_director' then
    if actor_site_role is null or actor_site_role not in ('owner', 'admin') then
      raise exception 'Only Owner/Admin may appoint a Moderation Director.';
    end if;
  elsif current_target_role = 'moderation_director' then
    if actor_site_role is null or actor_site_role not in ('owner', 'admin') then
      raise exception 'Only Owner/Admin may remove or replace the Director.';
    end if;
  elsif actor_site_role is distinct from 'owner'
    and actor_moderation_role is distinct from 'moderation_director' then
    raise exception 'Only the Moderation Director or Owner may assign moderator ranks.';
  end if;

  if p_role_code = 'moderation_director'
    and exists (
      select 1 from public.site_admins
      where user_id = p_user_id
        and site_role = 'owner'
    ) then
    raise exception 'The Owner already has the highest moderation authority.';
  end if;

  if p_role_code not in ('remove', 'moderation_director')
    and exists (
      select 1 from public.site_admins
      where user_id = p_user_id
    ) then
    raise exception 'Existing Owner/Admin identities are not duplicated as moderators.';
  end if;

  if p_role_code = 'remove' then
    update public.staff_roles
    set revoked_by = (select auth.uid()),
        revoked_at = now()
    where user_id = p_user_id
      and revoked_at is null;
    if not found then
      raise exception 'Active moderation role was not found.';
    end if;
  else
    if current_target_role is not null then
      update public.staff_roles
      set role_code = p_role_code,
          granted_by = (select auth.uid()),
          granted_at = now()
      where user_id = p_user_id
        and revoked_at is null;
    else
      insert into public.staff_roles (user_id, role_code, granted_by)
      values (p_user_id, p_role_code, (select auth.uid()));
    end if;
  end if;
end;
$$;

revoke all on function public.manage_moderation_staff_role(uuid, text)
  from public;
grant execute on function public.manage_moderation_staff_role(uuid, text)
  to authenticated;

create or replace function public.set_moderation_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.validate_moderation_flag_target()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_uuid_value uuid;
  target_author uuid;
  target_found boolean := false;
begin
  if new.target_type = 'featured_post' and new.target_id = 'main' then
    select true, featured.author_id
    into target_found, target_author
    from public.featured_posts featured
    where featured.id = 'main';
    new.target_uuid := null;
    new.target_text_id := 'main';
  elsif new.target_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    target_uuid_value := new.target_id::uuid;
    if new.target_type = 'post' then
      select true, post.author_id into target_found, target_author
      from public.posts post
      where post.id = target_uuid_value;
    elsif new.target_type = 'post_comment' then
      select true, comment.author_id into target_found, target_author
      from public.post_comments comment
      where comment.id = target_uuid_value;
    elsif new.target_type = 'featured_comment' then
      select true, comment.author_id into target_found, target_author
      from public.featured_comments comment
      where comment.id = target_uuid_value;
    else
      raise exception 'Unsupported automated flag target type.';
    end if;
    new.target_uuid := target_uuid_value;
    new.target_text_id := null;
  else
    raise exception 'Automated flag target identifier is malformed.';
  end if;

  if not coalesce(target_found, false) then
    raise exception 'Automated flag target does not exist.';
  end if;
  if new.subject_user_id is not null
    and new.subject_user_id is distinct from target_author then
    raise exception 'Automated flag subject must match the target owner.';
  end if;
  new.subject_user_id := target_author;
  return new;
end;
$$;

revoke all on function public.validate_moderation_flag_target()
  from public, anon, authenticated, service_role;

create or replace function public.write_moderation_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_row jsonb := '{}'::jsonb;
  new_row jsonb := '{}'::jsonb;
  changed_fields text[];
  entity_id_value text;
  case_id_value uuid;
  actor_role_value text;
begin
  if tg_op <> 'INSERT' then
    old_row := to_jsonb(old);
  end if;
  if tg_op <> 'DELETE' then
    new_row := to_jsonb(new);
  end if;

  select coalesce(array_agg(field_name order by field_name), array[]::text[])
  into changed_fields
  from (
    select distinct field_name
    from (
      select key as field_name from jsonb_each(old_row)
      union
      select key as field_name from jsonb_each(new_row)
    ) fields
    where old_row -> field_name is distinct from new_row -> field_name
  ) changed;

  entity_id_value := coalesce(
    new_row ->> 'id',
    old_row ->> 'id',
    new_row ->> 'user_id',
    old_row ->> 'user_id'
  );

  if tg_table_name = 'moderation_cases' then
    if tg_op <> 'DELETE' then
      case_id_value := entity_id_value::uuid;
    end if;
  else
    case_id_value := coalesce(
      nullif(new_row ->> 'case_id', '')::uuid,
      nullif(old_row ->> 'case_id', '')::uuid
    );
  end if;

  if case_id_value is not null and not exists (
    select 1
    from public.moderation_cases moderation_case
    where moderation_case.id = case_id_value
  ) then
    case_id_value := null;
  end if;

  if (select auth.uid()) is null then
    actor_role_value := 'system';
  else
    actor_role_value := public.current_moderation_role();
  end if;

  insert into public.moderation_audit_log (
    case_id,
    actor_id,
    actor_role,
    action,
    entity_type,
    entity_id,
    details
  )
  values (
    case_id_value,
    (select auth.uid()),
    coalesce(
      actor_role_value,
      case when (select auth.uid()) is null then 'system' else 'user' end
    ),
    lower(tg_op),
    tg_table_name,
    entity_id_value,
    jsonb_strip_nulls(jsonb_build_object(
      'changed_fields', to_jsonb(changed_fields),
      'old_status', old_row -> 'status',
      'new_status', new_row -> 'status',
      'old_disposition', old_row -> 'disposition',
      'new_disposition', new_row -> 'disposition',
      'old_review_status', old_row -> 'review_status',
      'new_review_status', new_row -> 'review_status',
      'old_decision_code', old_row -> 'decision_code',
      'new_decision_code', new_row -> 'decision_code',
      'staff_user_id', coalesce(new_row -> 'user_id', old_row -> 'user_id'),
      'old_role_code', old_row -> 'role_code',
      'new_role_code', new_row -> 'role_code'
    ))
  );

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.set_moderation_updated_at()
  from public, anon, authenticated, service_role;
revoke all on function public.write_moderation_audit()
  from public, anon, authenticated, service_role;

drop trigger if exists staff_roles_audit on public.staff_roles;
drop trigger if exists moderation_cases_updated_at on public.moderation_cases;
drop trigger if exists moderation_cases_audit on public.moderation_cases;
drop trigger if exists moderation_reports_updated_at on public.moderation_reports;
drop trigger if exists moderation_reports_audit on public.moderation_reports;
drop trigger if exists moderation_flags_audit on public.moderation_flags;
drop trigger if exists moderation_evidence_audit on public.moderation_evidence;
drop trigger if exists moderation_flags_validate_target on public.moderation_flags;

create trigger staff_roles_audit
  after insert or update or delete on public.staff_roles
  for each row execute function public.write_moderation_audit();
create trigger moderation_cases_updated_at
  before update on public.moderation_cases
  for each row execute function public.set_moderation_updated_at();
create trigger moderation_cases_audit
  after insert or update or delete on public.moderation_cases
  for each row execute function public.write_moderation_audit();
create trigger moderation_reports_updated_at
  before update on public.moderation_reports
  for each row execute function public.set_moderation_updated_at();
create trigger moderation_reports_audit
  after insert or update or delete on public.moderation_reports
  for each row execute function public.write_moderation_audit();
create trigger moderation_flags_audit
  after insert or update or delete on public.moderation_flags
  for each row execute function public.write_moderation_audit();
create trigger moderation_evidence_audit
  after insert or update or delete on public.moderation_evidence
  for each row execute function public.write_moderation_audit();
create trigger moderation_flags_validate_target
  before insert or update of target_type, target_id on public.moderation_flags
  for each row execute function public.validate_moderation_flag_target();
