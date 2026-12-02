// Les « skills » du monteur (dossier .claude/skills du dépôt) : la façon de réfléchir que Claude
// applique à chaque montage. Ce sont de vraies skills Claude Code (utilisables aussi dans une
// conversation) ; ici on les lit et on les place dans la demande, pour être sûr qu'elles sont suivies.
// Voir aussi REGLES_MONTAGE.md.
import { readFileSync } from 'node:fs';

function skill(nom: string): string {
	const texte = readFileSync(new URL(`../.claude/skills/${nom}/SKILL.md`, import.meta.url), 'utf8');
	return texte.replace(/^---[\s\S]*?---\s*/, '').trim(); // sans l'en-tête (nom, description)
}

/** Dérushage : la fiche de chaque rush (qui parle, parole ou ambiance, bonne prise, partie utile). */
export const SKILL_DERUSHAGE = skill('derushage-monteur');

/** Habillage automatique : logos, site filmé, étapes dans une app — décidés en lisant le montage fini. */
export const SKILL_HABILLAGE = skill('habillage-auto');

/** Le manuel complet du monteur : réflexion, règles de montage (référence), sous-titres, animations. */
export const MANUEL_MONTEUR = [skill('monteur-video'), skill('regles-montage'), skill('sous-titres-pro'), skill('animations-montage')].join('\n\n');

/** Message système court : le manuel va dans la demande (un long message système déclenchait le filtre de sécurité). */
export const SYSTEME_COURT = 'Tu es le monteur vidéo professionnel de Nicolas. Tu réponds uniquement en JSON, en français.';
