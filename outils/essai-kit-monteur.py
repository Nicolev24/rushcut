"""Essai complet du kit monteur sur deux fausses vidéos menées en parallèle (Windows, Mac, Linux) : écoute,
montage, contrôle, fichier pour DaVinci, et rien qui passe d'une vidéo à l'autre.
Usage : uv run --with imageio-ffmpeg python essai-kit-monteur.py voix1.wav voix2.wav [DOSSIER DU KIT]"""
import json, re, shutil, subprocess, sys, tempfile, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
import imageio_ffmpeg

sys.stdout.reconfigure(encoding="utf-8")
FF = imageio_ffmpeg.get_ffmpeg_exe()
voix = [Path(x).resolve() for x in sys.argv[1:3]]
tout = Path(tempfile.mkdtemp())
base = tout / "Montages vidéo d'essai"
KIT, DAVINCI = "_Outils de Claude", "2 - Montage DaVinci"
kit_source = Path(sys.argv[3]).resolve() if len(sys.argv) > 3 else Path(__file__).parent / "kit-monteur"
shutil.copytree(kit_source, base / KIT, ignore=shutil.ignore_patterns("travail", "__pycache__"))
NOMS = ["Atelier d'été", "Tarte aux pommes"]


def ff(*a): subprocess.run([FF, "-v", "error", "-y", *map(str, a)], check=True)


def kit(*a, code=0):
    p = subprocess.run(["uv", "run", f"{KIT}/outils/monteur.py", *map(str, a)], cwd=base, capture_output=True)
    t = p.stdout.decode("utf-8", "replace"); print(f"--- {a}\n{t}", flush=True)
    assert p.returncode == code, p.stderr.decode("utf-8", "replace")[-3000:]
    return t


def empreinte(d): return {f.relative_to(d).as_posix(): (f.stat().st_size, f.stat().st_mtime_ns) for f in d.rglob("*") if f.is_file()}


