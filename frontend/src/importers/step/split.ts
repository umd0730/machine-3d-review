// 大きな STEP を、立体（シェル）ごとの組に分ける。組の数だけ Worker を並べて読むために使う。
//
// 各組のファイルは「自分が担当しないシェルを空にした、完全な STEP」にする。組立の階層・配置・名前はどの組にも残すため、
// 読んだ結果の階層と順番は、分けずに読んだときと同じになる（.m3r の部品は、この順番で形状を参照している）。
// 想定と違う書き方が1つでもあれば null を返し、呼び出し側は分けずに読む。

const HASH = 35;
const QUOTE = 39;
const OPEN = 40;
const COMMA = 44;
const SLASH = 47;
const SEMICOLON = 59;
const EQUAL = 61;
const isDigit = (c: number) => c >= 48 && c <= 57;

/** これより大きい要素番号のファイルは、番号の表が大きくなりすぎるため分けない。 */
const MAX_ID = 50_000_000;

/** DATA 節の要素（#12=...;）の一覧。要素は書かれた順の番号（0〜count-1）で扱う。 */
interface Entities {
  bytes: Uint8Array;
  count: number;
  /** 「#」の位置と、「;」の次の位置 */
  start: Int32Array;
  end: Int32Array;
  /** 型名の種類 */
  kind: Uint8Array;
  /** 要素 e が参照する要素は refs[refAt[e]] 〜 refs[refAt[e+1]-1] */
  refAt: Int32Array;
  refs: Int32Array;
  /** DATA; の直後と、ENDSEC; の位置 */
  head: number;
  tail: number;
}

const Kind = {
  other: 0,
  shell: 1,
  /** シェルの中だけで使う位相の要素。シェルをまたいで共有していたら、同じ組にする */
  topology: 2,
  /** シェルを束ねる要素。中のシェルは同じ組にする */
  body: 3,
  styled: 4,
  overStyled: 5,
  styleList: 6,
  layer: 7,
} as const;

const KINDS: Record<string, number> = {
  CLOSED_SHELL: Kind.shell,
  OPEN_SHELL: Kind.shell,
  ADVANCED_FACE: Kind.topology,
  FACE_SURFACE: Kind.topology,
  FACE_BOUND: Kind.topology,
  FACE_OUTER_BOUND: Kind.topology,
  EDGE_LOOP: Kind.topology,
  VERTEX_LOOP: Kind.topology,
  POLY_LOOP: Kind.topology,
  ORIENTED_EDGE: Kind.topology,
  EDGE_CURVE: Kind.topology,
  VERTEX_POINT: Kind.topology,
  ORIENTED_FACE: Kind.topology,
  SUBFACE: Kind.topology,
  ORIENTED_CLOSED_SHELL: Kind.body,
  ORIENTED_OPEN_SHELL: Kind.body,
  BREP_WITH_VOIDS: Kind.body,
  SHELL_BASED_SURFACE_MODEL: Kind.body,
  MANIFOLD_SOLID_BREP: Kind.body,
  FACETED_BREP: Kind.body,
  STYLED_ITEM: Kind.styled,
  OVER_RIDING_STYLED_ITEM: Kind.overStyled,
  MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION: Kind.styleList,
  DRAUGHTING_MODEL: Kind.styleList,
  PRESENTATION_LAYER_ASSIGNMENT: Kind.layer,
};
/** 型名を文字列にせずに引くための表。長さと先頭の文字で候補を絞り、1文字ずつ確かめる。 */
const KIND_TABLE = new Map<number, { name: string; kind: number }[]>();
for (const [name, kind] of Object.entries(KINDS)) {
  const key = name.length * 256 + name.charCodeAt(0);
  KIND_TABLE.set(key, [...(KIND_TABLE.get(key) ?? []), { name, kind }]);
}

function kindOf(b: Uint8Array, from: number, to: number): number {
  const list = KIND_TABLE.get((to - from) * 256 + b[from]);
  if (!list) return Kind.other;
  search: for (const { name, kind } of list) {
    for (let k = 1; k < name.length; k++) if (b[from + k] !== name.charCodeAt(k)) continue search;
    return kind;
  }
  return Kind.other;
}

function findText(b: Uint8Array, text: string, from: number, to = b.length): number {
  for (let i = b.indexOf(text.charCodeAt(0), from); i >= 0 && i < to; i = b.indexOf(text.charCodeAt(0), i + 1)) {
    let k = 1;
    while (k < text.length && b[i + k] === text.charCodeAt(k)) k++;
    if (k === text.length) return i;
  }
  return -1;
}

