// Petits éléments d'interface des panneaux de l'éditeur (gros, tactiles).
import type { ReactNode } from 'react';

export function Puces<T extends string>({ valeurs, valeur, noms, onChange }: { valeurs: readonly T[]; valeur: T | null | undefined; noms?: Record<string, string>; onChange: (v: T) => void }) {
	return (
		<div className="flex flex-wrap gap-2">
			{valeurs.map((v) => (
				<button
					key={v}
					type="button"
					onClick={() => onChange(v)}
					className={`min-h-10 rounded-full px-3.5 text-sm font-medium transition active:scale-95 ${v === valeur ? 'bg-accent text-white' : 'bg-surface-2 text-texte hover:bg-ligne'}`}
				>
					{noms?.[v] ?? v}
				</button>
			))}
		</div>
	);
}

export function Curseur({ libelle, valeur, min, max, pas = 0.01, format, onChange }: { libelle: string; valeur: number; min: number; max: number; pas?: number; format?: (v: number) => string; onChange: (v: number) => void }) {
	return (
		<label className="block space-y-1">
			<span className="flex justify-between text-sm">
				<span className="text-doux">{libelle}</span>
				<span className="font-semibold tabular-nums">{format ? format(valeur) : valeur}</span>
			</span>
			<input type="range" min={min} max={max} step={pas} value={valeur} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--color-accent)]" />
		</label>
	);
}

export function Interrupteur({ libelle, valeur, onChange }: { libelle: string; valeur: boolean; onChange: (v: boolean) => void }) {
	return (
		<label className="flex min-h-11 items-center justify-between gap-3">
			<span>{libelle}</span>
			<button
				type="button"
				role="switch"
				aria-checked={valeur}
				onClick={() => onChange(!valeur)}
				className={`relative h-7 w-12 shrink-0 rounded-full transition ${valeur ? 'bg-ok' : 'bg-ligne'}`}
			>
				<span className={`absolute top-0.5 size-6 rounded-full bg-white shadow transition-all ${valeur ? 'left-[22px]' : 'left-0.5'}`} />
			</button>
		</label>
	);
}

export function Titre({ children }: { children: ReactNode }) {
	return <h3 className="mb-2 text-xs font-semibold tracking-wide text-doux uppercase">{children}</h3>;
}

export function Outil({ icone, libelle, onClick, desactive, danger }: { icone: ReactNode; libelle: string; onClick: () => void; desactive?: boolean; danger?: boolean }) {
	return (
		<button
			type="button"
			disabled={desactive}
			onClick={onClick}
			className={`flex min-w-16 flex-col items-center gap-1 rounded-xl px-2 py-2 text-[11px] font-medium transition active:scale-95 disabled:opacity-30 ${danger ? 'text-erreur' : 'text-texte'} hover:bg-surface-2`}
		>
			<span className="grid size-6 place-items-center">{icone}</span>
			{libelle}
		</button>
	);
}

export const COULEURS = ['#ffffff', '#000000', '#ffd400', '#ff4d6d', '#34d399', '#38bdf8', '#a78bfa', '#fb923c'];

export function Couleurs({ valeur, onChange }: { valeur: string; onChange: (c: string) => void }) {
	return (
		<div className="flex flex-wrap gap-2">
			{COULEURS.map((c) => (
				<button
					key={c}
					type="button"
					aria-label={c}
					onClick={() => onChange(c)}
					className={`size-9 rounded-full border-2 ${valeur.toLowerCase() === c ? 'border-accent' : 'border-ligne'}`}
					style={{ background: c }}
				/>
			))}
		</div>
	);
}

// Icônes des outils
const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
export const Ic = {
	ciseaux: <svg viewBox="0 0 24 24" className="size-6" {...s}><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12" /></svg>,
	poubelle: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>,
	dupliquer: <svg viewBox="0 0 24 24" className="size-6" {...s}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>,
	gauche: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="m15 18-6-6 6-6" /></svg>,
	droite: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="m9 18 6-6-6-6" /></svg>,
	vitesse: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M12 13l4-4M3 17a9 9 0 1 1 18 0" /></svg>,
	volume: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></svg>,
	remplacer: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M4 7h13l-3-3M20 17H7l3 3" /></svg>,
	cadrage: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2" /></svg>,
	effets: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="m12 3 1.8 4.7L18.5 9l-4.7 1.8L12 15.5l-1.8-4.7L5.5 9l4.7-1.3zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" /></svg>,
	filtre: <svg viewBox="0 0 24 24" className="size-6" {...s}><circle cx="9" cy="9" r="6" /><circle cx="15" cy="15" r="6" /></svg>,
	transition: <svg viewBox="0 0 24 24" className="size-6" {...s}><rect x="2" y="6" width="8" height="12" rx="1" /><rect x="14" y="6" width="8" height="12" rx="1" /><path d="M10 12h4" /></svg>,
	texte: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M5 6V4h14v2M12 4v16M9 20h6" /></svg>,
	plus: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M12 5v14M5 12h14" /></svg>,
	musique: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>,
	sousTitres: <svg viewBox="0 0 24 24" className="size-6" {...s}><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M6 15h4M14 15h4M6 11h8" /></svg>,
	format: <svg viewBox="0 0 24 24" className="size-6" {...s}><rect x="3" y="6" width="18" height="12" rx="2" /><rect x="8" y="3" width="8" height="18" rx="2" opacity=".5" /></svg>,
	traduire: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M4 5h8M8 3v2M6 9c1 3 3 5 6 6M10 5c-1 4-3 7-6 9M13 21l4-9 4 9M14.5 18h5" /></svg>,
	ia: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /><path d="M8 10h.01M12 10h.01M16 10h.01" /></svg>,
	exporter: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M12 15V3M7 8l5-5 5 5M5 21h14" /></svg>,
	montage: <svg viewBox="0 0 24 24" className="size-6" {...s}><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M7 4v16M17 4v16" /></svg>,
	beat: <svg viewBox="0 0 24 24" className="size-6" {...s}><path d="M3 12h3l3-8 4 16 3-8h5" /></svg>,
	gel: <svg viewBox="0 0 24 24" className="size-6" {...s}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 9v6M14 9v6" /></svg>,
	micro: <svg viewBox="0 0 24 24" className="size-6" {...s}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>,
	plusOptions: <svg viewBox="0 0 24 24" className="size-6" {...s}><circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" /></svg>
};
