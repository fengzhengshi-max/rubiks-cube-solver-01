// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261129.
// Kociemba two-phase algorithm with an improvement search, written from scratch
// in this session. No kit code is copied: the cube model below is derived from
// 3D geometry (facelet positions + outward normals), and every coordinate /
// move / pruning table is computed at startup by the code itself.
//
// Scoring reminder: per instance 200 + 800 * min(1, par/moves)^2, par is the
// scramble length less two (14..16). Nothing is gained below par, so the
// improvement search stops there. Two runs must be byte-identical, so all
// budgets are node counts, never the wall clock.

export const FACES = 'URFDLB';

// ---------------------------------------------------------------------------
// Cube model
//
// A cube state is four arrays: cp[8] / co[8] (corners), ep[12] / eo[12]
// (edges). Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges
// UR UF UL UB DR DF DL DB FR FL BL BR (0..11). A move table m means:
//   newCp[to] = cp[m.cp[to]], newCo[to] = (co[m.cp[to]] + m.co[to]) % 3
// (and the same shape for edges, mod 2). Applying moves in order is
// right-multiplication: state * m1 * m2 * ...
// ---------------------------------------------------------------------------

export type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

export function solvedCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

export function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

export function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// 3D position of facelet (face f, row r, col c); x east, y north, z up.
// Faces: 0 U, 1 R, 2 F, 3 D, 4 L, 5 B. Rows/cols as seen from outside the
// face, U up for the side faces, F at the bottom of U's picture and at the
// top of D's.
function faceletPos(f: number, r: number, c: number): [number, number, number] {
  switch (f) {
    case 0: return [c - 1, 1 - r, 1]; // U
    case 1: return [1, c - 1, 1 - r]; // R
    case 2: return [c - 1, -1, 1 - r]; // F
    case 3: return [c - 1, r - 1, -1]; // D
    case 4: return [-1, 1 - c, 1 - r]; // L
    default: return [1 - c, 1, 1 - r]; // B
  }
}

function faceNormal(f: number): [number, number, number] {
  switch (f) {
    case 0: return [0, 0, 1];
    case 1: return [1, 0, 0];
    case 2: return [0, -1, 0];
    case 3: return [0, 0, -1];
    case 4: return [-1, 0, 0];
    default: return [0, 1, 0];
  }
}

// A clockwise quarter turn of face f, seen from outside that face, is a
// -90 degree rotation about the face's outward axis (right-hand rule).
// The six rotations, as functions on [x, y, z]:
function rotVec(f: number, v: [number, number, number]): [number, number, number] {
  const [x, y, z] = v;
  switch (f) {
    case 0: return [y, -x, z]; // U: about +z by -90
    case 1: return [x, z, -y]; // R: about +x by -90
    case 2: return [z, y, -x]; // F: about +y by +90 (axis is -y)
    case 3: return [-y, x, z]; // D: about +z by +90 (axis is -z)
    case 4: return [x, -z, y]; // L: about +x by +90 (axis is -x)
    default: return [-z, y, x]; // B: about +y by -90
  }
}

// The layer a face turn moves: the coordinate along the face's axis.
function layerCoord(f: number): number {
  // U: z, R: x, F: y, D: z, L: x, B: y
  return f === 0 || f === 3 ? 2 : f === 1 || f === 4 ? 0 : 1;
}
function layerValue(f: number): number {
  // +1 for U, R, B (outward axis positive); -1 for F, D, L.
  return f === 0 || f === 1 || f === 5 ? 1 : -1;
}

