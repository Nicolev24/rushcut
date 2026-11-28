export function taille(octets: number): string {
	if (octets >= 1e9) return `${(octets / 1e9).toFixed(1).replace('.', ',')} Go`;
	if (octets >= 1e6) return `${Math.round(octets / 1e6)} Mo`;
	return `${Math.max(1, Math.round(octets / 1e3))} Ko`;
}

export function duree(secondes: number): string {
	const s = Math.round(secondes);
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const r = s % 60;
	return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

export function date(iso: string | null): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return d.toLocaleDateString('fr-BE', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function dateHeure(iso: string | null): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return d.toLocaleString('fr-BE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function tempsRestant(secondes: number): string {
	if (!Number.isFinite(secondes) || secondes <= 0) return '';
	if (secondes < 60) return 'moins d’une minute';
	const m = Math.round(secondes / 60);
	if (m < 60) return `environ ${m} min`;
	return `environ ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

export const ETAPES: Record<string, string> = {
	file: 'En file d’attente',
	telechargement: 'Préparation (1/3)',
	conversion: 'Conversion (2/3)',
	envoi: 'Finalisation (3/3)',
	pret: 'Prêt'
};
