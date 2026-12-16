// Export final sur GitHub Actions (workflow export.yml) : rendu Remotion du montage à partir des
// passages envoyés par l'appareil (pleine qualité) ou des versions de travail, puis envoi du MP4.
import { mkdir, rm, stat } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { analyserSonde, argumentsPassage } from './sonde.mjs';

const COTE: Record<string, number> = { '720p': 1280, '1080p': 1920, '4k': 3840 };
import { Montage } from '../src/montage/schema';
import { Definitif, api, envoyerEnMorceaux, lancer, marquerSignale, postJson, telecharger, verifierApi } from './commun';

const EXP = process.env.EXPORT_ID ?? '';
if (!/^[a-z0-9]+$/.test(EXP)) throw new Error('export_id invalide');
verifierApi();
const DOSSIER = process.env.DOSSIER_TRAVAIL ?? '/tmp/rushcut-export';

interface Infos {
	export: { id: string; qualite: '720p' | '1080p' | '4k'; fps: number; langue: string | null; options?: { debruitage?: boolean } };
	montage: unknown;
	medias: Record<string, { url: string; decalage: number; type: 'segment' | 'rush' }>;
	audios: Record<string, string>;
}

const etat = (corps: Record<string, unknown>) => postJson(`/exports/${EXP}/etat`, corps).catch((e) => console.log('état non transmis :', (e as Error).message));