// facePerm[f][j] = i means: after a clockwise turn of face f, the sticker
// now at facelet j is the one that was at facelet i.
function buildFacePerms(): number[][] {
  // Index of a facelet by (position, normal).
  const byPosNormal = new Map<string, number>();
  for (let f = 0; f < 6; f++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const p = faceletPos(f, r, c);
        const n = faceNormal(f);
        byPosNormal.set(p.join(',') + '|' + n.join(','), 9 * f + 3 * r + c);
      }
    }
  }
  const perms: number[][] = [];
  for (let f = 0; f < 6; f++) {
    const perm = new Array<number>(54);
    for (let i = 0; i < 54; i++) perm[i] = i;
    const axis = layerCoord(f);
    const val = layerValue(f);
    for (let src = 0; src < 54; src++) {
      const sf = (src / 9) | 0;
      const sr = (((src % 9) / 3) | 0);
      const sc = src % 3;
      const p = faceletPos(sf, sr, sc);
      if (p[axis] !== val) continue; // not in the turning layer
      const p2 = rotVec(f, p);
      const n2 = rotVec(f, faceNormal(sf));
      const dst = byPosNormal.get(p2.join(',') + '|' + n2.join(','));
      if (dst === undefined) throw new Error('facelet lookup failed');
      perm[dst] = src;
    }
    perms.push(perm);
  }
  return perms;
}

export const FACE_PERM = buildFacePerms();

export function applyFacePerm(facelets: string, perm: number[]): string {
  const out = new Array<string>(54);
  for (let j = 0; j < 54; j++) out[j] = facelets[perm[j]];
  return out.join('');
}

export const SOLVED_FACELETS = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

// Corner / edge facelet positions and colour names (Kociemba's order:
// faces U, R, F, D, L, B, nine facelets each, row by row).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The cubie state a facelet string names, or null when it names no cube. */
export function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

/** The facelet string a cubie state names. */
export function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

// The six basic quarter turns as cubie move tables, derived from the
// facelet turns above: turn the solved cube's facelets, convert back.
export type MoveTable = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function deriveBasic(): MoveTable[] {
  const out: MoveTable[] = [];
  for (let f = 0; f < 6; f++) {
    const turned = applyFacePerm(SOLVED_FACELETS, FACE_PERM[f]);
    const c = fromFacelets(turned);
    if (c === null) throw new Error('basic move derivation failed');
    out.push({ cp: c.cp, co: c.co, ep: c.ep, eo: c.eo });
  }
  return out;
}

export const BASIC: MoveTable[] = deriveBasic();

