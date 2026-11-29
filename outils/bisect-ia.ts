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
const mentionIA = /\b(IA|I\.A\.|AI|intelligence artificielle|artificiel|robot|chatgpt|automatique)\b/i.test(brief.texte);
console.log(`le brief parle d'IA / d'automatique : ${mentionIA ? 'oui' : 'non'}`);
const sansBrief = demandePlan(infos.projet.nom, infos.musiques, rushes, analyses, Brief.parse({ ...brief, texte: '' }))!;
const assaini = demandePlan(infos.projet.nom, infos.musiques, rushes, analyses, Brief.parse({ ...brief, texte: assainirBrief(brief.texte) }))!;
const variantes: [string, string][] = [
	['complète', d.prompt],
	['sans le texte du brief', sansBrief.prompt],
	['brief assaini', assaini.prompt]
];
for (const [nom, prompt] of variantes) {
	for (const k of [1, 2]) {
		try {
			const r = await claudeJson<{ passages: ChoixIA[] }>({ systeme: SYSTEME_COURT, prompt: `## Ton manuel de travail\n${MANUEL_MONTEUR}\n\n${prompt}`, schema: SCHEMA_PLAN, modele: 'sonnet', delaiMs: 12 * 60 * 1000 });
			const choisis = passagesDepuisChoix(r.passages ?? [], d.candidats);
			console.log(`${nom} #${k} : ACCEPTÉE — ${choisis.length} passages, ${Math.round(dureePassages(choisis))} s`);
		} catch (e) {
			console.log(`${nom} #${k} : REFUSÉE (${(e as Error).message.includes('safeguards') ? 'filtre de sécurité' : (e as Error).message.slice(0, 60)})`);
		}
	}
}
console.log('fin du test');
