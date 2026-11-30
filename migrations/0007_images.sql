-- Logos et images de Nicolas (bibliothèque), posés à l'écran par le monteur avec retenue.
create table if not exists images (
	id text primary key,
	nom text not null,
	cle text not null,
	type_mime text,
	taille integer,
	cree_le text not null
);
