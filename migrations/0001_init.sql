-- RushCut : schéma de départ (Cloudflare D1).
create table if not exists config (
  cle text primary key,
  valeur text not null
);

create table if not exists projets (
  id text primary key,
  nom text not null,
  cree_le text not null,
  maj_le text not null
);

create table if not exists rushes (
  id text primary key,
  projet_id text not null references projets(id) on delete cascade,
  nom_fichier text not null,
  taille integer not null,
  type_mime text,
  derniere_modif integer,
  -- envoi | en_attente | traitement | pret | erreur
  statut text not null default 'envoi',
  etape text,
  progression real not null default 0,
  message_erreur text,
  upload_id text,
  taille_part integer,
  cle_original text,
  cle_travail text,
  cle_proxy text,
  cle_miniature text,
  cle_vignettes text,
  metadonnees text,
  cree_le text not null,
  maj_le text not null
);
create index if not exists rushes_projet on rushes(projet_id);

create table if not exists parts (
  rush_id text not null references rushes(id) on delete cascade,
  numero integer not null,
  etag text not null,
  primary key (rush_id, numero)
);
