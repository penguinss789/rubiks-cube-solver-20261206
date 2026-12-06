// main.ts -- Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver" bounty.
// A Kociemba two-phase solver written from scratch in plain JavaScript (zero dependencies).
// Node 22 runs it as `node main.ts`. Deterministic: the search is budgeted by node count
// only -- no wall clock, no randomness, no environment-dependent variation -- so two runs
// on the same set write byte-identical outputs.
//
// Method (from Kociemba's two-phase theory, implemented here independently):
//   Phase 1 drives the cube into the subgroup G1 (corner orientation 0, edge orientation 0,
//   the four UD-slice edges in the slice) using the coordinates twist (3^7), flip (2^11)
//   and slice (C(12,4)); phase 2 finishes inside G1 using corner permutation (8!),
//   UD-edge permutation (8!) and slice-edge permutation (4!). Pruning tables are built
//   at startup by breadth-first search. The search is iterative deepening on the phase-1
//   depth, running a phase-2 IDA* from every distinct G1 state reached, keeping the
//   shortest total solution found within a fixed node budget per cube.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Move definitions follow the kit's generator/subject/cube.mjs (the competition's
// interface: the six face turns as cubie permutations and orientation changes, and
// the 54-facelet Kociemba order U,R,F,D,L,B). Everything else below is my own code.

const FACES = 'URFDLB';
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

// The six face turns, in the order U, R, F, D, L, B.
const BASIC_CP = [
  [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB],
  [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR],
  [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB],
  [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR],
  [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB],
  [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL],
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR],
  [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR],
  [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR],
  [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR],
  [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR],
  [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB],
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet indices of each corner / edge (Kociemba order: faces U,R,F,D,L,B, 9 each).
const fIdx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The 18 moves as flat cubie tables: move m = face*3 + power (0 quarter, 1 half, 2 counter). */
let MV_CP, MV_CO, MV_EP, MV_EO;

/** Parse a 54-letter facelet string into a cubie state, or null if it names no cube. */
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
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
    ep[i] = j;
    eo[i] = o;
  }
  const cube = { cp, co, ep, eo };
  if (toFacelets(cube) !== s) return null;
  return cube;
}

/** The facelet string of a cubie state. */
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

/** Apply move m to a cubie state (returns a new state). */
function applyMoveToCube(c, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const s = MV_CP[m * 8 + to];
    cp[to] = c.cp[s];
    co[to] = (c.co[s] + MV_CO[m * 8 + to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const s = MV_EP[m * 12 + to];
    ep[to] = c.ep[s];
    eo[to] = (c.eo[s] + MV_EO[m * 12 + to]) % 2;
  }
  return { cp, co, ep, eo };
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const cnk = (n, k) => {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};

/** Lehmer code of a permutation (values 0..n-1, all distinct). */
function permIndex(p) {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

function indexToPerm(idx, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    out[i] = avail[q];
    avail.splice(q, 1);
    idx -= q * f;
  }
}

function decodeTwist(t, co) {
  let s = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = t % 3;
    t = (t / 3) | 0;
    s += co[i];
  }
  co[7] = (3 - (s % 3)) % 3;
}

function encodeTwist(co) {
  let idx = 0;
  for (let i = 6; i >= 0; i--) idx = idx * 3 + co[i];
  return idx;
}

function decodeFlip(f, eo) {
  let s = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = f & 1;
    f >>= 1;
    s += eo[i];
  }
  eo[11] = s & 1;
}

function encodeFlip(eo) {
  let idx = 0;
  for (let i = 10; i >= 0; i--) idx = (idx << 1) | eo[i];
  return idx;
}

/** Slice coordinate: combination index of the 4 positions holding slice edges (8..11). */
function encodeSlicePos(pos) {
  return cnk(pos[0], 1) + cnk(pos[1], 2) + cnk(pos[2], 3) + cnk(pos[3], 4);
}

function decodeSlice(s, pos) {
  let rem = s;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (cnk(p + 1, k) <= rem) p++;
    pos[k - 1] = p;
    rem -= cnk(p, k);
  }
}

function encodeSlice(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return encodeSlicePos(pos);
}

// The slice coordinate of the solved cube: slice edges at positions 8,9,10,11.
const SLICE_SOLVED = 494;

