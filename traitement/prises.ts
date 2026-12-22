// Étape 1 du montage : CHOIX DES PRISES, toutes les vidéos comparées ensemble par Claude.
// Il voit la bande-film sous-titrée de chaque vidéo (une image par seconde avec les mots dits à cet
// instant), lit les mots numérotés et les signaux (voix coupée en fin de fichier…), puis décide :
// quelles vidéos racontent la même chose (scènes), quelle prise est complète et la meilleure,
// où elle commence et où elle finit (au mot près), quelle partie d'un plan d'ambiance garder.
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { AnalyseRush, FicheRush } from '../src/montage/analyse';
import type { InfoRush } from '../src/montage/auto';
import type { Brief } from '../src/montage/brief';
import { trierRushes } from '../src/montage/derushage';
import { decouperLots } from '../src/montage/longues';
import { appliquerChoix, motsNumerotes, signauxPrise, type ReponsePrises } from '../src/montage/prises';
import { dureeVoix, typeFinal } from '../src/montage/tri';
import { bandeFilm } from './analyser';
import { abonnementClaude, claudeJsonRepli, telecharger } from './commun';
import { SKILL_DERUSHAGE } from './regles';

const SCHEMA = {
	type: 'object',
	properties: {
		reflexion: { type: 'string' },
		scenes: {
			type: 'array',
			items: { type: 'object', properties: { id: { type: 'string' }, sujet: { type: 'string' }, prises: { type: 'array', items: { type: 'string' } }, meilleure: { type: 'string' }, pourquoi: { type: 'string' } }, required: ['id', 'sujet', 'prises', 'meilleure', 'pourquoi'] }
		},
		rushes: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					r: { type: 'string' },
					type: { type: 'string', enum: ['parole', 'ambiance', 'ratee', 'exclu'] },
					scene: { type: 'string' },
					choisie: { type: 'boolean' },
					complete: { type: 'boolean' },
					probleme: { type: 'string' },
					mot_debut: { type: 'integer' },
					mot_fin: { type: 'integer' },
					debut: { type: 'number' },
					fin: { type: 'number' },
					raison: { type: 'string' }
				},
				required: ['r', 'type', 'scene', 'choisie', 'complete', 'probleme', 'mot_debut', 'mot_fin', 'debut', 'fin', 'raison']
			}
		}
	},
	required: ['reflexion', 'scenes', 'rushes']
};

export interface SourceRush {
	id: string;
	video: string | null; // adresse de la vidéo (aperçu) si disponible
	planche: string | null; // sinon, une planche d'images
	tri: string | null;
	portrait: boolean;
}

/** Toutes les vidéos courtes, par lots de 24 au plus (les images de 100 vidéos ne tiennent pas dans une demande). */
export async function choisirPrises(sources: SourceRush[], rushes: InfoRush[], analyses: Record<string, AnalyseRush>, brief: Brief, dossier: string, journal: (m: string) => void = console.log, etape: (fait: number, total: number) => void = () => undefined): Promise<Record<string, FicheRush> | null> {
	const lots = decouperLots(trierRushes(rushes));
	const out: Record<string, FicheRush> = {};
	for (const [i, lot] of lots.entries()) {
		etape(i, lots.length);
		const ids = new Set(lot.map((r) => r.id));
		const f = await choisirLot(sources.filter((s) => ids.has(s.id)), lot, analyses, brief, dossier, journal);
		// La scène « S1 » d'un lot n'est pas celle du lot suivant.
		for (const [id, x] of Object.entries(f ?? {})) out[id] = lots.length > 1 && x.scene ? { ...x, scene: `${i + 1}-${x.scene}` } : x;
	}
	return Object.keys(out).length ? out : null;
}

