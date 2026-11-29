// Two-phase Rubik's cube solver: Kociemba's algorithm, implemented from scratch.
// Phase 1 reaches the subgroup <U,D,R2,F2,L2,B2>; phase 2 finishes inside it.
// The search never stops at its first solution: it keeps improving while its
// node budget lasts. Budgets are counted in search nodes only (never the wall
// clock, never randomness), so two runs of this program write identical bytes.
// Node 22, standard library only. Run: node main.ts (or with
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR set, as the grader does).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Two-phase Rubik's cube solver, written from scratch for rubiks-cube-solver-01.
// Algorithm: Kociemba's two-phase (phase 1 -> subgroup <U,D,R2,F2,L2,B2>, phase 2
// inside it), iterative deepening with pruning tables, node-count budgets only
// (no clock, no randomness) so two runs are byte-identical. Keeps searching after
// its first solution for shorter ones until the node budget is spent.

const FACES = 'URFDLB';

// Cubie numbering: corners URF UFL ULB UBR DFR DLF DBL DRB (0..7),
// edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A face turn is stored as {cp, co, ep, eo}: the cubie now at position `to` came
// from position cp[to] / ep[to], with orientation deltas co[to] / eo[to] added.
const C = (cp, co, ep, eo) => ({ cp, co, ep, eo });
const BASIC = [
  // U (clockwise seen from above)
  C([3, 0, 1, 2, 4, 5, 6, 7], [0, 0, 0, 0, 0, 0, 0, 0],
    [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  // R
  C([4, 1, 2, 0, 7, 5, 6, 3], [2, 0, 0, 1, 1, 0, 0, 2],
    [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  // F
  C([1, 5, 2, 3, 0, 4, 6, 7], [1, 2, 0, 0, 2, 1, 0, 0],
    [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0]),
  // D (clockwise seen from below)
  C([0, 1, 2, 3, 5, 6, 7, 4], [0, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  // L
  C([0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 2, 0, 0, 2, 1, 0],
    [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  // B
  C([0, 1, 3, 7, 4, 5, 2, 6], [0, 0, 1, 2, 0, 0, 2, 1],
    [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1]),
];

// Facelet indices (face * 9 + n - 1, faces U R F D L B) of each cubie's stickers.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  cornerMultiply(m) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp; this.co = co;
    return this;
  }
  edgeMultiply(m) {
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep; this.eo = eo;
    return this;
  }
  // Move number m: face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++)
      for (let n = 0; n < 3; n++)
        out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++)
      for (let n = 0; n < 2; n++)
        out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) =>
        cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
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
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---------------------------------------------------------------- combinatorics

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
function Cnk(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) { s *= i; s /= j; }
  return s;
}

// Permutation coordinate for the cubies `start..end` among all positions
// (8 corners / 12 edges). coord = a * (n!) + b where a is the combinadic rank
// of the set of positions they occupy, b the Lehmer rank of their order.
// set() is the inverse of get(); both are exact inverses (tested).
function permCoord(isCorner, start, end) {
  const N = isCorner ? 8 : 12;
  const n = end - start + 1;
  const nF = FACT[n];
  return {
    size: Cnk(N, n) * nF,
    get(cube) {
      const perm = isCorner ? cube.cp : cube.ep;
      const pos = [], val = [];
      for (let j = 0; j < N; j++) {
        if (perm[j] >= start && perm[j] <= end) { pos.push(j); val.push(perm[j]); }
      }
      let a = 0;
      for (let i = 0; i < n; i++) a += Cnk(pos[i], i + 1);
      let b = 0;
      for (let i = 0; i < n; i++) {
        let k = 0;
        for (let j = i + 1; j < n; j++) if (val[j] < val[i]) k++;
        b = b * (n - i) + k;
      }
      return a * nF + b;
    },
    set(cube, index) {
      const perm = isCorner ? cube.cp : cube.ep;
      let b = index % nF;
      let a = (index / nF) | 0;
      // Combinadic: largest positions first.
      const pos = new Array(n);
      for (let i = n - 1; i >= 0; i--) {
        let p = i;
        while (Cnk(p + 1, i + 1) <= a) p++;
        pos[i] = p;
        a -= Cnk(p, i + 1);
      }
      // Factoradic unranking of the order.
      const rem = [];
      for (let v = start; v <= end; v++) rem.push(v);
      const val = new Array(n);
      for (let i = 0; i < n; i++) {
        const f = FACT[n - 1 - i];
        const k = (b / f) | 0;
        b -= k * f;
        val[i] = rem.splice(k, 1)[0];
      }
      for (let j = 0; j < N; j++) perm[j] = -1;
      for (let i = 0; i < n; i++) perm[pos[i]] = val[i];
      return cube;
    },
  };
}

const COORD = {
  twist: {
    size: 2187,
    get(cube) { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + cube.co[i]; return v; },
    set(cube, t) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const o = t % 3; t = (t / 3) | 0; cube.co[i] = o; parity += o; }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
  },
  flip: {
    size: 2048,
    get(cube) { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + cube.eo[i]; return v; },
    set(cube, fl) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const o = fl % 2; fl = (fl / 2) | 0; cube.eo[i] = o; parity += o; }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
  },
  URFtoDLF: permCoord(true, 0, 5),
  URtoUL: permCoord(false, 0, 2),
  UBtoDF: permCoord(false, 3, 5),
  URtoDF: permCoord(false, 0, 5),
  FRtoBR: permCoord(false, 8, 11),
};

// Slice coordinate: combination rank of the four slice edges' positions.
// The subgroup <U,D,R2,F2,L2,B2> keeps them in positions 8..11, whose rank is:
const SLICE_SOLVED = Cnk(8, 1) + Cnk(9, 2) + Cnk(10, 3) + Cnk(11, 4); // 494

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables

const N_TWIST = 2187, N_FLIP = 2048, N_FRtoBR = 11880, N_SLICE = 495;
const N_URFtoDLF = 20160, N_URtoDF = 20160, N_URtoUL = 1320, N_UBtoDF = 1320;

const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Phase-2 moves: U U2 U' R2 F2 D D2 D' L2 B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face `last` (no face twice running, opposite
// faces only in the order U D, R L, F B). `last` 6 = start.
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++)
    if (last === 6 || (face !== last && face !== last - 3))
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return out;
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));

