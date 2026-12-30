#!/bin/sh
# Optional Mandarin model, upstream release pinned by digest. No test recordings are shipped.
set -eu
cd "$(dirname "$0")/.."
model=sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16
tmp=$(mktemp -d)
trap 'rm -f "$tmp/download"' EXIT
curl --proto '=https' --proto-redir '=https' -fsSL --retry 2 "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$model.tar.bz2" -o "$tmp/download"
echo "6a71c0cc442ba85ac1455ca23e4561e2a1ef18e55269a184a649d54e9cd0524c  $tmp/download" | sha256sum -c -
mkdir -p public/zh-ctc-v1
tar xjf "$tmp/download" --strip-components=1 --no-same-owner -C public/zh-ctc-v1 "$model/model.int8.onnx" "$model/tokens.txt"