# Les rushes sont hors du kit et portent les MÊMES noms dans les deux vidéos : le pire cas pour un mélange.
rushes = [tout / "rushes un", tout / "rushes deux"]
for r, v, image in zip(rushes, voix, ("testsrc2", "smptebars")):
    r.mkdir()
    ff("-f", "lavfi", "-i", f"{image}=s=1280x720:r=30000/1001", "-i", v, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", r / "prise parlée 1.mp4")
    ff("-f", "lavfi", "-i", f"{image}=s=1080x1920:r=30", "-t", 4, "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc",
       "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1", r / "IMG_0001.MOV")
    ff("-f", "lavfi", "-i", f"{image}=s=900x1200", "-frames:v", 1, r / "photo.jpg")
ff("-f", "lavfi", "-i", "sine=f=220:d=9", base / "musique.mp3")
avant = [empreinte(r) for r in rushes]

assert "Aucune vidéo" in kit("projets")
assert "--projet" in kit("preparer", code=1)
# La première vidéo est un sous-dossier créé à la main, rushes en vrac ; les rushes de la seconde sont ailleurs.
shutil.copytree(rushes[0], base / NOMS[0]); rushes[0] = base / NOMS[0]; avant[0] = empreinte(rushes[0])
assert f"{NOMS[0]} : nouveau dossier" in kit("projets")
assert "3 vidéo(s)" in kit("nouveau", NOMS[0].upper())
kit("nouveau", NOMS[1], "--videos", rushes[1])
assert "existe déjà" in kit("nouveau", NOMS[1].upper(), "--videos", rushes[0], code=1)
assert "inconnue" in kit("controler", "--projet", "Autre", code=1)
dossiers = [base / n for n in NOMS]
travail = lambda d: base / KIT / "travail" / d.name


def montage(d, k):
    clips = {c["nom"]: c for c in json.loads((travail(d) / "analyse.json").read_text(encoding="utf-8"))["clips"]}
    c = clips["prise parlée 1.mp4"]; mots = [m for p in c["phrases"] for m in p["mots"]]
    assert len(mots) >= 4, "la parole n'a pas été comprise"
    assert not any(re.match(r"['’-]", m["t"]) for m in mots), "un mot a été coupé en deux"
    assert clips["IMG_0001.MOV"]["info"]["hdr"], "HDR non reconnu"
    M = {"titre": f"Essai & co {k}", "plans": [
        {"question": f"Que fait-on, numéro {k} ?", "question_nl": "Wat doen we?", "fin": 1.5},
        {"source": "prise parlée 1.mp4", "debut": max(0, mots[0]["d"] - .1), "fin": min(c["info"]["duree"], mots[-1]["f"] + .2),
         "illustrations": [{"source": "IMG_0001.MOV", "debut": 0, "a": .5, "duree": 1}, {"source": "photo.jpg", "a": 2, "duree": 1, "cadre": "carte"}]},
        {"source": "IMG_0001.MOV", "debut": 1.5, "fin": 3.5}], "musique": {"fichier": "musique.mp3"}, "voix_nettoyees": ["prise parlée 1.mp4"]}
    if k == 2:  # sous-titres en deux langues : une ligne par phrase entendue
        M["sous_titres"] = {"actifs": True, "bilingue": [[" ".join(m["t"] for m in p["mots"]), f"Zin {i}"] for i, p in enumerate(c["phrases"], 1)]}
    j = travail(d) / "montage.json"
    if mots[2]["f"] - mots[2]["d"] > .14:
        j.write_text(json.dumps({**M, "sous_titres": {}, "plans": [{"source": "prise parlée 1.mp4", "debut": 0, "fin": (mots[2]["d"] + mots[2]["f"]) / 2}]}), encoding="utf-8")
        assert "coupe le mot" in kit("controler", "--projet", d.name, code=1)
    j.write_text(json.dumps(M, ensure_ascii=False), encoding="utf-8")
    return " ".join(m["t"] for m in mots)


def controler_davinci(d):
    x = ET.parse(d / f"{DAVINCI}/montage-davinci-1.xml").getroot()
    liens = [u.text for u in x.iter("pathurl")]; assert liens
    for u in liens:
        p = Path(urllib.request.url2pathname(urllib.parse.urlparse(u).path)); assert p.exists(), f"lien cassé : {u}"
        assert (d / DAVINCI).resolve() in p.resolve().parents, f"{d.name} utilise un fichier d'une autre vidéo : {p}"
        s = subprocess.run([FF, "-hide_banner", "-i", str(p)], capture_output=True).stderr.decode("utf-8", "replace")
        if p.suffix == ".mov": assert "h264" in s and "yuv420p" in s and "29.97 fps" in s, s
    n = int(x.find("sequence/duration").text)
    for piste in x.findall("sequence/media/video/track"):
        for q in piste.findall("clipitem"):
            a, b, i, o, dd = (int(q.find(k).text) for k in ("start", "end", "in", "out", "duration"))
            assert b - a == o - i and 0 <= i < o <= dd and b <= n, (a, b, i, o, dd, n)
    return (d / f"{DAVINCI}/sous-titres-1.srt").read_text(encoding="utf-8")


# Les étapes des deux vidéos sont entrelacées, comme deux conversations ouvertes en même temps.
for n in NOMS: kit("preparer", "--projet", n)
textes = [montage(d, k) for k, d in enumerate(dossiers, 1)]
assert textes[0] != textes[1]
for n in NOMS: kit("controler", "--projet", n)
kit("regarder", "prise parlée 1.mp4", 0, 2, "--projet", NOMS[0])
for etape in ("monter", "verifier", "davinci"):
    for n, d, autre in zip(NOMS, dossiers, dossiers[::-1]):
        fige = [empreinte(autre), empreinte(travail(autre))]; t = kit(etape, "--projet", n)
        assert fige == [empreinte(autre), empreinte(travail(autre))], f"« {etape} » sur {n} a touché à l'autre vidéo"
        if etape == "verifier": assert "Durée" in t and "❌" not in t
for n in NOMS: assert "déjà prêt" in kit("preparer", "--projet", n)  # l'aperçu n'est pas pris pour un rush
assert not [f for f in (base / NOMS[0]).iterdir() if f.name == "1 - Rushes"]
srt = [controler_davinci(d) for d in dossiers]
assert srt[0].strip() and "Zin 1" in srt[1] and "Zin" not in srt[0]
assert all(n in kit("projets") for n in NOMS)
assert avant[1] == empreinte(rushes[1]) and avant[0].items() <= empreinte(rushes[0]).items(), "un original a été modifié"
for d in dossiers: assert (d / DAVINCI / "apercu.mp4").exists() and "apercu" not in (travail(d) / "analyse.json").read_text(encoding="utf-8")
print("TOUT EST BON :", sys.platform, "deux vidéos montées séparément")
