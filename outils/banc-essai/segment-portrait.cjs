#!/usr/bin/env node
// Diagnostic : une vidéo filmée en PORTRAIT (iPhone = paysage codé + rotation 90°) passe-t-elle
// correctement par fabriquerSegment (le découpage pleine qualité envoyé à l'export) ? On vérifie que
// la sortie reste bien portrait et non déformée.
//   1) VITE_SANS_CONNEXION=1 npx vite --port 5340
//   2) node outils/banc-essai/segment-portrait.cjs
const { chromium } = require('playwright-core');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const URL_BASE = process.env.BANC_URL || 'http://localhost:5340';
const CHROME = process.env.CHROME_BIN || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const dir = path.join(os.tmpdir(), 'rushcut-portrait');
fs.mkdirSync(dir, { recursive: true });

// Source PORTRAIT 1080x1920 avec un CARRÉ jaune centré (300x300) : s'il devient un rectangle à la
// sortie, c'est que l'image a été déformée (étirée).
const src = path.join(dir, 'portrait_src.mp4');
execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=navy:s=1080x1920:r=30:d=2',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
  '-vf', "drawbox=x=390:y=810:w=300:h=300:color=yellow@1:t=fill,format=yuv420p",
  '-c:v', 'libx264', '-c:a', 'aac', '-shortest', src], { stdio: 'ignore' });

function probe(f) {
  const o = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:stream_side_data=rotation', '-of', 'json', f]));
  return o.streams[0];
}

(async () => {
  console.log('source (ffprobe):', JSON.stringify(probe(src)));
  const b = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--headless=new'] });
  const p = await b.newPage();
  let err = '';
  p.on('pageerror', (e) => (err += ' PE:' + String(e).slice(0, 200)));
  await p.route('**/fixture.mp4', (route) => route.fulfill({ status: 200, body: fs.readFileSync(src), contentType: 'video/mp4' }));
  await p.goto(URL_BASE + '/', { waitUntil: 'load' });
  const b64 = await p.evaluate(async () => {
    const seg = await import('/src/local/segments.ts');
    const buf = await (await fetch('/fixture.mp4')).arrayBuffer();
    const file = new File([buf], 'fixture.mp4', { type: 'video/mp4' });
    const blob = await seg.fabriquerSegment(file, { plan_id: 'c1', rush_id: 'r1', entree: 0, sortie: 1.5, nom_fichier: 'fixture.mp4', taille: file.size }, '1080p', 30, () => {});
    const out = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < out.length; i++) s += String.fromCharCode(out[i]);
    return { b64: btoa(s) };
  }).catch((e) => ({ erreur: String(e) }));
  await b.close();
  if (b64.erreur || err) { console.error('ÉCHEC page:', b64.erreur || '', err); process.exit(1); }
  const outF = path.join(dir, 'portrait_segment.mp4');
  fs.writeFileSync(outF, Buffer.from(b64.b64, 'base64'));
  const ps = probe(outF);
  console.log('SEGMENT produit (ffprobe):', JSON.stringify(ps));
  console.log(ps.width < ps.height ? '✅ segment PORTRAIT (bon sens)' : '❌ segment PAYSAGE (orientation/déformation perdue)');
  // Extrait une image pour inspection visuelle du cercle (déformation).
  execFileSync('ffmpeg', ['-y', '-i', outF, '-frames:v', '1', path.join(dir, 'frame.png')], { stdio: 'ignore' });
  console.log('image:', path.join(dir, 'frame.png'));
})().catch((e) => { console.error('ÉCHEC:', String(e).slice(0, 300)); process.exit(1); });
