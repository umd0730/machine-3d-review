#!/usr/bin/env bash
# 60秒プロモーション動画を最初から作り直す。手順と前提は promo/README.md を参照。
set -euo pipefail
cd "$(dirname "$0")/.."
export PROMO_WORK="${PROMO_WORK:-$PWD/promo/.work}"
PY="$PROMO_WORK/venv/bin/python"
mkdir -p "$PROMO_WORK"
[ -x "$PY" ] || { uv venv -q "$PROMO_WORK/venv" && uv pip install -q --python "$PY" imageio-ffmpeg numpy scipy pillow; }
FF="$("$PY" -c 'import imageio_ffmpeg as f; print(f.get_ffmpeg_exe())')"

if [ "${1:-all}" = all ]; then
  (cd frontend && node scripts/copy-vendor.mjs && exec npx vite --host 127.0.0.1 --port 9310 --strictPort) >"$PROMO_WORK/vite.log" 2>&1 &
  trap 'pkill -f "vite --host 127.0.0.1 --port 9310" || true' EXIT
  until curl -sf http://127.0.0.1:9310/ >/dev/null; do sleep 0.5; done
  node promo/capture.mjs
fi
node promo/render.mjs comp 60
"$PY" promo/audio.py "$PROMO_WORK/bgm.wav"
# YouTube等の目安（-14 LUFS）に合わせる。音量は audio.py で整え済みなので、最後に少し下げるだけにする
encode() { # 出力名 crf 映像フィルター 上限ビットレート
  "$FF" -y -loglevel error -framerate 60 -i "$PROMO_WORK/comp/%05d.jpg" -i "$PROMO_WORK/bgm.wav" \
    -vf "$3scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" -c:v libx264 -preset medium -crf "$2" -profile:v high -maxrate "$4" -bufsize "$4" \
    -color_primaries bt709 -color_trc bt709 -colorspace bt709 -color_range tv \
    -af "volume=-1dB" -c:a aac -b:a 256k -t 60 -movflags +faststart "promo/$1.mp4"
  "$FF" -hide_banner -i "promo/$1.mp4" -af ebur128=peak=true:framelog=quiet -f null - 2>&1 | grep -E "Duration|Stream|I:|Peak:" || true
}
encode machine-review-promo-60s 15 "scale=1920:1080:flags=lanczos," 30M
encode machine-review-promo-60s-4k 17 "" 70M

# GitHubに添付できる10MB未満の動画（無料プランの上限）
for pass in 1 2; do
  [ $pass = 1 ] && OUT=(-an -f null -) || OUT=(-c:a aac -b:a 96k -movflags +faststart promo/machine-review-promo-60s-github.mp4)
  "$FF" -y -loglevel error -i promo/machine-review-promo-60s-4k.mp4 -vf "fps=30,scale=1920:-2:flags=lanczos" \
    -c:v libx264 -preset slower -b:v 1120k -pass $pass -passlogfile "$PROMO_WORK/github" -pix_fmt yuv420p "${OUT[@]}"
done
