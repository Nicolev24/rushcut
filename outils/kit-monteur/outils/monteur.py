# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["faster-whisper>=1.1", "imageio-ffmpeg>=0.6", "numpy", "pillow"]
# ///
"""Outil de montage du kit : les vidéos d'origine sont seulement LUES, jamais modifiées.

  uv run "_Outils de Claude/outils/monteur.py" preparer [--videos DOSSIER]      écoute et met en images toutes les vidéos
  uv run "_Outils de Claude/outils/monteur.py" regarder VIDEO DEBUT FIN         regarde un passage de près (images + son)
  uv run "_Outils de Claude/outils/monteur.py" controler                        contrôle montage.json sans rien fabriquer
  uv run "_Outils de Claude/outils/monteur.py" monter [--final]                 fabrique l'aperçu (ou la version finale)
  uv run "_Outils de Claude/outils/monteur.py" verifier [--final]               contrôle la vidéo fabriquée, coupe par coupe
  uv run "_Outils de Claude/outils/monteur.py" davinci                          prépare le montage à ouvrir dans DaVinci Resolve

  uv run "_Outils de Claude/outils/monteur.py" nouveau "NOM" [--videos DOSSIER] crée le dossier d'une nouvelle vidéo
  uv run "_Outils de Claude/outils/monteur.py" projets                          liste les vidéos et leur étape
Toutes les autres commandes demandent --projet "NOM".
"""
import argparse, concurrent.futures as cf, difflib, hashlib, json, math, os, re, shutil, subprocess, sys, unicodedata
from xml.sax.saxutils import escape
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
for flux in (sys.stdout, sys.stderr):
    try: flux.reconfigure(encoding="utf-8", errors="replace")
    except Exception: pass

import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageDraw, ImageFont

# Un seul dossier « Montages vidéo » (RACINE) : un sous-dossier par vidéo, et le kit rangé à part.
KIT = Path(__file__).resolve().parent.parent
RACINE, SUIVIS = KIT.parent, KIT / "travail"  # travail/NOM : fiches, images et suivi, pour Claude
RUSHES, DAVINCI, FINALE = "1 - Rushes", "2 - Montage DaVinci", "3 - Vidéo finale"
PROJET = TRAVAIL = RESULTAT = None  # fixés par choisir()
POLICE = KIT / "outils" / "police" / "Inter-Bold.ttf"
FF = imageio_ffmpeg.get_ffmpeg_exe()
VIDEOS = {".mp4", ".mov", ".m4v", ".mkv", ".avi", ".mts", ".m2ts", ".webm"}
PHOTOS = {".jpg", ".jpeg", ".png", ".webp"}
TAUX = 48000
FORMATS = {"16:9": (16, 9), "9:16": (9, 16), "1:1": (1, 1), "4:5": (4, 5)}
CADENCES = {23.976: "24000/1001", 24: "24", 25: "25", 29.97: "30000/1001", 30: "30", 50: "50", 59.94: "60000/1001", 60: "60"}
MODELE = os.environ.get("MODELE_WHISPER", "large-v3-turbo")


class Souci(Exception):
    """Problème expliqué simplement, sans page d'erreur technique."""


def ff(*args, entree=None, binaire=False, cwd=None):
    p = subprocess.run([FF, "-hide_banner", "-nostdin", "-y", *map(str, args)], capture_output=True, cwd=cwd)
    if p.returncode:
        raise Souci("FFmpeg n'a pas pu traiter un fichier :\n" + p.stderr.decode("utf-8", "replace")[-1500:])
    return p.stdout if binaire else p.stderr.decode("utf-8", "replace")


def ecrire(chemin: Path, contenu):
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(contenu if isinstance(contenu, str) else json.dumps(contenu, ensure_ascii=False, indent=1), encoding="utf-8")


def lire(chemin: Path):
    return json.loads(chemin.read_text(encoding="utf-8-sig"))


def tc(t: float) -> str:
    return f"{int(t // 60):02d}:{t % 60:05.2f}"


def police(taille):
    return ImageFont.truetype(str(POLICE), taille)


# ------------------------------------------------------------------ connaître les fichiers

def sonder(f: Path) -> dict:
    p = subprocess.run([FF, "-hide_banner", "-nostdin", "-i", str(f)], capture_output=True)
    s = p.stderr.decode("utf-8", "replace")
    if f.suffix.lower() in PHOTOS:
        with Image.open(f) as im:
            l, h = im.size
            if im.getexif().get(274) in (5, 6, 7, 8): l, h = h, l
        return {"type": "photo", "largeur": l, "hauteur": h, "duree": 0, "son": False, "hdr": "", "ips": 0, "date": ""}
    v = next((x for x in s.splitlines() if "Video:" in x and "attached pic" not in x), "")
    d = re.search(r"Duration: (\d+):(\d+):([\d.]+)", s)
    t = re.search(r"\b(\d{2,5})x(\d{2,5})\b", v)
    if not d or not t:
        raise Souci(f"Vidéo illisible : {f.name}")
    l, h = int(t[1]), int(t[2])
    r = re.search(r"rotation of (-?[\d.]+) degrees", s)
    if r and round(abs(float(r[1]))) % 180 == 90: l, h = h, l
    ips = re.search(r"([\d.]+) fps", v)
    hdr = "arib-std-b67" if "arib-std-b67" in v else "smpte2084" if "smpte2084" in v else ""
    date = re.search(r"creation_time\s*:\s*(\S+)", s)
    return {"type": "video", "largeur": l, "hauteur": h, "duree": int(d[1]) * 3600 + int(d[2]) * 60 + float(d[3]),
            "son": "Audio:" in s, "hdr": hdr, "ips": float(ips[1]) if ips else 30, "date": date[1][:19] if date else ""}


def sdr(i: dict) -> str:
    """Vidéos HDR (iPhone) : vraies couleurs, pas délavées."""
    if not i.get("hdr"): return ""
    return (f"zscale=tin={i['hdr']}:pin=bt2020:min=bt2020nc:t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
            "tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=limited,format=yuv420p,")


# ------------------------------------------------------------------ écouter

FAUSSES = ("sous-titrage", "sous-titres réalisés", "merci d'avoir regardé", "abonnez-vous", "thanks for watching", "amara.org", "ondertiteling")
_modele = None


def modele():
    global _modele
    if _modele is None:
        from faster_whisper import WhisperModel
        print(f"Chargement de l'écoute ({MODELE}) ; la toute première fois, il se télécharge (environ 1,6 Go)…", flush=True)
        _modele = WhisperModel(MODELE, device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4)
    return _modele


def ecouter(f: Path, langue: str | None) -> list:
    son = np.frombuffer(ff("-i", f, "-vn", "-ac", 1, "-ar", 16000, "-f", "s16le", "-", binaire=True), np.int16).astype(np.float32) / 32768
    if len(son) < 1600: return []
    phrases = []
    for seuil in (0.35, 0.12):  # voix faible : second essai plus tolérant
        segs, _ = modele().transcribe(son, language=langue, word_timestamps=True, vad_filter=True, beam_size=3,
                                      vad_parameters={"min_silence_duration_ms": 500, "threshold": seuil}, condition_on_previous_text=False)
        for s in segs:
            t = s.text.strip()
            if not any(c.isalnum() for c in t) or (s.no_speech_prob > .6 and s.avg_logprob < -.8) or any(x in t.lower() for x in FAUSSES):
                continue
            mots = []
            for m in s.words or []:
                if not m.word.strip(): continue
                if mots and not m.word.startswith(" "):  # « l » + « 'appareil » = un seul mot
                    mots[-1]["t"] += m.word.strip(); mots[-1]["f"] = round(m.end, 2)
                else: mots.append({"d": round(m.start, 2), "f": round(m.end, 2), "t": m.word.strip()})
            phrases.append({"debut": round(s.start, 2), "fin": round(s.end, 2), "texte": t, "mots": mots})
        if phrases: break
    return phrases


def mots_de(clip) -> list:
    return [m for p in clip["phrases"] for m in p["mots"]]


# ------------------------------------------------------------------ regarder

def image_a(f: Path, i: dict, t: float, haut: int) -> Image.Image:
    if i["type"] == "photo":
        from PIL import ImageOps
        im = ImageOps.exif_transpose(Image.open(f)).convert("RGB")
        return im.resize((max(1, round(im.width * haut / im.height)), haut))
    l = max(2, round(i["largeur"] * haut / i["hauteur"]))
    for essai in (t, max(0, t - .3), max(0, t - 1)):  # la toute dernière image manque parfois
        d = ff("-ss", f"{essai:.3f}", "-i", f, "-frames:v", 1, "-an", "-vf", f"{sdr(i)}scale={l}:{haut}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-", binaire=True)
        if len(d) == l * haut * 3: return Image.frombytes("RGB", (l, haut), d)
    return Image.new("RGB", (l, haut), "#400")


