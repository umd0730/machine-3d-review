const FROM = 'CURVE_STYLE';
const TO = 'POINT_STYLE';
const isSpace = (b: number) => b === 32 || b === 9 || b === 10 || b === 13;

/**
 * STEP の稜線の色（CURVE_STYLE）を無効にする。bytes を直接書き換え、変えた数を返す。
 * 読込部品は、面の色がないと稜線の色を面の色として返す。CAD の稜線は黒が多く、部品が真っ黒になるため。
 * 同じ長さ・同じ引数の数の POINT_STYLE（点の見た目）に置き換えると、面の色として使われなくなる。
 */
export function ignoreCurveColors(bytes: Uint8Array): number {
  let count = 0;
  const first = FROM.charCodeAt(0);
  // 「C」は CARTESIAN_POINT などにも大量に現れる。少ない「V」を探し、前後を確かめるほうが速い
  const pivot = FROM.indexOf('V');
  const v = FROM.charCodeAt(pivot);
  for (let at = bytes.indexOf(v); at >= 0; at = bytes.indexOf(v, at + 1)) {
    const i = at - pivot;
    if (bytes[i] !== first) continue;
    let k = 1;
    while (k < FROM.length && bytes[i + k] === FROM.charCodeAt(k)) k++;
    if (k < FROM.length) continue;
    // 「#12 = CURVE_STYLE (」の形だけを対象にし、部品名などの文字列は変えない
    let before = i - 1;
    while (before >= 0 && isSpace(bytes[before])) before--;
    let after = i + FROM.length;
    while (after < bytes.length && isSpace(bytes[after])) after++;
    if (bytes[before] !== 61 /* = */ || bytes[after] !== 40 /* ( */) continue;
    for (let j = 0; j < TO.length; j++) bytes[i + j] = TO.charCodeAt(j);
    count++;
  }
  return count;
}
