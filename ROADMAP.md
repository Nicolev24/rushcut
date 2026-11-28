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
- [ ] Test sur de vrais rushes iPhone 15 Pro Max (couleurs HDR à valider à l'œil)

## Phase 2 — Montage IA v1
- [ ] Jeton d'abonnement Claude (Pro) dans GitHub, analyse via Claude Code dans Actions
- [ ] Transcription Whisper (sur la machine GitHub, gratuit), silences, changements de plan
- [ ] Planches d'images compressées → analyse vision (une seule fois par rush, économe pour l'abonnement Pro)
- [ ] Brief + réglages, schéma JSON du montage (zod) + correction automatique
- [ ] Preview Remotion Player + export MP4 1080p sur GitHub Actions + musique simple
- [ ] Effacement des rushes du projet après export

## Phase 3 — Éditeur timeline façon CapCut + versions
## Phase 4 — Sous-titres + traduction
## Phase 5 — Musique avancée, transitions, effets, looks
## Phase 6 — Chat de modification, modèles de brief, recadrage auto, finitions

## Limites connues (choix du 0 €)
- Export limité au 1080p (les originaux 4K sont effacés après conversion).
- Préparation d'un rush ≈ 2 fois sa durée (machines GitHub à 4 cœurs), plusieurs rushes en parallèle.
- Sur iPad, l'envoi s'arrête si on quitte l'app ; il reprend quand on re-choisit les fichiers.
