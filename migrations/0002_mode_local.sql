-- Rushes « locaux » : l'original reste sur l'appareil (carte SD, Photos, dossier) ;
-- seule une petite copie (proxy) est envoyée. 'cloud' = ancien mode (fichier complet envoyé).
alter table rushes add column source text not null default 'cloud';
