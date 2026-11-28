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

## Mise en service (une seule fois)

Secrets du dépôt GitHub (**Settings → Secrets and variables → Actions → New repository secret**) :

| Nom | Contenu |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Clé Cloudflare : modèle « Edit Cloudflare Workers » + permission « D1 : Edit » |
| `JETON_GITHUB` | Jeton GitHub « fine-grained » limité au dépôt `rushcut`, permission « Actions : Read and write » |
| `CLOUDFLARE_ACCOUNT_ID` | Facultatif : seulement si la clé Cloudflare a accès à plusieurs comptes |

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
- Licence Remotion (phase 2) : gratuite pour un particulier ou une entreprise de 3 personnes maximum.
