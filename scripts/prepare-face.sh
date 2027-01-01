#!/bin/sh
# MediaPipe Face Landmarker (float16 bundle, revision 1). Download at build time only.
set -eu
cd "$(dirname "$0")/.."
dest=public/face-v1
mkdir -p "$dest"
digest=64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff
check_model() { echo "$digest  $1" | sha256sum -c - >/dev/null 2>&1; }
if ! check_model "$dest/face_landmarker.task"; then
  tmp=$(mktemp)
  trap 'rm -f "$tmp"' EXIT
  for url in \
    https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task \
    https://raw.githubusercontent.com/ImaginationGod/Eye-Controlled-Cursor-System/9c0f6f79ca8f361c0af224981e7a868f52ac8273/models/face_landmarker.task; do
    if curl --proto '=https' --proto-redir '=https' --max-time 50 -fsSL "$url" -o "$tmp" && check_model "$tmp"; then
      cp "$tmp" "$dest/face_landmarker.task"
      break
    fi
  done
fi
check_model "$dest/face_landmarker.task" || { echo '人脸关键点模型下载或校验失败' >&2; exit 1; }
