// Rubik's cube solver for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty.
// Written from scratch as a Kociemba two-phase search (phase 1 reaches <U,D,R2,L2,F2,B2>, phase 2 solves inside it),
// with exact pruning tables built at start-up. Phase 1 is enumerated by depth, and every phase-1 end is completed by
// the shortest phase 2 that fits the best total so far. Search effort is counted in nodes, never in time, so the same
// input always gives the same answer. Licence: MIT (see LICENSE).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;

// Cubie model: corners URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL UB DR DF DL DB FR FL BL BR.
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

const Z8 = [0, 0, 0, 0, 0, 0, 0, 0];
const Z12 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
// The six quarter turns U R F D L B (a piece moves into each slot from slot cp[slot] or ep[slot]).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: Z8, ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: Z12 },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: Z12 },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: Z8, ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: Z12 },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: Z12 },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// State algebra: a * b means turn a, then turn b. Move m = 3 * face + k: k 0 is a quarter turn, 1 a half, 2 a counter-quarter.
const mul = (a, b) => {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = b.cp[to]; cp[to] = a.cp[from]; co[to] = (a.co[from] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = b.ep[to]; ep[to] = a.ep[from]; eo[to] = (a.eo[from] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
};
const SOLVED = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: Z8.slice(), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: Z12.slice() };
const MOVES = [];
for (let face = 0; face < 6; face++) {
  let s = SOLVED;
  for (let k = 0; k < 3; k++) { s = mul(s, BASIC[face]); MOVES[3 * face + k] = s; }
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Facelet string (cube.txt) to cubie state. Returns null when the string names no cube.
export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]], c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0) return null;
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const c0 = s[EDGE_FACELET[i][0]], c1 = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((cc) => cc[0] === c0 && cc[1] === c1);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((cc) => cc[0] === c1 && cc[1] === c0); o = 1; }
    if (j < 0) return null;
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

const applyState = (st, m) => mul(st, m);
const isSolved = (st) => st.cp.every((v, i) => v === i) && st.co.every((v) => v === 0)
  && st.ep.every((v, i) => v === i) && st.eo.every((v) => v === 0);

// ---------------------------------------------------------------- coordinates
const TW_N = 2187, FL_N = 2048, SL_N = 495, PERM8 = 40320, PERM4 = 24;
const twistOf = (co) => { let t = 0; for (let i = 6; i >= 0; i--) t = 3 * t + co[i]; return t; };
const twistDecode = (t) => {
  const co = new Array(8); let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t - co[i]) / 3; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
};
const flipOf = (eo) => { let t = 0; for (let i = 10; i >= 0; i--) t = 2 * t + eo[i]; return t; };
const flipDecode = (t) => {
  const eo = new Array(12); let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = t & 1; t >>= 1; s += eo[i]; }
  eo[11] = s & 1;
  return eo;
};
// Slice coordinate: which 4 slots hold the UD-slice edges (ids 8..11), as a 12-bit mask ranked 0..494. Mask 0xF00 is 0.
const SL_MASK = [];
const SL_IDX = new Int16Array(4096).fill(-1);
SL_MASK.push(0xf00); SL_IDX[0xf00] = 0;
for (let mask = 0; mask < 4096; mask++) {
  let pc = 0; for (let b = mask; b; b &= b - 1) pc++;
  if (pc === 4 && mask !== 0xf00) { SL_IDX[mask] = SL_MASK.length; SL_MASK.push(mask); }
}
const sliceMaskOf = (ep) => { let m = 0; for (let s = 0; s < 12; s++) if (ep[s] >= 8) m |= 1 << s; return m; };

// Lehmer ranks of permutations of 0..n-1 (n up to 8).
function permRank(p, n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    r = r * (n - i) + c;
  }
  return r;
}
function permUnrank(r, n) {
  const code = new Array(n);
  for (let i = n - 1; i >= 0; i--) { code[i] = r % (n - i); r = (r - code[i]) / (n - i); }
  const used = [], p = new Array(n);
  for (let i = 0; i < n; i++) {
    let c = code[i];
    for (let v = 0; v < n; v++) {
      if (used[v]) continue;
      if (c === 0) { p[i] = v; used[v] = true; break; }
      c--;
    }
  }
  return p;
}