// ---------------------------------------------------------------- move tables
let TWIST_MOVE, FLIP_MOVE, SLICE_MOVE, CP_MOVE, EP_MOVE, SP_MOVE;
/** Phase-2 moves only: U,U2,U', D,D2,D', R2, L2, F2, B2. */
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

function buildMoveTables() {
  // Compose the 18 moves from the six face turns.
  MV_CP = new Int8Array(18 * 8);
  MV_CO = new Int8Array(18 * 8);
  MV_EP = new Int8Array(18 * 12);
  MV_EO = new Int8Array(18 * 12);
  for (let f = 0; f < 6; f++) {
    let cp = BASIC_CP[f].slice(), co = BASIC_CO[f].slice(), ep = BASIC_EP[f].slice(), eo = BASIC_EO[f].slice();
    for (let p = 0; p < 3; p++) {
      const m = f * 3 + p;
      for (let i = 0; i < 8; i++) {
        MV_CP[m * 8 + i] = cp[i];
        MV_CO[m * 8 + i] = co[i];
      }
      for (let i = 0; i < 12; i++) {
        MV_EP[m * 12 + i] = ep[i];
        MV_EO[m * 12 + i] = eo[i];
      }
      const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
      for (let to = 0; to < 8; to++) {
        const s = BASIC_CP[f][to];
        ncp[to] = cp[s];
        nco[to] = (co[s] + BASIC_CO[f][to]) % 3;
      }
      for (let to = 0; to < 12; to++) {
        const s = BASIC_EP[f][to];
        nep[to] = ep[s];
        neo[to] = (eo[s] + BASIC_EO[f][to]) % 2;
      }
      cp = ncp;
      co = nco;
      ep = nep;
      eo = neo;
    }
  }

  TWIST_MOVE = new Int16Array(2187 * 18);
  {
    const co = new Array(8), nc = new Array(8);
    for (let t = 0; t < 2187; t++) {
      decodeTwist(t, co);
      for (let m = 0; m < 18; m++) {
        for (let to = 0; to < 8; to++) nc[to] = (co[MV_CP[m * 8 + to]] + MV_CO[m * 8 + to]) % 3;
        TWIST_MOVE[t * 18 + m] = encodeTwist(nc);
      }
    }
  }

  FLIP_MOVE = new Int16Array(2048 * 18);
  {
    const eo = new Array(12), ne = new Array(12);
    for (let f = 0; f < 2048; f++) {
      decodeFlip(f, eo);
      for (let m = 0; m < 18; m++) {
        for (let to = 0; to < 12; to++) ne[to] = (eo[MV_EP[m * 12 + to]] + MV_EO[m * 12 + to]) % 2;
        FLIP_MOVE[f * 18 + m] = encodeFlip(ne);
      }
    }
  }

  SLICE_MOVE = new Int16Array(495 * 18);
  {
    const pos = new Array(4), npos = [];
    for (let s = 0; s < 495; s++) {
      decodeSlice(s, pos);
      for (let m = 0; m < 18; m++) {
        npos.length = 0;
        for (let to = 0; to < 12; to++) {
          const src = MV_EP[m * 12 + to];
          if (src === pos[0] || src === pos[1] || src === pos[2] || src === pos[3]) npos.push(to);
        }
        SLICE_MOVE[s * 18 + m] = encodeSlicePos(npos);
      }
    }
  }

  CP_MOVE = new Uint16Array(40320 * 10);
  {
    const cp = new Array(8), nc = new Array(8);
    for (let c = 0; c < 40320; c++) {
      indexToPerm(c, 8, cp);
      for (let k = 0; k < 10; k++) {
        const m = P2[k];
        for (let to = 0; to < 8; to++) nc[to] = cp[MV_CP[m * 8 + to]];
        CP_MOVE[c * 10 + k] = permIndex(nc);
      }
    }
  }

  EP_MOVE = new Uint16Array(40320 * 10);
  {
    const e = new Array(8), ne = new Array(8);
    for (let c = 0; c < 40320; c++) {
      indexToPerm(c, 8, e);
      for (let k = 0; k < 10; k++) {
        const m = P2[k];
        for (let to = 0; to < 8; to++) ne[to] = e[MV_EP[m * 12 + to]];
        EP_MOVE[c * 10 + k] = permIndex(ne);
      }
    }
  }

  SP_MOVE = new Int8Array(24 * 10);
  {
    const s = new Array(4), ns = new Array(4);
    for (let c = 0; c < 24; c++) {
      indexToPerm(c, 4, s);
      for (let k = 0; k < 10; k++) {
        const m = P2[k];
        for (let i = 0; i < 4; i++) ns[i] = s[MV_EP[m * 12 + 8 + i] - 8];
        SP_MOVE[c * 10 + k] = permIndex(ns);
      }
    }
  }
}

