#!/usr/bin/env node
// Essai de toute la chaîne de montage (traitement/montage.ts) sans serveur, sans abonnement et sans
// vraies vidéos : une fausse app répond en local et un faux « claude » donne des réponses plausibles.
// On vérifie le chemin complet : écoute, relecture, longues prises, lots, chapitres, chat, traduction.
//   node outils/banc-essai/chaine-ia.mjs <dossier> [sons.wav...]
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DOS = process.argv[2];
const sons = process.argv.slice(3);
mkdirSync(DOS, { recursive: true });
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a]);
const COURTES = 27;
const LONGUE = 300;
const f = (n) => join(DOS, n);
if (!existsSync(f('long.mp4'))) {
	const entree = sons.length ? sons.flatMap((s) => ['-i', s]) : ['-f', 'lavfi', '-i', 'sine=duration=60'];
	const n = sons.length || 1;
	ff(...entree, '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=10:duration=${LONGUE}`, '-filter_complex', `${Array.from({ length: n }, (_, i) => `[${i}:a]aresample=16000,aformat=channel_layouts=mono[a${i}]`).join(';')};${Array.from({ length: n }, (_, i) => `[a${i}]`).join('')}concat=n=${n}:v=0:a=1,apad[a]`, '-map', `${n}:v`, '-map', '[a]', '-t', String(LONGUE), '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', f('long.mp4'));
	ff('-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=10:duration=6', '-c:v', 'libx264', '-preset', 'ultrafast', f('court.mp4'));
}

// Faux « claude » : répond selon le schéma demandé et note chaque appel.
const faux = f('bin');
mkdirSync(faux, { recursive: true });
writeFileSync(
	join(faux, 'claude'),
	`#!/usr/bin/env node
const fs=require('fs');const a=process.argv;const s=a.includes('--json-schema')?JSON.parse(a[a.indexOf('--json-schema')+1]):null;const p=fs.readFileSync(0,'utf8');
const m=a[a.indexOf('--model')+1];const k=Object.keys(s?.properties??{});let r;let nom;
if(k.includes('extraits')){nom='tranche';const [,d,f]=/partie de (\\d+) à (\\d+) s/.exec(p).map(Number);r={resume:'vlog',moments:[{t:(d+f)/2,description:'la plage',cadre:'large',mouvement:'fixe',mise_en_place:false,qualite:'ok',score:7,sujet_x:.5,sujet_y:.5}],fiche:{type:'parole',qui_parle:'Nicolas',resume:'il raconte',raison:'',debut_utile:d,fin_utile:f,note:7},extraits:Array.from({length:6},(_,i)=>({type:i%3==2?'ambiance':'parole',debut:d+i*(f-d)/6+1,fin:d+(i+1)*(f-d)/6-2,sujet:'moment '+i,note:5+i%5}))};}
else if(k.includes('fiche')){nom='fiche';r={resume:'plan',moments:[],fiche:{type:'ambiance',qui_parle:'',resume:'un paysage',raison:'',debut_utile:0,fin_utile:6,note:6}};}
else if(k.includes('corrections')){nom='relecture';const l=p.split('## Transcription')[1].trim().split('\\n').map(x=>x.split(' '));r={corrections:l.filter((_,i)=>i%2==0).map(x=>({n:x[0],texte:x.slice(1).join(' ').replace(/[.!?]?$/,' !')}))};}
else if(k.includes('scenes')){nom='prises';r={reflexion:'',scenes:[],rushes:[...p.matchAll(/^### (R\\d+) /gm)].map(x=>({r:x[1],type:'ambiance',scene:'',choisie:true,complete:true,probleme:'',mot_debut:-1,mot_fin:-1,debut:1,fin:5,raison:''}))};}
else if(k.includes('passages')){nom='plan';const max=+/entre (\\d+) et (\\d+) secondes/.exec(p)[2];let t=0;const l=[];for(const x of p.matchAll(/^(C\\d+) \\[[^,\\]]+, ([\\d.]+) s/gm)){if(t+ +x[2]>max)continue;t+= +x[2];l.push({c:x[1],entree:-1,sortie:-1,role:'parole',son:'normal',transition:'coupe',effet:'',texte:'',broll:[],accents:[],logos:[],raison:''});}r={titre:'Voyage',resume:'ok',duree_totale:t,passages:l,musique_id:'m1',mots_cles:[],look:'naturel'};}
else if(k.includes('modifications')){nom='chat';const id=/"clips":\\[\\{"id":"([^"]+)"/.exec(p)[1];r={explication:'plan retiré',modifications:[{action:'supprimer',liste:'clips',ids:[id]}]};}
else if(k.includes('lignes')){nom='traduction';const d=JSON.parse(p);r={lignes:d.lignes.map(x=>'NL '+x),textes:d.textes};}
else {nom='autre';r=Object.fromEntries(Object.entries(s?.properties??{}).map(([c,v])=>[c,v.type==='array'?[]:v.type==='string'?'':0]));}
fs.appendFileSync(${JSON.stringify(f('appels.txt'))},nom+' '+m+' '+p.length+'\\n');
console.log(JSON.stringify({structured_output:r,modelUsage:{[m]:{}}}));
`
);
chmodSync(join(faux, 'claude'), 0o755);

const fichiers = {};
let resultat = null;
let dernierEtat = {};
let generation = null;
const rush = (id, nom, video, duree, son, minute) => ({ id, nom, source: 'local', metadonnees: { duree, son, orientation: 'paysage', date_prise: new Date(Date.UTC(2026, 6, 1, 9, minute)).toISOString() }, proxy: `/${video}`, travail: null, analyse: fichiers[id] ? `/analyse/${id}` : null, tri: null, planches: [] });
const serveur = createServer(async (q, s) => {
	const url = q.url.replace('/api/traitement', '');
	const json = (x) => s.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(x));
	const morceaux = [];
	for await (const c of q) morceaux.push(c);
	const corps = Buffer.concat(morceaux).toString();
	let m;
	if (/\.mp4$/.test(url)) return createReadStream(f(url.slice(1))).pipe(s);
	if ((m = /^\/analyse\/(\w+)$/.exec(url))) return json(fichiers[m[1]]);
	if ((m = /^\/rushes\/(\w+)\/analyse$/.exec(url))) {
		fichiers[m[1]] = JSON.parse(corps);
		return json({});
	}
	if (/\/etat$/.test(url)) {
		dernierEtat = { ...dernierEtat, ...JSON.parse(corps) };
		return json({});
	}
	if (/\/resultat$/.test(url)) {
		resultat = JSON.parse(corps);
		return json({ id: 'x' });
	}
	if (url === '/images') return json({ images: [] });
	if (/^\/generations\/g$/.test(url)) return json(generation());
	json({});
});
await new Promise((r) => serveur.listen(5399, r));

