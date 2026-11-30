"""Transcription avec horodatage au mot (faster-whisper, gratuit, sur la machine GitHub).

Usage : python transcrire.py sortie.json audio1.wav audio2.wav ...
Écrit { "audio1.wav": {"langue": "fr", "phrases": [...]}, ... }. Rien n'est envoyé ailleurs.
"""
import json
import os
import sys
import traceback
import wave

import numpy as np

from faster_whisper import WhisperModel


def lire_wav(chemin: str) -> np.ndarray:
    """WAV 16 kHz mono 16 bits (préparé par FFmpeg) → échantillons float32, sans passer par PyAV."""
    with wave.open(chemin, "rb") as w:
        donnees = w.readframes(w.getnframes())
    return np.frombuffer(donnees, dtype=np.int16).astype(np.float32) / 32768.0


LANGUES_PROBABLES = [x for x in os.environ.get("LANGUES_PROBABLES", "fr,en,nl,es").split(",") if x]


def choisir_langues(modele: WhisperModel, sons: list) -> list:
    """Langue de chaque fichier : détectée, mais limitée aux langues probables ; un clip court ou
    ambigu prend la langue dominante du projet (évite qu'une phrase courte soit prise pour du télougou)."""
    detections = []
    for audio in sons:
        try:
            _, _, probas = modele.detect_language(audio=audio, vad_filter=True, language_detection_segments=2)
            probas = dict(probas)
        except Exception:
            probas = {}
        detections.append(probas)
    totaux = {l: sum(d.get(l, 0) * max(1, len(a) / 16000 / 10) for d, a in zip(detections, sons)) for l in LANGUES_PROBABLES}
    dominante = max(totaux, key=totaux.get) if totaux and max(totaux.values()) > 0 else (LANGUES_PROBABLES[0] if LANGUES_PROBABLES else "fr")
    choix = []
    for d in detections:
        meilleure = max(LANGUES_PROBABLES, key=lambda l: d.get(l, 0)) if LANGUES_PROBABLES else None
        choix.append(meilleure if meilleure and d.get(meilleure, 0) >= 0.75 else dominante)
    return choix


HALLUCINATIONS = ("sous-titrage", "sous-titres réalisés", "merci d'avoir regardé", "abonnez-vous", "thanks for watching",
                  "amara.org", "ondertiteling")


def transcrire_un(modele: WhisperModel, audio: np.ndarray, langue: str, vad: bool) -> list:
    segments, _ = modele.transcribe(audio, language=langue, word_timestamps=True, vad_filter=vad,
                                    vad_parameters={"min_silence_duration_ms": 500, "threshold": 0.35} if vad else None,
                                    beam_size=3, condition_on_previous_text=False)
    phrases = []
    for s in segments:
        texte = s.text.strip()
        if not texte:
            continue
        # Phrases inventées par Whisper sur du silence : on les écarte.
        if s.no_speech_prob > 0.6 and s.avg_logprob < -0.8:
            continue
        if any(h in texte.lower() for h in HALLUCINATIONS):
            continue
        mots = [{"debut": round(m.start, 3), "fin": round(m.end, 3), "texte": m.word.strip()}
                for m in (s.words or []) if m.word.strip()]
        phrases.append({"debut": round(s.start, 3), "fin": round(s.end, 3), "texte": texte, "mots": mots})
    return phrases


def activite_vocale(audio: np.ndarray, taux: int = 16000) -> list:
    """Moments où le son est fort (voix au micro) d'après le volume, même si la transcription
    n'a rien compris. Trames de 0,1 s. Le seuil se règle sur le bruit de fond (5 % les plus
    calmes) ET sur la voix (5 % les plus forts) : quand on parle presque toute la prise, l'ancien
    seuil (bruit de fond pris trop haut) ne voyait plus la voix."""
    pas = taux // 10
    n = len(audio) // pas
    if n < 3:
        return []
    trames = audio[: n * pas].reshape(n, pas)
    db = 20 * np.log10(np.sqrt((trames ** 2).mean(axis=1)) + 1e-9)
    fond = float(np.percentile(db, 5))
    fort = float(np.percentile(db, 95))
    if fort - fond < 8:  # aucun écart net : silence ou bruit constant
        return []
    seuil = max(-50.0, min(fond + 10.0, fort - 18.0))
    actif = db > seuil
    zones, debut = [], None
    for i, a in enumerate(actif):
        if a and debut is None:
            debut = i
        if not a and debut is not None:
            zones.append([debut, i])
            debut = None
    if debut is not None:
        zones.append([debut, n])
    fusion = []
    for a, b in zones:
        if fusion and a - fusion[-1][1] <= 8:  # respirations de moins de 0,8 s : on parle encore
            fusion[-1][1] = b
        else:
            fusion.append([a, b])
    return [[round(a / 10, 2), round(b / 10, 2)] for a, b in fusion if b - a >= 3]


def main() -> None:
    sortie, fichiers = sys.argv[1], sys.argv[2:]
    modele = WhisperModel(os.environ.get("MODELE_WHISPER", "small"), device="cpu", compute_type="int8",
                          cpu_threads=os.cpu_count() or 4)
    sons = [lire_wav(c) for c in fichiers]
    langues = choisir_langues(modele, sons)
    print(f"langues : {', '.join(langues)}", flush=True)
    resultats = {}
    for i, chemin in enumerate(fichiers, 1):
        try:
            phrases = transcrire_un(modele, sons[i - 1], langues[i - 1], vad=True)
            if not phrases:
                # Voix faible ou lointaine : le filtre de silence a pu tout retirer, on réessaie sans lui.
                phrases = transcrire_un(modele, sons[i - 1], langues[i - 1], vad=False)
            langue = langues[i - 1] if phrases else None
            resultats[os.path.basename(chemin)] = {"langue": langue, "phrases": phrases, "activite": activite_vocale(sons[i - 1])}
        except Exception as e:  # un fichier illisible ne bloque pas les autres
            print(f"transcription impossible pour le fichier {i} : {e.__class__.__name__}")
            traceback.print_exc(limit=4)
            resultats[os.path.basename(chemin)] = {"langue": None, "phrases": []}
        audio_ok = os.path.getsize(chemin)
        print(f"transcription {i}/{len(fichiers)} ({audio_ok // 1000} ko de son)", flush=True)
    with open(sortie, "w", encoding="utf-8") as f:
        json.dump(resultats, f, ensure_ascii=False)


if __name__ == "__main__":
    main()