// ---------------------------------------------------------------- pruning tables
let SLICE_TWIST_PRUN, SLICE_FLIP_PRUN, SLICE_CORNER_PRUN, SLICE_EDGE_PRUN;

function bfsSliceTwist() {
  const N = 495 * 2187;
  const prun = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  const start = SLICE_SOLVED * 2187;
  prun[start] = 0;
  q[0] = start;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s] + 1;
    const sl = (s / 2187) | 0, tw = s % 2187;
    const sb = sl * 18, tb = tw * 18;
    for (let m = 0; m < 18; m++) {
      const ns = SLICE_MOVE[sb + m] * 2187 + TWIST_MOVE[tb + m];
      if (prun[ns] < 0) {
        prun[ns] = d;
        q[tail++] = ns;
      }
    }
  }
  return prun;
}

function bfsSliceFlip() {
  const N = 495 * 2048;
  const prun = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  const start = SLICE_SOLVED * 2048;
  prun[start] = 0;
  q[0] = start;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s] + 1;
    const sl = (s / 2048) | 0, fl = s % 2048;
    const sb = sl * 18, fb = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ns = SLICE_MOVE[sb + m] * 2048 + FLIP_MOVE[fb + m];
      if (prun[ns] < 0) {
        prun[ns] = d;
        q[tail++] = ns;
      }
    }
  }
  return prun;
}

function bfsSliceCorner() {
  const N = 24 * 40320;
  const prun = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  prun[0] = 0;
  q[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s] + 1;
    const sp = (s / 40320) | 0, cp = s % 40320;
    const sb = sp * 10, cb = cp * 10;
    for (let k = 0; k < 10; k++) {
      const ns = SP_MOVE[sb + k] * 40320 + CP_MOVE[cb + k];
      if (prun[ns] < 0) {
        prun[ns] = d;
        q[tail++] = ns;
      }
    }
  }
  return prun;
}

function bfsSliceEdge() {
  const N = 24 * 40320;
  const prun = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  prun[0] = 0;
  q[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s] + 1;
    const sp = (s / 40320) | 0, ep = s % 40320;
    const sb = sp * 10, eb = ep * 10;
    for (let k = 0; k < 10; k++) {
      const ns = SP_MOVE[sb + k] * 40320 + EP_MOVE[eb + k];
      if (prun[ns] < 0) {
        prun[ns] = d;
        q[tail++] = ns;
      }
    }
  }
  return prun;
}

function buildPruningTables() {
  SLICE_TWIST_PRUN = bfsSliceTwist();
  SLICE_FLIP_PRUN = bfsSliceFlip();
  SLICE_CORNER_PRUN = bfsSliceCorner();
  SLICE_EDGE_PRUN = bfsSliceEdge();
}

// ---------------------------------------------------------------- search
// Node budgets only (never the wall clock) so the output is fully deterministic.
// A cube is solved by iterative deepening on the phase-1 depth (0..12): every distinct
// G1 state reached gets a phase-2 IDA* search, and the shortest total found wins.
// Two consecutive moves on one face are never tried (they combine into one move), and
// opposite faces appear only in canonical order (U before D, R before L, F before B),
// which cannot remove a shortest solution since opposite face turns commute.

const NODE_BUDGET = 3000000; // nodes per cube, main pass
const P2_CALL_CAP = 150000; // nodes allowed for one phase-2 call in the main pass
const FALLBACK_BUDGET = 30000000; // nodes per cube if the main pass found nothing
const FALLBACK_P2_CAP = 2000000;

let nodes = 0; // nodes spent on the current cube
let nodeBudget = NODE_BUDGET;
let p2CallCap = P2_CALL_CAP;
let p2CallStart = 0;
let aborted = false; // node budget exhausted
let p2Abort = false; // one phase-2 call hit its cap
let bestMoves = null;
let bestLen = 31;
let foundD2 = 0;
let seenG1 = null;

