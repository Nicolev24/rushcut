-- Phase 2 : analyses, montages (versions), générations, exports, musiques, modèles de brief.
alter table rushes add column cle_analyse text;
alter table rushes add column analyse_le text;
alter table projets add column brief text;

create table if not exists montages (
  id text primary key,
  projet_id text not null references projets(id) on delete cascade,
  numero integer not null,
  json text not null,
  source text not null default 'auto', -- ia | auto | manuel | chat | restauration
  resume text,
  brief text,
  alternatives text,
  cree_le text not null,
  maj_le text not null
);
create index if not exists montages_projet on montages(projet_id, numero);

create table if not exists generations (
  id text primary key,
  projet_id text not null references projets(id) on delete cascade,
  type text not null default 'montage', -- montage | chat | traduction
  statut text not null default 'attente', -- attente | en_cours | fini | erreur
  etape text,
  progression real not null default 0,
  message text,
  demande text,
  montage_id text,
  cree_le text not null,
  maj_le text not null
);
create index if not exists generations_projet on generations(projet_id, cree_le);

create table if not exists exports (
  id text primary key,
  projet_id text not null references projets(id) on delete cascade,
  montage_id text not null,
  statut text not null default 'segments', -- segments | attente | rendu | fini | erreur
  etape text,
  progression real not null default 0,
  message text,
  qualite text not null default '1080p',
  fps integer not null default 30,
  langue text,
  cle_resultat text,
  taille integer,
  montage_json text,
  cree_le text not null,
  maj_le text not null
);
create index if not exists exports_projet on exports(projet_id, cree_le);

create table if not exists musiques (
  id text primary key,
  nom text not null,
  cle text not null,
  type_mime text,
  taille integer not null,
  duree real,
  bpm real,
  energie real,
  ambiances text not null default '[]',
  beats text not null default '[]',
  cree_le text not null
);

create table if not exists modeles_brief (
  id text primary key,
  nom text not null,
  brief text not null,
  cree_le text not null
);
