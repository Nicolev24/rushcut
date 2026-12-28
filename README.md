# RushCut

App de montage vidéo automatique par IA, pour les vlogs de voyage et les vidéos pro.
Tu déposes tes rushes, tu décris la vidéo voulue, l'IA monte, tu retouches dans une timeline façon CapCut.

**Coût : 0 €.** Tout tourne sur des offres gratuites déjà utilisées par tes autres apps.

## Comment ça marche

```
iPad / iPhone / ordi (app installable)
        │
  Cloudflare Workers (gratuit) ── base D1 (projets, rushes) + stockage R2 (vidéos, temporaire)
        │  lance                         ▲
        ▼                                │ renvoie les fichiers préparés
  GitHub Actions (gratuit, dépôt public) : FFmpeg
```

| Rôle | Service | Pourquoi |
| --- | --- | --- |
| App + API | Cloudflare Workers | Gratuit, rapide, pas de mise en veille |
| Connexion | Supabase Auth (même compte que le tableau de bord) | Aucun nouveau mot de passe |
| Base de données | Cloudflare D1 | Gratuit, aucune clé à gérer |
| Vidéos | Cloudflare R2 | 10 Go gratuits ; les originaux sont effacés dès qu'ils sont convertis |
| Calculs vidéo | GitHub Actions + FFmpeg | Gratuit et illimité pour un dépôt public ; une machine par rush, en parallèle |

### Préparation d'une vidéo (mode normal : sur l'appareil)
L'original **ne quitte pas l'appareil** (carte SD d'appareil photo ou de GoPro, Photos de l'iPhone, dossier du PC).
L'iPad / le PC lit la vidéo (WebCodecs, bibliothèque `mediabunny`) et fabrique lui-même :
une petite copie 960 px 30 i/s (`proxy.mp4`, ~10 Mo/min), une miniature et la bande de vignettes,
plus les infos (durée, orientation, cadence, HDR, date, lieu, appareil). Seuls ces petits fichiers
sont envoyés (`src/local/`). L'export final relira les originaux sur l'appareil (phase 2).
Sur ordinateur (Chrome, Edge), « Ouvrir la carte SD / un dossier » lit tout le dossier d'un coup
(les fichiers GoPro `.LRV` / `.THM` sont ignorés).

On peut aussi **importer des photos** (JPG, PNG, WebP, HEIC…) dans le même bouton : l'original reste sur
l'appareil, seule une petite image (1600 px) est envoyée pour l'aperçu (`src/local/photo.ts`). L'IA pose
chaque photo en **plan plein écran de 4 s**, à sa date de prise de vue parmi les vidéos, fixe et sans son ;
dans l'éditeur, « Incruster » la met en petit par-dessus la vidéo et « Plein écran » fait l'inverse. Les photos ne passent pas par l'analyse
vidéo.

L'app garde aussi une copie de chaque original dans son propre stockage sur l'appareil (`src/local/coffre.ts`) :
après un rechargement, elle le retrouve seule. La copie est effacée avec la vidéo ou le projet.

### Secours : envoi complet (si l'appareil ne sait pas lire la vidéo)
1. L'app envoie le fichier en morceaux de 32 Mo (3 à la fois). Si la connexion coupe, l'envoi
   réessaie tout seul ; si l'app est fermée, re-choisir le même fichier reprend là où il s'était arrêté.
   L'écran reste allumé pendant l'envoi.
2. Le serveur lance le workflow `traitement.yml` sur GitHub.
3. La machine GitHub télécharge l'original, puis en **une seule lecture** produit :
   - `travail.mp4` : 1080p SDR, cadence d'origine (60 i/s max), sert au rendu final ;
   - `proxy.mp4` : 720p 30 i/s léger, pour la lecture sur iPad ;
   - `vignettes.jpg` : bande d'images pour la timeline ; `miniature.jpg`.
   Les vidéos HDR / Dolby Vision de l'iPhone sont converties en SDR (sinon couleurs délavées),
   les vidéos tournées en portrait sont remises droites, la piste son stéréo lisible est choisie.
4. Le serveur efface l'original 4K : le stockage reste dans l'offre gratuite.

### Sécurité
- Un seul compte autorisé (`PROPRIETAIRE_ID` dans `wrangler.jsonc`).
- Les vidéos ne sont lisibles que par des liens signés valables 12 h.
- La machine GitHub prouve son identité avec un jeton OIDC signé par GitHub (dépôt, branche
  `main`, workflow `traitement.yml`) : aucun secret n'est stocké dans le dépôt public.
- Le journal public des workflows ne contient que des pourcentages (jamais de lieu ni de date).

### Rester gratuit
Le stockage R2 est gratuit jusqu'à 10 Go, payant au-delà : l'app refuse d'envoyer au-dessus de 9 Go
(`worker/commun.ts`, `src/local/stockage.ts`) et n'envoie plus toute seule les originaux au-delà de 2 Go.

## Montage (phases 2 à 6)

- **Le montage = un fichier JSON** (`src/montage/schema.ts`, validé par zod) : plans de la piste principale,
  superpositions, textes, sous-titres par langue, musiques, look, moments de parole, temps forts.
  L'IA le crée, l'éditeur le modifie, Remotion le transforme en vidéo (`src/montage/rendu/Composition.tsx`,
  même code pour l'aperçu et l'export). Chaque génération = une version (table `montages`).
- **Analyse** (une fois par vidéo, `traitement/montage.ts` + `traitement/transcrire.py`, workflow `montage.yml`) :
  Whisper (faster-whisper, gratuit) au mot près, plans, silences, netteté/luminosité/mouvement (FFmpeg),
  lieu (GPS → OpenStreetMap), images clés en planches décrites par Claude si l'abonnement est branché.
