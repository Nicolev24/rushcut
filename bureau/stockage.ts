// Stockage LOCAL des fichiers (vidéos de travail, aperçus, musiques, images, exports) : des fichiers
// dans un dossier du PC, qui remplace Cloudflare R2. On imite l'interface de R2 (get/head/put/delete/
// list + envoi en morceaux) pour réutiliser les routes du serveur sans les changer.
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile, readdir, rename, appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';

type Corps = ArrayBuffer | Uint8Array | ReadableStream | Buffer | string | null;

async function versBuffer(corps: Corps): Promise<Buffer> {
	if (corps == null) return Buffer.alloc(0);
	if (typeof corps === 'string') return Buffer.from(corps);
	if (Buffer.isBuffer(corps)) return corps;
	if (corps instanceof Uint8Array) return Buffer.from(corps);
	if (corps instanceof ArrayBuffer) return Buffer.from(new Uint8Array(corps));
	// ReadableStream (web)
	const morceaux: Buffer[] = [];
	for await (const m of Readable.fromWeb(corps as never)) morceaux.push(Buffer.from(m));
	return Buffer.concat(morceaux);
}

class ObjetLocal {
	constructor(
		private fichier: string,
		public size: number,
		public httpMetadata: { contentType?: string } = {}
	) {}
	async text(): Promise<string> {
		return readFile(this.fichier, 'utf8');
	}
	async arrayBuffer(): Promise<ArrayBuffer> {
		const b = await readFile(this.fichier);
		return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
	}
	get body(): ReadableStream {
		return Readable.toWeb(createReadStream(this.fichier)) as unknown as ReadableStream;
	}
	/** Chemin réel sur le disque (pratique pour servir le fichier ou le lire avec FFmpeg). */
	get chemin(): string {
		return this.fichier;
	}
}

/** Imite R2Bucket avec des fichiers dans `racine`. Les clés (« projets/x/… ») deviennent des chemins. */
export class StockageLocal {
	constructor(private racine: string) {}
	private chemin(cle: string): string {
		// Sécurité : pas de « .. » qui sortirait du dossier de stockage.
		const propre = cle.replace(/\\/g, '/').replace(/\.\.(\/|$)/g, '');
		return join(this.racine, propre);
	}
	async put(cle: string, corps: Corps, options: { httpMetadata?: { contentType?: string } } = {}): Promise<void> {
		const f = this.chemin(cle);
		await mkdir(dirname(f), { recursive: true });
		await writeFile(f, await versBuffer(corps));
		if (options.httpMetadata?.contentType) await writeFile(`${f}.type`, options.httpMetadata.contentType).catch(() => undefined);
	}
	async get(cle: string): Promise<ObjetLocal | null> {
		const f = this.chemin(cle);
		try {
			const s = await stat(f);
			const type = await readFile(`${f}.type`, 'utf8').catch(() => '');
			return new ObjetLocal(f, s.size, type ? { contentType: type } : {});
		} catch {
			return null;
		}
	}
	async head(cle: string): Promise<{ size: number } | null> {
		try {
			return { size: (await stat(this.chemin(cle))).size };
		} catch {
			return null;
		}
	}
	async delete(cles: string | string[]): Promise<void> {
		for (const cle of Array.isArray(cles) ? cles : [cles]) {
			await rm(this.chemin(cle), { force: true });
			await rm(`${this.chemin(cle)}.type`, { force: true });
		}
	}
	async list(options: { prefix?: string; cursor?: string } = {}): Promise<{ objects: { key: string; size: number }[]; truncated: false; cursor: undefined }> {
		const prefixe = options.prefix ?? '';
		const base = this.chemin(prefixe);
		const dossier = prefixe.endsWith('/') ? base : dirname(base);
		const objects: { key: string; size: number }[] = [];
		const parcourir = async (rep: string, prefRel: string) => {
			let entrees: import('node:fs').Dirent[];
			try {
				entrees = await readdir(rep, { withFileTypes: true });
			} catch {
				return;
			}
			for (const e of entrees) {
				if (e.name.endsWith('.type')) continue;
				const rel = prefRel ? `${prefRel}/${e.name}` : e.name;
				if (e.isDirectory()) await parcourir(join(rep, e.name), rel);
				else if (rel.startsWith(prefixe)) objects.push({ key: rel, size: (await stat(join(rep, e.name))).size });
			}
		};
		await parcourir(dossier, prefixe.endsWith('/') ? prefixe.replace(/\/$/, '') : dirname(prefixe) === '.' ? '' : dirname(prefixe));
		return { objects, truncated: false, cursor: undefined };
	}

	// --- Envoi en morceaux (multipart). Sur le disque : on ajoute chaque morceau à un fichier .part. ---
	createMultipartUpload(cle: string, options: { httpMetadata?: { contentType?: string } } = {}) {
		return this.reprise(cle, `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`, options.httpMetadata?.contentType);
	}
	resumeMultipartUpload(cle: string, uploadId: string) {
		return this.reprise(cle, uploadId);
	}
	private reprise(cle: string, uploadId: string, contentType?: string) {
		const partiel = `${this.chemin(cle)}.$${uploadId}.part`;
		const self = this;
		return {
			uploadId,
			async uploadPart(numero: number, corps: Corps): Promise<{ partNumber: number; etag: string }> {
				await mkdir(dirname(partiel), { recursive: true });
				await appendFile(partiel, await versBuffer(corps)); // morceaux envoyés dans l'ordre
				return { partNumber: numero, etag: `${numero}` };
			},
			async complete(_parts: { partNumber: number; etag: string }[]): Promise<void> {
				await rename(partiel, self.chemin(cle));
				if (contentType) await writeFile(`${self.chemin(cle)}.type`, contentType).catch(() => undefined);
			},
			async abort(): Promise<void> {
				await rm(partiel, { force: true });
			}
		};
	}
}