async function choisirLot(
	sources: SourceRush[],
	rushes: InfoRush[],
	analyses: Record<string, AnalyseRush>,
	brief: Brief,
	dossier: string,
	journal: (m: string) => void
): Promise<Record<string, FicheRush> | null> {
	if (!abonnementClaude() || !rushes.length) return null;
	const tries = trierRushes(rushes);
	await mkdir(dossier, { recursive: true });
	const images: string[] = [];
	const blocs: string[] = [];
	for (const [i, r] of tries.entries()) {
		const nom = `R${i + 1}`;
		const a = analyses[r.id];
		const s = sources.find((x) => x.id === r.id);
		const mots = motsNumerotes(a);
		// Bande-film sous-titrée (ou, faute de vidéo, la planche d'images de l'import rapide)
		let image: string | null = null;
		try {
			if (s?.video) {
				const v = join(dossier, `${nom}.mp4`);
				await telecharger(s.video, v);
				image = await bandeFilm(v, dossier, nom, r.duree, mots, s.portrait, a?.plans ?? []);
				await rm(v, { force: true });
			} else if (s?.planche) {
				image = join(dossier, `${nom}.jpg`);
				await telecharger(s.planche, image);
			}
		} catch (e) {
			journal(`bande-film impossible pour ${nom} : ${(e as Error).message.slice(0, 120)}`);
		}
		if (image) images.push(image);
		const f = a?.fiche;
		blocs.push(
			[
				`### ${nom} — ${r.duree.toFixed(1)} s${image ? ` — image ${images.length}` : ' — (pas d’image)'}${r.son ? '' : ' — SANS SON'}`,
				f ? `Première impression (vue seule) : ${typeFinal(a, null, r.son)}${f.qui_parle ? `, ${f.qui_parle}` : ''} — ${f.resume}` : '',
				s?.tri ? `‼ Choix de Nicolas : ${s.tri === 'parole' ? 'prise à GARDER (il parle)' : s.tri === 'ambiance' ? 'plan d’ambiance à garder' : 'à NE PAS utiliser'}` : '',
				`Voix humaine : ${dureeVoix(a).toFixed(1)} s.`,
				...signauxPrise(a, r.duree),
				mots.length ? `Mots numérotés [n]mot@temps : ${mots.map((m) => `[${m.i}]${m.texte}@${m.debut.toFixed(1)}`).join(' ')}` : 'Aucun mot transcrit.'
			]
				.filter(Boolean)
				.join('\n')
		);
	}
	const prompt = `${SKILL_DERUSHAGE}

# Ta tâche : le CHOIX DES PRISES (toutes les vidéos ensemble)
Nicolas a filmé ces vidéos pour un même montage. Certaines scènes ont été tournées plusieurs fois pour avoir la bonne prise. Chaque image jointe est la « bande-film » d'une vidéo : une image par seconde environ, le temps en haut à gauche, et en jaune en bas ce qui est dit à cet instant (« (silence) » quand personne ne parle).

Pour un monteur, c'est l'étape la plus importante :
1. Regarde TOUTES les vidéos et lis tout ce qui est dit. Comprends de quoi parle la vidéo finale (le brief ci-dessous t'aide).
2. Regroupe en SCÈNES les vidéos qui racontent la même chose (même explication, même phrase, même action refaite) — même si les mots ne sont pas exactement identiques.
3. Pour chaque scène parlée, garde UNE seule prise (choisie = true) : celle qui va JUSQU'AU BOUT (phrase finie, explication complète, pas arrêtée au milieu d'un mot), sans erreur ni hésitation, la plus naturelle. En général la dernière prise réussie. Les autres : choisie = false, avec le problème (« s'arrête avant la fin de la phrase », « se trompe et recommence », « moins naturelle que R7 »…).
4. Une prise coupée à la fin (la vidéo s'arrête alors qu'il parle encore) n'est JAMAIS gardée s'il existe une autre prise de la même scène.
5. Découpe chaque prise parlée au MOT près : mot_debut = numéro du premier mot de la vraie explication (après « 1, 2, 3 », « c'est bon ? », « vas-y », « attends », une hésitation), mot_fin = numéro du dernier mot de l'explication (avant « c'est bon », « coupe », un rire, un commentaire hors texte). Donne ces numéros aussi pour les prises non gardées.
6. Plans d'ambiance (pas d'explication) : debut et fin en secondes de la meilleure partie à montrer (2 à 6 s : assez long pour bien voir ce qu'on filme, sans temps mort, caméra stable). choisie = false s'il est flou, raté, ou s'il fait doublon avec un meilleur plan.
7. Respecte TOUJOURS les choix marqués ‼ de Nicolas.
Pour ce qui ne s'applique pas, mets -1 (mot_debut, mot_fin, debut, fin) ou une chaîne vide.

## Le brief de Nicolas
${brief.texte || '(pas de texte)'}

## Les vidéos (dans l'ordre de tournage)
${blocs.join('\n\n')}`;
	try {
		const rep = await claudeJsonRepli<ReponsePrises & { reflexion?: string }>({
			modeles: ['opus', 'sonnet', 'opus'],
			systeme: 'Tu es le monteur vidéo de Nicolas. Tu réponds uniquement en JSON, en français.',
			prompt,
			schema: SCHEMA,
			images: images.length ? { dossier, fichiers: images } : undefined,
			delaiMs: 12 * 60 * 1000
		});
		const scenes = (rep.scenes ?? []).length;
		const gardees = (rep.rushes ?? []).filter((x) => x.choisie).length;
		journal(`choix des prises : ${scenes} scène(s), ${gardees} vidéo(s) gardée(s) sur ${tries.length}`);
		return appliquerChoix(
			tries.map((r, i) => ({ id: r.id, nom: `R${i + 1}`, duree: r.duree, tri: sources.find((x) => x.id === r.id)?.tri ?? null })),
			analyses,
			rep
		);
	} catch (e) {
		journal(`choix des prises indisponible : ${(e as Error).message.slice(0, 200)}`);
		return null;
	} finally {
		await rm(dossier, { recursive: true, force: true });
	}
}
