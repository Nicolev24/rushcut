# Feuille de route

## Phase 1 — Fondations ✅ (en test)
- [x] App en ligne (Cloudflare Workers gratuit), installable sur l'écran d'accueil, thème sombre, en français
- [x] Connexion (compte Supabase du tableau de bord, un seul utilisateur)
- [x] Projets : créer, renommer, supprimer (efface tous les fichiers)
- [x] Envoi des rushes : plusieurs fichiers, morceaux de 32 Mo, nouvel essai automatique, reprise après coupure, écran gardé allumé
- [x] Préparation sur GitHub Actions : 1080p SDR (HDR/Dolby Vision corrigé, rotation), proxy 720p, miniature, vignettes, métadonnées (date, lieu, appareil)
- [x] Original 4K effacé après conversion (stockage gratuit)
- [x] Lecture du proxy, infos du rush, suppression
- [x] Tests automatiques (serveur, analyse vidéo, vraie conversion FFmpeg)
- [x] Premier test réel : 3 rushes iPhone envoyés et préparés (28 novembre 2026)
- [x] **Préparation sur l'appareil** (demande du 28 novembre 2026 : l'envoi complet était trop long) : les originaux restent sur la carte SD / dans Photos, seule une petite copie est envoyée ; « Ouvrir la carte SD » sur ordinateur ; envoi complet gardé en secours
- [ ] Test réel de la préparation sur l'appareil (iPad + carte SD de l'appareil photo et de la GoPro, vidéos iPhone)

## Phase 2 — Montage IA v1 ✅ (en test)
- [x] Analyse une seule fois par vidéo, sur GitHub (gratuit) : transcription Whisper avec horodatage au mot, changements de plan, silences, hésitations, netteté / luminosité / mouvement, lieu (GPS → OpenStreetMap)
- [x] Images clés en planches compressées décrites par Claude (abonnement, modèle léger) : description, lieu, action, qualité, score « moment fort », position du sujet
- [x] Brief + modèles (vlog, reel, pro) + modèles perso enregistrables
- [x] Plan de montage par Claude (abonnement) ou, sans abonnement, par des règles (phrases entières, sans « euh », passages flous écartés, accroche, ordre chronologique)
- [x] Fichier de montage JSON validé (zod), versions, résumé en français, 3 musiques proposées
- [x] Aperçu dans l'app (Remotion Player)
- [x] Export : l'appareil relit les originaux et n'envoie que les passages utilisés ; rendu sur GitHub (720p / 1080p / 4K, 24-60 i/s) ; téléchargement ; notification si l'app est ouverte
- [x] « Retirer les rushes du projet » après l'export
- [ ] Brancher l'abonnement Claude (secret CLAUDE_CODE_OAUTH_TOKEN, voir Réglages de l'app) — à faire par Nicolas
- [ ] Premier test sur un vrai vlog

