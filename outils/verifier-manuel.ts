// Vérifie qu'un modèle Claude accepte le manuel du monteur avec une demande neutre (aucune donnée réelle).
import { claudeJson } from '../traitement/commun';
import { MANUEL_MONTEUR } from '../traitement/regles';

const schema = { type: 'object', properties: { ok: { type: 'string' } }, required: ['ok'] };
for (const [nom, systeme] of [['sans manuel', 'Tu es un monteur vidéo. Réponds en JSON.'], ['avec manuel', MANUEL_MONTEUR]] as const) {
	for (const modele of ['sonnet', 'opus'] as const) {
		try {
			const r = await claudeJson<{ ok: string }>({ systeme, prompt: 'Réponds simplement ok = "oui" pour vérifier que tout fonctionne.', schema, modele, delaiMs: 120000 });
			console.log(`${nom} / ${modele} : accepté (${r.ok})`);
		} catch (e) {
			console.log(`${nom} / ${modele} : REFUSÉ — ${(e as Error).message.slice(0, 80)}`);
		}
	}
}
