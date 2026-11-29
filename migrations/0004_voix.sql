-- Voix off enregistrées dans l'app (et autres sons d'un projet).
create table if not exists sons (
  id text primary key,
  projet_id text not null references projets(id) on delete cascade,
  nom text not null,
  cle text not null,
  type_mime text,
  taille integer not null,
  duree real,
  cree_le text not null
);
create index if not exists sons_projet on sons(projet_id);