// Phase-1 search state, one level per depth (0..12).
const D1_LEVELS = 13;
const lvCp = new Int8Array(D1_LEVELS * 8);
const lvCo = new Int8Array(D1_LEVELS * 8);
const lvEp = new Int8Array(D1_LEVELS * 12);
const lvEo = new Int8Array(D1_LEVELS * 12);
const lvTw = new Int16Array(D1_LEVELS);
const lvFl = new Int16Array(D1_LEVELS);
const lvSl = new Int16Array(D1_LEVELS);
const path1 = new Int8Array(D1_LEVELS);

// Phase-2 search state, one level per depth (0..18).
const D2_LEVELS = 19;
const p2cp = new Int32Array(D2_LEVELS);
const p2ep = new Int32Array(D2_LEVELS);
const p2sp = new Int32Array(D2_LEVELS);
const path2 = new Int8Array(D2_LEVELS);

/** Write the cubie state of level d+1 by applying move m to level d. */
function applyMove(d, m) {
  const b8 = d * 8, n8 = b8 + 8, b12 = d * 12, n12 = b12 + 12;
  const mb8 = m * 8, mb12 = m * 12;
  for (let to = 0; to < 8; to++) {
    const f = MV_CP[mb8 + to];
    lvCp[n8 + to] = lvCp[b8 + f];
    lvCo[n8 + to] = (lvCo[b8 + f] + MV_CO[mb8 + to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const f = MV_EP[mb12 + to];
    lvEp[n12 + to] = lvEp[b12 + f];
    lvEo[n12 + to] = (lvEo[b12 + f] + MV_EO[mb12 + to]) % 2;
  }
}

/** Phase-2 coordinates (corner perm, UD-edge perm, slice-edge perm) of level d. */
function g1Coords(d) {
  const b8 = d * 8, b12 = d * 12;
  const cpA = new Array(8), epA = new Array(8), spA = new Array(4);
  for (let i = 0; i < 8; i++) {
    cpA[i] = lvCp[b8 + i];
    epA[i] = lvEp[b12 + i];
  }
  for (let i = 0; i < 4; i++) spA[i] = lvEp[b12 + 8 + i] - 8;
  return [permIndex(cpA), permIndex(epA), permIndex(spA)];
}

function h1(tw, fl, sl) {
  return Math.max(SLICE_TWIST_PRUN[sl * 2187 + tw], SLICE_FLIP_PRUN[sl * 2048 + fl]);
}

function h2(cp, ep, sp) {
  return Math.max(SLICE_CORNER_PRUN[sp * 40320 + cp], SLICE_EDGE_PRUN[sp * 40320 + ep]);
}

/** Phase-2 IDA* from one G1 state; updates bestMoves/bestLen when it improves. */
function phase2(d1, cp0, ep0, sp0) {
  const h = h2(cp0, ep0, sp0);
  const lim2 = Math.min(bestLen - 1 - d1, 18);
  if (h > lim2) return;
  p2cp[0] = cp0;
  p2ep[0] = ep0;
  p2sp[0] = sp0;
  p2CallStart = nodes;
  for (let d2 = h; d2 <= lim2; d2++) {
    p2Abort = false;
    if (dfs2(0, d2, -1)) {
      bestLen = d1 + foundD2;
      bestMoves = [];
      for (let i = 0; i < d1; i++) bestMoves.push(path1[i]);
      for (let i = 0; i < foundD2; i++) bestMoves.push(path2[i]);
      return;
    }
    if (aborted || p2Abort) return;
    if (nodes - p2CallStart > p2CallCap) return;
  }
}

function dfs2(d, limit, lastFace) {
  if (aborted || p2Abort) return false;
  const cp = p2cp[d], ep = p2ep[d], sp = p2sp[d];
  if (cp === 0 && ep === 0 && sp === 0) {
    foundD2 = d;
    return true;
  }
  if (nodes - p2CallStart > p2CallCap) {
    p2Abort = true;
    return false;
  }
  if (d + h2(cp, ep, sp) > limit) return false;
  if (d === limit) return false;
  for (let k = 0; k < 10; k++) {
    if (aborted || p2Abort) return false;
    const m = P2[k];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0) {
      const opp = (lastFace + 3) % 6;
      if (face === opp && face < lastFace) continue;
    }
    const ncp = CP_MOVE[cp * 10 + k];
    const nep = EP_MOVE[ep * 10 + k];
    const nsp = SP_MOVE[sp * 10 + k];
    if (d + 1 + h2(ncp, nep, nsp) > limit) continue;
    p2cp[d + 1] = ncp;
    p2ep[d + 1] = nep;
    p2sp[d + 1] = nsp;
    path2[d] = m;
    nodes++;
    if (nodes >= nodeBudget) {
      aborted = true;
      return false;
    }
    if (dfs2(d + 1, limit, face)) return true;
  }
  return false;
}

/** Phase-1 DFS to `limit`, running phase 2 from every distinct G1 state reached. */
function dfs1(d, limit, lastFace) {
  if (aborted) return;
  const tw = lvTw[d], fl = lvFl[d], sl = lvSl[d];
  if (d + h1(tw, fl, sl) > limit) return;
  if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) {
    const coords = g1Coords(d);
    const cp = coords[0], ep = coords[1], sp = coords[2];
    const key = cp * 967680 + ep * 24 + sp;
    if (!seenG1.has(key)) {
      seenG1.add(key);
      if (d + h2(cp, ep, sp) < bestLen) phase2(d, cp, ep, sp);
    }
    if (d === limit || aborted) return;
  } else if (d === limit) {
    return;
  }
  for (let m = 0; m < 18; m++) {
    if (aborted) return;
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0) {
      const opp = (lastFace + 3) % 6;
      if (face === opp && face < lastFace) continue;
    }
    const ntw = TWIST_MOVE[tw * 18 + m];
    const nfl = FLIP_MOVE[fl * 18 + m];
    const nsl = SLICE_MOVE[sl * 18 + m];
    if (d + 1 + h1(ntw, nfl, nsl) > limit) continue;
    applyMove(d, m);
    lvTw[d + 1] = ntw;
    lvFl[d + 1] = nfl;
    lvSl[d + 1] = nsl;
    path1[d] = m;
    nodes++;
    if (nodes >= nodeBudget) {
      aborted = true;
      return;
    }
    dfs1(d + 1, limit, face);
  }
}

