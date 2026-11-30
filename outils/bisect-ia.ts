// Vérifie, sur le dernier vrai projet, que la demande de montage COMPLÈTE est acceptée par Claude.
// N'affiche que des chiffres (acceptée/refusée, nombre de passages, durée) : le journal est public.
import { AnalyseRush } from '../src/montage/analyse';
import type { InfoRush } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';
import { dureePassages, passagesDepuisChoix, type ChoixIA } from '../src/montage/derushage';
import { api, lireJson } from '../traitement/commun';
import { demandePlan, obtenirPlan } from '../traitement/demande';

const diag = await api<{ generations: { id: string; type: string }[] }>('/diagnostic');
const gen = diag.generations.find((g) => g.type === 'montage')!;
const infos = await api<any>(`/generations/${gen.id}`);
const analyses: Record<string, AnalyseRush> = {};
for (const r of infos.rushes) if (r.analyse) analyses[r.id] = AnalyseRush.parse(await lireJson(r.analyse));
const rushes: InfoRush[] = infos.rushes.map((r: any) => ({ id: r.id, nom: r.nom, duree: r.metadonnees?.duree ?? 0, date: r.metadonnees?.date_prise ?? null, orientation: r.metadonnees?.orientation ?? 'paysage', son: r.metadonnees?.son !== false }));
const brief = Brief.parse(infos.demande.brief ?? {});
const d = demandePlan(infos.projet.nom, infos.musiques, rushes, analyses, brief)!;
const alertes = d.candidats.filter((c) => c.alerte).length;
const groupes = new Set(d.candidats.filter((c) => c.groupe).map((c) => c.groupe)).size;
console.log(`dérushage : ${d.candidats.length} passages, ${alertes} écartés (ratés, mise en place, autres prises), ${groupes} groupes de prises ; visée ${Math.round(d.cible)} s`);
const parRush = new Map<string, string[]>();
for (const c of d.candidats) if (c.type === 'parole') parRush.set(c.rush, [...(parRush.get(c.rush) ?? []), `${c.entree}-${c.sortie}${c.alerte ? '⚠' : ''}${c.voixSansTexte ? '?' : ''}`]);
console.log('blocs de parole par rush : ' + [...parRush].map(([r, l]) => `${r}[${l.join(' ')}]`).join(' '));
for (const k of [1]) {
	try {
		const r = await obtenirPlan(d.prompt, (m) => console.log(`  essai ${k} — ${m}`));
		const choisis = passagesDepuisChoix(r.passages ?? [], d.candidats);
		console.log(`essai ${k} : RÉUSSI — ${choisis.length} passages, ${Math.round(dureePassages(choisis))} s`);
		console.log('ordre : ' + choisis.map((p) => `${p.candidat.rush}:${p.entree}-${p.sortie}${p.candidat.type === 'parole' ? 'P' : 'I'}${p.broll.length ? `+${p.broll.length}b` : ''}`).join(' '));
	} catch {
		console.log(`essai ${k} : ÉCHEC après toutes les tentatives`);
	}
}
console.log('fin du test');
