// Vérifie, sur le dernier vrai projet, que la demande de montage COMPLÈTE est acceptée par Claude.
// N'affiche que des chiffres (acceptée/refusée, nombre de passages, durée) : le journal est public.
import { AnalyseRush } from '../src/montage/analyse';
import type { InfoRush } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';
import { dureePassages, passagesDepuisChoix, type ChoixIA } from '../src/montage/derushage';
import { api, claudeJson, lireJson } from '../traitement/commun';
import { SCHEMA_PLAN, assainirBrief, demandePlan } from '../traitement/demande';
import { MANUEL_MONTEUR, SYSTEME_COURT } from '../traitement/regles';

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
const petit = { type: 'object', properties: { ok: { type: 'string' } }, required: ['ok'] };
const sansAlertes = d.prompt.replace(/ — ⚠ [^\n]*/g, '').replace(/ — prise P\d+( ★ MEILLEURE PRISE)?/g, '');
const fin = '\n\nPour ce test, réponds seulement ok = "oui".';
const cas: [string, string, object][] = [
	['manuel + dérushage annoté + grand schéma', `## Ton manuel de travail\n${MANUEL_MONTEUR}\n\n${d.prompt}`, SCHEMA_PLAN],
	['manuel + dérushage annoté + petit schéma', `## Ton manuel de travail\n${MANUEL_MONTEUR}\n\n${d.prompt}${fin}`, petit],
	['manuel + dérushage sans annotations + grand schéma', `## Ton manuel de travail\n${MANUEL_MONTEUR}\n\n${sansAlertes}`, SCHEMA_PLAN],
	['manuel + dérushage sans annotations + petit schéma', `## Ton manuel de travail\n${MANUEL_MONTEUR}\n\n${sansAlertes}${fin}`, petit],
	['sans manuel + dérushage annoté + grand schéma', d.prompt, SCHEMA_PLAN],
	['sans manuel + dérushage sans annotations + grand schéma', sansAlertes, SCHEMA_PLAN]
];
for (const [nom, prompt, schema] of cas) {
	try {
		await claudeJson({ systeme: SYSTEME_COURT, prompt, schema, modele: 'sonnet', delaiMs: 12 * 60 * 1000 });
		console.log(`${nom} : ACCEPTÉE`);
	} catch (e) {
		console.log(`${nom} : REFUSÉE (${(e as Error).message.includes('safeguards') ? 'filtre' : (e as Error).message.slice(0, 50)})`);
	}
}
console.log('fin du test');
