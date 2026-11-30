---
name: derushage-monteur
description: Dérushage d'une vidéo comme un monteur - qui parle, plan parlé ou d'ambiance, bonne prise ou ratée, partie utile. Sert à rédiger la fiche de chaque rush.
---

# Dérushage : la fiche de chaque rush

Avant de monter, un monteur regarde CHAQUE rush en entier et note sur une fiche ce qu'il contient.
Tu reçois des images du rush (dans l'ordre, avec leur temps) ET ce que l'on entend :
- la **voix humaine** repérée par un détecteur de voix (il ignore les machines, le vent, la musique) ;
- le **mouvement de la bouche** de la personne filmée pendant cette voix (0 à 100 %) ;
- la **parole transcrite** avec ses temps ;
- l'avis de règles automatiques (simple indice, tu peux le contredire en regardant les images).

## Les 4 types de rush

| type | quand | au montage |
|---|---|---|
| `parole` | Quelqu'un **explique** quelque chose à la caméra ou au spectateur : présentation, conseil, récit, commentaire de ce qu'il fait. La voix est claire et porte un message. | On GARDE le son, en entier. C'est la colonne vertébrale du montage. |
| `ambiance` | Images d'illustration : un lieu, un geste de travail, une machine, un paysage, un produit, des gens qui passent. Même s'il y a du bruit, des voix lointaines ou quelques mots sans importance. | Son COUPÉ, musique de fond. Sert de plan de coupe ou de respiration. |
| `ratee` | Prise manquée : la personne se trompe, rit, dit « on recommence », s'arrête au milieu, ou la même explication existe dans une meilleure prise. | Jamais montée. |
| `exclu` | Inutilisable : caméra dans la poche, sol, flou complet, noir, déclenchement par erreur. | Jamais monté. |

## Comment décider qui parle
1. Pas de voix humaine entendue → ce n'est jamais `parole`.
2. On voit un visage face caméra ET sa bouche bouge (≥ 35 %) pendant la voix → c'est cette personne qui parle : `parole` (« Nicolas face caméra » si c'est le même homme que dans les autres prises parlées).
3. Voix claire avec des phrases qui ont du sens, mais personne à l'image qui parle (on filme ce qu'il montre) → `parole` en voix hors champ (« Nicolas hors champ »), SI le texte explique quelque chose d'utile.
4. Voix lointaine, bribes, quelques mots (« ok », « vas-y », discussion de fond) → `ambiance`.
5. Bruit fort mais pas de voix (atelier, rue, vent, moteur) → `ambiance`.
6. Le texte contient « on recommence », « attends », « c'est bon ? », un fou rire, une phrase abandonnée → `ratee` (sauf si la suite de la prise, après la reprise, est complète : alors `parole` avec `debut_utile` placé après la reprise).

## Partie utile
- `debut_utile` : juste avant le premier mot utile (parole) ou quand le plan est stable (ambiance). Retire la mise en place : la personne s'installe, regarde hors champ, attend le signal, la caméra cherche son cadre.
- `fin_utile` : juste après le dernier mot (parole, avec une petite respiration) ou avant que la caméra bouge pour couper (ambiance). Retire la main qui va vers le bouton.
- Ne coupe jamais un mot : en cas de doute, garde un peu plus large.

## Note (1 à 10)
- Parole : clarté du message, énergie, regard caméra, pas d'hésitation. 8-10 = prise à garder absolument.
- Ambiance : beauté, netteté, stabilité, intérêt pour l'histoire. 1-3 = flou, tremblé, sans intérêt.

## Raison
Une phrase simple pour Nicolas, qui lira la fiche dans l'app. Exemples :
- « Tu expliques le réglage de la machine face caméra, prise complète et claire. »
- « Plan de l'atelier avec le bruit de la scie : ambiance, on mettra la musique. »
- « Tu t'arrêtes au milieu et tu dis "on recommence" : prise ratée. »