const grow = (a: Int32Array<ArrayBuffer>) => {
  const x = new Int32Array(a.length * 2);
  x.set(a);
  return x;
};

function scan(b: Uint8Array): Entities | null {
  const n = b.length;
  const data = findText(b, 'DATA;', 0);
  if (data < 0) return null;
  const head = data + 5;
  // 1要素は平均50文字ほど、参照は1要素に2つほど。足りなければ広げる
  let ids = new Int32Array(Math.max(1024, n >> 5));
  let start = new Int32Array(ids.length);
  let end = new Int32Array(ids.length);
  let refAt = new Int32Array(ids.length);
  let kind = new Uint8Array(ids.length);
  let refs = new Int32Array(Math.max(4096, n >> 4));
  let count = 0;
  let refCount = 0;
  let maxId = 0;
  let i = head;
  for (;;) {
    while (i < n && b[i] <= 32) i++;
    if (b[i] !== HASH) break;
    if (count + 1 >= ids.length) {
      ids = grow(ids);
      start = grow(start);
      end = grow(end);
      refAt = grow(refAt);
      const k = new Uint8Array(ids.length);
      k.set(kind);
      kind = k;
    }
    start[count] = i;
    refAt[count] = refCount;
    let id = 0;
    i++;
    while (isDigit(b[i])) id = id * 10 + b[i++] - 48;
    if (id > MAX_ID) return null;
    if (id > maxId) maxId = id;
    ids[count] = id;
    while (b[i] <= 32) i++;
    if (b[i] !== EQUAL) return null;
    i++;
    while (b[i] <= 32) i++;
    const nameFrom = i;
    // 型を複数書いた要素（#1=(A()B());）は、形状や単位の定義に使われる。位相に使われていれば plan で分割をやめる
    if (b[i] !== OPEN) {
      while ((b[i] >= 65 && b[i] <= 90) || b[i] === 95 || isDigit(b[i])) i++;
      if (i === nameFrom) return null;
      kind[count] = kindOf(b, nameFrom, i);
    }
    for (;;) {
      if (i >= n) return null;
      const c = b[i++];
      if (c > EQUAL) continue; // 英大文字。式の中で最も多い
      if (c === HASH) {
        const from = i;
        let v = 0;
        while (isDigit(b[i])) v = v * 10 + b[i++] - 48;
        if (i === from || v > MAX_ID) return null;
        if (refCount === refs.length) refs = grow(refs);
        refs[refCount++] = v;
      } else if (c === QUOTE) {
        i = b.indexOf(QUOTE, i) + 1; // 文字列の中の '' は、文字列が2つ続くとみなしてよい
        if (i === 0) return null;
      } else if (c === SEMICOLON) break;
      else if (c === SLASH && b[i] === 42 /* * */) return null; // コメントは扱わない
    }
    end[count++] = i;
  }
  if (findText(b, 'ENDSEC;', i, i + 1) !== i) return null;
  refAt[count] = refCount;

  // 参照を、要素番号（#12）から書かれた順の番号に置き換える
  const at = new Int32Array(maxId + 1).fill(-1);
  for (let e = 0; e < count; e++) {
    if (at[ids[e]] >= 0) return null;
    at[ids[e]] = e;
  }
  for (let r = 0; r < refCount; r++) {
    const e = refs[r] <= maxId ? at[refs[r]] : -1;
    if (e < 0) return null;
    refs[r] = e;
  }
  return { bytes: b, count, start, end, kind, refAt, refs, head, tail: i };
}

export interface StepSplit {
  parts: number;
  /** q 番目の組（0〜parts-1）のファイルを作る。 */
  write(q: number): Uint8Array<ArrayBuffer>;
}

/** STEP を最大 parts 組に分ける。分けられないファイルは null。 */
export function splitStep(bytes: Uint8Array, parts: number): StepSplit | null {
  const s = parts > 1 ? scan(bytes) : null;
  return s && plan(s, parts);
}

const COMMON = -1;

