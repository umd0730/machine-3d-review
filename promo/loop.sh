#!/usr/bin/env bash
# READMEの先頭に置く、自動で動くループ画像を作る。撮影済みの素材（build.sh の実行後）が必要。
set -euo pipefail
cd "$(dirname "$0")/.."
export PROMO_WORK="${PROMO_WORK:-$PWD/promo/.work}"
FPS="${FPS:-20}" W="${W:-1200}" Q="${Q:-80}" OUT="${OUT:-promo/machine-review-loop.webp}"
LOOP=1 node promo/render.mjs loop "$FPS"
"$PROMO_WORK/venv/bin/python" - "$PROMO_WORK/loop" "$OUT" "$FPS" "$W" "$Q" <<'PY'
import sys
from pathlib import Path
from PIL import Image
src, out, fps, w, q = Path(sys.argv[1]), sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
frames = [Image.open(p).convert('RGB').resize((w, w * 9 // 16), Image.LANCZOS) for p in sorted(src.glob('*.jpg'))]
ms = [round((i + 1) * 1000 / fps) - round(i * 1000 / fps) for i in range(len(frames))]
frames[0].save(out, save_all=True, append_images=frames[1:], duration=ms, loop=0, quality=q, method=6, minimize_size=False)
print(f'{len(frames)}コマ {sum(ms) / 1000:.1f}秒 {Path(out).stat().st_size / 1e6:.2f}MB')
PY
