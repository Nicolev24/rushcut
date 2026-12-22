// Le brief (ce que Nicolas veut) et les modèles prêts à l'emploi.
import { z } from 'zod';
import { FORMATS, LOOKS, type Format } from './schema';

export const RYTHMES = ['calme', 'equilibre', 'dynamique'] as const;
export const AMBIANCES = ['douce', 'joyeuse', 'epique', 'emouvante', 'energique', 'pro', 'chill'] as const;
export const PLATEFORMES = ['youtube', 'instagram', 'tiktok', 'linkedin', 'facebook', 'autre'] as const;

export const Brief = z.object({
	texte: z.string().max(4000).default(''),
	titre: z.string().max(120).default(''),
	duree_cible: z.number().min(5).max(5400).default(180),
	format: z.enum(Object.keys(FORMATS) as [Format, ...Format[]]).default('16:9'),
	rythme: z.enum(RYTHMES).default('equilibre'),
	ambiance: z.enum(AMBIANCES).default('douce'),
	musique: z.boolean().default(true),
	musique_style: z.string().max(100).default(''),
	musique_id: z.string().max(40).optional(),
	sous_titres: z.boolean().default(false),
	langues: z.array(z.string().max(5)).max(6).default([]),
	plateforme: z.enum(PLATEFORMES).default('youtube'),
	chronologique: z.boolean().default(true),
	titres_lieux: z.boolean().default(true),
	look: z.enum(LOOKS).default('naturel'),
	fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(60)]).default(30),
	garder_parole: z.boolean().default(true)
});
export type Brief = z.infer<typeof Brief>;

export interface ModeleBrief {
	id: string;
	nom: string;
	description: string;
	brief: Partial<Brief>;
	perso?: boolean;
}

export const MODELES: ModeleBrief[] = [
	{
		id: 'vlog',
		nom: 'Vlog voyage',
		description: '16:9 · 7 min (jusqu’à 1 h 30) · chronologique · titres de lieux · musique calme',
		brief: { format: '16:9', duree_cible: 420, rythme: 'calme', ambiance: 'douce', chronologique: true, titres_lieux: true, plateforme: 'youtube', look: 'voyage', musique: true }
	},
	{
		id: 'reel',
		nom: 'Reel / TikTok voyage',
		description: '9:16 · 30-60 s · très dynamique · calé sur la musique',
		brief: { format: '9:16', duree_cible: 45, rythme: 'dynamique', ambiance: 'energique', chronologique: false, titres_lieux: true, plateforme: 'instagram', look: 'cinematique', musique: true }
	},
	{
		id: 'pro',
		nom: 'Vidéo pro',
		description: '9:16 ou 1:1 · 20-45 s · accroche forte · textes clairs · sous-titres',
		brief: { format: '9:16', duree_cible: 35, rythme: 'equilibre', ambiance: 'pro', chronologique: false, titres_lieux: false, plateforme: 'linkedin', look: 'naturel', musique: true, sous_titres: true, garder_parole: true }
	}
];

export function appliquerModele(base: Brief, modele: ModeleBrief): Brief {
	return Brief.parse({ ...base, ...modele.brief, texte: base.texte, titre: base.titre });
}

/** Longueur visée d'un plan selon le rythme (secondes). */
export function longueurPlan(rythme: Brief['rythme']): { min: number; cible: number; max: number } {
	if (rythme === 'dynamique') return { min: 0.8, cible: 1.6, max: 3 };
	if (rythme === 'calme') return { min: 2.5, cible: 5, max: 9 };
	return { min: 1.5, cible: 3, max: 6 };
}