// Phase 1 tables (all 18 moves).
const TW = new Uint16Array(TW_N * 18);
const FLT = new Uint16Array(FL_N * 18);
const SLT = new Uint16Array(SL_N * 18);
for (let t = 0; t < TW_N; t++) {
  const co = twistDecode(t);
  for (let m = 0; m < 18; m++) {
    const n2 = new Array(8);
    for (let to = 0; to < 8; to++) n2[to] = (co[MOVES[m].cp[to]] + MOVES[m].co[to]) % 3;
    TW[t * 18 + m] = twistOf(n2);
  }
}
for (let t = 0; t < FL_N; t++) {
  const eo = flipDecode(t);
  for (let m = 0; m < 18; m++) {
    const n2 = new Array(12);
    for (let to = 0; to < 12; to++) n2[to] = (eo[MOVES[m].ep[to]] + MOVES[m].eo[to]) % 2;
    FLT[t * 18 + m] = flipOf(n2);
  }
}
for (let i = 0; i < SL_N; i++) {
  const mask = SL_MASK[i];
  for (let m = 0; m < 18; m++) {
    let nm = 0;
    for (let to = 0; to < 12; to++) if ((mask >> MOVES[m].ep[to]) & 1) nm |= 1 << to;
    SLT[i * 18 + m] = SL_IDX[nm];
  }
}

// Phase 2 moves: U U2 U' D D2 D' R2 F2 L2 B2.
const P2M = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const CP2 = new Uint32Array(PERM8 * 10);
const EP2 = new Uint32Array(PERM8 * 10);
const SL2 = new Uint16Array(PERM4 * 10);
for (let r = 0; r < PERM8; r++) {
  const p = permUnrank(r, 8);
  for (let j = 0; j < 10; j++) {
    const m = P2M[j];
    const q = new Array(8), e = new Array(8);
    for (let to = 0; to < 8; to++) { q[to] = p[MOVES[m].cp[to]]; e[to] = p[MOVES[m].ep[to]]; }
    CP2[r * 10 + j] = permRank(q, 8);
    EP2[r * 10 + j] = permRank(e, 8);
  }
}
for (let r = 0; r < PERM4; r++) {
  const p = permUnrank(r, 4);
  for (let j = 0; j < 10; j++) {
    const m = P2M[j];
    const q = new Array(4);
    for (let to = 8; to < 12; to++) q[to - 8] = p[MOVES[m].ep[to] - 8];
    SL2[r * 10 + j] = permRank(q, 4);
  }
}

// Pruning tables: exact distances over the pair of coordinates, built by breadth-first search from the goal.
function bfs(n, start, nMoves, next) {
  const T = new Uint8Array(n).fill(255);
  T[start] = 0;
  for (let d = 0; ; d++) {
    let cnt = 0;
    for (let i = 0; i < n; i++) {
      if (T[i] !== d) continue;
      for (let j = 0; j < nMoves; j++) {
        const k = next(i, j);
        if (T[k] === 255) { T[k] = d + 1; cnt++; }
      }
    }
    if (cnt === 0) break;
  }
  return T;
}
const PT_TS = bfs(TW_N * SL_N, 0, 18, (i, m) => TW[((i / SL_N) | 0) * 18 + m] * SL_N + SLT[(i % SL_N) * 18 + m]);
const PT_FS = bfs(FL_N * SL_N, 0, 18, (i, m) => FLT[((i / SL_N) | 0) * 18 + m] * SL_N + SLT[(i % SL_N) * 18 + m]);
const PT2_CS = bfs(PERM8 * PERM4, 0, 10, (i, j) => CP2[((i / PERM4) | 0) * 10 + j] * PERM4 + SL2[(i % PERM4) * 10 + j]);
const PT2_ES = bfs(PERM8 * PERM4, 0, 10, (i, j) => EP2[((i / PERM4) | 0) * 10 + j] * PERM4 + SL2[(i % PERM4) * 10 + j]);

// ---------------------------------------------------------------- search
let nodes = 0, budget = 0, aborted = false;
let bestLen = 0, bestSol = null, S0 = null, p2len = 0;
const path = new Int8Array(40), path2 = new Int8Array(40);

// Redundancy rule: no two turns of one face in a row, and of two opposite faces only the one with the lower index first.
const allowed = (lastFace, face) => {
  if (lastFace < 0) return true;
  if (face === lastFace) return false;
  if (face === ((lastFace + 3) % 6) && face < lastFace) return false;
  return true;
};

