// Export final sur GitHub Actions (workflow export.yml) : rendu Remotion du montage à partir des
// passages envoyés par l'appareil (pleine qualité) ou des versions de travail, puis envoi du MP4.
import { mkdir, rm, stat } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { Montage } from '../src/montage/schema';
import { Definitif, api, envoyerEnMorceaux, marquerSignale, postJson, verifierApi } from './commun';

const EXP = process.env.EXPORT_ID ?? '';
if (!/^[a-z0-9]+$/.test(EXP)) throw new Error('export_id invalide');
verifierApi();
const DOSSIER = process.env.DOSSIER_TRAVAIL ?? '/tmp/rushcut-export';

interface Infos {
	export: { id: string; qualite: '720p' | '1080p' | '4k'; fps: number; langue: string | null };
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
	const medias: Record<string, { url: string; decalage: number }> = {};
	for (const plan of [...montage.clips, ...montage.superpositions]) {
		const seg = infos.medias[plan.id];
		if (seg?.type === 'segment') medias[plan.id] = { url: seg.url, decalage: plan.entree };
	}
	for (const [id, m] of Object.entries(infos.medias)) if (m.type === 'rush') medias[id] = { url: m.url, decalage: 0 };
	const manque = montage.clips.find((c) => !medias[c.id] && !medias[c.rush_id]);
	if (manque) throw Object.assign(new Error('passage manquant'), { fr: 'Un passage du montage n’a pas été envoyé par ton appareil. Relance l’export en gardant l’app ouverte.' });

	await mkdir(DOSSIER, { recursive: true });
	await etat({ etape: 'préparation du rendu', progression: 0.05 });
	const serveUrl = await bundle({ entryPoint: resolve('remotion/index.ts'), onProgress: () => undefined });
	const inputProps = { montage, medias, audios: infos.audios, qualite: infos.export.qualite, apercu: false };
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