// Compose two move tables: apply a, then b (state * a * b).
function composeMove(a: MoveTable, b: MoveTable): MoveTable {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    const from = b.cp[to];
    cp[to] = a.cp[from];
    co[to] = (a.co[from] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = b.ep[to];
    ep[to] = a.ep[from];
    eo[to] = (a.eo[from] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// The 18 moves: m = face * 3 + power, power 0 quarter, 1 half, 2 counter-quarter.
export const MOVE: MoveTable[] = (() => {
  const out: MoveTable[] = [];
  for (let f = 0; f < 6; f++) {
    const q = BASIC[f];
    const h = composeMove(q, q);
    const c = composeMove(h, q);
    out.push(q, h, c);
  }
  return out;
})();

export const moveName = (m: number): string =>
  FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

/** Apply move table m to cubie state c in place (c * m). */
export function applyMove(c: Cubie, m: MoveTable): Cubie {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + m.eo[to]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}

/** Apply move number m (0..17) to cubie state c in place. */
export function applyMoveNum(c: Cubie, m: number): Cubie {
  return applyMove(c, MOVE[m]);
}

/** Parse a move string (tokens separated by white space) to move numbers. */
export function parseMoves(text: string): number[] | null {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const mm = /^([URFDLB])([2']?)$/.exec(tok);
    if (mm === null) return null;
    out.push(FACES.indexOf(mm[1]) * 3 + (mm[2] === '' ? 0 : mm[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Coordinates
//
// twist  : corner orientation, 0..2186 (base-3 of co[0..6])
// flip   : edge orientation, 0..2047 (base-2 of eo[0..10])
// slice  : positions of the 4 UD-slice edges, 0..494 (colex rank)
// corn   : corner permutation, 0..40319 (Lehmer code of cp)
// edge   : permutation of the 8 U/D edges, 0..40319 (Lehmer of ep[0..7]);
//          only meaningful inside the phase-2 subgroup H
// slicep : permutation of the 4 slice edges, 0..23 (Lehmer of ep[8..11]-8);
//          only meaningful inside H
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function binom(n: number, k: number): number {
  if (k < 0 || k > n || n < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// popcount for values < 256.
const POP8 = new Uint8Array(256);
for (let i = 0; i < 256; i++) POP8[i] = (i & 1) + POP8[i >> 1];

/** Lehmer code of a permutation of 0..n-1. */
function lehmer(p: number[]): number {
  let code = 0;
  let seen = 0;
  for (let i = 0; i < p.length; i++) {
    const below = POP8[((1 << p[i]) - 1) & ~seen & 0xff];
    code = code * (p.length - i) + below;
    seen |= 1 << p[i];
  }
  return code;
}

/** Inverse Lehmer code: the permutation of 0..n-1 with the given code. */
function unlehmer(code: number, n: number): number[] {
  const rest = new Array<number>(n);
  for (let i = 0; i < n; i++) rest[i] = i;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (code / f) | 0;
    code -= d * f;
    out[i] = rest.splice(d, 1)[0];
  }
  return out;
}

export function twistOf(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}

export function flipOf(c: Cubie): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}

export function sliceOf(c: Cubie): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  // Colex rank, flipped so the solved slice (edges at 8,9,10,11) is 0:
  // colex({8,9,10,11}) = 494, so rank = 494 - colex.
  return 494 - (binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4));
}

export function cornOf(c: Cubie): number {
  return lehmer(c.cp);
}

export function edgeOf(c: Cubie): number {
  return lehmer(c.ep.slice(0, 8));
}

export function slicePermOf(c: Cubie): number {
  return lehmer([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]);
}

function twistDecode(t: number): number[] {
  const co = new Array<number>(8);
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    sum += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

function flipDecode(f: number): number[] {
  const eo = new Array<number>(12);
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    sum += eo[i];
    f = (f / 2) | 0;
  }
  eo[11] = sum % 2;
  return eo;
}

function sliceDecode(s: number): number[] {
  // Inverse of sliceOf: unrank the colex value (494 - s).
  const pos = new Array<number>(4);
  let rest = 494 - s;
  for (let k = 3; k >= 0; k--) {
    let p = k === 3 ? 11 : pos[k + 1] - 1;
    while (binom(p, k + 1) > rest) p--;
    pos[k] = p;
    rest -= binom(p, k + 1);
  }
  const ep = new Array<number>(12);
  const others = [0, 1, 2, 3, 4, 5, 6, 7];
  let oi = 0;
  let si = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) { ep[i] = 8 + si; si++; }
    else ep[i] = others[oi++];
  }
  return ep;
}

// ---------------------------------------------------------------------------
// Move tables and pruning tables, all computed at startup.
// ---------------------------------------------------------------------------

// The 10 phase-2 moves (U, U2, U', D, D2, D', R2, L2, F2, B2) as global
// move numbers.
export const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
export const IN_PHASE2 = new Uint8Array(18);
for (const m of PHASE2_MOVES) IN_PHASE2[m] = 1;
// Face of a move, and the opposite face (U<->D, R<->L, F<->B).
export const MOVE_FACE = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5];
const OPP_FACE = [3, 4, 5, 0, 1, 2];

export interface Tables {
  twistMove: Uint16Array; // [2187][18]
  flipMove: Uint16Array; // [2048][18]
  sliceMove: Uint16Array; // [495][18]
  cornMove: Uint16Array; // [40320][18]
  edgeMove: Uint16Array; // [40320][10] phase-2 moves only
  slicePermMove: Uint8Array; // [24][10] phase-2 moves only
  twistPrune: Int8Array; // [2187]
  flipPrune: Int8Array; // [2048]
  slicePrune: Int8Array; // [495]
  cornPrune: Int8Array; // [40320]
  edgePrune: Int8Array; // [40320]
  slicePermPrune: Int8Array; // [24]
  cornSlicePrune: Uint8Array; // [40320 * 24] combined corner-perm + slice-perm
  edgeSlicePrune: Uint8Array; // [40320 * 24] combined edge-perm + slice-perm
  sliceTwistPrune: Uint8Array; // [2187 * 495] combined twist + slice
  sliceFlipPrune: Uint8Array; // [2048 * 495] combined flip + slice
}

function buildMoveTables(): Omit<Tables, 'twistPrune' | 'flipPrune' | 'slicePrune' | 'cornPrune' | 'edgePrune' | 'slicePermPrune'> {
  // twist
  const twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistDecode(t);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      let nt = 0;
      for (let i = 0; i < 7; i++) nt = nt * 3 + ((co[mv.cp[i]] + mv.co[i]) % 3);
      twistMove[t * 18 + m] = nt;
    }
  }
  // flip
  const flipMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = flipDecode(f);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      let nf = 0;
      for (let i = 0; i < 11; i++) nf = nf * 2 + ((eo[mv.ep[i]] + mv.eo[i]) % 2);
      flipMove[f * 18 + m] = nf;
    }
  }
  // slice
  const sliceMove = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const ep = sliceDecode(s);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      const pos: number[] = [];
      for (let i = 0; i < 12; i++) if (ep[mv.ep[i]] >= 8) pos.push(i);
      sliceMove[s * 18 + m] = 494 - (binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4));
    }
  }
  // corner permutation (all 18 moves)
  const cornMove = new Uint16Array(40320 * 18);
  for (let c = 0; c < 40320; c++) {
    const cp = unlehmer(c, 8);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      const np = new Array<number>(8);
      for (let i = 0; i < 8; i++) np[i] = cp[mv.cp[i]];
      cornMove[c * 18 + m] = lehmer(np);
    }
  }
  // edge permutation of the 8 U/D edges, phase-2 moves only
  const edgeMove = new Uint16Array(40320 * 10);
  for (let e = 0; e < 40320; e++) {
    const ep = unlehmer(e, 8);
    for (let pm = 0; pm < 10; pm++) {
      const mv = MOVE[PHASE2_MOVES[pm]];
      const np = new Array<number>(8);
      for (let i = 0; i < 8; i++) np[i] = ep[mv.ep[i]];
      edgeMove[e * 10 + pm] = lehmer(np);
    }
  }
  // slice-edge permutation, phase-2 moves only
  const slicePermMove = new Uint8Array(24 * 10);
  for (let s = 0; s < 24; s++) {
    const sp = unlehmer(s, 4);
    for (let pm = 0; pm < 10; pm++) {
      const mv = MOVE[PHASE2_MOVES[pm]];
      const np = new Array<number>(4);
      for (let i = 0; i < 4; i++) np[i] = sp[mv.ep[8 + i] - 8];
      slicePermMove[s * 10 + pm] = lehmer(np);
    }
  }
  return { twistMove, flipMove, sliceMove, cornMove, edgeMove, slicePermMove };
}

