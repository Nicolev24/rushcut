import { useSyncExternalStore } from 'react';

const abonnes = new Set<() => void>();
if (typeof window !== 'undefined') window.addEventListener('popstate', () => abonnes.forEach((f) => f()));

export function aller(chemin: string) {
	if (chemin === location.pathname) return;
	history.pushState(null, '', chemin);
	abonnes.forEach((f) => f());
	window.scrollTo(0, 0);
}

export function useChemin(): string {
	return useSyncExternalStore(
		(f) => {
			abonnes.add(f);
			return () => abonnes.delete(f);
		},
		() => location.pathname
	);
}
