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

## Phase 2 — Montage IA v1
- [ ] Jeton d'abonnement Claude (Pro) dans GitHub, analyse via Claude Code dans Actions
- [ ] Transcription Whisper (sur la machine GitHub, gratuit), silences, changements de plan
- [ ] Planches d'images compressées → analyse vision (une seule fois par rush, économe pour l'abonnement Pro)
- [ ] Brief + réglages, schéma JSON du montage (zod) + correction automatique
- [ ] Preview Remotion Player + musique simple
- [ ] Export : l'appareil relit les originaux, découpe seulement les passages utilisés (sans réencodage), les envoie ; rendu final sur GitHub Actions (jusqu'en 4K)
- [ ] Fichiers GoPro coupés en chapitres (GX01…, GX02…) recollés automatiquement
- [ ] Effacement des rushes du projet après export

## Phase 3 — Éditeur timeline façon CapCut + versions
## Phase 4 — Sous-titres + traduction
## Phase 5 — Musique avancée, transitions, effets, looks
## Phase 6 — Chat de modification, modèles de brief, recadrage auto, finitions

## Limites connues (choix du 0 €)
- En envoi complet (secours), l'original est remplacé par une version 1080p après conversion.
- Préparation d'un rush ≈ 2 fois sa durée (machines GitHub à 4 cœurs), plusieurs rushes en parallèle.
- Sur iPad, la préparation s'arrête si on quitte l'app ; il suffit de re-choisir les vidéos.
- Safari sur iPad ne mémorise pas un dossier : à l'export, il faudra re-choisir les vidéos (l'app les reconnaît par nom et taille).