async function principal() {
	const infos = await api<Infos>(`/exports/${EXP}`);
	await etat({ statut: 'rendu', etape: 'préparation', progression: 0.02, message: '' });
	const montage = Montage.parse(infos.montage);
	if (infos.export.langue && (montage.sous_titres.pistes[infos.export.langue] || montage.textes.some((t) => t.traductions[infos.export.langue!]))) {
		montage.sous_titres.langue = infos.export.langue;
	}
	// Passages découpés par l'appareil : ils commencent exactement à l'entrée du plan.
	const medias: Record<string, { url: string; decalage: number; largeur?: number; hauteur?: number }> = {};
	for (const plan of [...montage.clips, ...montage.superpositions]) {
		const seg = infos.medias[plan.id];
		if (seg?.type === 'segment') medias[plan.id] = { url: seg.url, decalage: plan.entree };
	}
	for (const [id, m] of Object.entries(infos.medias)) if (m.type === 'rush') medias[id] = { url: m.url, decalage: 0 };
	const plansDe = (rushId: string) => [...montage.clips, ...montage.superpositions].filter((p) => p.rush_id === rushId && !medias[p.id]);
	const manque = montage.clips.find((c) => !medias[c.id] && !medias[c.rush_id]);
	if (manque) throw Object.assign(new Error('passage manquant'), { fr: 'Un passage du montage n’a pas été envoyé par ton appareil. Relance l’export en gardant l’app ouverte.' });

	// Tous les fichiers sont téléchargés dans le dossier public du rendu (plus fiable que des liens).
	await mkdir(DOSSIER, { recursive: true });
	const pub = join(DOSSIER, 'public');
	await mkdir(pub, { recursive: true });
	const { cp } = await import('node:fs/promises');
	await cp(resolve('public/polices'), join(pub, 'polices'), { recursive: true }); // polices des textes
	const entrees = Object.entries(medias);
	for (const [i, [cle, m]] of entrees.entries()) {
		await etat({ etape: 'récupération des vidéos', progression: 0.02 + (0.04 * i) / Math.max(1, entrees.length) });
		const nom = `v_${cle}.mp4`;
		await telecharger(m.url, join(pub, nom));
		// Vidéo entière (original en pleine qualité) : on n'en garde que la partie utilisée, prête pour le rendu.
		const plans = plansDe(cle);
		if (plans.length) {
			await etat({ etape: 'préparation des vidéos en pleine qualité', progression: 0.02 + (0.04 * i) / Math.max(1, entrees.length) });
			try {
				const sonde = JSON.parse(await lancer('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', join(pub, nom)]));
				const info = analyserSonde(sonde);
				// Dimensions réelles (rotation appliquée) : évitent de zoomer-couper une source verticale.
				if (info.largeur && info.hauteur) {
					m.largeur = info.largeur;
					m.hauteur = info.hauteur;
				}
				const debutU = Math.max(0, Math.min(...plans.map((p) => p.entree)) - 1);
				const finU = Math.min(info.duree || Infinity, Math.max(...plans.map((p) => p.sortie)) + 1);
				const prepare = join(pub, `p_${cle}.mp4`);
				await lancer('ffmpeg', argumentsPassage(info, { source: join(pub, nom), sortie: prepare, debut: debutU, duree: finU - debutU, cote: COTE[infos.export.qualite] ?? 1920, fps: infos.export.fps }));
				await rm(join(pub, nom), { force: true });
				const { rename } = await import('node:fs/promises');
				await rename(prepare, join(pub, nom));
				m.decalage = debutU;
				console.log(`vidéo préparée : ${info.largeur}x${info.hauteur}${info.hdr ? ` ${info.hdr}` : ''} → ${(finU - debutU).toFixed(1)} s utiles`);
			} catch (e) {
				console.log('préparation impossible, vidéo utilisée telle quelle :', (e as Error).message.slice(0, 200));
			}
		}
		if (infos.export.options?.debruitage) {
			// Réduction du bruit de fond et du vent (filtre passe-haut + débruitage FFmpeg).
			const brut = join(pub, `brut_${cle}.mp4`);
			const { rename } = await import('node:fs/promises');
			await rename(join(pub, nom), brut);
			await lancer('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', brut, '-c:v', 'copy', '-af', 'highpass=f=90,afftdn=nr=14:nf=-35,lowpass=f=14000', '-c:a', 'aac', '-b:a', '192k', join(pub, nom)]).catch(async () => {
				await rename(brut, join(pub, nom));
			});
			await rm(brut, { force: true });
		}
		m.url = nom;
	}
	const audios: Record<string, string> = {};
	for (const [id, url] of Object.entries(infos.audios)) {
		// Les images gardent leur extension (le moteur de rendu en a besoin pour les afficher).
		const ext = /\/[^/?]+\.(png|jpg|webp|svg|mp4)(\?|$)/i.exec(url)?.[1]?.toLowerCase();
		const nom = ext ? `a_${id}.${ext}` : `a_${id}`;
		await telecharger(url, join(pub, nom));
		audios[id] = nom;
	}
	await etat({ etape: 'préparation du rendu', progression: 0.07 });
	const serveUrl = await bundle({ entryPoint: resolve('remotion/index.ts'), publicDir: pub, onProgress: () => undefined });
	const inputProps = { montage, medias, audios, qualite: infos.export.qualite, apercu: false };
	// En essai local, on peut fournir le navigateur déjà installé (sinon Remotion télécharge le sien).
	const browserExecutable = process.env.NAVIGATEUR_REMOTION || null;
	const composition = await selectComposition({ serveUrl, id: 'Montage', inputProps, browserExecutable });
	const sortie = join(DOSSIER, 'resultat.mp4');
	let dernier = 0;
	const debut = Date.now();
	await renderMedia({
		composition,
		serveUrl,
		browserExecutable,
		codec: 'h264',
		audioCodec: 'aac',
		outputLocation: sortie,
		inputProps,
		crf: infos.export.qualite === '4k' ? 20 : 19,
		x264Preset: infos.export.qualite === '4k' ? 'veryfast' : 'fast',
		concurrency: Math.max(1, cpus().length),
		pixelFormat: 'yuv420p',
		colorSpace: 'bt709',
		timeoutInMilliseconds: 120000,
		onProgress: ({ progress }) => {
			if (Date.now() - dernier > 8000) {
				dernier = Date.now();
				const ecoule = (Date.now() - debut) / 1000;
				console.log(`rendu ${(progress * 100).toFixed(0)} % (${Math.round(ecoule)} s)`);
				void etat({ etape: 'rendu de la vidéo', progression: 0.08 + progress * 0.82 });
			}
		}
	});
	// Niveau sonore final homogène, comme les plateformes l'attendent (≈ -14 LUFS, crêtes ≤ -1,5 dB) :
	// ni trop faible sur un téléphone, ni écrasé. La vidéo n'est pas recompressée.
	await etat({ etape: 'réglage du volume final', progression: 0.91 });
	try {
		const normalise = join(DOSSIER, 'normalise.mp4');
		await lancer('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', sortie, '-c:v', 'copy', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-movflags', '+faststart', normalise]);
		const { rename } = await import('node:fs/promises');
		await rename(normalise, sortie);
	} catch (e) {
		console.log('volume final non réglé :', (e as Error).message.slice(0, 160));
	}
	await etat({ etape: 'envoi de la vidéo', progression: 0.92 });
	const taille = (await stat(sortie)).size;
	await envoyerEnMorceaux(`/exports/${EXP}/resultat`, sortie);
	console.log(`Terminé : ${(taille / 1e6).toFixed(0)} Mo en ${Math.round((Date.now() - debut) / 1000)} s.`);
	await rm(DOSSIER, { recursive: true, force: true });
}

principal().catch(async (e) => {
	console.log('Échec :', (e as Error).message.slice(0, 600));
	if (!(e instanceof Definitif)) await etat({ statut: 'erreur', message: (e as { fr?: string }).fr ?? 'L’export a échoué. Réessaie ; si ça recommence, essaie une qualité plus basse.' });
	await marquerSignale();
	process.exit(1);
});