function dfs2(depth, limit, cpI, epI, slI, lastFace) {
  if (cpI === 0 && epI === 0 && slI === 0) { p2len = depth; return true; }
  if (++nodes > budget) { aborted = true; return false; }
  const rem = limit - depth;
  if (rem === 0) return false;
  const h = Math.max(PT2_CS[cpI * PERM4 + slI], PT2_ES[epI * PERM4 + slI]);
  if (h > rem) return false;
  for (let j = 0; j < 10; j++) {
    const m = P2M[j], face = (m / 3) | 0;
    if (!allowed(lastFace, face)) continue;
    path2[depth] = m;
    if (dfs2(depth + 1, limit, CP2[cpI * 10 + j], EP2[epI * 10 + j], SL2[slI * 10 + j], face)) return true;
    if (aborted) return false;
  }
  return false;
}

function tryPhase2(D1, lastFace) {
  const bound = bestLen - 1 - D1;
  if (bound < 0) return;
  let st = S0;
  for (let i = 0; i < D1; i++) st = applyState(st, MOVES[path[i]]);
  const cpI = permRank(st.cp, 8);
  const epI = permRank(st.ep.slice(0, 8), 8);
  const slI = permRank(st.ep.slice(8, 12).map((x) => x - 8), 4);
  const h = Math.max(PT2_CS[cpI * PERM4 + slI], PT2_ES[epI * PERM4 + slI]);
  for (let d2 = h; d2 <= bound; d2++) {
    if (dfs2(0, d2, cpI, epI, slI, lastFace)) {
      bestLen = D1 + p2len;
      bestSol = Array.from(path.subarray(0, D1)).concat(Array.from(path2.subarray(0, p2len)));
      return;
    }
    if (aborted) return;
  }
}

function dfs1(depth, D1, tw, fl, sl, lastFace) {
  if (aborted) return;
  if (++nodes > budget) { aborted = true; return; }
  const h = Math.max(PT_TS[tw * SL_N + sl], PT_FS[fl * SL_N + sl]);
  const rem = D1 - depth;
  if (h > rem) return;
  if (rem === 0) { if (h === 0) tryPhase2(D1, lastFace); return; }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (!allowed(lastFace, face)) continue;
    path[depth] = m;
    dfs1(depth + 1, D1, TW[tw * 18 + m], FLT[fl * 18 + m], SLT[sl * 18 + m], face);
    if (aborted) return;
  }
}

// Shortest solution (as move numbers) found within maxTotal moves and the node budget, or null.
function search(start, maxTotal, nodeBudget) {
  S0 = start; nodes = 0; budget = nodeBudget; aborted = false;
  bestLen = maxTotal + 1; bestSol = null;
  const tw = twistOf(start.co), fl = flipOf(start.eo), sl = SL_IDX[sliceMaskOf(start.ep)];
  for (let D1 = 0; D1 < bestLen && !aborted; D1++) dfs1(0, D1, tw, fl, sl, -1);
  return bestSol;
}

const MAX_TOTAL = 22;
const NODE_BUDGET = 3000000;

// The inverse of a state: inv * s = solved. Used to search the inverse cube, whose solution, reversed and with each
// turn inverted, solves the cube itself.
const inverseState = (s) => {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let j = 0; j < 8; j++) { cp[s.cp[j]] = j; co[s.cp[j]] = (3 - s.co[j]) % 3; }
  for (let j = 0; j < 12; j++) { ep[s.ep[j]] = j; eo[s.ep[j]] = s.eo[j]; }
  return { cp, co, ep, eo };
};
const invertMove = (m) => 3 * ((m / 3) | 0) + (2 - (m % 3));

// Cube symmetries: a state s whose conjugates s * m * s^-1 are face turns for every face turn m. A cube C conjugates
// to C' = s^-1 C s, and if C' is solved by moves M', then C is solved by the conjugated moves T_s(M'). The candidates
// are built from the face permutation each one induces, and kept only when the conjugation test passes.
const permutationsOf = (n) => {
  const out = [];
  const rec = (pre, rest) => {
    if (rest.length === 0) { out.push(pre); return; }
    for (let i = 0; i < rest.length; i++) rec(pre.concat([rest[i]]), rest.slice(0, i).concat(rest.slice(i + 1)));
  };
  rec([], Array.from({ length: n }, (_, i) => i));
  return out;
};
const sameState = (a, b) => a.cp.every((v, i) => v === b.cp[i]) && a.co.every((v, i) => v === b.co[i])
  && a.ep.every((v, i) => v === b.ep[i]) && a.eo.every((v, i) => v === b.eo[i]);
