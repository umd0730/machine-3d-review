// STEP の色指定の前処理。Worker（importScripts）とテストの両方から使う。

/**
 * 稜線の色（CURVE_STYLE）を無効にする。buffer を直接書き換え、変えた数を返す。
 * occt-import-js は、面の色がないと稜線の色を面の色として返す。CAD の稜線は黒が多く、部品が真っ黒になるため。
 * 同じ長さ・同じ引数の数の POINT_STYLE（点の見た目）に置き換えると、面の色として使われなくなる。
 */
function ignoreCurveColors(buffer) {
  const bytes = new Uint8Array(buffer);
  const from = [...'CURVE_STYLE'].map((c) => c.charCodeAt(0));
  const to = [...'POINT_STYLE'].map((c) => c.charCodeAt(0));
  const isSpace = (b) => b === 32 || b === 9 || b === 10 || b === 13;
  let count = 0;
  for (let i = bytes.indexOf(from[0]); i >= 0; i = bytes.indexOf(from[0], i + 1)) {
    if (!from.every((c, k) => bytes[i + k] === c)) continue;
    // 「#12 = CURVE_STYLE (」の形だけを対象にし、部品名などの文字列は変えない
    let before = i - 1;
    while (before >= 0 && isSpace(bytes[before])) before--;
    let after = i + from.length;
    while (after < bytes.length && isSpace(bytes[after])) after++;
    if (bytes[before] !== 61 /* = */ || bytes[after] !== 40 /* ( */) continue;
    bytes.set(to, i);
    count++;
  }
  return count;
}

globalThis.ignoreCurveColors = ignoreCurveColors;
