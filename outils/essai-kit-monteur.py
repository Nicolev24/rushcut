"""Essai complet du kit monteur sur de fausses vidéos (Windows, Mac, Linux) : écoute, montage,
contrôle et fichier pour DaVinci. Usage : uv run --with imageio-ffmpeg python essai-kit-monteur.py voix.wav"""
import json, os, re, shutil, subprocess, sys, tempfile, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
import imageio_ffmpeg

sys.stdout.reconfigure(encoding="utf-8")
FF = imageio_ffmpeg.get_ffmpeg_exe()
voix = Path(sys.argv[1]).resolve()
base = Path(tempfile.mkdtemp()) / "Kit d'essai é"
shutil.copytree(Path(__file__).parent / "kit-monteur", base)
rushes = base / "1-videos"


def ff(*a): subprocess.run([FF, "-v", "error", "-y", *map(str, a)], check=True)


def kit(*a, code=0):
    p = subprocess.run(["uv", "run", "outils/monteur.py", *map(str, a)], cwd=base, capture_output=True)
    t = p.stdout.decode("utf-8", "replace"); print(f"--- {a}\n{t}", flush=True)
    assert p.returncode == code, p.stderr.decode("utf-8", "replace")[-3000:]
    return t


ff("-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30000/1001", "-i", voix, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", rushes / "prise parlée 1.mp4")
ff("-f", "lavfi", "-i", "testsrc2=s=1080x1920:r=30", "-t", 4, "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc",
   "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1", rushes / "IMG_0001.MOV")
ff("-f", "lavfi", "-i", "sine=f=220:d=9", base / "musique.mp3")
avant = {f.name: (f.stat().st_size, f.stat().st_mtime_ns) for f in rushes.iterdir()}
kit("preparer")
clips = {c["nom"]: c for c in json.loads((base / "2-travail/analyse.json").read_text(encoding="utf-8"))["clips"]}
c = clips["prise parlée 1.mp4"]; mots = [m for p in c["phrases"] for m in p["mots"]]
assert len(mots) >= 4, "la parole n'a pas été comprise"
assert not any(re.match(r"['’-]", m["t"]) for m in mots), "un mot a été coupé en deux"
assert clips["IMG_0001.MOV"]["info"]["hdr"], "HDR non reconnu"
fin = min(c["info"]["duree"], mots[-1]["f"] + .2)
M = {"titre": "Essai & co", "plans": [{"source": "prise parlée 1.mp4", "debut": max(0, mots[0]["d"] - .1), "fin": fin, "illustrations": [{"source": "IMG_0001.MOV", "debut": 0, "a": .5, "duree": 1}]},
                                     {"source": "IMG_0001.MOV", "debut": 1.5, "fin": 3.5}], "musique": {"fichier": "musique.mp3"}}
j = base / "2-travail/montage.json"
j.write_text(json.dumps({**M, "plans": [{"source": "prise parlée 1.mp4", "debut": 0, "fin": (mots[2]["d"] + mots[2]["f"]) / 2}]}), encoding="utf-8")
if mots[2]["f"] - mots[2]["d"] > .14: assert "coupe le mot" in kit("controler", code=1)
j.write_text(json.dumps(M, ensure_ascii=False), encoding="utf-8")
kit("controler"); kit("regarder", "prise parlée 1.mp4", 0, 2); kit("monter")
t = kit("verifier"); assert "Durée" in t and "❌" not in t
kit("davinci")
x = ET.parse(base / "3-resultat/montage-davinci-1.xml").getroot()
liens = [u.text for u in x.iter("pathurl")]; assert liens
for u in liens:
    p = Path(urllib.request.url2pathname(urllib.parse.urlparse(u).path)); assert p.exists(), f"lien cassé : {u}"
    s = subprocess.run([FF, "-hide_banner", "-i", str(p)], capture_output=True).stderr.decode("utf-8", "replace")
    if p.suffix == ".mov": assert "h264" in s and "yuv420p" in s and "29.97 fps" in s, s
n = int(x.find("sequence/duration").text)
for piste in x.findall("sequence/media/video/track"):
    for q in piste.findall("clipitem"):
        a, b, i, o, d = (int(q.find(k).text) for k in ("start", "end", "in", "out", "duration"))
        assert b - a == o - i and 0 <= i < o <= d and b <= n, (a, b, i, o, d, n)
assert (base / "3-resultat/sous-titres-1.srt").read_text(encoding="utf-8").strip()
assert avant == {f.name: (f.stat().st_size, f.stat().st_mtime_ns) for f in rushes.iterdir()}, "un original a été modifié"
print("TOUT EST BON :", sys.platform, liens[0])
