#!/usr/bin/env bash
# Installe FFmpeg (et les paquets donnés en plus, ex. des polices) sur la machine GitHub, sans jamais bloquer :
# déjà présent → rien ; sinon apt (limité dans le temps) ; sinon une version toute prête hébergée sur GitHub.
# S'arrête en erreur si FFmpeg reste introuvable (mieux qu'un travail qui échoue plus loin sans explication).
set -u
present() { command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; }
if present && [ $# -eq 0 ]; then echo "FFmpeg déjà présent"; exit 0; fi
# Une source de paquets en panne ne doit pas tout bloquer : on continue même si « update » se plaint.
timeout 240 sudo apt-get update -qq -o Acquire::Retries=2 >/dev/null 2>&1 || echo "apt : mise à jour incomplète"
if timeout 400 sudo apt-get install -y -qq --no-install-recommends ffmpeg "$@" >/tmp/apt.log 2>&1; then
  echo "FFmpeg installé (apt)"; exit 0
fi
tail -3 /tmp/apt.log
present && { echo "FFmpeg déjà présent (paquets en plus non installés)"; exit 0; }
echo "FFmpeg : version toute prête"
D=$(mktemp -d)
for url in \
  https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n7.1-latest-linux64-gpl-7.1.tar.xz \
  https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz \
  https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz; do
  if curl -sSfL --retry 3 -o "$D/f.tar.xz" "$url" && tar -xJf "$D/f.tar.xz" -C "$D"; then
    B=$(find "$D" -type f -name ffmpeg -perm -u+x | head -1); P=$(find "$D" -type f -name ffprobe -perm -u+x | head -1)
    if [ -n "$B" ] && [ -n "$P" ]; then sudo cp "$B" "$P" /usr/local/bin/ && break; fi
  fi
done
present || { echo "FFmpeg introuvable"; exit 1; }
ffmpeg -version | head -1
