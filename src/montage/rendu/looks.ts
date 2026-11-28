// Looks (filtres de couleur) : préréglages + réglages simples, traduits en filtres CSS.
import type { Look, Reglages } from '../schema';

const PRESETS: Record<Look['preset'], Reglages & { teinte?: string; teinteForce?: number; gris?: number; sepia?: number }> = {
	aucun: { luminosite: 0, contraste: 0, saturation: 0, temperature: 0 },
	naturel: { luminosite: 0.02, contraste: 0.06, saturation: 0.06, temperature: 0 },
	cinematique: { luminosite: -0.04, contraste: 0.18, saturation: -0.12, temperature: 0.05, teinte: '#0f4c5c', teinteForce: 0.12 },
	chaud: { luminosite: 0.03, contraste: 0.08, saturation: 0.1, temperature: 0.35 },
	voyage: { luminosite: 0.04, contraste: 0.1, saturation: 0.22, temperature: 0.15 },
	froid: { luminosite: 0, contraste: 0.08, saturation: -0.05, temperature: -0.35 },
	noir_blanc: { luminosite: 0.02, contraste: 0.2, saturation: -1, temperature: 0, gris: 1 },
	vintage: { luminosite: 0.04, contraste: -0.08, saturation: -0.25, temperature: 0.25, sepia: 0.35 }
};

export interface RenduLook {
	filtre: string;
	/** Calque coloré (température / teinte) posé par-dessus en « soft-light ». */
	calque: { couleur: string; opacite: number } | null;
}

export function renduLook(look: Look | undefined): RenduLook {
	const p = PRESETS[look?.preset ?? 'aucun'];
	const r = look?.reglages ?? { luminosite: 0, contraste: 0, saturation: 0, temperature: 0 };
	const lum = 1 + p.luminosite + r.luminosite * 0.5;
	const con = 1 + p.contraste + r.contraste * 0.6;
	const sat = Math.max(0, 1 + p.saturation + r.saturation);
	const parts = [`brightness(${lum.toFixed(3)})`, `contrast(${con.toFixed(3)})`, `saturate(${sat.toFixed(3)})`];
	if (p.gris) parts.push(`grayscale(${p.gris})`);
	if (p.sepia) parts.push(`sepia(${p.sepia})`);
	const temp = Math.max(-1, Math.min(1, p.temperature + r.temperature));
	let calque: RenduLook['calque'] = null;
	if (p.teinte) calque = { couleur: p.teinte, opacite: p.teinteForce ?? 0.1 };
	else if (Math.abs(temp) > 0.01) calque = { couleur: temp > 0 ? '#ff9a3c' : '#3c8dff', opacite: Math.abs(temp) * 0.35 };
	return { filtre: parts.join(' '), calque };
}

export const NOMS_LOOKS: Record<Look['preset'], string> = {
	aucun: 'Aucun',
	naturel: 'Naturel',
	cinematique: 'Cinématique',
	chaud: 'Chaud',
	voyage: 'Voyage',
	froid: 'Froid',
	noir_blanc: 'Noir et blanc',
	vintage: 'Vintage'
};