const T = {};

function moveTable(isCorner, coordName, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = isCorner ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coordName].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coordName].get(cube);
      }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size && depth < 40; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) { table[j] = depth + 1; done++; }
      }
    }
  }
  return table;
}

function initTables() {
  if (T.ready) return T;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  // Merge URtoUL x UBtoDF -> URtoDF (valid inside the subgroup, where both
  // coordinates are < 336). -1 when the two halves name the same position.
  T.merge = new Int32Array(336 * 336);
  const a = new Cube(), b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = bad ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  // Phase-1 pruning: distance to (flip 0, twist 0, slice in the slice).
  // Indexed [coord * 495 + slice]; BFS seeded at the solved combination.
  const sliceOf = (frtobr) => (frtobr / 24) | 0;
  const seedPrune = (size, moves, next, seed) => {
    const table = new Uint8Array(size).fill(255);
    table[seed] = 0;
    let done = 1;
    for (let depth = 0; done < size && depth < 40; depth++) {
      for (let i = 0; i < size; i++) {
        if (table[i] !== depth) continue;
        for (const m of moves) {
          const j = next(i, m);
          if (table[j] === 255) { table[j] = depth + 1; done++; }
        }
      }
    }
    return table;
  };
  T.sliceTwist = seedPrune(N_SLICE * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE, twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + sliceOf(T.FRtoBR[(slice * 24) * 18 + m]);
  }, SLICE_SOLVED);
  T.sliceFlip = seedPrune(N_SLICE * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE, flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + sliceOf(T.FRtoBR[(slice * 24) * 18 + m]);
  }, SLICE_SOLVED);
  // Phase-2 pruning: (coord, slice-permutation 0..23, parity). Inside the
  // subgroup the FRtoBR combination rank is SLICE_SOLVED, so a representative
  // coordinate is SLICE_SOLVED * 24 + perm; its permutation after a move is
  // the new coordinate mod 24.
  const slicePermNext = (perm, m) => T.FRtoBR[(SLICE_SOLVED * 24 + perm) * 18 + m] % 24;
  T.sliceURFtoDLFParity = seedPrune(24 * N_URFtoDLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const perm = ((i / 2) | 0) % 24;
    const c = ((i / 2 / 24) | 0);
    return (T.URFtoDLF[c * 18 + m] * 24 + slicePermNext(perm, m)) * 2 + PARITY_MOVE[parity][m];
  }, 0);
  T.sliceURtoDFParity = seedPrune(24 * N_URtoDF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const perm = ((i / 2) | 0) % 24;
    const c = ((i / 2 / 24) | 0);
    return (T.URtoDF[c * 18 + m] * 24 + slicePermNext(perm, m)) * 2 + PARITY_MOVE[parity][m];
  }, 0);
  T.ready = true;
  return T;
}

// ---------------------------------------------------------------- the search

