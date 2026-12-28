# Monter comme un vrai monteur

L'ordre compte : **comprendre, proposer, attendre l'accord, monter, revoir, livrer.**
Les commandes se lancent depuis le dossier principal « Montages vidéo » (celui qui contient `_Outils de Claude`) et finissent **toujours** par `--projet "NOM"`, le nom exact de ta vidéo. Les longues se lancent en arrière-plan si possible.
Ci-dessous : `TRAVAIL` = `_Outils de Claude/travail/NOM` (tes fichiers à toi, la personne n'a pas à les ouvrir) ; `DAVINCI` = `NOM/2 - Montage DaVinci`.

**Le suivi** : lis `TRAVAIL/suivi.md` en premier. À chaque étape franchie, mets à jour sa ligne « - Étape : » avec un de ces mots : à préparer, histoire proposée, montage en cours, à regarder dans DaVinci, corrections, terminé. Ajoute une ligne datée au Journal (décision, changement demandé, fichier livré). Une autre conversation doit pouvoir reprendre avec ce seul fichier.

## 0. Retrouver le dossier de la vidéo
La personne crée elle-même un sous-dossier dans « Montages vidéo », y met ses vidéos, photos et musique (en vrac ou dans `1 - Rushes`), puis te donne son nom.
1. `uv run "_Outils de Claude/outils/monteur.py" projets` montre les vidéos en cours et les dossiers pas encore commencés. Le nom dit à l'oral peut être approximatif : prends le dossier qui correspond ; s'il y a un doute entre deux, demande.
2. Pas encore commencé : `nouveau "NOM"`, avec le nom exact du dossier. L'outil y ajoute `2 - Montage DaVinci` et `3 - Vidéo finale` ; il ne déplace rien. Si le dossier n'existe pas, il le crée avec `1 - Rushes`, et tu dis où mettre les vidéos. Vidéos sur une carte SD ou un disque : `--videos "CHEMIN"`, rien n'est copié.
3. Note dans `suivi.md` le but, le public, le format et la durée s'ils sont donnés.

## 1. Tout préparer
`uv run "_Outils de Claude/outils/monteur.py" preparer` (le dossier des rushes est déjà enregistré ; pour en changer : `--videos "CHEMIN"`). Autre langue : `--langue nl` ou `auto`.
Tu obtiens `TRAVAIL/inventaire.md` (tout ce qui est dit, avec les temps) et des planches d'images avec l'heure et les mots dits.

## 2. Comprendre AVANT de couper
1. Lis `mes-preferences.md`, puis l'inventaire **en entier**.
2. Ouvre **toutes** les planches, sans exception. Une vidéo sans parole se comprend uniquement par ses images.
3. Quand deux prises se ressemblent, qu'un geste compte ou qu'une image est douteuse : `regarder "NOM" DEBUT FIN` (12 images serrées, le dessin du son et l'heure de chaque mot).
4. Écris `TRAVAIL/comprehension.md` :
   - de quoi parle la vidéo, pour qui, son but, **le message en une phrase** ;
   - une ligne par vidéo : ce qu'on y voit, ce qu'on y dit, son utilité (parole / ambiance / ratée / inutilisable) ;
   - les prises refaites : laquelle est la meilleure et pourquoi (complète, claire, bien jouée ; souvent la dernière) ;
   - les moments forts à garder absolument ; ce qui manque.
Tu ne vois que des images fixes et du texte : si un mouvement, un ton de voix ou un mot reste douteux, dis-le au lieu de deviner.

## 3. Proposer, puis attendre l'accord
En quelques lignes simples : le message, l'histoire dans l'ordre (accroche → contenu → fin), la durée visée, ce que tu écartes et pourquoi. Pose au plus 3 questions, seulement si la réponse change le montage (format, durée, musique…).
**Ne monte rien avant un « oui ».**

## 4. Écrire `TRAVAIL/montage.json`
```json
{
  "titre": "Nom du film", "format": "16:9", "hauteur": 1080,
  "plans": [
    {"source": "prise 2.mp4", "debut": 4.10, "fin": 9.85, "son": "voix", "pourquoi": "Accroche : la promesse",
     "illustrations": [{"source": "atelier.mp4", "debut": 3, "a": 1.5, "duree": 2.5, "pourquoi": "on montre ce dont il parle"}]},
    {"source": "atelier.mp4", "debut": 8, "fin": 11, "son": "coupe", "pourquoi": "Respiration"}
  ],
  "musique": {"fichier": "chemin/musique.mp3", "volume_db": 0},
  "sous_titres": {"actifs": true, "corrections": {"mot mal entendu": "bon mot"}}
}
```
- `format` : 16:9, 9:16, 1:1, 4:5. `ips` (images par seconde) est choisi tout seul d'après les vidéos.
- `son` : `voix` (gardée), `ambiance` (son réel, très bas), `coupe`.
- `illustrations` : l'image change, **la voix continue**. `a` = secondes après le début du plan.
- `zoom` (1.1 à 1.15 au plus) adoucit une coupe entre deux morceaux d'une même prise. `centre` : `[0.5, 0.4]` = milieu, un peu haut.
- `cadre` : `entier` (fond flou) ou `remplir` ; choisi tout seul sinon.
- Une photo n'a pas de `debut` ; donne `fin` = sa durée (3 à 4 s). `"cadre": "carte"` : photo entière au milieu, coins arrondis, entourée de flou.
- Écran de question, à la place de la voix de la personne qui filme, juste avant la réponse : `{"question": "C'est quoi… ?", "fin": 2.4}`, sans `source`. `question_nl` ajoute la traduction dessous.
- `"voix_nettoyees": ["interview.mp4"]` (au niveau du montage) : enlève le souffle et remonte une voix faible.
- `"voix_montees": {"interview.mp4": [[3.2, 5.0, 8]]}` : remonte de 8 dB un passage où la personne est loin du micro.
- Sous-titres en deux langues : `"sous_titres": {"actifs": true, "bilingue": [["phrase dite", "traduction"], …]}`. La liste couvre **toutes** les paroles gardées, dans l'ordre, phrase par phrase ; `controler` dit ce qui est mal calé.
- Musique : seulement un fichier fourni par la personne (son nom suffit s'il est avec les rushes). Sinon, pas de musique ; dis-le.

### Règles de coupe
- **Voix** : commence 0,05 à 0,15 s avant le premier mot utile, finis 0,1 à 0,3 s après le dernier. Jamais dans un mot, ni au milieu d'une phrase.
- Un faux départ, un « euh » isolé ou un blanc de plus de 0,9 s dans une prise : coupe la prise en deux plans autour, si la phrase reste naturelle. Ne hache pas : garde les respirations, les rires, les silences qui portent une émotion.
- **Une idée = une fois.** Jamais « 1, 2, 3 », « on recommence », « c'est bon ? », ni la main qui va vers le bouton.
- **Accroche** dans les 3 premières secondes ; une vraie fin.
- Illustration : 1,5 à 4 s, montre ce qui est dit à ce moment-là ; reviens au visage pour ce qui compte ; pas plus de la moitié d'une prise couverte.
- Plan d'ambiance seul : 2 à 6 s, quand le sujet ou le lieu change. Coupe sur un geste ou un mouvement terminé.
- Deux plans qui se suivent doivent être nettement différents.
- Vlog : dis où l'on est à chaque nouveau lieu, garde le fil (une question ou un but), pas un catalogue de clips.
- Corrige dans `corrections` les noms propres et les mots mal entendus. Le son ne change pas.

## 5. Contrôler, monter l'aperçu, et le revoir
1. `controler` : corrige toutes les erreurs signalées.
2. `monter` : fabrique `DAVINCI/apercu.mp4`.
3. `verifier` : réécoute le film et photographie chaque coupe. Lis le résultat et **ouvre toutes** les images `controle_*.jpg`.
4. Cherche : mot coupé ou en trop, idée répétée, blanc, image noire, saut gênant, illustration sans rapport, sous-titre faux. Relis aussi la suite des phrases : l'histoire se comprend-elle sans avoir vu les rushes ?
5. Corrige et recommence, **3 tours au maximum**. Ce qui reste douteux, dis-le avec le moment exact (« à 0:34 »).

## 6. Livrer pour DaVinci Resolve
1. `davinci` : crée dans `DAVINCI` le fichier `montage-davinci-N.xml`, les sous-titres `sous-titres-N.srt` et les copies lisibles par la version gratuite.
2. Explique, dans cet ordre :
   - ouvrir DaVinci Resolve, créer un projet neuf et l'ouvrir, puis l'onglet **Edit** en bas ;
   - **File → Import → Timeline…**, choisir le fichier `.xml`, garder les options proposées, **OK** ;
   - **File → Import → Subtitle…**, choisir le `.srt` ; dans la Media Pool, clic droit dessus → **Insert Selected Subtitles to Timeline Using Timecode** ;
   - retoucher librement, puis onglet **Deliver** pour exporter, dans `NOM/3 - Vidéo finale`.
3. Donne aussi le chemin de `DAVINCI/apercu.mp4` : c'est le modèle à comparer.
4. Pistes : V1 fonds flous, V2 plans, au-dessus les illustrations ; A1 la voix ; la musique est déjà baissée sous la voix.

Si DaVinci affiche « Media Offline », un cadrage faux ou un décalage : demande une capture d'écran et la version de DaVinci, compare avec l'aperçu, puis corrige. Ne prétends pas que ça marche sans l'avoir vu.

## 7. Corrections ensuite
- Demande de changement : modifie `montage.json`, refais les étapes 5 et 6 (un nouveau numéro est créé, l'ancien reste).
- Si la personne a déjà retouché dans DaVinci, un nouveau fichier **ne contient pas ses retouches** : préviens-la avant. Pour repartir de sa version : clic droit sur la timeline → **Timelines → Export → AAF, XML…**, format FCP 7 XML, dans `TRAVAIL` ; lis ce fichier.
- Une remarque qui vaut pour toutes les vidéos va dans `mes-preferences.md` ; une remarque propre à celle-ci va dans `suivi.md`.
- Quand la personne dit que c'est bon : étape « terminé ».
