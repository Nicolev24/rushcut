// Cherche ce qui fait refuser une demande de montage par Claude (faux positif du filtre de sécurité).
// Reconstruit la demande du dernier montage puis l'envoie en plusieurs variantes.
// N'affiche que « accepté / refusé » : aucun contenu (le journal est public).
import { AnalyseRush } from '../src/montage/analyse';
import type { InfoRush } from '../src/montage/auto';
import { Brief } from '../src/montage/brief';
import { derusher, texteDerushage } from '../src/montage/derushage';
import { api, claudeJson, lireJson } from '../traitement/commun';
import { MANUEL_MONTEUR } from '../traitement/regles';

const diag = await api<{ generations: { id: string; type: string }[] }>('/diagnostic');
const gen = diag.generations.find((g) => g.type === 'montage')!;
const infos = await api<any>(`/generations/${gen.id}`);
const analyses: Record<string, AnalyseRush> = {};
for (const r of infos.rushes) if (r.analyse) analyses[r.id] = AnalyseRush.parse(await lireJson(r.analyse));
const rushes: InfoRush[] = infos.rushes.map((r: any) => ({ id: r.id, nom: r.nom, duree: r.metadonnees?.duree ?? 0, date: r.metadonnees?.date_prise ?? null, orientation: r.metadonnees?.orientation ?? 'paysage', son: r.metadonnees?.son !== false }));
const brief = Brief.parse(infos.demande.brief ?? {});
const cands = derusher(rushes, analyses, brief);
const complet = texteDerushage(cands, rushes, analyses);
const sansParole = texteDerushage(cands.map((c) => ({ ...c, texte: '…' })), rushes, analyses);
const sansImages = texteDerushage(cands.map((c) => ({ ...c, description: '' })), rushes, Object.fromEntries(Object.entries(analyses).map(([k, a]) => [k, { ...a, resume: '' }])));
const briefTexte = brief.texte;
console.log(`${cands.length} passages, brief de ${briefTexte.length} caractères`);

const schema = { type: 'object', properties: { ok: { type: 'string' } }, required: ['ok'] };
const fin = '\n\nPour ce test, réponds seulement ok = "oui".';
const variantes: [string, string, string][] = [
	['complet', MANUEL_MONTEUR, `## Brief\n${briefTexte}\n\n## Dérushage\n${complet}${fin}`],
	['sans le brief', MANUEL_MONTEUR, `## Dérushage\n${complet}${fin}`],
	['sans la parole', MANUEL_MONTEUR, `## Brief\n${briefTexte}\n\n## Dérushage\n${sansParole}${fin}`],
	['sans les images', MANUEL_MONTEUR, `## Brief\n${briefTexte}\n\n## Dérushage\n${sansImages}${fin}`],
	['brief seul', MANUEL_MONTEUR, `## Brief\n${briefTexte}${fin}`],
	['système court', 'Tu es un monteur vidéo. Réponds en JSON.', `## Brief\n${briefTexte}\n\n## Dérushage\n${complet}${fin}`]
];
for (const [nom, systeme, prompt] of variantes) {
	try {
		await claudeJson({ systeme, prompt, schema, modele: 'sonnet', delaiMs: 180000 });
		console.log(`${nom} : accepté`);
	} catch (e) {
		console.log(`${nom} : REFUSÉ (${(e as Error).message.includes('safeguards') ? 'filtre de sécurité' : 'autre erreur'})`);
	}
}
// Parole : quels rushes ?
for (const [i, r] of rushes.entries()) {
	const t = cands.filter((c) => c.rush_id === r.id && c.type === 'parole').map((c) => c.texte).join(' ');
	if (!t) continue;
	try {
		await claudeJson({ systeme: MANUEL_MONTEUR, prompt: `Parole d'un rush : « ${t} »${fin}`, schema, modele: 'sonnet', delaiMs: 120000 });
	} catch (e) {
		console.log(`parole du rush n°${i + 1} : REFUSÉE`);
	}
}
console.log('fin du test');
