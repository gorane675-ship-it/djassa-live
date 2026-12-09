-- Djassa Live — base de données PostgreSQL
-- Avec Neon (recommandé) : rien à faire, le serveur crée ces tables tout seul.
-- Avec Supabase : à coller dans SQL Editor → New query → Run

create extension if not exists pgcrypto;

-- Réglages internes (secrets générés, version du schéma)
create table if not exists app_meta (key text primary key, value text, updated_at timestamptz not null default now());

-- Utilisateurs de l'application (un par appareil)
create table if not exists app_users (
  id uuid primary key default gen_random_uuid(),
  device_id text unique not null,
  phone text,
  name text,
  status text not null default 'trial' check (status in ('trial','active','expired','suspended')),
  trial_ends_at timestamptz,
  paid_until timestamptz,
  demo_renew_count int not null default 0,
  is_demo_renewable boolean not null default true,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists app_users_phone on app_users(phone);

-- Administrateurs : SUPER_ADMIN (général) et SECONDARY_ADMIN (relais après 7 jours)
create table if not exists admins (
  id uuid primary key default gen_random_uuid(),
  role text not null check (role in ('SUPER_ADMIN','SECONDARY_ADMIN','STAFF')),
  username text unique not null,
  pass_hash text not null,
  email text,
  name text,
  permissions jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  last_active_at timestamptz not null default now(),
  warned_at timestamptz,
  created_at timestamptz not null default now()
);

-- Configuration distante versionnée (thèmes, onglets, options, textes, démo, tarifs, notes de version)
create table if not exists app_config (
  id int primary key default 1 check (id = 1),
  version int not null default 1,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);
create table if not exists app_config_history (
  id bigserial primary key,
  version int not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

-- Paiements (Orange Money, MTN MoMo, Moov Money, Wave, carte…) — idempotents
create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  transaction_id text unique not null,
  user_id uuid references app_users(id) on delete set null,
  amount int not null,
  currency text not null default 'XOF',
  method text,
  plan text,
  days int not null default 30,
  status text not null default 'pending' check (status in ('pending','success','failed','cancelled','refunded')),
  applied boolean not null default false,
  raw jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payments_status on payments(status, created_at desc);

-- Actions faites dans l'application (y compris hors ligne, synchronisées au retour du réseau)
create table if not exists app_events (
  id bigserial primary key,
  user_id uuid references app_users(id) on delete cascade,
  type text not null,
  at timestamptz not null default now(),
  data jsonb,
  received_at timestamptz not null default now()
);
create index if not exists app_events_at on app_events(at desc);

-- Journal d'audit : qui a modifié quoi et quand
create table if not exists audit_logs (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  details jsonb
);
create index if not exists audit_logs_at on audit_logs(at desc);

-- Sécurité : seul le serveur (clé service_role) accède aux tables
alter table app_users enable row level security;
alter table admins enable row level security;
alter table app_config enable row level security;
alter table app_config_history enable row level security;
alter table payments enable row level security;
alter table audit_logs enable row level security;
alter table app_events enable row level security;
alter table app_meta enable row level security;
