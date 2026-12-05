alter table public.profiles
  add column if not exists education text not null default ''
    check (char_length(education) <= 120),
  add column if not exists work text not null default ''
    check (char_length(work) <= 120),
  add column if not exists birth_date date,
  add column if not exists gender text not null default ''
    check (char_length(gender) <= 50);
