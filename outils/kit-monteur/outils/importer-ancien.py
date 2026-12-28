# /// script
# requires-python = ">=3.10,<3.14"
# ///
"""COPIE un montage fait avec l'ancien kit (dossiers 2-travail et 3-resultat) dans « Montages vidéo ».
L'ancien dossier et les rushes sont seulement lus : rien n'y est déplacé, modifié ni supprimé.

  uv run "_Outils de Claude/outils/importer-ancien.py" ANCIEN_KIT "NOM"
"""
import json, shutil, sys, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
KIT = Path(__file__).resolve().parent.parent
RACINE = KIT.parent
ancien, nom = Path(sys.argv[1]).resolve(), sys.argv[2]
avant, travail = RACINE / nom, KIT / "travail" / nom
at, ar = ancien / "2-travail", ancien / "3-resultat"
assert (at / "source.json").exists() and ar.is_dir(), f"Pas d'ancien montage dans {ancien}"
assert not avant.exists() and not travail.exists(), f"« {nom} » existe déjà : rien n'a été fait."
rushes_anciens = Path(json.loads((at / "source.json").read_text(encoding="utf-8-sig"))["dossier"])
assert rushes_anciens.is_dir(), f"Rushes introuvables : {rushes_anciens}"
rushes, davinci, finale = avant / "1 - Rushes", avant / "2 - Montage DaVinci", avant / "3 - Vidéo finale"

shutil.copytree(rushes_anciens, rushes)  # copytree garde les dates : l'écoute déjà faite reste valable
shutil.copytree(at, travail, ignore=shutil.ignore_patterns("LISEZ-MOI.txt", "apercu.mp4", "morceaux", "*.py"))
finale.mkdir(); davinci.mkdir()
for f in sorted(ar.iterdir()):
    if f.name == "LISEZ-MOI.txt": continue
    if f.is_dir(): shutil.copytree(f, davinci / f.name)
    elif f.name.endswith(".montage.json"): shutil.copy2(f, travail / f.name)
    elif f.name.startswith("video-finale"): shutil.copy2(f, finale / f.name)
    else: shutil.copy2(f, davinci / f.name)
if (at / "apercu.mp4").exists(): shutil.copy2(at / "apercu.mp4", davinci / "apercu.mp4")

# les liens des fichiers DaVinci pointent vers les copies
adresse = lambda d: d.resolve().as_uri().replace("file:///", "file://localhost/")
for x in davinci.glob("*.xml"):
    x.write_text(x.read_text(encoding="utf-8").replace(adresse(ar) + "/", adresse(davinci) + "/"), encoding="utf-8")
    for u in ET.parse(x).getroot().iter("pathurl"):
        p = Path(urllib.request.url2pathname(urllib.parse.urlparse(u.text).path))
        assert p.exists() and davinci.resolve() in p.resolve().parents, f"{x.name} : lien cassé {u.text}"

ici = f"{KIT.name}/travail/{nom}/"
def ecrire(f, d): f.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
def lire(f): return json.loads(f.read_text(encoding="utf-8-sig"))
ecrire(travail / "source.json", {"dossier": str(rushes)})
a = lire(travail / "analyse.json")
for c in a["clips"]: c["planches"] = [ici + p.removeprefix("2-travail/") for p in c["planches"]]
ecrire(travail / "analyse.json", a)
for f in travail.glob("*montage.json"):
    m = lire(f)
    if m.get("musique"):
        q = m["musique"].get("fichier", "").replace("\\", "/")
        if q.startswith("2-travail/"): m["musique"]["fichier"] = q.removeprefix("2-travail/"); ecrire(f, m)
for f, d in (("dernier-apercu.json", davinci), ("dernier-final.json", finale)):
    if (travail / f).exists():
        m = lire(travail / f); m["fichier"] = (d / Path(m["fichier"]).name).relative_to(RACINE).as_posix(); m["montage"] = lire(travail / "montage.json"); ecrire(travail / f, m)
if (travail / "inventaire.md").exists():
    i = travail / "inventaire.md"; i.write_text(i.read_text(encoding="utf-8").replace("2-travail/", ici), encoding="utf-8")
(travail / "suivi.md").write_text(f"# {nom}\n\n- Étape : à regarder dans DaVinci\n- Vidéos d'origine : {rushes}\n\n## Journal\n- Copié depuis l'ancien kit ({ancien}). Un projet DaVinci déjà ouvert avant lit encore les anciens fichiers : ne pas les supprimer sans accord.\n", encoding="utf-8")

# contrôle : chaque fichier copié a la même taille que l'original
for f in rushes_anciens.rglob("*"):
    if f.is_file(): assert (rushes / f.relative_to(rushes_anciens)).stat().st_size == f.stat().st_size, f
for f in (ar / "medias-davinci").rglob("*"):
    if f.is_file(): assert (davinci / f.relative_to(ar)).stat().st_size == f.stat().st_size, f
print(f"COPIE RÉUSSIE : {nom}, {sum(1 for f in avant.rglob('*') if f.is_file())} fichiers, {len(list(davinci.glob('*.xml')))} montage(s) DaVinci aux liens vérifiés")
