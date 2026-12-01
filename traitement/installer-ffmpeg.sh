#!/usr/bin/env bash
# Installe FFmpeg (et les paquets donnés en plus, ex. des polices) sur la machine GitHub, sans jamais bloquer :
# déjà présent → rien ; sinon apt (5 minutes au plus) ; sinon une version toute prête de FFmpeg.
set -u
if command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 && [ $# -eq 0 ]; then exit 0; fi
if timeout 300 sudo apt-get update -qq -o Acquire::Retries=2 >/dev/null 2>&1 \
  && timeout 400 sudo apt-get install -y -qq --no-install-recommends ffmpeg "$@" >/dev/null 2>&1; then
  echo "FFmpeg installé (apt)"; exit 0
fi
command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 && { echo "FFmpeg déjà présent (paquets en plus non installés)"; exit 0; }
echo "apt trop lent : FFmpeg en version toute prête"
D=$(mktemp -d)
curl -sSfL --retry 3 https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz | tar -xJ -C "$D"
sudo cp "$D"/ffmpeg-*-static/ffmpeg "$D"/ffmpeg-*-static/ffprobe /usr/local/bin/
ffmpeg -version | head -1