const lancer = (type, demande, montage = null) =>
	new Promise((ok) => {
		resultat = null;
		generation = () => ({
			generation: { id: 'g', type },
			projet: { id: 'p', nom: 'Voyage' },
			demande,
			rushes: [rush('vlog', 'GX010001.MP4', 'long.mp4', LONGUE, true, 0), ...Array.from({ length: COURTES }, (_, i) => rush(`c${i}`, `IMG_${i}.MOV`, 'court.mp4', 6, false, 10 + i))],
			musiques: [{ id: 'm1', nom: 'Douce', duree: 90, bpm: null, energie: 0.3, ambiances: [], beats: [] }],
			images: [],
			montage,
			montage_id: null
		});
		const debut = Date.now();
		const p = spawn('npx', ['tsx', 'traitement/montage.ts'], { env: { ...process.env, PATH: `${faux}:${process.env.PATH}`, MODE_DEV: '1', API: 'http://localhost:5399', GENERATION_ID: 'g', CLAUDE_CODE_OAUTH_TOKEN: 'essai', DOSSIER_TRAVAIL: f('travail') } });
		const garder = (d) => process.stdout.write(String(d).split('\n').filter((l) => l.trim() && !/^transcription \d/.test(l)).map((l) => `  ${l}\n`).join(''));
		p.stdout.on('data', garder);
		p.stderr.on('data', garder);
		p.on('close', (code) => {
			console.log(`${type} : ${code === 0 ? 'OK' : `ÉCHEC (${dernierEtat.message})`} en ${((Date.now() - debut) / 1000).toFixed(0)} s`);
			ok(resultat);
		});
	});

let echecs = 0;
const verifier = (nom, bon) => {
	console.log(`${bon ? '✓' : '✗'} ${nom}`);
	if (!bon) echecs++;
};
writeFileSync(f('appels.txt'), '');
const r = await lancer('montage', { brief: { texte: 'Vlog à Lisbonne', duree_cible: 240, sous_titres: true } });
const appels = () => readFileSync(f('appels.txt'), 'utf8').trim().split('\n').map((l) => l.split(' ')[0]);
const nb = (n) => appels().filter((x) => x === n).length;
const m = r?.montage;
const duree = (m?.clips ?? []).reduce((t, c) => t + c.sortie - c.entree, 0);
const long = (m?.clips ?? []).filter((c) => c.rush_id === 'vlog');
verifier(`montage rendu (${m?.clips.length} plans, ${duree.toFixed(0)} s pour 240 visées)`, duree > 150 && duree < 300);
verifier(`plusieurs passages de la longue prise (${long.length})`, long.length > 2);
verifier('aucun instant montré deux fois', long.every((x, i) => long.every((y, j) => i === j || x.sortie <= y.entree + 0.05 || y.sortie <= x.entree + 0.05)));
verifier(`prises comparées par lots (${nb('prises')})`, nb('prises') === 2);
verifier(`longue vidéo regardée par tranches (${nb('tranche')})`, nb('tranche') >= 2);
verifier(`musique jusqu’au bout (${m?.musiques.length} morceaux)`, m?.musiques.length > 1);
if (sons.length) {
	const lignes = m?.sous_titres.pistes.fr ?? [];
	verifier(`sous-titres relus (${lignes.length} lignes)`, lignes.length > 10 && fichiers.vlog.relu && fichiers.vlog.phrases.some((p) => p.texte.includes('\u00a0!')));
	verifier('temps des mots dans l’ordre', fichiers.vlog.phrases.every((p) => p.mots.every((x, i) => x.fin >= x.debut && (!i || x.debut >= p.mots[i - 1].debut))));
}
if (m) {
	const avant = appels().length;
	const c = await lancer('chat', { demande: 'Retire le premier plan' }, m);
	verifier('chat : un seul plan retiré, sans refaire l’analyse', c?.montage.clips.length === m.clips.length - 1 && appels().length === avant + 1);
	const t = await lancer('traduction', { langues: ['nl'] }, m);
	const [fr, nl] = [t?.montage.sous_titres.pistes.fr ?? [], t?.montage.sous_titres.pistes.nl ?? []];
	verifier(`traduction (${nl.length} lignes)`, fr.length === nl.length);
	verifier('la chaîne ne redemande rien quand tout est à jour', nb('tranche') + nb('fiche') === appels().slice(0, avant).filter((x) => x === 'tranche' || x === 'fiche').length);
}
console.log('appels à Claude : ' + Object.entries(appels().reduce((o, x) => ({ ...o, [x]: (o[x] ?? 0) + 1 }), {})).map(([k, v]) => `${k} ×${v}`).join(', '));
serveur.close();
process.exit(echecs ? 1 : 0);
