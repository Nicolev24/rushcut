// Copie un fichier dans l'espace de stockage de l'app, morceau par morceau (hors de la page : l'app
// reste fluide, et c'est la seule écriture de gros fichiers que Safari sait faire).
import { DOSSIER_COFFRE } from './coffreRegles';

interface Acces {
	write(d: BufferSource, o: { at: number }): number;
	truncate(n: number): void | Promise<void>;
	flush(): void | Promise<void>;
	close(): void | Promise<void>;
}
const MORCEAU = 8 * 1024 * 1024;

self.onmessage = async (ev: MessageEvent<{ projetId: string; nom: string; fichier: File }>) => {
	const { projetId, nom, fichier } = ev.data;
	let acces: Acces | null = null;
	try {
		const racine = await navigator.storage.getDirectory();
		const dossier = await (await racine.getDirectoryHandle(DOSSIER_COFFRE, { create: true })).getDirectoryHandle(projetId, { create: true });
		const h = await dossier.getFileHandle(nom, { create: true });
		acces = await (h as unknown as { createSyncAccessHandle: () => Promise<Acces> }).createSyncAccessHandle();
		await acces.truncate(0);
		for (let o = 0; o < fichier.size; o += MORCEAU) {
			const d = await fichier.slice(o, o + MORCEAU).arrayBuffer();
			if (acces.write(new Uint8Array(d), { at: o }) !== d.byteLength) throw new DOMException('plein', 'QuotaExceededError');
			self.postMessage({ p: Math.min(1, (o + MORCEAU) / fichier.size) });
		}
		await acces.flush();
		await acces.close();
		self.postMessage({ fini: true });
	} catch (e) {
		// Copie incomplète : on rend la place tout de suite.
		try {
			await acces?.truncate(0);
			await acces?.close();
		} catch {
			/* déjà fermé */
		}
		self.postMessage({ erreur: (e as Error)?.name ?? 'Error' });
	}
};