- **Longues vidéos** (`src/montage/longues.ts`) : une prise de plus de 2 min est découpée en plusieurs passages
  utilisables ; un film de plus de 10 min est monté chapitre par chapitre.
- **Relecture** (`src/montage/correction.ts`) : Claude corrige la transcription (noms, accords) avant le montage.
- **Génération** : Claude (abonnement, secret `CLAUDE_CODE_OAUTH_TOKEN`) choisit les passages ; sinon des règles
  (`src/montage/auto.ts`) : phrases entières sans « euh », passages flous écartés, accroche, chronologie,
  musique choisie dans la bibliothèque, coupes calées sur le rythme, baisse de la musique pendant la parole.
- **Chat et traduction** : même workflow, types `chat` et `traduction` (abonnement Claude nécessaire).
- **Export sur l'appareil** (`src/local/exportLocalAuto.ts` orchestre, `src/local/exportCoeur.ts` = le moteur,
  `src/local/exportWorker.ts` le fait tourner en arrière-plan, `src/local/mixeurSon.ts` = le son,
  `src/montage/renduCanvas.ts` = le dessin, `src/montage/rendu/regles.ts` = règles communes avec l'aperçu) :
  la vidéo est fabriquée dans le navigateur (WebCodecs + mediabunny), entièrement refabriquée en haute qualité.
  L'image et le son sont traités par petites tranches et écrits au fur et à mesure sur le disque : la mémoire ne
  grandit pas avec la durée. Vérifs : `node outils/banc-essai/export-e2e.cjs` (+ `-portrait`, `-photo`) et
  `node outils/banc-essai/fidelite.cjs` (compare l'aperçu et l'export).
- **Export (secours cloud)** (`traitement/exporter.ts`, workflow `export.yml`) : si le navigateur ne sait pas
  fabriquer la vidéo, l'appareil relit les originaux et envoie seulement les passages utilisés
  (`src/local/segments.ts`), puis rendu Remotion sur GitHub et téléchargement.
- **Éditeur** (`src/pages/Montage.tsx`, `src/composants/montage/`, état dans `src/editeur/etat.ts`) : aperçu,
  timeline tactile, outils (montage, audio, texte, sous-titres, effets, filtres, transitions, format, traduire,
  IA, exporter, versions), annuler/rétablir, sauvegarde automatique.
- **Musiques** (`src/pages/Musiques.tsx`) : tempo, temps forts et énergie détectés dans le navigateur (`src/musique/rythme.ts`).
- Polices libres hébergées dans `public/polices` (aucune dépendance à Google pendant le rendu).

## Mise en service (une seule fois)

Secrets du dépôt GitHub (**Settings → Secrets and variables → Actions → New repository secret**) :

| Nom | Contenu |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Clé Cloudflare : modèle « Edit Cloudflare Workers » + permission « D1 : Edit » |
| `JETON_GITHUB` | Jeton GitHub « fine-grained » limité au dépôt `rushcut`, permission « Actions : Read and write » |
| `CLOUDFLARE_ACCOUNT_ID` | Facultatif : seulement si la clé Cloudflare a accès à plusieurs comptes |
| `CLAUDE_CODE_OAUTH_TOKEN` | Jeton de l'abonnement Claude (`claude setup-token`) : l'IA passe par l'abonnement, 0 € d'API |

Ensuite chaque `push` sur `main` teste, construit et met en ligne (`deploiement.yml`) : la base D1,
le stockage R2 et ses tables sont créés automatiquement la première fois.

## Pour les développeurs (Claude)

- `npm install`, `npm test` (inclut un vrai essai FFmpeg si installé), `npm run check`, `npm run build`.
- Essai local complet :
  1. `echo "MODE_DEV=1" > .dev.vars` puis `npx wrangler d1 migrations apply rushcut --local` ;
  2. `npx wrangler dev` (API sur :8787) et `VITE_SANS_CONNEXION=1 npx vite` (interface sur :5173) ;
  3. après un envoi : `RUSH_ID=<id> API=http://localhost:8787 MODE_DEV=1 node traitement/traiter-rush.mjs`.
- Code : `src/` (interface React + Tailwind), `worker/` (API), `traitement/` (scripts GitHub Actions),
  `migrations/` (schéma D1), `tests/`.
- Chaîne IA sans abonnement (faux serveur, faux Claude, vraie transcription) : `node outils/banc-essai/chaine-ia.mjs`.
- Essai complet de bout en bout : `node outils/essai-complet.mjs` (avec `wrangler dev` lancé) ou workflow « Essai complet » sur GitHub (voix de synthèse + vraie transcription + vrai rendu).
- Licence Remotion : gratuite pour un particulier ou une entreprise de 3 personnes maximum.

## Kit monteur (montage sur l'ordinateur, avec DaVinci Resolve gratuit)

`outils/kit-monteur/` : un dossier à ouvrir dans l'app Claude sur l'ordinateur. Claude écoute et regarde les vidéos, propose l'histoire, monte, contrôle chaque coupe, puis prépare un fichier `.xml` et des sous-titres `.srt` à ouvrir dans DaVinci Resolve. Il se range dans un dossier principal « Montages vidéo », sous le nom `_Outils de Claude`. À côté, chaque vidéo a son dossier (`1 - Rushes`, `2 - Montage DaVinci`, `3 - Vidéo finale`) et sa conversation ; les préférences de montage sont communes. Les vidéos restent sur l'ordinateur ; seuls le texte et des images sont lus par Claude. Essai automatique : `.github/workflows/kit-monteur.yml` (Windows et Mac).