def planche(cases: list, sortie: Path, colonnes: int, entete=""):
    """cases = [(image, étiquette, texte)]"""
    l, h = max(c[0].width for c in cases), cases[0][0].height
    haut, p1, p2 = (34 if entete else 0), police(17), police(13)
    H = h + 58
    fond = Image.new("RGB", (colonnes * (l + 6), haut + math.ceil(len(cases) / colonnes) * H), "#111")
    d = ImageDraw.Draw(fond)
    if entete: d.text((6, 6), entete, font=police(18), fill="#fff")
    for n, (im, titre, texte) in enumerate(cases):
        x, y = (n % colonnes) * (l + 6), haut + (n // colonnes) * H
        fond.paste(im, (x, y))
        d.text((x + 3, y + h + 2), titre, font=p1, fill="#ffd60a")
        ligne, lignes = "", []
        for mot in texte.split():
            if d.textlength(ligne + " " + mot, font=p2) > l - 6: lignes.append(ligne); ligne = mot
            else: ligne = (ligne + " " + mot).strip()
        for k, x2 in enumerate((lignes + [ligne])[:2]): d.text((x + 3, y + h + 23 + 16 * k), x2, font=p2, fill="#ddd")
    sortie.parent.mkdir(parents=True, exist_ok=True)
    fond.save(sortie, quality=82)


def dits(mots, a, b):
    return " ".join(m["t"] for m in mots if a <= (m["d"] + m["f"]) / 2 < b)


def planches_de(f: Path, i: dict, mots: list, base: str) -> list:
    dur = i["duree"]
    if i["type"] == "photo": temps, pas = [0], 1
    else:
        pas = 1 if dur <= 75 else 2 if dur <= 400 else 4 if dur <= 1800 else 6
        temps = [min(x * pas + min(pas, dur) / 2, dur - .05) for x in range(max(1, math.ceil(dur / pas - .25)))]
    portrait = i["hauteur"] > i["largeur"]
    haut, col, lig = (400, 6, 3) if portrait else (214, 4, 5)
    with cf.ThreadPoolExecutor(min(4, os.cpu_count() or 2)) as ex:
        ims = list(ex.map(lambda t: image_a(f, i, t, haut), temps))
    cases = [(im, tc(t), dits(mots, t - pas / 2, t + pas / 2)) for im, t in zip(ims, temps)]
    n, noms = col * lig, []
    for k in range(0, len(cases), n):
        s = TRAVAIL / "planches" / f"{base}_{k // n + 1:02d}.jpg"
        planche(cases[k:k + n], s, col, f"{f.name}   {tc(temps[k])} - {tc(temps[min(k + n, len(temps)) - 1])}   une image toutes les {pas} s")
        noms.append(s.relative_to(RACINE).as_posix())
    return noms


# ------------------------------------------------------------------ une vidéo = un dossier

def ici(f): return f.relative_to(RACINE).as_posix()


def choisir(nom):
    """Travaille dans le dossier de CETTE vidéo : deux montages ne se mélangent jamais."""
    global PROJET, TRAVAIL, RESULTAT
    noms = [d.name for d in liste()]
    if not nom: raise Souci("Précise la vidéo avec --projet NOM. Vidéos : " + (", ".join(noms) or "aucune, commence par « nouveau NOM »"))
    if nom not in noms: raise Souci(f"Vidéo « {nom} » inconnue. Vidéos : " + (", ".join(noms) or "aucune") + (". Dossiers pas encore commencés : " + ", ".join(a_commencer()) if a_commencer() else ""))
    PROJET, TRAVAIL = RACINE / nom, SUIVIS / nom
    RESULTAT = PROJET / DAVINCI


def liste(): return sorted((d for d in SUIVIS.glob("*") if (d / "suivi.md").exists()), key=lambda d: d.name) if SUIVIS.exists() else []


def filmes(dossier):
    """Les vidéos et photos d'un dossier, sous-dossiers compris, sans ce que le kit ou DaVinci y ont fabriqué."""
    return sorted(f for f in dossier.rglob("*") if f.is_file() and f.suffix.lower() in VIDEOS | PHOTOS and not f.name.startswith(".")
                  and f.relative_to(dossier).parts[0] not in (DAVINCI, FINALE))


def a_commencer():
    """Les sous-dossiers créés à la main dans « Montages vidéo », pas encore montés."""
    connus = {d.name.lower() for d in liste()} | {KIT.name.lower()}
    return sorted(d.name for d in RACINE.iterdir() if d.is_dir() and d.name[0] not in "._" and d.name.lower() not in connus)


def chercher(nom):
    """Un fichier donné par son nom : à côté des rushes, dans le dossier de la vidéo, le travail ou le dossier principal."""
    q = Path(nom)
    if q.is_absolute(): return q
    return next((d / q for d in (PROJET / RUSHES, PROJET, TRAVAIL, RACINE) if (d / q).is_file()), PROJET / RUSHES / q)


def nouveau(a):
    deja = next((x for x in a_commencer() if x.lower() == a.nom.strip().lower()), None)  # créé par la personne : on le prend tel quel
    nom = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', " ", a.nom); nom = deja or re.sub(r"\s+", " ", nom).strip(" .")[:50].strip(" .")
    if not nom or nom[0] in "-_." or nom.lower() == KIT.name.lower() or re.fullmatch(r"(?i)con|prn|aux|nul|com\d|lpt\d", nom): raise Souci("Choisis un autre nom pour cette vidéo.")
    if nom.lower() in [x.name.lower() for x in liste()]: raise Souci(f"Une vidéo « {nom} » existe déjà : choisis un autre nom.")
    d = RACINE / nom
    rushes = Path(a.videos).expanduser().resolve() if a.videos else d
    if a.videos and not rushes.is_dir(): raise Souci(f"Dossier introuvable : {rushes}")
    n = len(filmes(rushes)) if rushes.is_dir() else 0
    for x in (DAVINCI, FINALE) if n else (RUSHES, DAVINCI, FINALE): (d / x).mkdir(parents=True, exist_ok=True)
    ecrire(SUIVIS / nom / "source.json", {"dossier": str(rushes)})
    ecrire(SUIVIS / nom / "suivi.md", f"# {nom}\n\n- Étape : à préparer\n- Vidéos d'origine : {rushes}\n- But, public, durée, format : à demander\n\n## Journal\n")
    print(f"Vidéo prête à monter : {nom}\n" + (f"{n} vidéo(s) et photo(s) trouvée(s) dans : {rushes}" if n else f"Aucune vidéo pour l'instant. À mettre dans : {d / RUSHES}"))
    print(f"Suivi : {ici(SUIVIS / nom)}/suivi.md\nÀ ajouter à chaque commande : --projet \"{nom}\"")


def projets(a):
    for d in liste():
        t = (d / "suivi.md").read_text(encoding="utf-8"); e = re.search(r"^- Étape : (.+)$", t, re.M)
        n = len(list((RACINE / d.name / DAVINCI).glob("montage-davinci-*.xml")))
        print(f"- {d.name} : {e[1].strip() if e else '?'}" + (f" ({n} montage{'s' if n > 1 else ''} pour DaVinci)" if n else ""))
    for x in a_commencer(): print(f"- {x} : nouveau dossier, pas encore commencé ({len(filmes(RACINE / x))} vidéos et photos) → nouveau \"{x}\"")
    if not liste() and not a_commencer(): print("Aucune vidéo pour l'instant.")


# ------------------------------------------------------------------ préparer

def preparer(a):
    memo = TRAVAIL / "source.json"
    if a.videos: dossier = Path(a.videos).expanduser().resolve()
    elif memo.exists(): dossier = Path(lire(memo)["dossier"])
    else: dossier = PROJET
    if not dossier.is_dir(): raise Souci(f"Dossier introuvable : {dossier}")
    fichiers = filmes(dossier)
    if not fichiers: raise Souci(f"Aucune vidéo dans {dossier}")
    ecrire(memo, {"dossier": str(dossier)})
    ancien = {c["nom"]: c for c in (lire(TRAVAIL / "analyse.json")["clips"] if (TRAVAIL / "analyse.json").exists() else [])}
    clips = []
    for n, f in enumerate(fichiers, 1):
        nom, st = f.relative_to(dossier).as_posix(), f.stat()
        cle = [st.st_size, int(st.st_mtime), MODELE, a.langue, 2]
        if ancien.get(nom, {}).get("cle") == cle and all((RACINE / p).exists() for p in ancien[nom]["planches"]):
            clips.append(ancien[nom]); print(f"[{n}/{len(fichiers)}] {nom} : déjà prêt", flush=True); continue
        try:
            i = sonder(f)
            print(f"[{n}/{len(fichiers)}] {nom} ({tc(i['duree'])}) : écoute et images…", flush=True)
            phrases = ecouter(f, None if a.langue == "auto" else a.langue) if i["son"] else []
            c = {"nom": nom, "cle": cle, "info": i, "phrases": phrases}
            c["planches"] = planches_de(f, i, mots_de(c), f"{n:03d}_{re.sub(r'[^A-Za-z0-9]+', '-', Path(nom).stem)[:40]}")
            clips.append(c)
        except Souci as e:
            print(f"   ⚠ laissé de côté : {e}", flush=True); continue
        ecrire(TRAVAIL / "analyse.json", {"clips": clips + [c for x, c in ancien.items() if x not in {k["nom"] for k in clips}]})
    ecrire(TRAVAIL / "analyse.json", {"clips": clips})
    L = ["# Tout ce qui a été filmé", "", f"{len(clips)} fichiers, {tc(sum(c['info']['duree'] for c in clips))} au total.", ""]
    for c in sorted(clips, key=lambda c: (c["info"]["date"] or "9", c["nom"])):
        i = c["info"]
        L += [f"## {c['nom']}", f"{i['type']} · {tc(i['duree'])} · {i['largeur']}x{i['hauteur']} · {i['ips']:g} i/s" + (" · HDR" if i["hdr"] else "") + (f" · filmé {i['date']}" if i["date"] else "") + ("" if i["son"] else " · SANS SON"),
              "Planches : " + ", ".join(c["planches"])]
        avant = 0
        for p in c["phrases"]:
            if p["debut"] - avant >= .7: L.append(f"- _(sans parole {avant:.2f} → {p['debut']:.2f})_")
            L.append(f"- [{p['debut']:.2f} → {p['fin']:.2f}] {p['texte']}"); avant = p["fin"]
        if not c["phrases"]: L.append("- _(aucune parole comprise)_")
        L.append("")
    ecrire(TRAVAIL / "inventaire.md", "\n".join(L))
    print(f"\nPrêt : {ici(TRAVAIL)}/inventaire.md et {sum(len(c['planches']) for c in clips)} planche(s) à regarder.")


def contexte():
    if not (TRAVAIL / "analyse.json").exists(): raise Souci("Lance d'abord « preparer ».")
    return Path(lire(TRAVAIL / "source.json")["dossier"]), {c["nom"]: c for c in lire(TRAVAIL / "analyse.json")["clips"]}


def regarder(a):
    dossier, clips = contexte()
    if a.video in clips: f, i, mots = dossier / a.video, clips[a.video]["info"], mots_de(clips[a.video])
    else:
        f = chercher(a.video)
        if not f.exists(): raise Souci(f"Vidéo inconnue : {a.video}. Noms possibles : {', '.join(clips)}")
        i, mots = sonder(f), []
    d, fin = max(0, a.debut), min(a.fin, i["duree"])
    if fin <= d: raise Souci("La fin doit venir après le début.")
    n = a.images
    temps = [d + (fin - d) * (k + .5) / n for k in range(n)]
    portrait = i["hauteur"] > i["largeur"]
    haut, col = (400, 6) if portrait else (214, 4)
    with cf.ThreadPoolExecutor(4) as ex: ims = list(ex.map(lambda t: image_a(f, i, t, haut), temps))
    e = (fin - d) / n / 2
    s = TRAVAIL / "zooms" / f"{re.sub(r'[^A-Za-z0-9]+', '-', Path(a.video).stem)[:40]}_{d:.2f}-{fin:.2f}.jpg"
    planche([(im, tc(t), dits(mots, t - e, t + e)) for im, t in zip(ims, temps)], s, col, f"{a.video}   {tc(d)} - {tc(fin)}")
    if i["son"]:  # le son dessiné sous les images : on voit les pauses
        im = Image.open(s).convert("RGB")
        son = np.abs(np.frombuffer(ff("-ss", d, "-t", fin - d, "-i", f, "-vn", "-ac", 1, "-ar", 8000, "-f", "s16le", "-", binaire=True), np.int16).astype(float))
        if len(son) > im.width:
            bande = Image.new("RGB", (im.width, 120), "#1c1c1e"); dr = ImageDraw.Draw(bande)
            v = np.array([x.max() for x in np.array_split(son, im.width)]); v = v / max(300, v.max()) * 36
            for x, y in enumerate(v): dr.line((x, 45 - y, x, 45 + y), fill="#0a84ff")
            for m in mots:
                if d <= m["d"] < fin:
                    x = (m["d"] - d) / (fin - d) * im.width
                    dr.line((x, 0, x, 88), fill="#555"); dr.text((x + 2, 90 + 14 * (mots.index(m) % 2)), m["t"], font=police(12), fill="#fff")
            tout = Image.new("RGB", (im.width, im.height + 120)); tout.paste(im, (0, 0)); tout.paste(bande, (0, im.height)); tout.save(s, quality=84)
    print("À regarder :", s.relative_to(RACINE).as_posix())
    for m in mots:
        if d <= m["d"] < fin: print(f"  {m['d']:.2f}-{m['f']:.2f} {m['t']}")


# ------------------------------------------------------------------ le montage

CLES = {"montage": {"titre", "format", "ips", "hauteur", "plans", "musique", "sous_titres", "voix_nettoyees", "voix_montees"},
        "plan": {"question", "question_nl", "source", "debut", "fin", "son", "zoom", "centre", "cadre", "pourquoi", "illustrations"},
        "illustration": {"source", "debut", "a", "duree", "zoom", "centre", "cadre", "pourquoi"}}


def charger():
    dossier, clips = contexte()
    f = TRAVAIL / "montage.json"
    if not f.exists(): raise Souci(f"{ici(TRAVAIL)}/montage.json n'existe pas encore.")
    try: m = lire(f)
    except json.JSONDecodeError as e: raise Souci(f"montage.json est mal écrit : ligne {e.lineno}, {e.msg}")
    err, avis = [], []
    err += [f"clé inconnue dans le montage : {k}" for k in set(m) - CLES["montage"]]
    m.setdefault("format", "16:9"); m.setdefault("hauteur", 1080)
    if "ips" not in m:  # la cadence la plus présente dans les vidéos utilisées
        u = [clips[p["source"]]["info"]["ips"] for p in m.get("plans") or [] if p.get("source") in clips and clips[p["source"]]["info"]["ips"]]
        proches = [min(CADENCES, key=lambda c: abs(c - x)) for x in u]
        m["ips"] = max(proches, key=proches.count) if proches else 30
    m["sous_titres"] = {"actifs": True, "corrections": {}, **(m.get("sous_titres") or {})}
    if m["format"] not in FORMATS: err.append(f"format inconnu : {m['format']} (choix : {', '.join(FORMATS)})")
    if m["ips"] not in CADENCES: err.append("ips doit être " + ", ".join(map(str, CADENCES))); m["ips"] = 30
    m["cadence"] = CADENCES[m["ips"]]
    haut, _, bas = m["cadence"].partition("/"); m["ips"] = int(haut) / int(bas or 1)
    if not m.get("plans"): err.append("aucun plan")
    for n, p in enumerate(m.get("plans") or []):  # écran de question : fond flou tiré de la réponse qui suit
        if not p.get("question"): continue
        suite = next((x for x in m["plans"][n + 1:] if x.get("source") in clips), None)
        p.setdefault("fin", 2.4)
        s = ecran_question(p["question"], p["fin"], m, dossier, clips, suite, p.get("question_nl"))
        p.update(source=str(s), debut=0, son="coupe", cadre="remplir")
        clips[str(s)] = {"nom": str(s), "cle": [s.stat().st_size, 0], "info": sonder(s), "phrases": [], "planches": []}
    pris = {}
    for n, p in enumerate(m.get("plans") or [], 1):
        ou = f"plan {n}"
        err += [f"{ou} : clé inconnue « {k} »" for k in set(p) - CLES["plan"]]
        c = clips.get(p.get("source"))
        if not c: err.append(f"{ou} : vidéo inconnue « {p.get('source')} »"); continue
        photo = c["info"]["type"] == "photo"
        p.setdefault("debut", 0); p.setdefault("illustrations", [])
        p.setdefault("son", "voix" if c["phrases"] else "coupe")
        if p["son"] not in ("voix", "ambiance", "coupe"): err.append(f"{ou} : son doit être voix, ambiance ou coupe")
        if "fin" not in p: err.append(f"{ou} : il manque « fin »"); continue
        d, f_ = p["debut"], p["fin"]
        if not 0 <= d < f_ or (not photo and f_ > c["info"]["duree"] + .05): err.append(f"{ou} : temps {d} → {f_} hors de la vidéo ({c['info']['duree']:.2f} s)"); continue
        p["images"] = max(1, round((f_ - d) * m["ips"]))
        if p["son"] == "voix":
            for mot in mots_de(c):
                for t, quoi in ((d, "début"), (f_, "fin")):
                    if mot["d"] + .06 < t < mot["f"] - .06: err.append(f"{ou} : le {quoi} ({t}) coupe le mot « {mot['t']} » ({mot['d']} → {mot['f']})")
            dedans = [x for x in mots_de(c) if x["d"] >= d - .06 and x["f"] <= f_ + .06]
            for x, y in zip(dedans, dedans[1:]):
                if y["d"] - x["f"] > .9: avis.append(f"{ou} : {y['d'] - x['f']:.1f} s de blanc entre « {x['t']} » et « {y['t']} » ({x['f']} → {y['d']})")
            if dedans and dedans[0]["d"] - d > .6: avis.append(f"{ou} : {dedans[0]['d'] - d:.1f} s avant le premier mot")
            if dedans and f_ - dedans[-1]["f"] > .9: avis.append(f"{ou} : {f_ - dedans[-1]['f']:.1f} s après le dernier mot")
        if not photo:
            for a_, b_, qui in pris.get(p["source"], []):
                if min(b_, f_) - max(a_, d) > .15: err.append(f"{ou} : ce moment est déjà utilisé ({qui})")
            pris.setdefault(p["source"], []).append((d, f_, ou))
        libre = 0
        for k, x in enumerate(sorted(p["illustrations"], key=lambda x: x.get("a", 0)), 1):
            o2 = f"{ou}, illustration {k}"
            err += [f"{o2} : clé inconnue « {z} »" for z in set(x) - CLES["illustration"]]
            c2 = clips.get(x.get("source"))
            if not c2: err.append(f"{o2} : source inconnue « {x.get('source')} »"); continue
            x.setdefault("debut", 0)
            if "a" not in x or "duree" not in x: err.append(f"{o2} : il faut « a » et « duree »"); continue
            if x["a"] < libre - .01 or x["duree"] <= 0 or x["a"] + x["duree"] > f_ - d + .05: err.append(f"{o2} : dépasse du plan ou en chevauche une autre")
            if c2["info"]["type"] == "video" and x["debut"] + x["duree"] > c2["info"]["duree"] + .05: err.append(f"{o2} : la vidéo est trop courte")
            if x["duree"] < 1: avis.append(f"{o2} : très courte ({x['duree']} s)")
            libre = x["a"] + x["duree"]
            if c2["info"]["type"] == "video":
                for a_, b_, qui in pris.get(x["source"], []):
                    if min(b_, x["debut"] + x["duree"]) - max(a_, x["debut"]) > .15: err.append(f"{o2} : ces images sont déjà utilisées ({qui})")
                pris.setdefault(x["source"], []).append((x["debut"], x["debut"] + x["duree"], o2))
        p["illustrations"].sort(key=lambda x: x.get("a", 0))
    err += [f"voix_nettoyees : vidéo inconnue « {x} »" for x in m.get("voix_nettoyees", []) if x not in clips]
    err += [f"voix_montees : vidéo inconnue « {x} »" for x in m.get("voix_montees", {}) if x not in clips]
    mus = m.get("musique")
    if mus:
        q = chercher(mus.get("fichier", ""))
        if not q.is_file(): err.append(f"musique introuvable : {mus.get('fichier')}")
        mus["chemin"] = str(q)
    if err: raise Souci("Le montage a des erreurs à corriger :\n- " + "\n- ".join(err))
    return m, dossier, clips, avis


def controler(a):
    m, _, clips, avis = charger()
    if m["sous_titres"]["actifs"]: sous_titres_du_film(m, clips, *tailles(m, True))
    print(f"Montage correct : {len(m['plans'])} plans, {tc(sum(p['images'] for p in m['plans']) / m['ips'])}.")
    for x in avis: print("à regarder —", x)


def tailles(m, final):
    x, y = FORMATS[m["format"]]
    petit = m["hauteur"] if final else 540
    k = petit / min(x, y)
    return round(x * k / 2) * 2, round(y * k / 2) * 2


def cadre_de(i, reglages, L, H):
    ratio, cible = i["largeur"] / i["hauteur"], L / H
    return reglages.get("cadre") or ("entier" if max(ratio / cible, cible / ratio) > 1.45 else "remplir")


def carte(f, L, H) -> Path:
    """Photo entière au milieu, coins arrondis, entourée d'elle-même très floue (cadre « carte »)."""
    from PIL import ImageOps, ImageFilter
    s = TRAVAIL / "cartes" / f"{f.stem[:40]}_{hashlib.sha1(f'{f}{f.stat().st_mtime}{L}x{H}'.encode()).hexdigest()[:8]}.png"
    if s.exists(): return s
    im = ImageOps.exif_transpose(Image.open(f)).convert("RGB")
    fond = ImageOps.fit(im, (L, H), Image.LANCZOS).filter(ImageFilter.GaussianBlur(H / 28)).point(lambda v: int(v * .55))
    k = min(L * .88 / im.width, H * .88 / im.height)
    p = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    masque = Image.new("L", (p.width * 4, p.height * 4), 0)
    ImageDraw.Draw(masque).rounded_rectangle((0, 0, p.width * 4 - 1, p.height * 4 - 1), radius=round(H * .028) * 4, fill=255)
    fond.paste(p, ((L - p.width) // 2, (H - p.height) // 2), masque.resize(p.size, Image.LANCZOS))
    s.parent.mkdir(parents=True, exist_ok=True)
    tmp = s.with_suffix(f".{os.getpid()}-{id(im)}.png"); fond.save(tmp); tmp.replace(s)
    return s


def ecran_question(texte, duree, m, dossier, clips, suite, traduction=None) -> Path:
    """La question écrite, au centre, sur l'image floue et sombre de la réponse. Le texte arrive en douceur."""
    from PIL import ImageOps, ImageFilter
    L, H = tailles(m, True); ips = m["ips"]
    marque = hashlib.sha1(json.dumps([texte, duree, L, H, ips, suite and [suite["source"], suite.get("debut", 0)], traduction, 2]).encode()).hexdigest()[:8]
    nom = re.sub(r"[^a-z0-9]+", "-", unicodedata.normalize("NFKD", texte.lower()).encode("ascii", "ignore").decode()).strip("-")[:28]
    s = TRAVAIL / "cartes" / f"question_{nom}_{marque}.mp4"
    if s.exists(): return s
    fond = image_a(dossier / suite["source"], clips[suite["source"]]["info"], suite.get("debut", 0), H) if suite else Image.new("RGB", (L, H), "#1a1026")
    fond = ImageOps.fit(fond, (L, H), Image.LANCZOS).filter(ImageFilter.GaussianBlur(H / 26)).point(lambda v: int(v * .42))
    fond = Image.blend(fond, Image.new("RGB", (L, H), "#1c0f33"), .35)
    d = ImageDraw.Draw(fond)
    calque = Image.new("RGBA", (L, H), (255, 255, 255, 0)); dc = ImageDraw.Draw(calque)
    def couper(t, po):  # une ligne, ou deux lignes équilibrées
        mots = re.sub(r" ([?!:;])", "\u00a0\\1", t).split(" ")
        large = lambda l: max(d.textlength(x, font=po) for x in l)
        if len(mots) == 1 or large([" ".join(mots)]) < L * .7: return [" ".join(mots)]
        return min(([" ".join(mots[:k]), " ".join(mots[k:])] for k in range(1, len(mots))), key=large)
    def ecrire_lignes(lignes, po, pas, y, couleur):
        for k, x in enumerate(lignes): dc.text((L / 2, y + pas * k + pas / 2), x, font=po, fill=couleur, anchor="mm")
    po, pas = police(round(H * .083)), round(H * .108)
    lignes = couper(texte, po)
    if traduction:  # une langue de chaque côté de la ligne violette, au centre exact de l'écran
        yb, ecart = H // 2, round(H * .035)
        ecrire_lignes(lignes, po, pas, yb - ecart - pas * len(lignes), "#ffffff")
        p2 = police(round(H * .066))
        ecrire_lignes(couper(traduction, p2), p2, round(H * .086), yb + ecart, "#d9c6ff")
    else:
        y0 = (H - pas * len(lignes)) // 2 + round(H * .02); yb = y0 - round(H * .05)
        ecrire_lignes(lignes, po, pas, y0, "#ffffff")
    alpha = calque.getchannel("A"); doux = lambda t: 1 - (1 - min(1, max(0, t))) ** 3
    s.parent.mkdir(parents=True, exist_ok=True); tmp = s.with_suffix(f".{os.getpid()}.mp4")
    p = subprocess.Popen([FF, "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{L}x{H}", "-r", m["cadence"], "-i", "-",
                          "-vf", "scale=out_color_matrix=bt709,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12",
                          "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", str(tmp)], stdin=subprocess.PIPE)
    fixe = None
    for n in range(math.ceil((duree + .5) * ips)):
        t = n / ips
        if fixe is None:
            im = fond.copy(); a, b = doux(t / .45), doux((t - .1) / .5)
            w = round(L * .055 * a); e = round(H * .0045)
            if w > 1: ImageDraw.Draw(im).rounded_rectangle((L // 2 - w, yb - e, L // 2 + w, yb + e), radius=e, fill="#a56bff")
            im.paste(calque.convert("RGB"), (0, round(H * .02 * (1 - b))), alpha.point(lambda v: int(v * b)))
            brut = im.tobytes()
            if t > .7: fixe = brut
        p.stdin.write(fixe or brut)
    p.stdin.close()
    if p.wait(): raise Souci("L'écran de question n'a pas pu être fabriqué.")
    tmp.replace(s); return s


def fond_flou(L, H):
    return (f"scale={L // 4}:{H // 4}:force_original_aspect_ratio=increase,crop={L // 4}:{H // 4},gblur=sigma={H / 112:.2f}:steps=3,"
            f"scale={L}:{H}:flags=bicubic,colorchannelmixer=rr=.6:gg=.6:bb=.6")


def fabriquer_image(f, i, debut, images, reglages, m, L, H, sortie, final):
    """Un morceau d'image, exactement « images » images. Une vidéo verticale dans un film horizontal
    (ou l'inverse) reste entière, sur un fond très flou et sombre, jamais étirée ni coupée."""
    cadre = cadre_de(i, reglages, L, H)
    if cadre == "carte" and i["type"] == "photo": f = carte(f, L, H)
    z, (cx, cy) = max(1, float(reglages.get("zoom", 1))), reglages.get("centre", (.5, .5))
    base = f"[0:v]{sdr(i)}setpts=PTS-STARTPTS,fps={m['cadence']},setsar=1"
    if cadre == "entier":
        g = (f"{base},split[a][b];[a]{fond_flou(L, H)}[f];"
             f"[b]scale={L}:{H}:force_original_aspect_ratio=decrease:force_divisible_by=2[p];[f][p]overlay=(W-w)/2:(H-h)/2,")
    else:
        g = (f"{base},scale={math.ceil(L * z / 2) * 2}:{math.ceil(H * z / 2) * 2}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=lanczos,"
             f"crop={L}:{H}:'(iw-{L})*{cx}':'(ih-{H})*{cy}',")
    g += f"format=yuv420p,tpad=stop_mode=clone:stop_duration=2,setsar=1[v]"
    entree = ["-loop", 1, "-framerate", m["cadence"], "-t", images / m["ips"] + 1, "-i", f] if i["type"] == "photo" else ["-ss", f"{debut:.3f}", "-t", f"{images / m['ips'] + .5:.3f}", "-i", f]
    ff(*entree, "-filter_complex", g, "-map", "[v]", "-an", "-frames:v", images, "-c:v", "libx264", "-preset", "veryfast" if final else "ultrafast",
       "-crf", 12 if final else 20, "-bf", 0, "-video_track_timescale", 90000, "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", sortie)


# voix faible ou avec du souffle : graves inutiles et souffle réduits, mots faibles rapprochés des forts
NETTOYER = "highpass=f=90,afftdn=nr=12:nf=-48,acompressor=threshold=0.02:ratio=2.5:attack=10:release=200,volume=10dB"


def filtre_voix(m, source, d=0):
    """Réglages de voix d'une vidéo lue à partir de « d ». voix_montees : {vidéo: [[début, fin, dB], …]} pour une personne loin du micro."""
    l = [f"afftdn=nr=14:nf=-55:enable='between(t+{d:.3f},{a},{b})',volume={g}dB:enable='between(t+{d:.3f},{a},{b})'" for a, b, g in m.get("voix_montees", {}).get(source, [])]
    return ",".join(l + ([NETTOYER] if source in m.get("voix_nettoyees", []) else [])) or None


def son_de(f, d, duree, filtre=None):
    x = np.frombuffer(ff("-ss", f"{d:.3f}", "-t", f"{duree:.3f}", "-i", f, "-vn", *(["-af", filtre] if filtre else []), "-ac", 2, "-ar", TAUX, "-f", "f32le", "-", binaire=True), np.float32).reshape(-1, 2).copy()
    n = round(duree * TAUX)
    return np.vstack([x, np.zeros((n - len(x), 2), np.float32)]) if len(x) < n else x[:n]


def niveau(x):
    """Volume de la partie forte (la voix), en dB."""
    k = TAUX // 20; y = x[:len(x) // k * k].reshape(-1, k, 2)
    if not len(y): return -99
    e = np.sqrt((y ** 2).mean(axis=(1, 2)) + 1e-12)
    return 20 * math.log10(float(np.percentile(e, 80)))


def positions(m):
    pos = 0
    for n, p in enumerate(m["plans"], 1):
        yield n, p, pos; pos += p["images"]


def musique_du_film(m, clips, N):
    """La musique, déjà baissée sous la voix, avec son début et sa fin en douceur."""
    voix = np.zeros(N // 480 + 1, np.float32)
    for _, p, pos in positions(m):
        if p["son"] != "voix": continue
        for mot in mots_de(clips[p["source"]]):
            if mot["f"] > p["debut"] and mot["d"] < p["fin"]:
                u, v = (pos / m["ips"] + max(0, mot["d"] - p["debut"])) * 100, (pos / m["ips"] + min(p["fin"], mot["f"]) - p["debut"]) * 100
                voix[max(0, int(u - 25)):max(0, int(v + 40))] = 1
    f, depart = m["musique"]["chemin"], float(m["musique"].get("debut", 0))
    z = son_de(f, depart, sonder_son(f) - depart)
    z *= 10 ** ((-26 - niveau(z)) / 20)
    z = np.tile(z, (math.ceil(N / len(z)), 1))[:N]
    noyau = np.hanning(60) / np.hanning(60).sum()
    v = np.convolve(np.pad(voix, 60, mode="edge"), noyau, "same")[60:60 + len(voix)]
    gain = 10 ** ((-14 * v + float(m["musique"].get("volume_db", 0))) / 20)
    z *= np.interp(np.arange(N), np.arange(len(gain)) * 480, gain)[:, None]
    e = min(int(.8 * TAUX), N // 3); z[:e] *= np.linspace(0, 1, e)[:, None]
    e = min(int(2 * TAUX), N // 3); z[-e:] *= np.linspace(1, 0, e)[:, None]
    return z.astype(np.float32)


def fabriquer_son(m, dossier, clips, sortie):
    total = sum(p["images"] for p in m["plans"]); N = round(total * TAUX / m["ips"])
    mix = np.zeros((N, 2), np.float32)
    for _, p, pos in positions(m):
        a = round(pos * TAUX / m["ips"]); b = min(N, round((pos + p["images"]) * TAUX / m["ips"]))
        c = clips[p["source"]]
        if p["son"] == "coupe" or not c["info"]["son"]: continue
        x = son_de(dossier / p["source"], p["debut"], (b - a) / TAUX, filtre_voix(m, p["source"], p["debut"]))
        cible = -20 if p["son"] == "voix" else -36
        x *= 10 ** (np.clip(cible - niveau(x), -15, 15) / 20)  # toutes les prises au même volume
        k = min(int(.02 * TAUX), len(x) // 2); r = np.linspace(0, 1, k)[:, None]  # pas de « clic » aux coupes
        x[:k] *= r; x[-k:] *= r[::-1]
        mix[a:b] += x[:b - a]
    if m.get("musique"): mix += musique_du_film(m, clips, N)
    brut = sortie.with_suffix(".f32"); mix.astype("<f4").tofile(brut)
    E = ["-f", "f32le", "-ar", TAUX, "-ac", 2, "-i", brut]
    if float(np.abs(mix).max()) < 1e-4: ff(*E, sortie)
    else:  # volume final des réseaux : -14 LUFS, en deux passages
        t = ff(*E, "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-")
        j = json.loads(t[t.rindex("{"):t.rindex("}") + 1])
        ff(*E, "-af", f"loudnorm=I=-14:TP=-1.5:LRA=11:measured_I={j['input_i']}:measured_TP={j['input_tp']}:measured_LRA={j['input_lra']}:measured_thresh={j['input_thresh']}:offset={j['target_offset']}:linear=true", "-ar", TAUX, sortie)
    brut.unlink()


def sonder_son(f):
    s = subprocess.run([FF, "-hide_banner", "-nostdin", "-i", str(f)], capture_output=True).stderr.decode("utf-8", "replace")
    d = re.search(r"Duration: (\d+):(\d+):([\d.]+)", s)
    if not d or "Audio:" not in s: raise Souci("Musique illisible.")
    return int(d[1]) * 3600 + int(d[2]) * 60 + float(d[3])


def norme(t):
    t = unicodedata.normalize("NFKD", t.lower()).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", t)


def mots_du_montage(m, clips):
    """Les mots entendus, replacés dans le temps du film, avec les corrections."""
    sortie, pos = [], 0
    for n, p in enumerate(m["plans"], 1):
        t0 = pos / m["ips"]; pos += p["images"]
        if p["son"] != "voix": continue
        for x in mots_de(clips[p["source"]]):
            if x["d"] >= p["debut"] - .06 and x["f"] <= p["fin"] + .06:
                sortie.append({"d": max(t0, t0 + x["d"] - p["debut"]), "f": min(pos / m["ips"], t0 + x["f"] - p["debut"]), "t": x["t"], "plan": n})
    return sortie


def corriger(mots, corrections):
    for faux, juste in sorted(corrections.items(), key=lambda x: -len(x[0])):
        cle, neuf, k = [norme(x) for x in faux.split() if norme(x)], juste.split(), 0
        while cle and k + len(cle) <= len(mots):
            g = mots[k:k + len(cle)]
            if [norme(x["t"]) for x in g] == cle and g[0]["plan"] == g[-1]["plan"]:
                fin = re.search(r"[.,!?…:;]*$", g[-1]["t"])[0]
                d, f, e = g[0]["d"], g[-1]["f"], max(1, len(neuf))
                rempl = [{"d": d + (f - d) * i / e, "f": d + (f - d) * (i + 1) / e, "t": x, "plan": g[0]["plan"]} for i, x in enumerate(neuf)]
                if rempl and fin and not re.search(r"[.,!?…:;]$", rempl[-1]["t"]): rempl[-1]["t"] += fin
                mots[k:k + len(cle)] = rempl; k += len(rempl)
            else: k += 1
    return mots


PETITS = set("le la les un une des du de d à au aux en dans pour par sur chez avec sans et ou mais que qui si je tu il elle on nous vous ils elles ce cette ces mon ma mes ton ta tes son sa ses notre nos votre vos est a ne se y plus très".split())


def lignes_sous_titres(mots, maxi, fins={}):
    lignes, g = [], []
    def poser():
        if g: lignes.append({"d": g[0]["d"], "f": g[-1]["f"], "t": " ".join(x["t"] for x in g), "plan": g[-1]["plan"]}); g.clear()
    for x in mots:
        if re.fullmatch(r"(euh+|heu+|hum+|hem+|mmh?)[.,…]*", x["t"].lower()): continue
        if g and (x["plan"] != g[-1]["plan"] or x["d"] - g[-1]["f"] > .6 or re.search(r"[.!?…]$", g[-1]["t"])): poser()
        if g and (len(g) >= 6 or len(" ".join(y["t"] for y in g)) + 1 + len(x["t"]) > maxi):
            reste = []
            while len(g) > 2 and g[-1]["t"].lower().strip(",") in PETITS: reste.insert(0, g.pop())
            poser(); g.extend(reste)
        g.append(x)
    poser()
    for k, l in enumerate(lignes):  # au moins 0,8 s à l'écran, sans empiéter sur la suivante
        suite = lignes[k + 1]["d"] - .04 if k + 1 < len(lignes) else l["f"] + 1
        l["f"] = max(l["d"] + .1, min(suite, max(l["f"] + .12, l["d"] + .8)))
        l["f"] = max(l["d"] + .1, min(l["f"], fins.get(l["plan"], l["f"])))  # jamais sur un écran de question
    return lignes


def fins_avant_question(m):
    return {n: (pos + p["images"]) / m["ips"] - .02 for n, p, pos in positions(m) if n < len(m["plans"]) and m["plans"][n].get("question")}


def sous_titres_du_film(m, clips, L, H):
    mots = corriger(mots_du_montage(m, clips), m["sous_titres"]["corrections"])
    if not m["sous_titres"].get("bilingue"): return lignes_sous_titres(mots, 28 if H > L else 40, fins_avant_question(m))
    lignes, k = [], 0  # bilingue : [[phrase dite, traduction], …] dans l'ordre du film ; l'heure vient des mots entendus
    fins = {n: (pos + p["images"]) / m["ips"] - .02 for n, p, pos in positions(m)}
    for dit, trad in m["sous_titres"]["bilingue"]:
        cible, lu, k0 = norme(dit), "", k
        while k < len(mots) and len(lu) < len(cible): lu += norme(mots[k]["t"]); k += 1
        if lu != cible or mots[k0]["plan"] != mots[k - 1]["plan"]: raise Souci(f"Sous-titre bilingue mal calé : « {dit} », entendu « {' '.join(x['t'] for x in mots[k0:k])} »")
        lignes.append({"d": mots[k0]["d"], "f": mots[k - 1]["f"], "t": dit, "nl": trad, "plan": mots[k0]["plan"]})
    if k < len(mots): raise Souci("Paroles sans sous-titre bilingue : " + " ".join(x["t"] for x in mots[k:]))
    for l, suite in zip(lignes, lignes[1:] + [None]):  # reste à l'écran jusqu'au suivant, sans déborder du plan
        limite = suite["d"] - .04 if suite and suite["plan"] == l["plan"] else fins[l["plan"]]
        l["f"] = min(limite, l["f"] + .7)
    return lignes


def ecrire_ass(lignes, L, H, sortie):
    h = lambda t: f"{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}"
    vertical = H > L; deux = any(l.get("nl") for l in lignes)
    taille = round(L * .058) if vertical else round(H * (.058 if deux else .052))
    net = lambda t: re.sub(r"[{}\\\\]", "", t)
    texte = lambda l: net(l["t"]) + (f"\\N{{\\fs{round(taille * .2)}}}\\h\\N{{\\fs{round(taille * .92)}\\c&HFFE0EA&}}" + net(l["nl"]) if l.get("nl") else "")
    marge = round(H * (.2 if vertical else .065))
    s = ("[Script Info]\nScriptType: v4.00+\nWrapStyle: 0\nScaledBorderAndShadow: yes\n"
         f"PlayResX: {L}\nPlayResY: {H}\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,OutlineColour,BackColour,Bold,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV\n"
         f"Style: S,Inter,{taille},&H00FFFFFF,&H00141414,&H80000000,-1,1,{taille / 14:.1f},{taille / 28:.1f},2,{round(L * .07)},{round(L * .07)},{marge}\n\n"
         "[Events]\nFormat: Layer,Start,End,Style,Text\n")
    s += "".join(f"Dialogue: 0,{h(l['d'])},{h(l['f'])},S,{texte(l)}\n" for l in lignes)
    ecrire(sortie, s)


def monter(a):
    m, dossier, clips, avis = charger()
    L, H = tailles(m, a.final)
    tmp = TRAVAIL / "morceaux"; shutil.rmtree(tmp, ignore_errors=True); tmp.mkdir(parents=True)
    taches = []
    for p in m["plans"]:  # l'image : les illustrations remplacent l'image, la voix continue dessous
        n, bornes = p["images"], []
        for x in p["illustrations"]:
            d = round(x["a"] * m["ips"]); bornes.append((d, min(n, d + round(x["duree"] * m["ips"])), x))
        k = 0
        for d, f, x in bornes:
            if d > k: taches.append((p, p["debut"] + k / m["ips"], d - k))
            if f > d: taches.append((x, x["debut"], f - d))
            k = f
        if n > k: taches.append((p, p["debut"] + k / m["ips"], n - k))
    fini = 0
    def un(k):
        r, d, n = taches[k]
        fabriquer_image(dossier / r["source"], clips[r["source"]]["info"], d, n, r, m, L, H, tmp / f"{k:05d}.mp4", a.final)
    with cf.ThreadPoolExecutor(2) as ex:
        for _ in ex.map(un, range(len(taches))):
            fini += 1
            if fini % 10 == 0 or fini == len(taches): print(f"images : {fini}/{len(taches)}", flush=True)
    ecrire(tmp / "liste.txt", "".join(f"file '{k:05d}.mp4'\n" for k in range(len(taches))))
    print("son…", flush=True); fabriquer_son(m, dossier, clips, tmp / "son.wav")
    lignes = sous_titres_du_film(m, clips, L, H) if m["sous_titres"]["actifs"] else []
    vf = []
    if lignes:
        ecrire_ass(lignes, L, H, tmp / "st.ass"); shutil.copy(POLICE, tmp / POLICE.name)
        vf = ["-vf", "ass=st.ass:fontsdir=."]
    RESULTAT.mkdir(exist_ok=True)
    if a.final:
        n, final = 1, PROJET / FINALE; final.mkdir(exist_ok=True)
        while (final / f"video-finale-{n}.mp4").exists(): n += 1
        sortie = final / f"video-finale-{n}.mp4"
    else: sortie = RESULTAT / "apercu.mp4"
    print("assemblage…", flush=True)
    ff("-f", "concat", "-safe", 0, "-i", "liste.txt", "-i", "son.wav", "-map", "0:v", "-map", "1:a", *vf, "-c:v", "libx264", "-preset", "medium" if a.final else "veryfast",
       "-crf", 18 if a.final else 25, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", sortie, cwd=tmp)
    shutil.rmtree(tmp, ignore_errors=True)
    ecrire(TRAVAIL / ("dernier-final.json" if a.final else "dernier-apercu.json"), {"fichier": sortie.relative_to(RACINE).as_posix(), "montage": lire(TRAVAIL / "montage.json"), "sous_titres": lignes})
    if a.final: shutil.copy(TRAVAIL / "montage.json", TRAVAIL / f"{sortie.stem}.montage.json")
    print(f"\nVidéo : {sortie.relative_to(RACINE).as_posix()} ({tc(sum(p['images'] for p in m['plans']) / m['ips'])}, {L}x{H})")
    for x in avis: print("à regarder —", x)


# ------------------------------------------------------------------ DaVinci Resolve

def davinci(a):
    """Un fichier de montage (XML) que DaVinci Resolve gratuit sait ouvrir. Les vidéos utilisées sont
    copiées en entier dans un format lu partout (les originaux ne bougent pas) : chaque coupe reste
    modifiable et peut être rallongée."""
    m, dossier, clips, avis = charger()
    L, H = tailles(m, True); ips = m["ips"]; base = round(ips); ntsc = "TRUE" if "/" in m["cadence"] else "FALSE"
    medias = RESULTAT / "medias-davinci"; medias.mkdir(parents=True, exist_ok=True)
    total = sum(p["images"] for p in m["plans"])
    commun = ["-r", m["cadence"], "-c:v", "libx264", "-preset", "veryfast", "-g", 15, "-pix_fmt", "yuv420p", "-video_track_timescale", 60000,
              "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"]
    besoin, faits = {}, {}

    def media(r, fond=False):
        """Range une copie à fabriquer et rend sa clé."""
        c = clips[r["source"]]; i = c["info"]; cadre = cadre_de(i, r, L, H)
        cx, cy = r.get("centre", (.5, .5)) if cadre == "remplir" else (.5, .5)
        if abs(i["largeur"] / i["hauteur"] - L / H) < .02: cx = cy = .5  # rien à recadrer
        duree = i["duree"] if i["type"] == "video" else 0
        if i["type"] == "photo": duree = max([p["fin"] for p in m["plans"] if p["source"] == r["source"]] + [x["debut"] + x["duree"] for p in m["plans"] for x in p["illustrations"] if x["source"] == r["source"]]) + 5
        cle = (r["source"], cadre, cx, cy, fond, duree); besoin[cle] = None
        return cle

    def fabriquer(cle):
        source, cadre, cx, cy, fond, duree = cle
        f, c = dossier / source, clips[source]; i = c["info"]
        propre = filtre_voix(m, source)
        marque = hashlib.sha1(json.dumps([cle, c["cle"][:2], L, H, m["cadence"], [x["d"] for x in mots_de(c)], 2] + ([propre] if propre else [])).encode()).hexdigest()[:8]
        s = medias / f"{re.sub(r'[^A-Za-z0-9]+', '-', Path(source).stem).strip('-')[:40] or 'video'}{'_fond-flou' if fond else ''}_{marque}.mov"
        if s.exists(): return s
        print(f"copie pour DaVinci : {source}{' (fond flou)' if fond else ''}…", flush=True)
        tmp = s.with_suffix(".encours.mov")
        if cadre == "carte" and i["type"] == "photo": f = carte(f, L, H)
        entree = ["-loop", 1, "-framerate", m["cadence"], "-t", duree, "-i", f] if i["type"] == "photo" else ["-i", f]
        if fond: v = fond_flou(L, H)
        elif cadre == "entier": v = f"scale={L}:{H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos"
        else: v = f"scale={L}:{H}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=lanczos,crop={L}:{H}:(iw-{L})*{cx}:(ih-{H})*{cy}"
        depart = "" if i["type"] == "photo" else ":start_time=0"
        args = [*entree, "-map", "0:v:0", "-vf", f"{sdr(i)}fps={m['cadence']}{depart},{v},setsar=1,format=yuv420p", *commun, "-crf", 24 if fond else 16]
        if i["son"] and not fond:
            gain = 0
            if mots_de(c):  # toutes les voix au même volume
                x = son_de(f, 0, duree, propre)
                dit = [x[int(w["d"] * TAUX):int(w["f"] * TAUX)] for w in mots_de(c)]
                gain = float(np.clip(-18 - niveau(np.concatenate(dit)), -15, 15))
            args += ["-map", "0:a:0", "-af", f"aresample={TAUX}:async=1:first_pts=0,{propre + ',' if propre else ''}volume={gain:.2f}dB,alimiter=limit=0.89:level=false", "-ac", 1, "-ar", TAUX, "-c:a", "pcm_s16le"]
        ff(*args, tmp); tmp.replace(s)
        return s

    # pistes image : 1 fonds flous, 2 plans, 3 fonds des illustrations, 4 illustrations
    V, A = {k: [] for k in (1, 2, 3, 4)}, {1: [], 2: []}
    def poser(r, debut, n, pos, piste, nom):
        zoom = max(1, float(r.get("zoom", 1)))
        i = clips[r["source"]]["info"]
        if cadre_de(i, r, L, H) == "entier":
            V[piste - 1].append((media(r, True), debut, n, pos, 1, None, nom + " (fond)"))
            if zoom > 1: avis.append(f"{nom} : le zoom est ignoré dans DaVinci sur une vidéo montrée entière"); zoom = 1
        V[piste].append((media(r), debut, n, pos, zoom, r.get("centre"), nom))
    for n, p, pos in positions(m):
        poser(p, p["debut"], p["images"], pos, 2, f"plan {n}")
        if p["son"] != "coupe" and clips[p["source"]]["info"]["son"]:
            A[1 if p["son"] == "voix" else 2].append((media(p), p["debut"], p["images"], pos, len(V[2]) - 1))
        for k, x in enumerate(p["illustrations"], 1):
            d = round(x["a"] * ips); nb = min(p["images"], d + round(x["duree"] * ips)) - d
            if nb > 0: poser(x, x["debut"], nb, pos + d, 4, f"plan {n}, illustration {k}")
    for cle in besoin: faits[cle] = fabriquer(cle)

    vus = {}
    rythme = f"<rate><timebase>{base}</timebase><ntsc>{ntsc}</ntsc></rate>"
    def fichier(s, images, son, larg=0, haut=0, canaux=1):
        if s in vus: return f'<file id="{vus[s]}"/>'
        vus[s] = f"fichier-{len(vus) + 1}"
        url = s.resolve().as_uri().replace("file:///", "file://localhost/")
        v = f"<video><duration>{images}</duration><samplecharacteristics>{rythme}<width>{larg}</width><height>{haut}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></video>" if larg else ""
        au = f"<audio><samplecharacteristics><depth>16</depth><samplerate>{TAUX}</samplerate></samplecharacteristics><channelcount>{canaux}</channelcount></audio>" if son else ""
        return (f'<file id="{vus[s]}"><name>{escape(s.name)}</name><pathurl>{escape(url)}</pathurl>{rythme}<duration>{images}</duration>'
                f"<timecode>{rythme}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode><media>{v}{au}</media></file>")

    infos = {c: sonder(s) for c, s in faits.items()}
    long = {c: max(1, round(j["duree"] * ips)) for c, j in infos.items()}
    # une coupe qui finit sur la toute dernière image ne doit pas dépasser la copie
    def bornes(cle, debut, n):
        e = max(0, min(round(debut * ips), long[cle] - n)); return e, e + n
    def tete(ident, cle, debut, n, pos):
        e, f_ = bornes(cle, debut, n)
        return (f'<clipitem id="{ident}"><name>{escape(Path(cle[0]).name)}{" - fond" if cle[4] else ""}</name><enabled>TRUE</enabled><duration>{long[cle]}</duration>{rythme}'
                f"<start>{pos}</start><end>{pos + n}</end><in>{e}</in><out>{f_}</out>")
    def un_fichier(cle):
        j = infos[cle]; return fichier(faits[cle], long[cle], j["son"], j["largeur"], j["hauteur"])
    pistes_v, pistes_a = "", ""
    numeros = [k for k in (1, 2, 3, 4) if V[k]]  # pas de piste vide
    liens = {}
    for t, k in enumerate((1, 2), 1):
        for q, x in enumerate(A[k]): liens[x[4]] = (f"a{k}-{q + 1}", [z for z in (1, 2) if A[z]].index(k) + 1, q + 1)
    lien = lambda ident, sorte, piste, rang: f"<link><linkclipref>{ident}</linkclipref><mediatype>{sorte}</mediatype><trackindex>{piste}</trackindex><clipindex>{rang}</clipindex></link>"
    for k in numeros:
        pistes_v += "<track>"
        for q, (cle, debut, n, pos, zoom, centre, nom) in enumerate(V[k]):
            pistes_v += tete(f"v{k}-{q + 1}", cle, debut, n, pos) + un_fichier(cle)
            pistes_v += "<sourcetrack><mediatype>video</mediatype><trackindex>1</trackindex></sourcetrack>"
            if zoom > 1:
                cx, cy = centre or (.5, .5); dx, dy = (.5 - cx) * (zoom - 1), (.5 - cy) * (zoom - 1)
                pistes_v += ("<filter><effect><name>Basic Motion</name><effectid>basic</effectid><effectcategory>motion</effectcategory><effecttype>motion</effecttype><mediatype>video</mediatype>"
                             f"<parameter><parameterid>scale</parameterid><name>Scale</name><valuemin>0</valuemin><valuemax>1000</valuemax><value>{zoom * 100:.1f}</value></parameter>"
                             f"<parameter><parameterid>center</parameterid><name>Center</name><value><horiz>{dx:.4f}</horiz><vert>{dy:.4f}</vert></value></parameter></effect></filter>")
            if k == 2 and q in liens:
                ident, pi, rang = liens[q]
                pistes_v += lien(f"v2-{q + 1}", "video", numeros.index(2) + 1, q + 1) + lien(ident, "audio", pi, rang)
            pistes_v += "</clipitem>"
        pistes_v += "<enabled>TRUE</enabled><locked>FALSE</locked></track>"
    for k in (1, 2):
        if not A[k]: continue
        pistes_a += "<track>"
        for q, (cle, debut, n, pos, rang) in enumerate(A[k]):
            pistes_a += tete(f"a{k}-{q + 1}", cle, debut, n, pos) + un_fichier(cle) + "<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>"
            if k == 2: pistes_a += '<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory><effecttype>audiolevels</effecttype><mediatype>audio</mediatype><parameter><parameterid>level</parameterid><name>Level</name><valuemin>0</valuemin><valuemax>3.98109</valuemax><value>0.15</value></parameter></effect></filter>'
            pistes_a += lien(f"v2-{rang + 1}", "video", numeros.index(2) + 1, rang + 1) + lien(f"a{k}-{q + 1}", "audio", liens[rang][1], q + 1) + "</clipitem>"
        pistes_a += "<enabled>TRUE</enabled><locked>FALSE</locked><outputchannelindex>1</outputchannelindex></track>"
    n = 1
    while (RESULTAT / f"montage-davinci-{n}.xml").exists(): n += 1
    if m.get("musique"):
        z = musique_du_film(m, clips, round(total * TAUX / ips)) * 10 ** (2 / 20)
        w = medias / f"musique-montage-{n}.wav"; b_ = w.with_suffix(".f32"); z.astype("<f4").tofile(b_)
        ff("-f", "f32le", "-ar", TAUX, "-ac", 2, "-i", b_, "-c:a", "pcm_s16le", w); b_.unlink()
        for c_ in (1, 2):
            pistes_a += (f'<track><clipitem id="musique-{c_}"><name>Musique</name><enabled>TRUE</enabled><duration>{total}</duration>{rythme}<start>0</start><end>{total}</end><in>0</in><out>{total}</out>'
                         + fichier(w, total, True, canaux=2) + f"<sourcetrack><mediatype>audio</mediatype><trackindex>{c_}</trackindex></sourcetrack></clipitem><enabled>TRUE</enabled><locked>FALSE</locked><outputchannelindex>{c_}</outputchannelindex></track>")
    reperes = "".join(f"<marker><name>Plan {k}</name><comment>{escape(p.get('pourquoi') or '')}</comment><in>{pos}</in><out>-1</out></marker>" for k, p, pos in positions(m))
    x = ('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="5">'
         f'<sequence id="sequence-1"><name>{escape(m.get("titre") or "Montage")} {n}</name><duration>{total}</duration>{rythme}'
         f"<timecode>{rythme}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode><media>"
         f"<video><format><samplecharacteristics>{rythme}<width>{L}</width><height>{H}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></format>{pistes_v}</video>"
         f"<audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth><samplerate>{TAUX}</samplerate></samplecharacteristics></format>{pistes_a}</audio></media>{reperes}</sequence></xmeml>\n")
    ecrire(RESULTAT / f"montage-davinci-{n}.xml", x)
    shutil.copy(TRAVAIL / "montage.json", TRAVAIL / f"montage-davinci-{n}.montage.json")
    print(f"\nPour DaVinci : {ici(RESULTAT)}/montage-davinci-{n}.xml ({len(m['plans'])} plans, {tc(total / ips)}, {L}x{H}, {ips:.3f} images/s)")
    if m["sous_titres"]["actifs"]:
        lignes = sous_titres_du_film(m, clips, L, H)
        if lignes:
            h = lambda t: "{:02d}:{:02d}:{:02d},{:03d}".format(*(lambda q: (q // 3600000, q // 60000 % 60, q // 1000 % 60, q % 1000))(round(t * 1000)))
            ecrire(RESULTAT / f"sous-titres-{n}.srt", "\n".join(f"{k}\n{h(l['d'])} --> {h(l['f'])}\n{l['t']}\n" + (f"{l['nl']}\n" if l.get("nl") else "") for k, l in enumerate(lignes, 1)))
            print(f"Sous-titres : {ici(RESULTAT)}/sous-titres-{n}.srt")
    print(f"Ne pas déplacer ni supprimer le dossier {ici(RESULTAT)}/medias-davinci : DaVinci lit les vidéos dedans.")
    for y in avis: print("à regarder —", y)


# ------------------------------------------------------------------ revoir la vidéo fabriquée

def verifier(a):
    m, _, clips, avis = charger()
    memo = TRAVAIL / ("dernier-final.json" if a.final else "dernier-apercu.json")
    if not memo.exists(): raise Souci("Fabrique d'abord la vidéo avec « monter ».")
    dernier = lire(memo)
    if dernier["montage"] != lire(TRAVAIL / "montage.json"): raise Souci("montage.json a changé depuis : relance « monter » avant de vérifier.")
    f = RACINE / dernier["fichier"]; i = sonder(f); R = ["# Contrôle de la vidéo fabriquée", "", f"Fichier : {dernier['fichier']}"]
    attendu = sum(p["images"] for p in m["plans"]) / m["ips"]
    R.append(f"- Durée : {i['duree']:.2f} s (prévu {attendu:.2f}) " + ("✅" if abs(i["duree"] - attendu) < .15 else "❌"))
    s = ff("-i", f, "-af", "ebur128=peak=true", "-vf", "blackdetect=d=0.15:pix_th=0.06,freezedetect=n=0.0008:d=2.5", "-f", "null", "-")
    fin = s[s.rfind("Summary:"):]
    vol, crete = re.search(r"I:\s+(-?[\d.]+|-inf) LUFS", fin), re.search(r"Peak:\s+(-?[\d.]+|-inf) dBFS", fin)
    if vol and vol[1] not in ("-inf", "-70.0"): R.append(f"- Volume : {vol[1]} LUFS (visé -14), crête {crete[1] if crete else '?'} dB " + ("✅" if -17 < float(vol[1]) < -12 else "⚠"))
    for x in re.findall(r"black_start:([\d.]+) black_end:([\d.]+)", s): R.append(f"- ⚠ image noire {x[0]} → {x[1]}")
    for x in re.findall(r"freeze_start: ([\d.]+)", s): R.append(f"- ⚠ image immobile à partir de {float(x):.2f} (normal pour une photo)")
    prevus = [x for x in mots_du_montage(m, clips)]
    if prevus:
        print("Réécoute de la vidéo fabriquée…", flush=True)
        ent = [x for p in ecouter(f, a.langue if a.langue != "auto" else None) for x in p["mots"]]
        A = [(norme(x["t"]), x) for x in prevus if norme(x["t"])]; B = [(norme(x["t"]), x) for x in ent if norme(x["t"])]
        dif = [o for o in difflib.SequenceMatcher(None, [x[0] for x in A], [x[0] for x in B], autojunk=False).get_opcodes() if o[0] != "equal"]
        R += ["", f"## La voix : {len(B)} mots réentendus sur {len(A)} prévus"]
        for _, a1, a2, b1, b2 in dif:
            t = A[min(a1, len(A) - 1)][1]
            R.append(f"- {tc(t['d'])} (plan {t['plan']}) prévu « {' '.join(x[1]['t'] for x in A[a1:a2]) or '—'} », entendu « {' '.join(x[1]['t'] for x in B[b1:b2]) or '—'} »")
        if not dif: R.append("- Tous les mots prévus sont entendus, aucun en trop ✅")
    R += ["", "## À regarder dans le montage"] + ([f"- {x}" for x in avis] or ["- rien de signalé ✅"])
    e = 1 / m["ips"]; pos, cases = 0, []
    t_c = []
    for n, p in enumerate(m["plans"], 1):
        t0 = pos / m["ips"]; pos += p["images"]
        if n > 1: t_c.append((t0, f"plan {n - 1} / {n}"))
        for x in p["illustrations"]: t_c += [(t0 + x["a"], f"plan {n} illustr."), (t0 + x["a"] + x["duree"], f"plan {n} retour")]
    pts = [(e, "tout début")] + [z for t, q in t_c for z in ((t - 1.5 * e, "avant " + q), (t + 1.5 * e, "après " + q))] + [(max(0, i["duree"] - 2 * e), "toute fin")]
    pts = [(min(max(0, t), i["duree"] - e), q) for t, q in pts]
    portrait = i["hauteur"] > i["largeur"]; haut, col, lot = (400, 6, 18) if portrait else (214, 4, 20)
    for v in TRAVAIL.glob("controle_*.jpg"): v.unlink()
    with cf.ThreadPoolExecutor(4) as ex: ims = list(ex.map(lambda x: image_a(f, i, x[0], haut), pts))
    cases = [(im, tc(t), q) for im, (t, q) in zip(ims, pts)]; noms = []
    for k in range(0, len(cases), lot):
        s_ = TRAVAIL / f"controle_{k // lot + 1:02d}.jpg"; planche(cases[k:k + lot], s_, col, "Chaque coupe : l'image juste avant et juste après"); noms.append(s_.relative_to(RACINE).as_posix())
    R += ["", "## Images de chaque coupe (à ouvrir)", *[f"- {x}" for x in noms]]
    if dernier["sous_titres"]:
        R += ["", "## Sous-titres"] + [f"- {tc(l['d'])} {l['t']}" + (" ⚠ trop rapide" if len(l["t"]) / max(.1, l["f"] - l["d"]) > 22 else "") for l in dernier["sous_titres"]]
    ecrire(TRAVAIL / "controle.md", "\n".join(R)); print("\n".join(R))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = p.add_subparsers(dest="action", required=True)
    x = s.add_parser("preparer"); x.add_argument("--videos"); x.add_argument("--langue", default="fr", help="fr, nl, en… ou auto"); x.set_defaults(f=preparer)
    x = s.add_parser("regarder"); x.add_argument("video"); x.add_argument("debut", type=float); x.add_argument("fin", type=float); x.add_argument("--images", type=int, default=12, choices=range(1, 25), metavar="1-24"); x.set_defaults(f=regarder)
    x = s.add_parser("controler"); x.set_defaults(f=controler)
    x = s.add_parser("monter"); x.add_argument("--final", action="store_true"); x.set_defaults(f=monter)
    x = s.add_parser("verifier"); x.add_argument("--final", action="store_true"); x.add_argument("--langue", default="fr"); x.set_defaults(f=verifier)
    x = s.add_parser("davinci"); x.set_defaults(f=davinci)
    for x in s.choices.values(): x.add_argument("--projet", help="nom de la vidéo (voir « projets »)")
    x = s.add_parser("nouveau"); x.add_argument("nom"); x.add_argument("--videos"); x.set_defaults(f=nouveau)
    x = s.add_parser("projets"); x.set_defaults(f=projets)
    a = p.parse_args()
    try:
        if a.f not in (nouveau, projets): choisir(a.projet)
        a.f(a)
    except Souci as e: print(f"⚠ {e}"); sys.exit(1)


if __name__ == "__main__":
    main()