const SYMS = [];
for (const P of permutationsOf(6)) {
  for (let dir = 0; dir < 2; dir++) for (let cs = 0; cs < 2; cs++) for (let es = 0; es < 2; es++) {
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    const img = (x) => FACES[P[FACES.indexOf(x)]];
    let ok = true;
    for (let i = 0; i < 8 && ok; i++) {
      const M = [...CORNER_COLOR[i]].map(img).join('');
      const j = CORNER_COLOR.findIndex((cc) => [...cc].sort().join('') === [...M].sort().join(''));
      let k = -1;
      if (j >= 0) for (let t = 0; t < 3; t++) if ([0, 1, 2].every((u) => CORNER_COLOR[j][(u + t) % 3] === M[u])) k = t;
      if (j < 0 || k < 0) ok = false;
      else if (dir === 0) { cp[j] = i; co[j] = cs ? (3 - k) % 3 : k; }
      else { cp[i] = j; co[i] = cs ? (3 - k) % 3 : k; }
    }
    for (let i = 0; i < 12 && ok; i++) {
      const M = [...EDGE_COLOR[i]].map(img).join('');
      const j = EDGE_COLOR.findIndex((cc) => cc === M || cc === [...M].reverse().join(''));
      if (j < 0) { ok = false; break; }
      const o = (EDGE_COLOR[j] === M ? 0 : 1) ^ es;
      if (dir === 0) { ep[j] = i; eo[j] = o; } else { ep[i] = j; eo[i] = o; }
    }
    if (!ok) continue;
    const s = { cp, co, ep, eo };
    const inv = inverseState(s);
    const T = [];
    for (let m = 0; m < 18; m++) {
      const c = mul(mul(s, MOVES[m]), inv);
      const idx = MOVES.findIndex((x) => sameState(x, c));
      if (idx < 0) break;
      T.push(idx);
    }
    if (T.length === 18 && new Set(cp).size === 8 && new Set(ep).size === 12
      && !SYMS.some((x) => sameState(x.s, s))) SYMS.push({ s, T });
  }
}


// Candidate solutions are kept only when they really solve the cube; a rejected one is counted, never returned.
export const stats = { rejected: 0, symmetries: 0 };
// 24 cube rotations; each extra candidate is capped at 2M search nodes (about 1.6 s per cube on average).
export const cfg = { nsym: 24, candidateNodes: 2000000 };
const IDENTITY_T = Array.from({ length: 18 }, (_, i) => i);
const solvesCube = (start, moves) => {
  let st = start;
  for (const m of moves) st = applyState(st, MOVES[m]);
  return isSolved(st);
};

// Solves one facelet string; returns the move text, or null when no solution was found within the budget.
export function solveText(text) {
  const start = fromFacelets(text.trim());
  if (start === null) throw new Error('cube.txt names no cube');
  let best = null, b = NODE_BUDGET;
  for (let attempt = 0; attempt < 6 && best === null; attempt++) {
    best = search(start, MAX_TOTAL, b);
    b *= 4;
  }
  if (best === null) return null;
  // Other candidates, each kept only when strictly shorter: the inverse cube, and each cube symmetry conjugate of the
  // cube (plain and inverse). A candidate's solution is mapped back to the cube's own moves before it is checked.
  const syms = SYMS.slice(0, cfg.nsym);
  stats.symmetries = syms.length;
  for (let k = -1; k < syms.length; k++) {
    const sym = k < 0 ? null : syms[k];
    const X = sym === null ? start : mul(mul(inverseState(sym.s), start), sym.s);
    const T = sym === null ? IDENTITY_T : sym.T;
    for (const inverted of sym === null ? [true] : [false, true]) {
      const sol = search(inverted ? inverseState(X) : X, best.length - 1, cfg.candidateNodes);
      if (sol === null) continue;
      const M = (inverted ? sol.slice().reverse().map(invertMove) : sol).map((m) => T[m]);
      if (solvesCube(start, M)) best = M;
      else stats.rejected++;
    }
  }
  if (!solvesCube(start, best)) throw new Error('internal: solution does not solve the cube');
  return best.map(moveName).join(' ');
}

export function solveSet(inDir, outDir) {
  const out = [];
  for (const id of readdirSync(inDir).sort()) {
    const text = readFileSync(join(inDir, id, 'cube.txt'), 'utf8');
    const moves = solveText(text);
    mkdirSync(join(outDir, id), { recursive: true });
    writeFileSync(join(outDir, id, 'solution.txt'), (moves ?? '') + '\n');
    out.push([id, moves]);
  }
  return out;
}

if (process.argv[1] && process.argv[1].endsWith('main.ts')) {
  solveSet(process.argv[2] ?? '/input', process.argv[3] ?? '/output');
}