function plan(s: Entities, parts: number): StepSplit | null {
  const { bytes: b, count, start, end, kind, refAt, refs } = s;
  const shells: number[] = [];
  for (let e = 0; e < count; e++) if (kind[e] === Kind.shell) shells.push(e);
  if (shells.length < 2) return null;
  const shellNo = new Int32Array(count).fill(-1);
  shells.forEach((e, k) => (shellNo[e] = k));

  // 同じ組にするシェルをまとめる（素集合）
  const group = Int32Array.from(shells, (_, k) => k);
  const rootOf = (k: number) => {
    while (group[k] !== k) k = group[k] = group[group[k]];
    return k;
  };
  const join = (a: number, c: number) => {
    a = rootOf(a);
    c = rootOf(c);
    if (a !== c) group[Math.max(a, c)] = Math.min(a, c);
  };

  // どのシェルだけが使う要素かを調べる。2つ以上から使う形状は共通、位相なら同じ組にする
  const owner = new Int32Array(count).fill(COMMON);
  const weight = new Float64Array(shells.length);
  const shared: number[] = [];
  const stack: number[] = [];
  for (let k = 0; k < shells.length; k++) {
    stack.push(shells[k]);
    while (stack.length) {
      const e = stack.pop()!;
      for (let r = refAt[e]; r < refAt[e + 1]; r++) {
        const t = refs[r];
        if (owner[t] === COMMON) {
          if (kind[t] === Kind.shell) return null;
          owner[t] = k;
          weight[k] += end[t] - start[t];
          stack.push(t);
        } else if (owner[t] !== k) {
          if (kind[t] === Kind.topology) join(owner[t], k);
          else shared.push(t);
        }
      }
    }
  }
  for (let e = 0; e < count; e++) {
    if (kind[e] !== Kind.body) continue;
    let first = -1;
    for (let r = refAt[e]; r < refAt[e + 1]; r++) {
      let k = shellNo[refs[r]];
      // 内側の空洞は、ORIENTED_CLOSED_SHELL を挟んでシェルを参照する
      if (k < 0 && kind[refs[r]] === Kind.body) for (let q = refAt[refs[r]]; q < refAt[refs[r] + 1]; q++) if (shellNo[refs[q]] >= 0) k = shellNo[refs[q]];
      if (k < 0) continue;
      if (first < 0) first = k;
      else join(first, k);
    }
  }

  // シェルの外から中を参照する要素。面の色は担当の組だけに残し、それ以外の形状は共通にする
  const styleOf = new Int32Array(count).fill(-1);
  const dropped = new Uint8Array(count);
  const styles: number[] = [];
  for (let e = 0; e < count; e++) {
    if (owner[e] !== COMMON || kind[e] === Kind.shell) continue;
    for (let r = refAt[e]; r < refAt[e + 1]; r++) {
      const t = refs[r];
      if (owner[t] === COMMON) continue;
      if (kind[e] === Kind.layer) dropped[e] = 1;
      else if (kind[t] !== Kind.topology) shared.push(t);
      else if (kind[e] === Kind.styled || kind[e] === Kind.overStyled) {
        if (styleOf[e] < 0) styles.push(e);
        styleOf[e] = owner[t];
      } else return null;
    }
  }
  const lists = new Uint8Array(count);
  if (styles.length || dropped.includes(1)) {
    for (let e = 0; e < count; e++) {
      if (owner[e] !== COMMON) continue;
      for (let r = refAt[e]; r < refAt[e + 1]; r++) {
        const t = refs[r];
        if (dropped[t]) return null;
        if (styleOf[t] < 0) continue;
        if (kind[e] === Kind.styleList) lists[e] = 1;
        else if (kind[e] !== Kind.overStyled || styleOf[e] < 0 || rootOf(styleOf[e]) !== rootOf(styleOf[t])) return null;
      }
    }
  }
  while (shared.length) {
    const e = shared.pop()!;
    if (owner[e] === COMMON) continue;
    if (kind[e] === Kind.topology) return null;
    owner[e] = COMMON;
    for (let r = refAt[e]; r < refAt[e + 1]; r++) shared.push(refs[r]);
  }

  // 重い組から順に、いちばん軽い Worker へ割り当てる
  const total = new Map<number, number>();
  for (let k = 0; k < shells.length; k++) total.set(rootOf(k), (total.get(rootOf(k)) ?? 0) + weight[k]);
  const groups = [...total].sort((x, y) => y[1] - x[1]);
  const bins = Math.min(parts, groups.length);
  if (bins < 2) return null;
  const load = new Float64Array(bins);
  const binOfGroup = new Int32Array(shells.length);
  for (const [k, w] of groups) {
    const q = load.indexOf(Math.min(...load));
    load[q] += w;
    binOfGroup[k] = q;
  }
  const binOfShell = Int32Array.from(shells, (_, k) => binOfGroup[rootOf(k)]);

  // 要素の扱い：どの組にも残す（-1）か、1つの組だけに残す（組の番号）
  const bin = new Int32Array(count).fill(COMMON);
  for (let e = 0; e < count; e++) {
    if (owner[e] !== COMMON) bin[e] = binOfShell[owner[e]];
    else if (styleOf[e] >= 0) bin[e] = binOfShell[styleOf[e]];
    else if (dropped[e]) bin[e] = bins; // どの組にも残さない
  }

  return { parts: bins, write };

  function write(q: number): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(b.length + 16);
    let o = 0;
    const copy = (from: number, to: number) => {
      out.set(b.subarray(from, to), o);
      o += to - from;
    };
    let from = 0; // まだ複製していない、残す範囲の先頭（-1 はなし）
    const flush = (to: number) => {
      if (from >= 0) copy(from, to);
      from = -1;
    };
    for (let e = 0; e < count; e++) {
      if (bin[e] !== COMMON && bin[e] !== q) {
        flush(start[e]);
        continue;
      }
      if (shellNo[e] >= 0 && binOfShell[shellNo[e]] !== q) {
        flush(start[e]);
        writeEmptyShell(e);
        continue;
      }
      if (lists[e]) {
        flush(start[e]);
        writeStyleList(e, q);
        continue;
      }
      if (from < 0) from = start[e];
    }
    flush(s.tail);
    copy(s.tail, b.length);
    return out.slice(0, o);

    /** #12=CLOSED_SHELL('名前',(#1,#2)); → #12=CLOSED_SHELL('名前',()); */
    function writeEmptyShell(e: number) {
      let i = b.indexOf(OPEN, start[e]) + 1;
      while (b[i] <= 32) i++;
      if (b[i] === QUOTE) {
        do i = b.indexOf(QUOTE, i + 1) + 1;
        while (b[i] === QUOTE);
      } else i++; // 名前の省略（$）
      copy(start[e], i);
      for (const c of [COMMA, OPEN, 41, 41, SEMICOLON, 10]) out[o++] = c;
    }

    /** 色の一覧から、残さない色への参照を除く。 */
    function writeStyleList(e: number, part: number) {
      let r = refAt[e];
      let i = start[e];
      // 先頭の「#12」は自分の番号で、参照ではない
      let mark = b.indexOf(HASH, i + 1);
      let quoted = b.indexOf(QUOTE, i);
      let pendingComma = false;
      while (i < end[e]) {
        if (i === quoted) {
          const close = b.indexOf(QUOTE, i + 1) + 1;
          copy(i, close);
          i = close;
          quoted = b.indexOf(QUOTE, i);
          if (mark < i) mark = b.indexOf(HASH, i);
          continue;
        }
        if (i === mark && r < refAt[e + 1]) {
          const t = refs[r++];
          let j = i + 1;
          while (isDigit(b[j])) j++;
          mark = b.indexOf(HASH, j);
          const gone = bin[t] !== COMMON && bin[t] !== part;
          if (gone) {
            // 後ろの「,」も除く。最後の参照なら、書き終えた直前の「,」を除く
            while (b[j] <= 32) j++;
            if (b[j] === COMMA) j++;
            else if (pendingComma) o--;
          } else {
            copy(i, j);
            pendingComma = false;
          }
          i = j;
          continue;
        }
        if (b[i] <= 32) {
          i++;
          continue;
        }
        pendingComma = b[i] === COMMA;
        out[o++] = b[i++];
      }
      out[o++] = 10;
    }
  }
}

/** OpenStep が返す外形（最上位の形状ごとに 有無・余白・最小xyz・最大xyz）を、全部の組で合わせる。 */
export function unionBoxes(list: Float64Array[]): Float64Array {
  const out = list[0].slice();
  for (const a of list.slice(1)) {
    if (a.length !== out.length) throw new Error('組によって最上位の形状の数が違います');
    for (let i = 0; i < a.length; i += 8) {
      if (!a[i]) continue;
      if (!out[i]) {
        out.set(a.subarray(i, i + 8), i);
        continue;
      }
      out[i + 1] = Math.max(out[i + 1], a[i + 1]);
      for (let k = 2; k < 5; k++) {
        out[i + k] = Math.min(out[i + k], a[i + k]);
        out[i + k + 3] = Math.max(out[i + k + 3], a[i + k + 3]);
      }
    }
  }
  return out;
}
