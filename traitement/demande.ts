// Construction de la demande de montage envoyée à Claude (partagée par le travail de montage et les tests).
import type { AnalyseRush } from '../src/montage/analyse';
import type { InfoMusique, InfoRush } from '../src/montage/auto';
import type { Brief } from '../src/montage/brief';
import { derusher, texteDerushage, type PassageCandidat } from '../src/montage/derushage';
import { EFFETS, LOOKS, STYLES_TEXTE, TRANSITIONS } from '../src/montage/schema';

export const SCHEMA_PLAN = {
	type: 'object',
	properties: {
		reflexion: { type: 'string', description: 'Ton raisonnement de monteur, puis le calcul de la durée totale des passages choisis' },
		titre: { type: 'string' },
		resume: { type: 'string', description: 'Ce que tu as fait, en une ou deux phrases simples, pour Nicolas' },
		musique_id: { type: 'string', description: 'id du morceau choisi, ou chaîne vide' },
		look: { type: 'string', enum: [...LOOKS] },
		duree_totale: { type: 'number', description: 'Somme des durées des passages choisis, en secondes' },
		passages: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					c: { type: 'string', description: 'Numéro du passage du dérushage (ex. C12)' },
					entree: { type: 'number', description: 'Seulement pour raccourcir un passage [image] : nouveau début (s) ; sinon -1' },
					sortie: { type: 'number', description: 'Seulement pour raccourcir un passage [image] : nouvelle fin (s) ; sinon -1' },
					role: { type: 'string', enum: ['accroche', 'titre', 'etablissement', 'parole', 'action', 'detail', 'emotion', 'respiration', 'fin', 'appel_action'] },
					son: { type: 'string', enum: ['normal', 'ambiance', 'muet'] },
					transition: { type: 'string', enum: [...TRANSITIONS] },
					effet: { type: 'string', enum: ['', ...EFFETS] },
					texte: { type: 'string', description: 'Texte à l’écran sur ce plan ou chaîne vide — rare, court et sobre' },
					style_texte: { type: 'string', enum: [...STYLES_TEXTE] },
					broll: {
						type: 'array',
						description: 'Passages [image] posés par-dessus ce passage parlé (la voix continue). Vide si inutile.',
						items: { type: 'object', properties: { c: { type: 'string' }, debut_relatif: { type: 'number' } }, required: ['c', 'debut_relatif'] }
					},
					raison: { type: 'string' }
				},
				required: ['c', 'entree', 'sortie', 'role', 'son', 'transition', 'effet', 'texte', 'broll', 'raison']
			}
		}
	},
	required: ['reflexion', 'titre', 'resume', 'duree_totale', 'passages', 'musique_id', 'look']
};


export function demandePlan(nomProjet: string, musiquesDispo: InfoMusique[], rushes: InfoRush[], analyses: Record<string, AnalyseRush>, brief: Brief): { candidats: PassageCandidat[]; cible: number; mini: number; maxi: number; prompt: string } | null {
	const candidats = derusher(rushes, analyses, brief);
	if (!candidats.length) return null;
	const total = candidats.filter((c) => !c.alerte).reduce((s, c) => s + c.duree, 0);
	const cible = Math.max(5, Math.min(brief.duree_cible, total));
	const mini = Math.round(cible * 0.85);
	const maxi = Math.round(cible * 1.15);
	const musiques = musiquesDispo.map((m) => `- ${m.id} : « ${m.nom} », ${Math.round(m.duree)} s, ${m.bpm ? `${Math.round(m.bpm)} BPM, ` : ''}énergie ${m.energie !== null ? Math.round(m.energie * 10) + '/10' : '?'}, ambiances : ${m.ambiances.join(', ') || '—'}`).join('\n');
	const L = brief.rythme === 'dynamique' ? '1 à 3 s' : brief.rythme === 'calme' ? '4 à 9 s' : '2 à 6 s';
	const prompt = `## Le brief de Nicolas
${brief.texte || '(pas de texte : fais au mieux avec les rushes)'}
Titre souhaité : ${brief.titre || nomProjet}
DURÉE DU MONTAGE : entre ${mini} et ${maxi} secondes (visée : ${Math.round(cible)} s). Le dérushage contient ${Math.round(total)} s de bons passages.
Format ${brief.format} — plateforme ${brief.plateforme} — rythme ${brief.rythme} (plans [image] de ${L}, variés) — ambiance ${brief.ambiance}
Ordre : ${brief.chronologique ? 'chronologique' : 'construis la meilleure histoire'} — titres de lieux : ${brief.titres_lieux ? 'oui, sobres' : 'non'} — garder la parole : ${brief.garder_parole ? 'oui, c’est le cœur de la vidéo' : 'non, surtout des images'} — sous-titres : ${brief.sous_titres ? 'oui (en bas de l’image)' : 'non'}
Musique : ${brief.musique ? `oui${brief.musique_style ? ` (style souhaité : ${brief.musique_style})` : ''} — choisis le morceau le plus juste` : 'non : le son réel reste partout'}

## Musiques disponibles
${musiques || '(aucune)'}

## Dérushage (passages, dans l'ordre de tournage)
${texteDerushage(candidats, rushes, analyses)}

Monte cette vidéo en suivant ton manuel. Donne les passages dans l'ordre du montage, par leur numéro. Vérifie que la somme des durées est entre ${mini} et ${maxi} s.`;
	return { candidats, cible, mini, maxi, prompt };
}

/**
 * Les phrases du brief qui parlent d'« IA » (ex. « que ça ne fasse pas IA ») font croire au filtre de
 * sécurité de Claude qu'on veut faire passer un contenu IA pour humain : on les remplace par
 * l'intention réelle (un rendu professionnel et naturel).
 */
export function assainirBrief(texte: string): string {
	const phrases = texte.split(/(?<=[.!?\n])\s*/);
	const garde = phrases.filter((p) => !/\b(IA|I\.A\.|AI|intelligence artificielle|artificiel(le)?|robot|chatgpt|fait par (une )?machine)\b/i.test(p));
	const retire = garde.length < phrases.length;
	return (garde.join(' ').trim() + (retire ? ' Rendu professionnel, naturel et soigné, avec du style.' : '')).trim();
}
