// Base de données LOCALE de l'app de bureau : un fichier SQLite sur le PC, qui remplace Cloudflare D1.
// On imite l'interface de D1 (prepare().bind().first()/.all()/.run(), batch()) pour réutiliser, sans
// les changer, toutes les routes du serveur écrites pour la version en ligne.
import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

type Lien = Database.Database;

class Prepared {
	private args: unknown[] = [];
	constructor(
		private db: Lien,
		private sql: string
	) {}
	bind(...args: unknown[]): Prepared {
		this.args = args;
		return this;
	}
	async first<T = Record<string, unknown>>(colonne?: string): Promise<T | null> {
		const ligne = this.db.prepare(this.sql).get(...this.args) as Record<string, unknown> | undefined;
		if (!ligne) return null;
		return (colonne ? (ligne[colonne] as T) : (ligne as T)) ?? null;
	}
	async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
		return { results: this.db.prepare(this.sql).all(...this.args) as T[] };
	}
	async run(): Promise<{ success: true }> {
		this.db.prepare(this.sql).run(...this.args);
		return { success: true };
	}
}

/** Imite D1Database à partir d'un fichier SQLite local. */
export class BaseLocale {
	private db: Lien;
	constructor(chemin: string) {
		this.db = new Database(chemin);
		this.db.pragma('journal_mode = WAL'); // écritures sûres et rapides
		this.db.pragma('foreign_keys = ON');
		this.appliquerSchema();
	}
	private appliquerSchema() {
		const schema = readFileSync(fileURLToPath(new URL('./schema.sql', import.meta.url)), 'utf8');
		// Les « create table if not exists » sont rejouables ; les « alter table add column » non :
		// on les tente une par une et on ignore « duplicate column » (déjà appliqué).
		for (const brut of schema.split(';')) {
			const ordre = brut.trim();
			if (!ordre || ordre.startsWith('--')) continue;
			try {
				this.db.exec(ordre);
			} catch (e) {
				if (!/duplicate column name/i.test((e as Error).message)) throw e;
			}
		}
	}
	prepare(sql: string): Prepared {
		return new Prepared(this.db, sql);
	}
	async batch(ordres: Prepared[]): Promise<void> {
		const tx = this.db.transaction((liste: Prepared[]) => {
			for (const o of liste) {
				// On rejoue l'ordre dans la transaction (bind déjà fait sur le Prepared).
				void o.run();
			}
		});
		tx(ordres);
	}
	brut(): Lien {
		return this.db;
	}
}
