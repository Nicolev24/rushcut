// Ajoute à la bibliothèque des musiques de fond libres de droits pour des vidéos pro (workflow musiques.yml).
// Source : Mixkit (licence gratuite, sans crédit obligatoire, pour YouTube, réseaux, publicité en ligne ;
// interdite à la télé, la radio, sur CD/DVD et dans les jeux vidéo). Téléchargées par la machine GitHub,
// envoyées directement dans la bibliothèque de l'app. Le journal (public) n'affiche que les titres.
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { api, lancer, postJson, telecharger, verifierApi } from './commun';

verifierApi();
const NOMBRE = Math.max(1, Math.min(30, Number(process.env.NOMBRE ?? 12)));
const DOSSIER = '/tmp/rushcut-musiques';
const UA = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36' };

// Pages d'ambiances adaptées à des vidéos pro (fond discret), avec l'ambiance notée dans l'app.
const PAGES: { url: string; ambiances: string[] }[] = [
	{ url: 'https://mixkit.co/free-stock-music/tag/corporate/', ambiances: ['pro'] },
	{ url: 'https://mixkit.co/free-stock-music/mood/calm/', ambiances: ['douce', 'pro'] },
	{ url: 'https://mixkit.co/free-stock-music/tag/chill/', ambiances: ['chill'] },
	{ url: 'https://mixkit.co/free-stock-music/mood/positive/', ambiances: ['joyeuse', 'pro'] },
	{ url: 'https://mixkit.co/free-stock-music/tag/ambient/', ambiances: ['douce'] }
];

function titreDe(url: string): string {
	const base = url.split('/').pop()!.replace(/\.mp3$/, '').replace(/^mixkit-/, '').replace(/-\d+$/, '');
	return base.split('-').map((m) => m.charAt(0).toUpperCase() + m.slice(1)).join(' ');
}

async function trouver(): Promise<{ url: string; titre: string; ambiances: string[] }[]> {
	const vus = new Map<string, { url: string; titre: string; ambiances: string[] }>();
	for (const p of PAGES) {
		try {
			const rep = await fetch(p.url, { headers: UA });
			const html = await rep.text();
			const liens = [...new Set(html.match(/https:\/\/assets\.mixkit\.co\/[^"'\s<>]+?\.mp3/g) ?? [])];
			console.log(`${p.url} : ${rep.status}, ${liens.length} morceau(x)`);
			if (process.env.APERCU === '1' && liens[0]) {
				const i = html.indexOf(liens[0]);
				console.log(`  avant : ${html.slice(Math.max(0, i - 1500), i).replace(/\s+/g, ' ')}`);
				console.log(`  après : ${html.slice(i, i + 800).replace(/\s+/g, ' ')}`);
				process.exit(0);
			}
			if (!liens.length) console.log(`  aperçu : ${html.replace(/\s+/g, ' ').slice(html.indexOf('mp3') - 200, html.indexOf('mp3') + 100)}`);
			for (const url of liens) {
				const cle = url.split('/').pop()!;
				const deja = vus.get(cle);
				if (deja) deja.ambiances = [...new Set([...deja.ambiances, ...p.ambiances])];
				else vus.set(cle, { url, titre: titreDe(url), ambiances: [...p.ambiances] });
			}
		} catch (e) {
			console.log(`${p.url} : illisible (${(e as Error).message.slice(0, 80)})`);
		}
	}
	return [...vus.values()];
}

/** Durée et énergie (volume moyen) du morceau, avec FFmpeg. */
async function mesurer(f: string): Promise<{ duree: number; energie: number }> {
	const duree = Number((await lancer('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f])).trim()) || 0;
	const sortie = await lancer('ffmpeg', ['-hide_banner', '-i', f, '-af', 'volumedetect', '-f', 'null', '-'], { stderrVersSortie: true }).catch(() => '');
	const moyen = Number(/mean_volume: (-?[\d.]+) dB/.exec(sortie)?.[1] ?? -20);
	return { duree, energie: Math.max(0, Math.min(1, (moyen + 30) / 22)) };
}

async function principal() {
	const { noms } = await api<{ noms: string[] }>('/musiques');
	const deja = new Set(noms.map((n) => n.toLowerCase()));
	const morceaux = (await trouver()).filter((m) => !deja.has(m.titre.toLowerCase()));
	// On alterne les ambiances (pro, douce, chill, joyeuse) pour une bibliothèque variée.
	morceaux.sort((a, b) => a.ambiances.length - b.ambiances.length);
	await mkdir(DOSSIER, { recursive: true });
	let ajoutes = 0;
	for (const m of morceaux) {
		if (ajoutes >= NOMBRE) break;
		const f = join(DOSSIER, 'morceau.mp3');
		try {
			await telecharger(m.url, f);
			const { duree, energie } = await mesurer(f);
			if (duree < 60) {
				console.log(`ignoré (trop court, ${Math.round(duree)} s) : ${m.titre}`);
				continue;
			}
			const taille = (await stat(f)).size;
			const { id } = await postJson<{ id: string }>('/musiques', { nom: m.titre, taille, duree, energie, ambiances: m.ambiances });
			await api(`/musiques/${id}/fichier`, { method: 'PUT', headers: { 'content-type': 'audio/mpeg' }, body: await readFile(f) });
			ajoutes++;
			console.log(`ajouté : ${m.titre} (${Math.round(duree)} s, ${m.ambiances.join(', ')})`);
		} catch (e) {
			console.log(`échec : ${m.titre} (${(e as Error).message.slice(0, 100)})`);
		} finally {
			await rm(f, { force: true });
		}
	}
	console.log(`Terminé : ${ajoutes} musique(s) ajoutée(s).`);
}

principal().catch((e) => {
	console.log('Échec :', (e as Error).message.slice(0, 300));
	process.exit(1);
});
