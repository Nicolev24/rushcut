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
const base = `## Ton manuel de travail\n${MANUEL_MONTEUR}\n\n${d.prompt}`;
const P = (SCHEMA_PLAN as any).properties;
const passage = P.passages.items;
const copie = (o: any) => JSON.parse(JSON.stringify(o));
const s1 = copie(SCHEMA_PLAN); delete s1.properties.reflexion; s1.required = s1.required.filter((x: string) => x !== 'reflexion');
const s2 = copie(SCHEMA_PLAN); for (const k of ['effet', 'transition', 'style_texte', 'role', 'son']) s2.properties.passages.items.properties[k] = { type: 'string' };
const s3 = copie(SCHEMA_PLAN); for (const o of [s3.properties, s3.properties.passages.items.properties, s3.properties.passages.items.properties.broll.items.properties]) for (const k of Object.keys(o)) delete o[k].description;
delete s3.properties.passages.items.properties.broll.description; delete s3.properties.passages.description;
const s4 = { type: 'object', properties: { passages: { type: 'array', items: { type: 'object', properties: { c: { type: 'string' }, raison: { type: 'string' } }, required: ['c'] } } }, required: ['passages'] };
const formatTexte = `\n\n## Format de ta réponse\nRéponds uniquement avec un objet JSON : {"reflexion": "...", "titre": "...", "resume": "...", "musique_id": "", "look": "naturel", "duree_totale": 60, "passages": [{"c": "C12", "entree": -1, "sortie": -1, "role": "parole", "son": "normal", "transition": "coupe", "effet": "", "texte": "", "style_texte": "titre", "broll": [], "raison": "..."}]}`;
const cas: [string, string, object | null][] = [
	['schéma sans « reflexion »', base, s1],
	['schéma sans listes de valeurs', base, s2],
	['schéma sans descriptions', base, s3],
	['schéma minimal', base, s4],
	['sans schéma (format décrit dans la demande)', base + formatTexte, null]
];
for (const [nom, prompt, schema] of cas) {
	try {
		const r = await claudeJson<{ passages?: ChoixIA[] }>({ systeme: SYSTEME_COURT, prompt, schema, modele: 'sonnet', delaiMs: 12 * 60 * 1000 });
		const choisis = passagesDepuisChoix(r.passages ?? [], d.candidats);
		console.log(`${nom} : ACCEPTÉE — ${choisis.length} passages, ${Math.round(dureePassages(choisis))} s`);
	} catch (e) {
		console.log(`${nom} : REFUSÉE (${(e as Error).message.includes('safeguards') ? 'filtre' : (e as Error).message.slice(0, 50)})`);
	}
}
void P; void passage;
console.log('fin du test');
