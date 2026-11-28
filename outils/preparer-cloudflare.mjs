// Crée (une seule fois) la base D1 « rushcut » et le seau R2 « rushcut », puis écrit
// l'identifiant de la base dans wrangler.jsonc (copie de travail du déploiement uniquement).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const wrangler = (...args) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

function idBase() {
	const bases = JSON.parse(wrangler('d1', 'list', '--json'));
	return bases.find((b) => b.name === 'rushcut')?.uuid;
}

let id = idBase();
if (!id) {
	console.log('Création de la base D1 « rushcut »…');
	wrangler('d1', 'create', 'rushcut');
	id = idBase();
}
if (!id) throw new Error('Base D1 introuvable après création');
if (!readFileSync('wrangler.jsonc', 'utf8').includes('"database_id": "ID_BASE_D1"')) throw new Error('wrangler.jsonc : champ database_id introuvable');
const config = readFileSync('wrangler.jsonc', 'utf8').replace('"database_id": "ID_BASE_D1"', `"database_id": "${id}"`);
writeFileSync('wrangler.jsonc', config);
console.log('Base D1 prête.');

const seaux = wrangler('r2', 'bucket', 'list');
if (!/name:\s+rushcut\s*$/m.test(seaux)) {
	console.log('Création du stockage R2 « rushcut »…');
	wrangler('r2', 'bucket', 'create', 'rushcut');
}
console.log('Stockage R2 prêt.');
