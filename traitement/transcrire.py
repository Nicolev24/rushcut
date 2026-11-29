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


def main() -> None:
    sortie, fichiers = sys.argv[1], sys.argv[2:]
    modele = WhisperModel(os.environ.get("MODELE_WHISPER", "small"), device="cpu", compute_type="int8",
                          cpu_threads=os.cpu_count() or 4)
    resultats = {}
    for i, chemin in enumerate(fichiers, 1):
        try:
            segments, info = modele.transcribe(lire_wav(chemin), word_timestamps=True, vad_filter=True,
                                               vad_parameters={"min_silence_duration_ms": 500}, beam_size=3)
            phrases = []
            for s in segments:
                mots = [{"debut": round(m.start, 3), "fin": round(m.end, 3), "texte": m.word.strip()}
                        for m in (s.words or []) if m.word.strip()]
                texte = s.text.strip()
                if texte:
                    phrases.append({"debut": round(s.start, 3), "fin": round(s.end, 3), "texte": texte, "mots": mots})
            langue = info.language if info.language_probability >= 0.5 and phrases else None
            resultats[os.path.basename(chemin)] = {"langue": langue, "phrases": phrases}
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
