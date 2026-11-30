"""Qui parle, et quand ? (gratuit, sur la machine GitHub, rien n'est envoyé ailleurs)

1. Voix humaine : détecteur Silero (le même que Whisper utilise), entraîné à reconnaître une
   VOIX et pas simplement du bruit fort : une machine, le vent ou la musique ne comptent pas.
2. Bouche : MediaPipe repère le visage sur la vidéo (5 images par seconde) et mesure l'ouverture
   de la mâchoire. Une bouche qui bouge pendant la voix = la personne filmée est celle qui parle.

Usage : python voix.py sortie.json son1.wav[::video1.mp4] son2.wav ...
Écrit { "son1.wav": {"voix": [[debut, fin], ...], "visage": 0.8, "bouche": [[debut, fin, score], ...]} }
"""
import json
import os
import subprocess
import sys
import traceback
import wave

import numpy as np

from faster_whisper.vad import VadOptions, get_speech_timestamps

TAUX = 16000
MODELE_VISAGE = os.environ.get("MODELE_VISAGE", "")
IPS = 5  # images par seconde regardées pour la bouche


def lire_wav(chemin: str) -> np.ndarray:
    with wave.open(chemin, "rb") as w:
        donnees = w.readframes(w.getnframes())
    return np.frombuffer(donnees, dtype=np.int16).astype(np.float32) / 32768.0


def voix_humaine(audio: np.ndarray) -> list:
    """Moments où une voix humaine parle (Silero). Les respirations < 0,6 s restent dans la phrase."""
    if len(audio) < TAUX // 2:
        return []
    opts = VadOptions(threshold=0.5, min_speech_duration_ms=250, min_silence_duration_ms=600, speech_pad_ms=120)
    zones = [[s["start"] / TAUX, s["end"] / TAUX] for s in get_speech_timestamps(audio, opts)]
    return [[round(a, 2), round(b, 2)] for a, b in zones if b - a >= 0.3]


def images(video: str):
    """Images de la vidéo, petites (256 px de large), 5 par seconde, en RGB."""
    sonde = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                            "-of", "csv=p=0", video], capture_output=True, text=True, check=True).stdout.strip().split(",")
    l, h = int(sonde[0]), int(sonde[1])
    lw = 256
    hw = max(2, int(round(h * lw / l / 2)) * 2)
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-i", video, "-vf", f"fps={IPS},scale={lw}:{hw}", "-f", "rawvideo",
                          "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    taille = lw * hw * 3
    i = 0
    while True:
        b = p.stdout.read(taille)
        if len(b) < taille:
            break
        yield i / IPS, np.frombuffer(b, dtype=np.uint8).reshape(hw, lw, 3)
        i += 1
    p.wait()


def bouche(video: str):
    """Pour chaque image : (temps, visage vu, ouverture de la mâchoire 0..1)."""
    import mediapipe as mp
    from mediapipe.tasks import python as mpt
    from mediapipe.tasks.python import vision

    opts = vision.FaceLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path=MODELE_VISAGE),
                                        running_mode=vision.RunningMode.VIDEO, num_faces=2,
                                        output_face_blendshapes=True, min_face_detection_confidence=0.4)
    serie = []
    with vision.FaceLandmarker.create_from_options(opts) as det:
        for t, img in images(video):
            r = det.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(img)), int(t * 1000))
            if r.face_blendshapes:
                # le plus grand visage (le plus proche de la caméra)
                tailles = [max(p.x for p in f) - min(p.x for p in f) for f in r.face_landmarks]
                k = int(np.argmax(tailles))
                jaw = next((b.score for b in r.face_blendshapes[k] if b.category_name == "jawOpen"), 0.0)
                serie.append((t, True, float(jaw), float(tailles[k])))
            else:
                serie.append((t, False, 0.0, 0.0))
    return serie


def normaliser(mouvement: float) -> float:
    # Mesuré : visage immobile ≈ 0,015 ; personne qui parle face caméra ≈ 0,08 (5 images/s).
    return max(0.0, min(1.0, (mouvement - 0.02) / 0.05))


def score_bouche(serie, debut: float, fin: float) -> float:
    """0 = bouche immobile ou pas de visage ; ~1 = la bouche bouge comme quand on parle."""
    pts = [s for s in serie if debut <= s[0] <= fin]
    if len(pts) < 3:
        return 0.0
    vus = [s for s in pts if s[1]]
    if len(vus) < max(3, 0.4 * len(pts)):
        return 0.0
    jaw = np.array([s[2] for s in vus])
    mouvement = float(np.mean(np.abs(np.diff(jaw)))) if len(jaw) > 1 else 0.0
    return round(normaliser(mouvement) * (len(vus) / len(pts)), 2)


def main() -> None:
    sortie, entrees = sys.argv[1], sys.argv[2:]
    resultats = {}
    for i, e in enumerate(entrees, 1):
        son, _, video = e.partition("::")
        res = {"voix": [], "visage": None, "bouche": [], "bouche_silence": None, "taille_visage": None}
        try:
            res["voix"] = voix_humaine(lire_wav(son))
        except Exception as ex:
            print(f"voix illisible pour le fichier {i} : {ex.__class__.__name__}")
        if video and MODELE_VISAGE and os.path.exists(video):
            try:
                serie = bouche(video)
                if serie:
                    res["visage"] = round(sum(1 for s in serie if s[1]) / len(serie), 2)
                    tailles = [s[3] for s in serie if s[1]]
                    res["taille_visage"] = round(float(np.median(tailles)), 2) if tailles else 0
                    res["bouche"] = [[a, b, score_bouche(serie, a, b)] for a, b in res["voix"]]
                    # la bouche bouge-t-elle aussi quand personne ne parle ? (sert de référence)
                    hors = [s for s in serie if s[1] and not any(a <= s[0] <= b for a, b in res["voix"])]
                    if len(hors) >= 5:
                        jaw = np.array([s[2] for s in hors])
                        res["bouche_silence"] = round(normaliser(float(np.mean(np.abs(np.diff(jaw))))), 2)
            except Exception as ex:
                print(f"visage illisible pour le fichier {i} : {ex.__class__.__name__}")
                traceback.print_exc(limit=3)
        resultats[os.path.basename(son)] = res
        print(f"écoute {i}/{len(entrees)} : {len(res['voix'])} moment(s) de voix", flush=True)
    with open(sortie, "w", encoding="utf-8") as f:
        json.dump(resultats, f)


if __name__ == "__main__":
    main()
