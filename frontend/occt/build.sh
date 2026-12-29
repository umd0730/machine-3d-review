#!/usr/bin/env bash
# STEP 読込部品（prebuilt/occt-step.js と .wasm）を作り直す。Docker が必要。初回は 10〜20 分かかる。
# 使い方： ./build.sh [作業フォルダ]   作業フォルダを残しておくと、次からは変えた部分だけを作り直す。
# SOURCE_ARCHIVE=<ファイル名> を付けると、ビルドせずに部品のソース一式を固めて終わる（Docker は不要）。
set -euo pipefail

EMSDK_IMAGE=emscripten/emsdk:3.1.69
IMPORT_JS_REPO=https://github.com/kovacsv/occt-import-js.git
IMPORT_JS_COMMIT=41e470890ae0f9dc69ac50ffd5fc73e03576f4eb # v0.0.23
OCCT_REPO=https://github.com/Open-Cascade-SAS/OCCT.git
OCCT_COMMIT=d2abb6d844231cb8f29be6894440874a4700e4a5 # occt-import-js v0.0.23 が使うバージョン

here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "${1:-$here/.build}"
work=$(cd "${1:-$here/.build}" && pwd)

fetch() { # フォルダ・リポジトリ・コミット
  if [ "$(git -C "$1" rev-parse -q --verify HEAD 2>/dev/null)" = "$3" ] && [ -d "$1/.git" ]; then return; fi
  git init -q "$1"
  git -C "$1" fetch -q --depth 1 "$2" "$3"
  git -C "$1" checkout -q --force FETCH_HEAD
}
src=$work/src
fetch "$src" "$IMPORT_JS_REPO" "$IMPORT_JS_COMMIT"
fetch "$src/occt" "$OCCT_REPO" "$OCCT_COMMIT"

# 元のソースは変えない。CMakeLists.txt の差分を当て、入口を1ファイル足す
git -C "$src" show HEAD:CMakeLists.txt > "$work/CMakeLists.txt"
patch -s "$work/CMakeLists.txt" "$here/CMakeLists.patch"
copy_if_changed() { cmp -s "$1" "$2" || cp "$1" "$2"; }
copy_if_changed "$work/CMakeLists.txt" "$src/CMakeLists.txt"
copy_if_changed "$here/step-session.cpp" "$src/occt-import-js/src/step-session.cpp"

# LGPL-2.1 の部品を配るときは、変更を加えたソースも同じ場所で受け取れるようにする（release.yml）
if [ -n "${SOURCE_ARCHIVE:-}" ]; then
  tar -czf "$SOURCE_ARCHIVE" --exclude=.git -C "$work" src -C "$here" build.sh CMakeLists.patch step-session.cpp README.md
  exit 0
fi

docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -e EM_CACHE=/work/emcache -v "$work:/work" -w /work/src "$EMSDK_IMAGE" \
  bash -c 'emcmake cmake -S . -B /work/out -DEMSCRIPTEN=1 -DCMAKE_BUILD_TYPE=Release && cmake --build /work/out -j"$(nproc)"'

mkdir -p "$here/prebuilt"
cp "$work/out/Release/occt-step.js" "$work/out/Release/occt-step.wasm" "$here/prebuilt/"
cp "$src/LICENSE.md" "$here/prebuilt/license.occt-import-js.txt"
cp "$src/occt/LICENSE_LGPL_21.txt" "$here/prebuilt/license.occt.txt"
cp "$src/occt/OCCT_LGPL_EXCEPTION.txt" "$here/prebuilt/license.occt-exception.txt"
(cd "$here/prebuilt" && chmod 644 ./* && sha256sum occt-step.js occt-step.wasm | tee SHA256SUMS)