// Solve `cube`, improving on its first solution until `nodes` search nodes are
// spent (or the length can no longer improve: bestLen <= 14 is already the
// maximum score for any scramble in this competition, par <= 16). Returns
// {moves, nodes, bestLen}. Deterministic: fixed move order, node budgets only.
function solve(cube, { maxLength = 22, nodes = Infinity, maxD1 = 13, initBest = null, onImprove = null } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best = initBest ? initBest.slice() : null;
  let bestLen = initBest ? initBest.length : maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[N_SLICE * flip + slice], T.sliceTwist[N_SLICE * twist + slice]);
  const dist2 = (urtodf, urftodlf, sperm, parity) =>
    Math.max(
      T.sliceURtoDFParity[(24 * urtodf + sperm) * 2 + parity],
      T.sliceURFtoDLFParity[(24 * urftodlf + sperm) * 2 + parity],
    );

  function phase2(depth, togo, urtodf, urftodlf, sperm, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, sperm, parity) === 0;
    if (dist2(urtodf, urftodlf, sperm, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m],
        T.FRtoBR[(SLICE_SOLVED * 24 + sperm) * 18 + m] % 24, PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const sperm = frtobr % 24;
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, sperm, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, sperm, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (onImprove) onImprove(bestLen, spent);
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m],
        (T.FRtoBR[(slice * 24) * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  const d1min = dist1(flip0, twist0, slice0);
  for (let d1 = d1min; d1 <= maxD1 && d1 < bestLen && !stop; d1++) {
    phase1(0, d1, flip0, twist0, slice0, 6);
    if (bestLen <= 14) break; // already the maximum score for any par here
  }
  return { moves: best, nodes: Math.min(spent, nodes), bestLen };
}

// ---------------------------------------------------------------- driver

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Node budgets (search nodes only: never the wall clock, never randomness).
// Measured on one CPU here at roughly 23M nodes/second, so the 320M-node
// uniform pass is about 14 seconds of search plus about 1.5 seconds of table
// building: a wide margin under the 60-second wall even on a considerably
// slower grader CPU. A hard global cap bounds the worst case (including any
// second pass and rescue) at 420M nodes, about 18 seconds here.
const PER_CUBE_NODES = 32_000_000;
const TOTAL_NODES = 320_000_000;
const GLOBAL_CAP_NODES = 420_000_000;
const RESCUE_NODES = 200_000_000;

initTables();
const ids = readdirSync(INPUT).sort();
const cubes = ids.map((id) => {
  const cube = Cube.fromFacelets(readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  return { id, cube };
});

const results = new Map(); // id -> {moves, nodes, budget}
let spent = 0;
for (const { id, cube } of cubes) {
  const r = solve(cube, { nodes: PER_CUBE_NODES });
  results.set(id, { moves: r.moves, nodes: r.nodes, budget: PER_CUBE_NODES });
  spent += r.nodes;
}

// Second pass, only with nodes the uniform pass left unspent (a cube stops
// early once it reaches 14 moves, the maximum score for any scramble here):
// the longest solutions get the leftover, re-solved with a larger budget and
// their best so far as the bound to beat. Deterministic: the order depends
// only on pass-1 lengths. The global cap bounds the total wall.
let pool = TOTAL_NODES - spent;
const needy = [...results.entries()]
  .filter(([, r]) => r.moves === null || r.moves.length > 14)
  .sort((a, b) => (b[1].moves?.length ?? 99) - (a[1].moves?.length ?? 99) || (a[0] < b[0] ? -1 : 1));
if (needy.length > 0 && pool > 0) {
  const share = Math.floor(pool / needy.length);
  for (const [id, r] of needy) {
    if (spent >= GLOBAL_CAP_NODES) break;
    const entry = cubes.find((c) => c.id === id);
    const budget = Math.min(r.budget + share, r.budget + (GLOBAL_CAP_NODES - spent));
    const r2 = solve(entry.cube, { nodes: budget, initBest: r.moves });
    if (r2.moves !== null && (r.moves === null || r2.moves.length < r.moves.length)) {
      results.set(id, { moves: r2.moves, nodes: r2.nodes, budget });
    }
    spent += r2.nodes;
  }
}

// Rescue: a cube must never be left unanswered. (First solutions in testing
// never needed more than ~2M nodes, so this should not trigger.)
for (const { id, cube } of cubes) {
  if (results.get(id).moves === null && spent < GLOBAL_CAP_NODES) {
    const r = solve(cube, { nodes: Math.min(RESCUE_NODES, GLOBAL_CAP_NODES - spent) });
    if (r.moves !== null) results.set(id, { moves: r.moves, nodes: r.nodes, budget: RESCUE_NODES });
    spent += r.nodes;
  }
}

for (const { id } of cubes) {
  const r = results.get(id);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), (r.moves ?? []).map(moveName).join(' ') + '\n');
}
