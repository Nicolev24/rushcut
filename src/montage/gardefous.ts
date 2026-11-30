// Garde-fous appliqués à tout montage produit par l'IA (génération ou chat), avant de le donner à
// Nicolas : le son de la parole n'est jamais coupé, les textes ne passent jamais sur les sous-titres
// ni en double, pas d'excès d'effets. Fonction pure, testée dans tests/gardefous.test.ts.
import { parleEntre, type AnalyseRush } from './analyse';
import { placer } from './plan';
import type { Montage } from './schema';

const normaliser = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function gardeFous(m: Montage, analyses: Record<string, AnalyseRush>, rushesAvecSon: Set<string> | null = null, ambiances: Set<string> = new Set()): Montage {
	const avecMusique = m.musiques.length > 0;
	const places = placer(m.clips);

	// 1) Son : la parole est toujours audible ; sans musique, on garde le son réel partout.
	const clips = m.clips.map((c) => {
		const a = analyses[c.rush_id];
		const sonPresent = rushesAvecSon ? rushesAvecSon.has(c.rush_id) : true;
		if (!sonPresent || c.gel) return { ...c, volume: c.gel ? 0 : c.volume };
		// Rush d'ambiance (choisi au tri) : son coupé sous la musique, même si l'on entend des voix de fond.
		if (ambiances.has(c.rush_id)) return { ...c, volume: avecMusique ? 0 : Math.min(c.volume, 0.35) };
		const parle = parleEntre(a, c.entree, c.sortie);
		let volume = Math.min(c.volume, 1.2);
		if (parle && volume < 1) volume = 1;
		if (!avecMusique && volume < 0.9) volume = 1;
		return { ...c, volume };
	});

	// 2) Effets avec retenue : au plus un plan sur quatre avec un effet, jamais deux effets sur un plan.
	let derniereEffet = -10;
	const clipsEffets = clips.map((c, i) => {
		if (!c.effets.length) return c;
		if (i - derniereEffet < 4) return { ...c, effets: [] };
		derniereEffet = i;
		return { ...c, effets: c.effets.slice(0, 1) };
	});

	// 3) Textes : pas de doublon, jamais en bas pendant un sous-titre, pas trop nombreux.
	const st = m.sous_titres;
	const lignes = st.actif ? (st.pistes[st.langue] ?? st.pistes[st.langue_origine] ?? []) : [];
	const vus = new Set<string>();
	const fin = places.length ? places[places.length - 1].debut + places[places.length - 1].duree : 0;
	const maxTextes = Math.max(2, Math.round(fin / 12));
	const textes = m.textes
		.filter((t) => {
			const cle = normaliser(t.texte);
			if (!cle || vus.has(cle)) return false;
			vus.add(cle);
			return true;
		})
		.slice(0, maxTextes)
		.map((t) => {
			const chevauche = lignes.some((l) => l.debut < t.debut + t.duree && l.fin > t.debut);
			const zoneSt = st.style.position;
			if (chevauche && t.position === zoneSt) return { ...t, position: zoneSt === 'haut' ? ('centre' as const) : ('haut' as const) };
			return t;
		});

	return { ...m, clips: clipsEffets, textes };
}