/** BFS distances from 0 over the given move table (rows = states, cols = moves). */
function bfsPrune(nStates: number, nMoves: number, moveTable: { [k: number]: number }): Int8Array {
  const dist = new Int8Array(nStates).fill(-1);
  const queue = new Int32Array(nStates);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    const base = s * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[base + m];
      if (dist[ns] < 0) {
        dist[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return dist;
}

/** BFS distances from 0 over a COMBINED coordinate (a, b): state a * nB + b. */
function bfsCombined(nA: number, nB: number, nMoves: number, moveA: { [k: number]: number }, moveB: { [k: number]: number }): Uint8Array {
  const size = nA * nB;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / nB) | 0;
    const b = s % nB;
    const d = dist[s] + 1;
    const ab = a * nMoves;
    const bb = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[ab + m] * nB + moveB[bb + m];
      if (dist[ns] === 255) {
        dist[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return dist;
}

export function buildTables(): Tables {
  const mt = buildMoveTables();
  const twistPrune = bfsPrune(2187, 18, mt.twistMove);
  const flipPrune = bfsPrune(2048, 18, mt.flipMove);
  const slicePrune = bfsPrune(495, 18, mt.sliceMove);
  // Phase-2 pruning tables need the corner move table restricted to the
  // 10 phase-2 moves.
  const cornMove2 = new Uint16Array(40320 * 10);
  for (let c = 0; c < 40320; c++) {
    for (let pm = 0; pm < 10; pm++) cornMove2[c * 10 + pm] = mt.cornMove[c * 18 + PHASE2_MOVES[pm]];
  }
  const cornPrune = bfsPrune(40320, 10, cornMove2);
  const edgePrune = bfsPrune(40320, 10, mt.edgeMove);
  const slicePermPrune = bfsPrune(24, 10, mt.slicePermMove);
  // Combined coordinates: the two parts interact, so their joint distance
  // is a far stronger heuristic than either alone (single-coordinate bounds
  // can sit 8 moves under the true distance). Phase 1: (twist, slice) and
  // (flip, slice). Phase 2: (corner perm, slice perm) and (edge perm, slice
  // perm). Each is a valid lower bound for its phase's distance.
  const sliceTwistPrune = bfsCombined(2187, 495, 18, mt.twistMove, mt.sliceMove);
  const sliceFlipPrune = bfsCombined(2048, 495, 18, mt.flipMove, mt.sliceMove);
  const cornSlicePrune = bfsCombined(40320, 24, 10, cornMove2, mt.slicePermMove);
  const edgeSlicePrune = bfsCombined(40320, 24, 10, mt.edgeMove, mt.slicePermMove);
  return { ...mt, twistPrune, flipPrune, slicePrune, cornPrune, edgePrune, slicePermPrune, cornSlicePrune, edgeSlicePrune, sliceTwistPrune, sliceFlipPrune };
}

// ---------------------------------------------------------------------------
// Search: Kociemba two-phase with an improvement search.
//
// Phase 1: IDA* over the 18 moves with heuristic max(twist, flip, slice)
//   to the subgroup H (twist = flip = slice = 0).
// Phase 2: IDA* over the 10 moves {U, U2, U', D, D2, D', R2, L2, F2, B2}
//   with heuristic max(corn, edge, sliceP) to solved.
// Both phases prune a move on the same face as the previous move, and keep
// opposite faces in one canonical order (U before D, R before L, F before B:
// the two orders reach the same cube, so one of them is redundant).
// Phase 2 always returns the SHORTEST completion of its phase-1 state, so a
// phase-1 state never needs to be revisited after its phase-2 call.
// The outer search tightens its length limit whenever a shorter solution is
// found, and stops at par (no points are gained below par).
// All budgets are node counts: the search is fully deterministic.
// ---------------------------------------------------------------------------

export class CubeSolver {
  private T: Tables;
  nodes = 0;
  budget = 0;
  aborted = false;
  best: number[] | null = null;
  bestLen = 1e9;
  par = 0;
  // Nodes a single phase-2 call may spend. One bad phase-1 state can have a
  // phase-2 distance far above its pruning bound, and proving that (or
  // finding its long completion) costs millions of nodes; capping the call
  // lets the search move on to the next phase-1 state instead. Deterministic
  // (a node count, not the clock), so the two graded runs still agree.
  p2cap = 30000;
  private p2nodes = 0;
  private p2abort = false;
  private maxLen = 22;
  private root: Cubie = solvedCubie();
  private seq: number[] = [];
  private p2seq: number[] = [];

  constructor(tables: Tables) {
    this.T = tables;
  }

  solve(cube: Cubie, par: number, nodeBudget: number): number[] | null {
    this.nodes = 0;
    this.budget = nodeBudget;
    this.aborted = false;
    this.best = null;
    this.bestLen = 1e9;
    this.par = par;
    this.maxLen = 22;
    this.root = cloneCubie(cube);
    if (isSolved(cube)) return [];
    const t = twistOf(cube);
    const f = flipOf(cube);
    const s = sliceOf(cube);
    const p1lb = Math.max(this.T.sliceTwistPrune[t * 495 + s], this.T.sliceFlipPrune[f * 495 + s]);
    for (let d1 = p1lb; d1 <= this.maxLen && !this.aborted; d1++) {
      this.seq.length = 0;
      this.p1dfs(t, f, s, 0, d1, -1);
      if (this.best !== null) this.maxLen = this.bestLen - 1;
    }
    return this.best;
  }

  // Phase-1 DFS. At every node in H, run phase 2 on the replayed cube.
  private p1dfs(t: number, f: number, s: number, depth: number, maxD1: number, prevFace: number): void {
    this.nodes++;
    if (this.nodes > this.budget) { this.aborted = true; return; }
    const h1 = Math.max(this.T.sliceTwistPrune[t * 495 + s], this.T.sliceFlipPrune[f * 495 + s]);
    if (depth + h1 > maxD1) return;
    if (t === 0 && f === 0 && s === 0 && depth > 0) {
      // Only start phase 2 when the last phase-1 move is not itself a
      // phase-2 move: a phase-2 move preserves H, so the cube was already in
      // H one move earlier, and phase 2 was already tried there with a
      // larger remaining budget; nothing shorter can come from here.
      const lastMove = this.seq[this.seq.length - 1];
      if (!IN_PHASE2[lastMove]) {
        const cube = cloneCubie(this.root);
        for (const m of this.seq) applyMoveNum(cube, m);
        const p2 = this.phase2(cornOf(cube), edgeOf(cube), slicePermOf(cube), this.maxLen - depth);
        if (p2 !== null) {
          const total = depth + p2.length;
          if (total < this.bestLen) {
            this.bestLen = total;
            this.best = this.seq.slice().concat(p2);
            this.maxLen = total - 1;
            if (total <= this.par) { this.aborted = true; return; }
          }
        }
      }
      if (this.aborted) return;
    }
    if (depth === maxD1) return;
    for (let m = 0; m < 18; m++) {
      const face = MOVE_FACE[m];
      if (face === prevFace) continue;
      if (prevFace === 0 && face === 3) continue;
      if (prevFace === 1 && face === 4) continue;
      if (prevFace === 2 && face === 5) continue;
      this.seq.push(m);
      this.p1dfs(
        this.T.twistMove[t * 18 + m],
        this.T.flipMove[f * 18 + m],
        this.T.sliceMove[s * 18 + m],
        depth + 1, maxD1, face,
      );
      this.seq.pop();
      if (this.aborted) return;
    }
  }

  // Phase 2: shortest completion within `limit` (iterative deepening from
  // the pruning lower bound), or null. A call that spends more than p2cap
  // nodes is abandoned (returns null) so one bad phase-1 state cannot eat
  // the whole budget.
  private phase2(corn: number, edge: number, sp: number, limit: number): number[] | null {
    if (limit < 0) return null;
    const lb = Math.max(this.T.cornSlicePrune[corn * 24 + sp], this.T.edgeSlicePrune[edge * 24 + sp]);
    this.p2nodes = 0;
    this.p2abort = false;
    for (let d = lb; d <= limit; d++) {
      this.p2seq.length = 0;
      if (this.p2dfs(corn, edge, sp, 0, d, -1)) return this.p2seq.slice();
      if (this.aborted || this.p2abort) return null;
    }
    return null;
  }

  private p2dfs(corn: number, edge: number, sp: number, depth: number, limit: number, prevFace: number): boolean {
    this.nodes++;
    this.p2nodes++;
    if (this.nodes > this.budget) { this.aborted = true; return false; }
    if (this.p2nodes > this.p2cap) { this.p2abort = true; return false; }
    if (corn === 0 && edge === 0 && sp === 0) return true;
    if (depth === limit) return false;
    const h = Math.max(this.T.cornSlicePrune[corn * 24 + sp], this.T.edgeSlicePrune[edge * 24 + sp]);
    if (depth + h > limit) return false;
    for (let pm = 0; pm < 10; pm++) {
      const mv = PHASE2_MOVES[pm];
      const face = MOVE_FACE[mv];
      if (face === prevFace) continue;
      if (prevFace === 0 && face === 3) continue;
      if (prevFace === 1 && face === 4) continue;
      if (prevFace === 2 && face === 5) continue;
      this.p2seq.push(mv);
      if (this.p2dfs(
        this.T.cornMove[corn * 18 + mv],
        this.T.edgeMove[edge * 10 + pm],
        this.T.slicePermMove[sp * 10 + pm],
        depth + 1, limit, face,
      )) return true;
      this.p2seq.pop();
      if (this.aborted || this.p2abort) return false;
    }
    return false;
  }
}