function runSearch() {
  for (let lim = 0; lim <= 12; lim++) {
    if (lim >= bestLen) break;
    if (aborted) break;
    dfs1(0, lim, -1);
  }
}

/** Solve one cube; returns a move list, or null when no solution was found. */
function solveCube(cube) {
  for (let i = 0; i < 8; i++) {
    lvCp[i] = cube.cp[i];
    lvCo[i] = cube.co[i];
  }
  for (let i = 0; i < 12; i++) {
    lvEp[i] = cube.ep[i];
    lvEo[i] = cube.eo[i];
  }
  lvTw[0] = encodeTwist(cube.co);
  lvFl[0] = encodeFlip(cube.eo);
  lvSl[0] = encodeSlice(cube.ep);
  bestMoves = null;
  bestLen = 31;
  seenG1 = new Set();
  nodes = 0;
  aborted = false;
  nodeBudget = NODE_BUDGET;
  p2CallCap = P2_CALL_CAP;
  runSearch();
  if (bestMoves === null) {
    // Guaranteed-solution pass: same search, much larger node budget.
    nodes = 0;
    aborted = false;
    seenG1 = new Set();
    bestLen = 31;
    nodeBudget = FALLBACK_BUDGET;
    p2CallCap = FALLBACK_P2_CAP;
    runSearch();
  }
  if (bestMoves !== null && verifySolution(cube, bestMoves)) return bestMoves;
  return null;
}

/** True when applying `moves` to `cube` leaves it solved. */
function verifySolution(cube, moves) {
  let c = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
  for (const m of moves) c = applyMoveToCube(c, m);
  return isSolved(c);
}

// ---------------------------------------------------------------- driver
buildMoveTables();
buildPruningTables();

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(IN_DIR, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
for (const id of ids) {
  let moves = [];
  try {
    const text = readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim();
    const cube = parseFacelets(text);
    if (cube) {
      const sol = solveCube(cube);
      if (sol !== null) moves = sol;
    }
  } catch {
    moves = [];
  }
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
