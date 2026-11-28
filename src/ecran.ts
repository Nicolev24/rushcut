// Garde l'écran allumé tant qu'au moins une tâche longue tourne (envoi, préparation).
let demandes = 0;
let verrou: WakeLockSentinel | null = null;

async function appliquer() {
	try {
		if (demandes > 0 && !verrou && 'wakeLock' in navigator && document.visibilityState === 'visible') {
			verrou = await navigator.wakeLock.request('screen');
			verrou.addEventListener('release', () => (verrou = null));
		} else if (demandes === 0 && verrou) {
			await verrou.release();
			verrou = null;
		}
	} catch {
		/* non pris en charge : tant pis */
	}
}

if (typeof document !== 'undefined') {
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') void appliquer();
	});
}

export function garderEcranAllume(): () => void {
	demandes++;
	void appliquer();
	let libere = false;
	return () => {
		if (libere) return;
		libere = true;
		demandes = Math.max(0, demandes - 1);
		void appliquer();
	};
}
