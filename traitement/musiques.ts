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

interface Morceau {
	url: string;
	numero: string;
	titre: string;
	genre: string;
	artiste: string;
	ambiances: string[];
}

// Genres qui conviennent en fond d'une vidéo pro (discrets) ; les genres trop marqués sont écartés.
const BONS = /corporate|ambient|cinematic|piano|acoustic|chill|lo-?fi|lounge|classical|folk|jazz|soul|pop|orchestral|world|easy/i;
const MAUVAIS = /house|edm|dubstep|drum|trap|rock|metal|techno|hip|dance|electro|funk|reggae|holiday|christmas|kids|game/i;

function ambiancesDe(genre: string, page: string[]): string[] {
	const a = new Set(page);
	if (/ambient|piano|classical|cinematic/i.test(genre)) a.add('douce');
	if (/chill|lo-?fi|lounge|jazz/i.test(genre)) a.add('chill');
	if (/corporate|pop/i.test(genre)) a.add('pro');
	if (/acoustic|folk|world/i.test(genre)) a.add('joyeuse');
	return [...a];
}

async function trouver(): Promise<Morceau[]> {
	const vus = new Map<string, Morceau>();
	for (const p of PAGES) {
		try {
			const rep = await fetch(p.url, { headers: UA });
			const html = await rep.text();
			// La page décrit chaque morceau en données structurées (titre, genre, artiste, licence, adresse).
			const morceaux = [...html.matchAll(/"@type":"MusicRecording","name":"([^"]+)","genre":"([^"]*)","byArtist":"([^"]*)"[^{}]*?"url":"(https:\/\/assets\.mixkit\.co\/music\/(\d+)\/\d+\.mp3)"[^{}]*?"copyrightNotice":"Mixkit Stock Music Free License"/g)];
			console.log(`${p.url} : ${rep.status}, ${morceaux.length} morceau(x) sous licence gratuite`);
			for (const [, titre, genre, artiste, url, numero] of morceaux) {
				const deja = vus.get(numero);
				if (deja) deja.ambiances = ambiancesDe(genre, [...deja.ambiances, ...p.ambiances]);
				else vus.set(numero, { url, numero, titre: titre.replace(/\\u0026/g, '&'), genre, artiste, ambiances: ambiancesDe(genre, p.ambiances) });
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
	const { musiques } = await api<{ musiques: { id: string; nom: string }[] }>('/musiques');
	const tous = await trouver();
	const parNumero = new Map(tous.map((m) => [m.numero, m]));

	// 1) Morceaux ajoutés avec un nom provisoire (leur numéro Mixkit) : vrai titre, ou retirés si le genre ne convient pas.
	for (const mu of musiques.filter((x) => /^\d+$/.test(x.nom))) {
		const m = parNumero.get(mu.nom);
		if (m && BONS.test(m.genre) && !MAUVAIS.test(m.genre)) {
			await api(`/musiques/${mu.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nom: m.titre, ambiances: m.ambiances }) });
			console.log(`renommé : ${m.titre} (${m.genre})`);
		} else {
			await api(`/musiques/${mu.id}`, { method: 'DELETE' });
			console.log(`retiré (genre ${m?.genre || 'inconnu'} peu adapté à une vidéo pro)`);
		}
	}

	// 2) Nouveaux morceaux adaptés, en variant les ambiances, jusqu'au nombre voulu dans la bibliothèque.
	const { noms } = await api<{ noms: string[] }>('/musiques');
	const deja = new Set(noms.map((n) => n.toLowerCase()));
	const bons = tous.filter((m) => BONS.test(m.genre) && !MAUVAIS.test(m.genre) && !deja.has(m.titre.toLowerCase()));
	const parAmbiance = ['pro', 'douce', 'chill', 'joyeuse'].map((a) => bons.filter((m) => m.ambiances[0] === a || m.ambiances.includes(a)));
	const ordre: Morceau[] = [];
	for (let i = 0; ordre.length < bons.length && i < 50; i++) for (const l of parAmbiance) if (l[i] && !ordre.includes(l[i])) ordre.push(l[i]);
	const manque = Math.max(0, NOMBRE - noms.length);
	await mkdir(DOSSIER, { recursive: true });
	let ajoutes = 0;
	for (const m of ordre) {
		if (ajoutes >= manque) break;
		const f = join(DOSSIER, 'morceau.mp3');
		try {
			await telecharger(m.url, f);
			const { duree, energie } = await mesurer(f);
			if (duree < 60) continue;
			const taille = (await stat(f)).size;
			const { id } = await postJson<{ id: string }>('/musiques', { nom: m.titre, taille, duree, energie, ambiances: m.ambiances });
			await api(`/musiques/${id}/fichier`, { method: 'PUT', headers: { 'content-type': 'audio/mpeg' }, body: await readFile(f) });
			ajoutes++;
			console.log(`ajouté : ${m.titre} — ${m.genre}, ${m.artiste} (${Math.round(duree)} s, ${m.ambiances.join(', ')})`);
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