## Phase 3 — Éditeur timeline façon CapCut ✅ (en test)
- [x] Aperçu en haut, timeline au milieu (tête de lecture au centre, glisser pour se déplacer, pincer pour zoomer), barre d'outils en bas, thème sombre
- [x] Pistes : vidéo principale, superposition (B-roll), textes, sous-titres, musique
- [x] Couper (ciseaux / touche S), rogner en glissant les poignées, déplacer avant/après, supprimer, dupliquer, vitesse 0,25× à 4×, volume, remplacer par un autre rush, ajouter depuis la bibliothèque, superposition
- [x] Annuler / rétablir (100 pas), sauvegarde automatique, versions (ouvrir, repartir d'une version)

## Phase 4 — Sous-titres et traduction ✅ (en test)
- [x] Sous-titres automatiques depuis la transcription, modifiables (texte et timing), refaits automatiquement quand on change les plans
- [x] **Correction (16 décembre 2026)** : dès qu'on corrige un sous-titre à la main, ils sont « pris en main » et **ne sont plus régénérés depuis la transcription** quand on coupe / rogne / supprime un plan (avant, les corrections étaient effacées à la coupe suivante). Bouton « Refaire depuis la parole » pour revenir aux sous-titres automatiques. Drapeau `sous_titres.manuel` dans le schéma, respecté par `rafraichirParole`.
- [x] Styles : classique, mot par mot surligné (TikTok), gros centré, encadré + police, couleur, surlignage, contour, taille, position
- [x] Traduction (Claude, abonnement) des sous-titres et des textes à l'écran ; une vidéo par langue à l'export ; fichier .srt

## Phase 5 — Musique, transitions, effets, looks ✅ (en test)
- [x] Bibliothèque « Musiques » : tempo, temps forts, énergie et ambiance détectés dans le navigateur (gratuit), ambiances modifiables, écoute
- [x] Musique : changer en 1 clic, volume, fondus, baisse automatique pendant la parole (ducking), coupes calées sur le rythme
- [x] Transitions : coupe, fondu, fondu au noir, glissement, zoom, whip pan, flash, flou
- [x] Effets : zoom avant/arrière, Ken Burns, punch-in, secousse, glitch, flash
- [x] Looks : naturel, cinématique, chaud, voyage, froid, noir et blanc, vintage + luminosité, contraste, saturation, température (général ou par plan)
- [x] Textes animés : titre, lieu, date, légende, gros texte, chapitre ; animations fondu, glisse, pop, machine à écrire, zoom ; 6 polices libres hébergées dans l'app

## Phase 6 — Chat, modèles, recadrage, finitions ✅ (en test)
- [x] Panneau « IA » : modifier le montage en écrivant (nouvelle version, annulable en 1 clic), suggestions
- [x] Modèles de brief + modèles perso
- [x] Changement de format avec recadrage automatique sur le sujet (+ réglage manuel du cadrage par plan)
- [x] Réglages : comment brancher l'abonnement Claude
- [ ] Fichiers GoPro coupés en chapitres (GX01…, GX02…) recollés automatiquement
- [ ] Notifications sur le téléphone quand l'app est fermée (aujourd'hui : notification seulement si l'app est ouverte)

## Retours du 29 novembre 2026 ✅ (en test)
- [x] Plantage après le choix des passages par l'IA corrigé (sous-titre à un temps négatif) + repli automatique sur les règles
- [x] IA « vrai monteur » : manuel de règles de montage (REGLES_MONTAGE.md), réflexion avant de choisir, plans de coupe sur la parole, son d'ambiance, anti « montage IA »
- [x] Garde-fous : jamais de coupe dans un mot, coupes sur les pauses, pas de « euh » en début de plan
- [x] Import rapide : son + images clés en quelques secondes ; aperçu avec la vidéo d'origine ; petite copie en arrière-plan
- [x] Design refait façon CapCut : barre d'outils toujours visible (contextuelle quand on touche un élément), réglages en feuille par-dessus la timeline, iPad à l'horizontale en 2 colonnes, marges des écrans corrigées (encoche / barre du bas)
- [x] Nouvelles fonctions : voix off enregistrée dans l'app (musique baissée automatiquement), fond flou pour les vidéos verticales, arrêt sur image, préréglages d'export (YouTube, Reel/TikTok, LinkedIn), réduction du bruit et du vent à l'export

## Nouvelle méthode du 30 novembre 2026 🧪 (en test)
- Écoute : vraie détection de la voix humaine (Silero) + bouche qui bouge (MediaPipe), au lieu du volume du son.
- Claude regarde et lit chaque vidéo et rédige une fiche de dérushage (qui parle, parole ou ambiance, prise ratée, partie utile).
- Écran « Tri des vidéos » dans le projet : corriger le classement d'un toucher.
- Montage : voix toujours gardée (prises entières), ambiance son coupé + musique, zooms d'accent, plans de coupe en carte,
  sous-titres style réseaux avec mots-clés en jaune choisis par le monteur.
- Skills du monteur dans `.claude/skills/` (dérushage, montage, sous-titres, animations).

## Chaîne de montage en étapes (30 novembre 2026) 🧪 (en test)
- Choix des prises : Claude compare toutes les vidéos (bandes-film sous-titrées), une seule prise complète par scène.
- Découpe au mot près (sans « 1, 2, 3 », sans « c'est bon ? »), ambiance 2 à 6 s.
- Assemblage avec les seules prises gardées ; le travail de l'IA n'est plus jamais jeté pour une valeur inconnue.
- Sous-titres en bas et discrets ; musique sous la voix ; logos de la bibliothèque (page « Musiques et logos »).

## Musiques de fond (1er décembre 2026)
- Workflow « Ajouter des musiques » (`musiques.yml`) : morceaux Mixkit sous licence gratuite (sans crédit ; vidéos en ligne,
  réseaux, pub en ligne ; PAS télé, radio, CD/DVD, jeux vidéo), genres adaptés aux vidéos pro seulement, ajoutés à la bibliothèque.

## Export rapide en pleine qualité (2 décembre 2026)
- Correctif : une capture vidéo (site filmé) n'est plus lue comme une image fixe (l'export plantait).
- Dès que le montage existe, l'app envoie en arrière-plan les vidéos d'origine utilisées, telles quelles (sans recompression).
- À l'export, la machine GitHub ne garde que les passages utilisés, à la taille de l'export (4K par défaut), HDR converti, puis rend.
- Plus de préparation sur l'iPad à l'export ; FFmpeg s'installe sans bloquer (`traitement/installer-ffmpeg.sh`).

## Check-up du 2 décembre 2026
- Banc d'essai (`node outils/banc-essai/banc.mjs`) : l'app tourne en local avec un serveur simulé et un navigateur
  parcourt les écrans sur iPad vertical/horizontal et iPhone (boutons cachés, trop petits, recouverts, erreurs).
- Corrigé : bouton plein écran (trop petit, caché par les panneaux) → plein écran « maison » + boutons dans les coins
  de l'image ; volume de la musique ignoré par Safari (iPad/iPhone) → son via Web Audio ; musique : écouter avant
  d'ajouter ; sous-titres : mots jamais coupés (« rendez-vous »), lignes selon le sens ; bouton Musiques trop petit.
- Règles de montage (skill `regles-montage`) appliquées : mise en avant floutée au lieu d'incrustations sur le visage,
  logos dans le coin opposé au visage, titre hors du visage, musique ≈ -20 dB sous la voix, volume final -14 LUFS.

## Export sur l'ordinateur, sans cloud (méthode 2, 7 décembre 2026)
- L'export se fabrique **directement dans le navigateur de Nicolas** : plus d'attente d'envoi ni de rendu
  sur GitHub. Bouton « Exporter la vidéo (sur cet ordinateur) ». On choisit les vidéos d'origine (elles
  restent sur le PC, rien n'est envoyé), l'app assemble l'image (plans, habillage, textes, sous-titres) et
  le son (voix + musique qui baisse sous la parole + voix off), puis fabrique un MP4 (H.264/AAC).
- Sur Chrome / Edge récents : on choisit où enregistrer et le fichier s'écrit au fur et à mesure sur le
  disque (bien pour les gros vlogs d'1 h). Sinon (Safari / iPad), le fichier se télécharge à la fin.
- **Un seul clic « Exporter », sans re-choisir les vidéos** : le dossier choisi à l'import (ordinateur,
  Chrome/Edge) est retenu (`src/local/poignees.ts`, IndexedDB) ; à l'ouverture d'un montage l'app y
  retrouve les vidéos d'origine toute seule, et au clic « Exporter » elle demande au plus une fois
  « Autoriser » le dossier. Si le dossier n'est pas joignable (iPad, dossier déplacé), on retombe sur
  le choix manuel — rien ne casse.
- Méthode 2 « maligne » : les passages **sans aucun habillage** reprennent l'image d'origine (sans la
  recalculer avec les textes/logos) — `src/montage/planExport.ts` (part recopiée affichée pendant la
  préparation). Ils sont tout de même ré-encodés comme le reste ; le son est toujours remixé à part.
  La **vraie recopie sans ré-encodage** (encore plus rapide, sans aucune perte) est prévue mais demande
  d'abord d'être validée sur de vraies vidéos iPhone HDR/HEVC et GoPro — voir « À faire ».
- Le rendu sur GitHub (cloud) reste disponible en secours : si le navigateur ne sait pas fabriquer la vidéo
  (vieux Safari), le bouton bascule tout seul sur « Exporter en MP4 » (cloud).
- **Vidéos HDR (iPhone 4K HDR, HLG ou PQ)** : dessiner du HDR sur un canvas ordinaire délave/brûle les
  couleurs (le PQ devient tout blanc). Donc si un plan utilisé est en HDR (`utiliseHDR`,
  `piste.hasHighDynamicRange()` de mediabunny), l'export **passe automatiquement par le serveur**, qui
  convertit proprement le HDR en SDR (`tonemap=hable`, `traitement/sonde.mjs`) ; un message le dit. Les
  vidéos normales (SDR) restent en export local rapide.
- Code *(à cette date ; remplacé le 22 décembre 2026, voir plus bas)* : `src/local/exportLocal.ts` (moteur), `src/local/audioMix.ts` (son), `src/montage/renduCanvas.ts`
  (dessin d'une image), `src/montage/planExport.ts` (copie/refabrication). Vérif bout-en-bout :
  `node outils/banc-essai/export-e2e.cjs` (fabrique un vrai MP4 dans un navigateur, fixtures ffmpeg).

## Export en arrière-plan + gros export sûr (7 décembre 2026)
- **L'export se fait en arrière-plan** (Web Worker) : l'app reste fluide pendant qu'elle fabrique la
  vidéo, même pour un vlog d'1 h. Le son est mixé par la page puis envoyé au worker ; les images sont
  fabriquées dans le worker, exactement comme avant (même rendu). Code : `src/local/exportWorker.ts`,
  orchestré par `src/local/exportLocalAuto.ts` (messages : `src/local/exportTypes.ts`).
- **Gros export sûr (plus de plantage « mémoire pleine »)** : la vidéo s'écrit au fur et à mesure sur le
  disque. Sur Chrome/Edge, dans le fichier choisi par Nicolas. Quand le navigateur ne propose pas de
  choisir le fichier (Safari / iPad), elle s'écrit dans un **fichier temporaire du navigateur (OPFS)**
  puis est proposée au téléchargement **depuis ce fichier sur le disque** — on ne garde plus les ~7 Go
  d'un film d'1 h en mémoire (c'était la cause des plantages). À défaut d'OPFS : rendu en mémoire (petits
  montages), comme avant.
- **Filet de sécurité** : si le worker ne peut pas tourner (vieux navigateur) ou échoue pour une raison
  quelconque (par ex. une police qui ne se charge pas — vérifiée dans le worker pour ne jamais écrire un
  sous-titre dans la mauvaise police), l'app retombe **toute seule** sur l'export classique éprouvé. Au
  pire, c'est comme avant.
- Vérifié bout-en-bout dans un vrai navigateur (chemin worker + OPFS ET chemin de secours) : MP4 lisible
  (H.264 + son), bonne durée.

## Photos dans la vidéo (14 décembre 2026)
- On peut maintenant **importer des photos** (JPG, PNG, WebP, HEIC/HEIF…) en plus des vidéos, dans le même
  bouton « Importer vidéos / photos » (ou en déposant le dossier). Chaque photo garde son **original sur
  l'appareil** (comme les vidéos) ; seule une petite image (1600 px) est envoyée pour l'aperçu.
- **L'IA place les photos toute seule** : chaque photo devient un **plan plein écran de 4 secondes**, posé à
  la suite du montage dans l'**ordre chronologique**. Nicolas peut ensuite la **déplacer, la raccourcir ou la
  retirer** dans l'éditeur, comme un plan vidéo. Les photos sont **fixes** (aucun mouvement/zoom, choix du
  patron), **sans son**. Une photo verticale dans un montage 16:9 (ou l'inverse) est montrée **entière sur fond
  flou** ; sinon elle **remplit** l'écran.
- Les photos **ne passent jamais par l'analyse vidéo** (pas de transcription, pas de tri, pas d'appel IA) :
  elles sont simplement posées en plans. L'export local les lit depuis l'original sur l'appareil (image fixe,
  jamais de HDR vidéo) et les refabrique en plein écran — vérifié bout-en-bout (MP4 lisible, photo visible).
- Reste pour un prochain lot (**étape 2**) : pouvoir mettre une photo **en incrustation** (en petit, dans un
  coin, par-dessus une vidéo pendant qu'on parle), avec un interrupteur plein écran ↔ incrustation.
- Code : `src/local/photo.ts` (préparation), `src/local/analyse.ts` (`estImage`), `src/montage/auto.ts`
  (pose des plans photo), `traitement/montage.ts` (photos écartées de l'analyse et du choix des prises),
  aperçu `src/montage/rendu/Composition.tsx`, export `src/local/exportLocal.ts` / `exportWorker.ts`. Vérif
  bout-en-bout : `node outils/banc-essai/export-e2e-photo.cjs`.
- HEIC : sur Chrome/Edge (le PC de Nicolas) le navigateur ne sait pas toujours lire le `.HEIC` → message
  clair en français proposant d'exporter la photo en JPEG. JPG/PNG/WebP passent partout.

## Voir une traduction tout de suite (17 décembre 2026)
- Après « Traduire », la traduction était bien ajoutée mais **n'apparaissait pas à l'écran** : l'aperçu
  restait dans la langue d'origine et les sous-titres n'étaient pas forcément affichés. Le panneau
  **Traduire** montre maintenant **« Voir dans l'aperçu : Français (original) · Néerlandais… »** : un
  appui affiche tout de suite cette langue sur la vidéo (bascule `sous_titres.langue` + active l'affichage
  des sous-titres). Les langues déjà traduites sont cochées (✓) dans la liste d'ajout. `PanneauTraduire`
  (`src/composants/montage/Panneaux2.tsx`), câblé dans `src/pages/Montage.tsx` (`onVoir`).

## Portrait et photos : plus de zoom qui coupe l'image (16 décembre 2026)
- **Une interview filmée en portrait, ou une photo verticale, n'est plus zoomée-coupée** dans un montage
  16:9 : elle est montrée **entière, avec des bandes floues sur les côtés**. La règle est géométrique et
  s'applique **au rendu** (aperçu, export sur l'ordinateur ET export sur le serveur) : si « remplir »
  couperait plus de ~28 % de l'image (source très verticale dans un cadre horizontal, ou l'inverse), on
  bascule tout seul sur « image entière + flou » — **même pour un montage déjà fabriqué** où le plan était
  resté en « remplir ». Donc il suffit de **refaire l'export** d'un ancien montage pour corriger. Règle
  commune : `src/montage/rendu/fond.ts` (`fondSansRecadrageAbusif`), utilisée par `Composition.tsx`
  (aperçu + serveur) et `renduCanvas.ts` (ordinateur) ; dimensions réelles passées au rendu
  (`traitement/exporter.ts` via ffprobe, `src/pages/Montage.tsx` via les métadonnées). Test :
  `tests/fond_portrait.test.ts`.
- **Règle ferme + flou plus fort (18 décembre 2026, demande de Nicolas).** Une vidéo (ou photo)
  **portrait dans un format paysage n'est JAMAIS découpée sur les côtés** : toujours image entière + flou,
  quel que soit le format paysage (avant, c'était un seuil géométrique ; maintenant c'est garanti).
  Et le flou de fond est **beaucoup plus fort** (« on ne doit plus voir l'image sur les côtés ») :
  il était fixe à 40 px (faible sur une image 4K), il est désormais **proportionnel à la taille**
  (≈ 11 % du petit côté, de 60 à 160 px) et plus sombre, prévu identique partout. *(Correction du 22 décembre : à ce
  moment seul l'export local avait été regardé, et le flou y était trop faible en 4K. Réglé depuis.)*
  Formule commune `rayonFlou` / `filtreFondFlou` dans `src/montage/rendu/fond.ts`, utilisée par
  `Composition.tsx` (aperçu + serveur) et `renduCanvas.ts` (ordinateur). Tests : `tests/fond_portrait.test.ts`.
- **Correctif (17 décembre 2026) : l'export sur l'ordinateur déformait encore les plans portrait.**
  L'aperçu était bon, mais à l'export local chaque image était d'abord **étirée** à la taille du cadre
  (16:9) avant d'arriver au rendu : la règle « image entière + flou » ne pouvait donc jamais s'appliquer,
  et une interview portrait sortait large et aplatie. On décode désormais chaque image **à sa vraie
  forme** (portrait ou paysage), mise à l'échelle pour tenir dans le cadre sans déformation
  (`src/local/exportWorker.ts` : la taille du `CanvasSink` suit `displayWidth/displayHeight` du plan au
  lieu de la taille de sortie). Le compositeur ajoute alors tout seul les bandes floues. Vérifié sur une
  vidéo portrait **de synthèse** (puis confirmé par Nicolas sur sa vraie vidéo) : le carré de contrôle reste carré, bandes floues sur les côtés
  (`outils/banc-essai/export-e2e-portrait.cjs`).
- **Photos d'iPhone prises en portrait** : elles sont stockées en paysage + un drapeau de rotation (EXIF).
  On lit maintenant les photos avec `imageOrientation: 'from-image'` (à l'import `src/local/photo.ts` et à
  l'export `exportLocal.ts` / `exportWorker.ts`) : la photo est **à l'endroit** et reconnue « portrait »
  (donc fond flou automatique). ⚠️ Pour une photo **importée avant ce correctif**, la petite image déjà
  enregistrée peut rester mal orientée : **la ré-importer une fois** la corrige.

## Export plus robuste (16 décembre 2026)
- **L'écran reste allumé pendant l'export sur l'appareil.** Sur téléphone/iPad, quand l'écran se
  verrouillait tout seul, le navigateur mettait l'app en pause et l'export s'interrompait (« il charge,
  puis le chargement disparaît, je dois tout recommencer »). On tient maintenant le verrou
  `garderEcranAllume()` (`src/ecran.ts`, déjà utilisé pour l'envoi) pendant toute la fabrication locale,
  relâché à la fin ; petit mot à l'écran « Laisse l'app ouverte ». ⚠️ Limite du téléphone (règle Apple/
  Android, pas un bug) : si Nicolas **change d'app** ou **éteint** lui-même, le calcul sur l'appareil
  s'arrête quand même — pour ce cas, c'est la fabrication **sur le serveur** (cloud) qui convient (elle
  existe déjà en secours ; un vrai bouton reste à ajouter si besoin).
- **Plus de disparition silencieuse.** En cas d'échec, le vrai message s'affiche, avec un **détail
  technique sélectionnable** (pour qu'il puisse me le montrer), et un mot clair quand il ferme la fenêtre
  « Où enregistrer ? ». Garde-fou anti-blocage : si le worker ne répond plus pendant 3 min, on l'arrête et
  on bascule sur l'export classique éprouvé au lieu de « charger » sans fin. Code :
  `src/composants/montage/Panneaux2.tsx`, `src/local/exportLocalAuto.ts`.

## Vlogs longs, IA plus précise, app plus simple (22 décembre 2026) 🧪 (à valider sur un vrai vlog)
- **Export** : nouveau moteur (`exportCoeur.ts`, `mixeurSon.ts`), mêmes règles de dessin que l'aperçu. Correction :
  l'ancien gardait encore tout le **son** du film en mémoire, contrairement à ce qui est écrit plus haut
  (« Gros export sûr »). Mesuré : 1 132 Mo de mémoire pour 1 min de film, 1 123 Mo pour 6 min. Un film d'1 h n'a pas été essayé.
  `planExport.ts` et `audioMix.ts` n'existent plus : aucun passage n'est recopié tel quel.
- **Compréhension** : jusqu'à 360 images par longue vidéo, longues prises découpées en passages, prises comparées par
  lots, montage par chapitres, Opus en premier (abonnement).
- **Sous-titres** : Whisper large-v3-turbo (5,2 % de mots faux contre 15,7 % sur un essai de voix lue), puis relecture
  par Claude ; rien d'inventé sur le vent ou un moteur. Les corrections à la main ne sont jamais refaites.
- **Photos** : posées à leur date ; « Incruster » / « Plein écran » dans l'éditeur.
- **Éditeur** : la frise ne dessine que ce qui est autour de la tête de lecture ; essayé avec 600 plans et 2 400 sous-titres
  (1 h) ; bouton « Tout voir ». Export : options rares repliées, poids du fichier annoncé.
- **Import** : une seule carte d'avancement au-delà de 3 fichiers. **Formulaire** : durée jusqu'à 1 h 30.
- **Réparé** : la langue choisie juste avant l'export et « Réduire le bruit » étaient ignorés par l'export local.
- **0 € garanti** : envois bloqués à 9 Go de stockage (gratuit jusqu'à 10 Go).
- **Reste à vérifier en vrai** : réponses de Claude Opus sur un vrai vlog et limites de l'abonnement, iPhone HDR, GoPro, export d'1 h, iPad.

## Vidéos gardées dans l'app (22 décembre 2026) 🧪 (à valider sur iPhone)
- Demande de Nicolas : ne plus réimporter ses vidéos à chaque rechargement de la page.
- À l'import, l'app copie chaque fichier dans son propre stockage sur l'appareil (OPFS : `src/local/coffre.ts`,
  `coffreWorker.ts`, règles testées dans `coffreRegles.ts`) et le retrouve seule à l'ouverture. Rien n'est envoyé en ligne.
- Un import coupé par un rechargement se termine tout seul. Supprimer un projet ou une vidéo libère la place.
- L'app laisse toujours 1 Go libre ; sans place, elle le dit et l'ancien fonctionnement (rechoisir) reste.
- Projets d'avant : réimporter une dernière fois. Un autre appareil n'a pas ces copies (il a l'aperçu en ligne).
- Essayé dans Chromium (fermeture complète, réouverture, export). Pas essayé dans Safari.

## À faire
- **Vraie recopie des passages non modifiés, sans ré-encodage** (export encore plus rapide et sans aucune
  perte sur les bouts de vidéo où tu n'as rien ajouté). C'est délicat : il faut découper exactement sur les
  « images-clés » de la vidéo et garder le même réglage de codec entre les bouts recopiés et les bouts
  refabriqués, sinon l'image et le son peuvent se décaler ou le fichier devient illisible sur certains
  lecteurs. À ne brancher **qu'après l'avoir testé sur tes vraies vidéos** (iPhone 4K HDR/HEVC, GoPro) pour
  être sûr qu'il n'y a aucun bug. En attendant, l'export refabrique tout en haute qualité (45 Mbit/s en 4K),
  et l'export en arrière-plan fait qu'un long vlog n'immobilise plus l'app.

## Limites connues (choix du 0 €)
- En envoi complet (secours), l'original est remplacé par une version 1080p après conversion.
- Rendu de l'export sur GitHub : environ 1 à 2 fois la durée de la vidéo en 1080p, nettement plus en 4K.
- Sans l'abonnement Claude branché : montage par règles (pas de description des images, pas de chat ni de traduction).
- Sur iPad, la préparation s'arrête si on quitte l'app ; elle reprend seule à la réouverture si la copie a eu le temps de se faire.
- Vidéos à rechoisir seulement si l'appareil n'a pas eu la place de les garder, ou si Safari a effacé les fichiers de l'app.

## Essai : kit monteur + DaVinci Resolve gratuit (décembre 2026)

- [x] Outil de montage local, consignes pour Claude, export vers DaVinci (coupes modifiables) et sous-titres
- [x] Premier vrai montage réussi (décembre 2026)
- [x] Plusieurs vidéos : un dossier et une conversation par montage, préférences communes
- [ ] Essai sur un vlog
