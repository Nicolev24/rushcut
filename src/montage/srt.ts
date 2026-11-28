// Fichier de sous-titres .srt (pour les plateformes qui le demandent).
import type { LigneSousTitre } from './schema';

function horodatage(s: number): string {
	const ms = Math.max(0, Math.round(s * 1000));
	const h = Math.floor(ms / 3600000);
	const m = Math.floor((ms % 3600000) / 60000);
	const sec = Math.floor((ms % 60000) / 1000);
	const r = ms % 1000;
	const p = (n: number, l = 2) => String(n).padStart(l, '0');
	return `${p(h)}:${p(m)}:${p(sec)},${p(r, 3)}`;
}

export function versSrt(lignes: LigneSousTitre[]): string {
	return (
		[...lignes]
			.sort((a, b) => a.debut - b.debut)
			.filter((l) => l.texte.trim() && l.fin > l.debut)
			.map((l, i) => `${i + 1}\n${horodatage(l.debut)} --> ${horodatage(l.fin)}\n${l.texte.trim()}\n`)
			.join('\n')
	);
}
