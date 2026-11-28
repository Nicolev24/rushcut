// Icônes au trait (style SF Symbols simplifié).
const base = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
type P = { className?: string };
const I = ({ className = 'size-6', children }: P & { children: React.ReactNode }) => (
	<svg viewBox="0 0 24 24" className={className} {...base} aria-hidden="true">
		{children}
	</svg>
);
export const Plus = (p: P) => <I {...p}><path d="M12 5v14M5 12h14" /></I>;
export const Retour = (p: P) => <I {...p}><path d="m15 18-6-6 6-6" /></I>;
export const Envoyer = (p: P) => <I {...p}><path d="M12 16V4M7 9l5-5 5 5M5 20h14" /></I>;
export const Poubelle = (p: P) => <I {...p}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></I>;
export const Fermer = (p: P) => <I {...p}><path d="M6 6l12 12M18 6 6 18" /></I>;
export const Lecture = (p: P) => <I {...p}><path d="M7 4v16l13-8z" fill="currentColor" /></I>;
export const Film = (p: P) => <I {...p}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /></I>;
export const Crayon = (p: P) => <I {...p}><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></I>;
export const Relancer = (p: P) => <I {...p}><path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" /></I>;
export const Sortie = (p: P) => <I {...p}><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" /></I>;
export const Attention = (p: P) => <I {...p}><path d="M12 3 2 20h20zM12 10v4M12 17h.01" /></I>;
export const Coche = (p: P) => <I {...p}><path d="m5 12 5 5 9-10" /></I>;
export const Plus2 = Plus;
