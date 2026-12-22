// Web Worker d'export : fabrique la vidéo finale EN ARRIÈRE-PLAN pour que l'app reste fluide.
// Toute la fabrication est dans exportCoeur.ts ; ici on ne fait que préparer les polices et la sortie.
import { BufferTarget, StreamTarget, type StreamTargetChunk } from 'mediabunny';
import { fabriquerVideo } from './exportCoeur';
import type { DemandeExport, PoliceWorker, ReponseExport, SortieWorker } from './exportTypes';

// OPFS : écriture synchrone (seule façon fiable d'écrire un gros fichier sur Safari).
interface SyncHandle {
	write(buffer: BufferSource, options?: { at?: number }): number;
	truncate(to: number): void;
	flush(): void;
	close(): void;
}

const envoyer = (m: ReponseExport, transfert?: Transferable[]) => (self as unknown as Worker).postMessage(m, transfert ?? []);

self.onmessage = async (e: MessageEvent<DemandeExport>) => {
	const d = e.data;
	if (!d || d.type !== 'go') return;
	try {
		await chargerPolicesWorker(d.polices);
		const target = await cibleDe(d.sortie);
		await fabriquerVideo(d, { target, surDisque: d.sortie.mode !== 'memoire', progres: (p, etape) => envoyer({ type: 'progres', p, etape }) });
		if (target instanceof BufferTarget) {
			if (!target.buffer) throw new Error('La vidéo n’a pas pu être fabriquée.');
			envoyer({ type: 'fini', buffer: target.buffer }, [target.buffer]);
		} else envoyer({ type: 'fini' });
	} catch (err) {
		envoyer({ type: 'erreur', message: err instanceof Error ? err.message : String(err) });
	}
};

/** Charge les polices et VÉRIFIE qu'elles sont là : jamais de sous-titre dans la mauvaise police en silence. */
async function chargerPolicesWorker(polices: PoliceWorker[]): Promise<void> {
	const fonts = (self as unknown as { fonts?: FontFaceSet }).fonts;
	if (typeof FontFace === 'undefined' || !fonts) throw new Error('polices indisponibles dans le worker');
	await Promise.all(
		polices.map(async (p) => {
			const f = new FontFace(p.famille, `url(${p.url}) format('woff2')`, { style: p.style, weight: p.poids, unicodeRange: p.plage, display: 'block' });
			await f.load(); // lève si le fichier ne charge pas
			fonts.add(f);
		})
	);
}

function writableOPFS(sync: SyncHandle): WritableStream<StreamTargetChunk> {
	return new WritableStream<StreamTargetChunk>({
		write(chunk) {
			sync.write(chunk.data, { at: chunk.position });
		},
		close() {
			sync.flush();
			sync.close();
		},
		abort() {
			try {
				sync.close();
			} catch {
				/* déjà fermé */
			}
		}
	});
}

async function cibleDe(sortie: SortieWorker): Promise<BufferTarget | StreamTarget> {
	if (sortie.mode === 'handle') return new StreamTarget(await sortie.handle.createWritable());
	if (sortie.mode === 'opfs') {
		const dir = await navigator.storage.getDirectory();
		const fh = await dir.getFileHandle(sortie.nom, { create: true });
		const sync = await (fh as unknown as { createSyncAccessHandle: () => Promise<SyncHandle> }).createSyncAccessHandle();
		sync.truncate(0);
		return new StreamTarget(writableOPFS(sync), { chunked: true });
	}
	return new BufferTarget();
}
