// Optimal two-phase Rubik's Cube solver for make.fun rubiks-cube-solver-01.
// Kociemba two-phase with runtime-generated move/pruning tables, exhaustive
// total-depth improvement (proves optimality when the phase-1 depth loop
// completes), inverse-cube view, deterministic node budgets (never the clock).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- cubie model (Kociemba numbering; faces U R F D L B) ----------
const FACES = 'URFDLB';
const BASIC = [
  { cp: [3,0,1,2,4,5,6,7], co: [0,0,0,0,0,0,0,0], ep: [3,0,1,2,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [4,1,2,0,7,5,6,3], co: [2,0,0,1,1,0,0,2], ep: [8,1,2,3,11,5,6,7,4,9,10,0], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [1,5,2,3,0,4,6,7], co: [1,2,0,0,2,1,0,0], ep: [0,9,2,3,4,8,6,7,1,5,10,11], eo: [0,1,0,0,0,1,0,0,1,1,0,0] },
  { cp: [0,1,2,3,5,6,7,4], co: [0,0,0,0,0,0,0,0], ep: [0,1,2,3,5,6,7,4,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [0,2,6,3,4,1,5,7], co: [0,1,2,0,0,2,1,0], ep: [0,1,10,3,4,5,9,7,8,2,6,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [0,1,3,7,4,5,2,6], co: [0,0,1,2,0,0,2,1], ep: [0,1,2,11,4,5,6,10,8,9,3,7], eo: [0,0,0,1,0,0,0,1,0,0,1,1] },
];
function compose(a, b) { // cube a then move b
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = a.cp[f]; co[i] = (a.co[f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = a.ep[f]; eo[i] = (a.eo[f] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const ID = { cp: [0,1,2,3,4,5,6,7], co: [0,0,0,0,0,0,0,0], ep: [0,1,2,3,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] };
const MOVES = [];
for (let face = 0; face < 6; face++) {
  let c = ID;
  for (let p = 0; p < 3; p++) { c = compose(c, BASIC[face]); MOVES.push(c); }
}
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const invMove = (m) => ((m / 3) | 0) * 3 + (m % 3 === 1 ? 1 : 2 - (m % 3));

// ---------- facelet parsing ----------
const CF = [[8,9,20],[6,18,38],[0,36,47],[2,45,11],[29,26,15],[27,44,24],[33,53,42],[35,17,51]];
const EF = [[5,10],[7,19],[3,37],[1,46],[32,16],[28,25],[30,43],[34,52],[23,12],[21,41],[50,39],[48,14]];
const CCOL = ['URF','UFL','ULB','UBR','DFR','DLF','DBL','DRB'];
const ECOL = ['UR','UF','UL','UB','DR','DF','DL','DB','FR','FL','BL','BR'];
function fromFacelets(s) {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const key = s[CF[i][ori]] + s[CF[i][(ori + 1) % 3]] + s[CF[i][(ori + 2) % 3]];
    const j = CCOL.indexOf(key);
    if (j < 0) return null;
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = ECOL.indexOf(a + b), o = 0;
    if (j < 0) { j = ECOL.indexOf(b + a); o = 1; }
    if (j < 0) return null;
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function applySeq(cube, seq) {
  let c = cube;
  for (const m of seq) c = compose(c, MOVES[m]);
  return c;
}
function invertCube(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n < 13; n++) { BINOM.push([]); for (let k = 0; k < 6; k++) BINOM[n].push(k === 0 ? 1 : (n === 0 ? 0 : BINOM[n-1][k-1] + (BINOM[n-1][k] || 0))); }
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return 494 - (BINOM[p[0]][1] + BINOM[p[1]][2] + BINOM[p[2]][3] + BINOM[p[3]][4]);
}
function permRank(p) {
  const n = p.length; let r = 0;
  for (let i = 0; i < n - 1; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; r += c * FACT[n - 1 - i]; }
  return r;
}
function permUnrank(r, n) {
  const p = new Array(n), avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const k = (r / f) | 0; r -= k * f; p[i] = avail.splice(k, 1)[0]; }
  return p;
}
const cornerPermOf = (cp) => permRank(cp);
const udPermOf = (ep) => permRank(ep.slice(0, 8));
const slPermOf = (ep) => permRank([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);

// ---------- move tables ----------
const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
const cornerMove = new Uint16Array(40320 * 18);
const udMove = new Uint16Array(40320 * 10);
const slMove = new Uint8Array(24 * 10);
function buildMoveTables() {
  const co = new Array(8), eo = new Array(12);
  for (let t = 0; t < 2187; t++) {
    let x = t, sum = 0;
    for (let i = 6; i >= 0; i--) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m], co2 = new Array(8);
      for (let i = 0; i < 8; i++) co2[i] = (co[mv.cp[i]] + mv.co[i]) % 3;
      twistMove[t * 18 + m] = twistOf(co2);
    }
  }
  for (let f = 0; f < 2048; f++) {
    let x = f, sum = 0;
    for (let i = 10; i >= 0; i--) { eo[i] = x % 2; sum += eo[i]; x = (x / 2) | 0; }
    eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m], eo2 = new Array(12);
      for (let i = 0; i < 12; i++) eo2[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2;
      flipMove[f * 18 + m] = flipOf(eo2);
    }
  }
  for (let s = 0; s < 495; s++) {
    let rank = 494 - s;
    const p = [0, 0, 0, 0];
    for (let k = 4; k >= 1; k--) {
      let v = k - 1;
      while (BINOM[v + 1][k] <= rank) v++;
      p[k - 1] = v; rank -= BINOM[v][k];
    }
    const ep = new Array(12).fill(-1);
    for (let k = 0; k < 4; k++) ep[p[k]] = 8 + k;
    let u = 0;
    for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = u++;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m], ep2 = new Array(12);
      for (let i = 0; i < 12; i++) ep2[i] = ep[mv.ep[i]];
      sliceMove[s * 18 + m] = sliceOf(ep2);
    }
  }
  for (let c = 0; c < 40320; c++) {
    const cp = permUnrank(c, 8);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m], cp2 = new Array(8);
      for (let i = 0; i < 8; i++) cp2[i] = cp[mv.cp[i]];
      cornerMove[c * 18 + m] = permRank(cp2);
    }
  }
  for (let u = 0; u < 40320; u++) {
    const ep = permUnrank(u, 8).concat([8, 9, 10, 11]);
    for (let mi = 0; mi < 10; mi++) {
      const mv = MOVES[P2MOVES[mi]], ep2 = new Array(12);
      for (let i = 0; i < 12; i++) ep2[i] = ep[mv.ep[i]];
      udMove[u * 10 + mi] = permRank(ep2.slice(0, 8));
    }
  }
  for (let s = 0; s < 24; s++) {
    const ep = [0,1,2,3,4,5,6,7].concat(permUnrank(s, 4).map((v) => v + 8));
    for (let mi = 0; mi < 10; mi++) {
      const mv = MOVES[P2MOVES[mi]], ep2 = new Array(12);
      for (let i = 0; i < 12; i++) ep2[i] = ep[mv.ep[i]];
      slMove[s * 10 + mi] = slPermOf(ep2);
    }
  }
}

// ---------- pruning tables (BFS) ----------
const pruneTS = new Uint8Array(2187 * 495);
const pruneFS = new Uint8Array(2048 * 495);
const pruneCS = new Uint8Array(40320 * 24);
const pruneUS = new Uint8Array(40320 * 24);
function bfsPrune(table, nA, nB, moveA, moveB, moves, aStride) {
  table.fill(255);
  const queue = new Int32Array(nA * nB);
  let head = 0, tail = 0;
  table[0] = 0; queue[tail++] = 0;
  let depth = 0, levelEnd = tail;
  while (head < tail) {
    if (head === levelEnd) { depth++; levelEnd = tail; }
    const idx = queue[head++];
    const a = (idx / nB) | 0, b = idx % nB;
    for (let mi = 0; mi < moves.length; mi++) {
      const m = moves[mi];
      const na = moveA[a * aStride + m], nb = moveB[b * aStride + m];
      const nidx = na * nB + nb;
      if (table[nidx] === 255) { table[nidx] = depth + 1; queue[tail++] = nidx; }
    }
  }
}
function buildPruneTables() {
  const all = []; for (let m = 0; m < 18; m++) all.push(m);
  bfsPrune(pruneTS, 2187, 495, twistMove, sliceMove, all, 18);
  bfsPrune(pruneFS, 2048, 495, flipMove, sliceMove, all, 18);
  bfsPrune2(pruneCS, true);
  bfsPrune2(pruneUS, false);
}
function bfsPrune2(table, isCorner) {
  table.fill(255);
  const queue = new Int32Array(40320 * 24);
  let head = 0, tail = 0;
  table[0] = 0; queue[tail++] = 0;
  let depth = 0, levelEnd = tail;
  while (head < tail) {
    if (head === levelEnd) { depth++; levelEnd = tail; }
    const idx = queue[head++];
    const a = (idx / 24) | 0, b = idx % 24;
    for (let mi = 0; mi < 10; mi++) {
      const na = isCorner ? cornerMove[a * 18 + P2MOVES[mi]] : udMove[a * 10 + mi];
      const nidx = na * 24 + slMove[b * 10 + mi];
      if (table[nidx] === 255) { table[nidx] = depth + 1; queue[tail++] = nidx; }
    }
  }
}

// ---------- MITM exact-distance tables ----------
// Phase-1: exact distance to G1 for all (twist,flip,slice) within 7 moves.
// Phase-2: exact distance to solved for all phase-2 states within 8 moves,
// with a next-move toward solved for O(1) reconstruction.
const M1SIZE = 16777216, M1MASK = M1SIZE - 1;
const m1key = new Uint32Array(M1SIZE);
const m1dist = new Uint8Array(M1SIZE);
function buildMITM1() {
  const insert = (key, dist) => {
    let s = (Math.imul(key, 2654435761) >>> 8) & M1MASK;
    while (true) {
      const k = m1key[s];
      if (k === 0) { m1key[s] = key + 1; m1dist[s] = dist; return true; }
      if (k === key + 1) return false;
      s = (s + 1) & M1MASK;
    }
  };
  insert(0, 0);
  let frontier = new Int32Array(1024); frontier[0] = 0; let flen = 1;
  let next = new Int32Array(1024);
  for (let d = 1; d <= 7; d++) {
    let nlen = 0;
    for (let fi = 0; fi < flen; fi++) {
      const key = frontier[fi];
      const sl = key % 495, fl = ((key / 495) | 0) % 2048, tw = (key / 1013760) | 0;
      for (let m = 0; m < 18; m++) {
        const nk = twistMove[tw * 18 + m] * 1013760 + flipMove[fl * 18 + m] * 495 + sliceMove[sl * 18 + m];
        if (insert(nk, d)) {
          if (nlen === next.length) { const grown = new Int32Array(next.length * 2); grown.set(next); next = grown; }
          next[nlen++] = nk;
        }
      }
    }
    const swap = frontier; frontier = next; next = swap; flen = nlen;
  }
}
function mitm1Dist(tw, fl, sl) {
  const key = tw * 1013760 + fl * 495 + sl;
  let s = (Math.imul(key, 2654435761) >>> 8) & M1MASK;
  while (true) {
    const k = m1key[s];
    if (k === 0) return -1;
    if (k === key + 1) return m1dist[s];
    s = (s + 1) & M1MASK;
  }
}
const pruneTF = new Uint8Array(2187 * 2048);
function buildTF() {
  pruneTF.fill(255);
  const q = new Int32Array(2187 * 2048);
  let head = 0, tail = 0, depth = 0, levelEnd = 0;
  pruneTF[0] = 0; q[tail++] = 0; levelEnd = tail;
  while (head < tail) {
    if (head === levelEnd) { depth++; levelEnd = tail; }
    const idx = q[head++];
    const tw = (idx / 2048) | 0, fl = idx % 2048;
    for (let m = 0; m < 18; m++) {
      const nidx = twistMove[tw * 18 + m] * 2048 + flipMove[fl * 18 + m];
      if (pruneTF[nidx] === 255) { pruneTF[nidx] = depth + 1; q[tail++] = nidx; }
    }
  }
}
function h1(tw, fl, sl) {
  const d = mitm1Dist(tw, fl, sl);
  if (d >= 0) return d;
  let h = pruneTS[tw * 495 + sl];
  const b = pruneFS[fl * 495 + sl]; if (b > h) h = b;
  const c = pruneTF[tw * 2048 + fl]; if (c > h) h = c;
  return h > 8 ? h : 8;
}
// Table-only phase-1 bound (no MITM hash); used for child filtering/ordering.
function h1tab(tw, fl, sl) {
  let h = pruneTS[tw * 495 + sl];
  const b = pruneFS[fl * 495 + sl]; if (b > h) h = b;
  const c = pruneTF[tw * 2048 + fl]; if (c > h) h = c;
  return h;
}

const M2SIZE = 8388608, M2MASK = M2SIZE - 1;
const m2key = new Float64Array(M2SIZE);
const m2dist = new Uint8Array(M2SIZE);
const m2move = new Uint8Array(M2SIZE);
const P2IDX = new Int8Array(18).fill(-1);
P2MOVES.forEach((m, mi) => { P2IDX[m] = mi; });
function m2hash(cp, ue, sp) {
  return ((Math.imul(((cp << 20) | (ue * 24 + sp)) | 0, 2654435761) ^ Math.imul(cp >> 12, 40503)) >>> 9) & M2MASK;
}
function buildMITM2() {
  const insert = (cp, ue, sp, dist, mv) => {
    const key = cp * 1048576 + ue * 24 + sp;
    let s = m2hash(cp, ue, sp);
    while (true) {
      const k = m2key[s];
      if (k === 0) { m2key[s] = key + 1; m2dist[s] = dist; m2move[s] = mv; return true; }
      if (k === key + 1) return false;
      s = (s + 1) & M2MASK;
    }
  };
  insert(0, 0, 0, 0, 0);
  let frontier = new Float64Array(1024); frontier[0] = 0; let flen = 1;
  let next = new Float64Array(1024);
  for (let d = 1; d <= 8; d++) {
    let nlen = 0;
    for (let fi = 0; fi < flen; fi++) {
      const key = frontier[fi];
      const sp = key % 24, ue = ((key / 24) | 0) % 40320, cp = (key / 967680) | 0;
      for (let mi = 0; mi < 10; mi++) {
        const ncp = cornerMove[cp * 18 + P2MOVES[mi]], nue = udMove[ue * 10 + mi], nsp = slMove[sp * 10 + mi];
        if (insert(ncp, nue, nsp, d, invMove(P2MOVES[mi]))) {
          if (nlen === next.length) { const grown = new Float64Array(next.length * 2); grown.set(next); next = grown; }
          next[nlen++] = ncp * 967680 + nue * 24 + nsp;
        }
      }
    }
    const swap = frontier; frontier = next; next = swap; flen = nlen;
  }
}
function mitm2Slot(cp, ue, sp) {
  const key = cp * 1048576 + ue * 24 + sp;
  let s = m2hash(cp, ue, sp);
  while (true) {
    const k = m2key[s];
    if (k === 0) return -1;
    if (k === key + 1) return s;
    s = (s + 1) & M2MASK;
  }
}
function h2(cp, ue, sp) {
  const s = mitm2Slot(cp, ue, sp);
  if (s >= 0) return m2dist[s];
  const a = pruneCS[cp * 24 + sp], b = pruneUS[ue * 24 + sp];
  return Math.max(a > b ? a : b, 9);
}
// Corner-only phase-2 lower bound (min over slice perms); used to order
// phase-1 children toward leaves with cheap phase-2.
const csMin = new Uint8Array(40320);
const csMinK = new Uint8Array(40320 * 9);
function buildCsMin() {
  for (let cp = 0; cp < 40320; cp++) {
    let mn = 255;
    for (let sp = 0; sp < 24; sp++) { const v = pruneCS[cp * 24 + sp]; if (v < mn) mn = v; }
    csMin[cp] = mn;
  }
  // csMinK[cp*9+k]: min csMin over corner perms reachable from cp in <=k moves.
  // Sound interior prune: total >= depth + h1 + csMinK[cp][rem].
  for (let cp = 0; cp < 40320; cp++) csMinK[cp * 9] = csMin[cp];
  for (let k = 1; k <= 8; k++) {
    for (let cp = 0; cp < 40320; cp++) {
      let mn = csMinK[cp * 9 + k - 1];
      for (let m = 0; m < 18; m++) { const d = csMinK[cornerMove[cp * 18 + m] * 9 + k - 1]; if (d < mn) mn = d; }
      csMinK[cp * 9 + k] = mn;
    }
  }
}

// ---------- search ----------
const BUDGET_OUT = { tag: 'budget' };
let nodes = 0, nodeLimit = 0;
function tick() { if (++nodes > nodeLimit) throw BUDGET_OUT; }

let path1 = new Int8Array(24); // aliased to the running view's own path1 in runLevel
const path2 = new Int8Array(24);
let rootCube = null;
let curBest = 100; // best total for the view being searched (drives leaf phase-2 bounds)
let foundSeq = null;

function phase2Heuristic(cp, ue, sp) {
  const a = pruneCS[cp * 24 + sp], b = pruneUS[ue * 24 + sp];
  return a > b ? a : b;
}
// Depth-first search to bound; finds a phase-2 solution of length <= bound if one exists.
// Within 8 moves of solved the MITM table decides exactly and reconstructs in O(1).
function dfs2(cp, ue, sp, depth, bound, prevFace) {
  tick();
  if (cp === 0 && ue === 0 && sp === 0) return depth;
  const rem = bound - depth;
  if (rem <= 8) {
    const s = mitm2Slot(cp, ue, sp);
    if (s < 0 || m2dist[s] > rem) return -1;
    let ccp = cp, cue = ue, csp = sp, d = depth;
    while (!(ccp === 0 && cue === 0 && csp === 0)) {
      const m = m2move[mitm2Slot(ccp, cue, csp)];
      path2[d++] = m;
      const mi = P2IDX[m];
      ccp = cornerMove[ccp * 18 + m]; cue = udMove[cue * 10 + mi]; csp = slMove[csp * 10 + mi];
    }
    return d;
  }
  if (phase2Heuristic(cp, ue, sp) > rem) return -1;
  const cand = [];
  for (let mi = 0; mi < 10; mi++) {
    const m = P2MOVES[mi], face = (m / 3) | 0;
    if (face === prevFace || face === prevFace - 3) continue;
    const ncp = cornerMove[cp * 18 + m], nue = udMove[ue * 10 + mi], nsp = slMove[sp * 10 + mi];
    const ch = h2(ncp, nue, nsp);
    if (ch <= rem - 1) cand.push([ch, mi, ncp, nue, nsp]);
  }
  cand.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  for (const [, mi, ncp, nue, nsp] of cand) {
    path2[depth] = P2MOVES[mi];
    const r = dfs2(ncp, nue, nsp, depth + 1, bound, (P2MOVES[mi] / 3) | 0);
    if (r >= 0) return r;
  }
  return -1;
}
// Optimal phase-2 length <= maxBound, or -1. MITM hit is exact; else IDA*.
function solvePhase2(cp, ue, sp, maxBound) {
  const s = mitm2Slot(cp, ue, sp);
  if (s >= 0) {
    if (m2dist[s] > maxBound) return -1;
    return dfs2(cp, ue, sp, 0, m2dist[s], -1);
  }
  for (let b = Math.max(phase2Heuristic(cp, ue, sp), 9); b <= maxBound; b++) {
    const r = dfs2(cp, ue, sp, 0, b, -1);
    if (r >= 0) return r;
  }
  return -1;
}
function handleLeaf(depth) {
  let c = rootCube;
  for (let i = 0; i < depth; i++) c = compose(c, MOVES[path1[i]]);
  const cp = cornerPermOf(c.cp), ue = udPermOf(c.ep), sp = slPermOf(c.ep);
  if (depth + h2(cp, ue, sp) >= curBest) return;
  const r = solvePhase2(cp, ue, sp, curBest - 1 - depth);
  if (r < 0) return;
  curBest = depth + r;
  foundSeq = [];
  for (let i = 0; i < depth; i++) foundSeq.push(path1[i]);
  for (let i = 0; i < r; i++) foundSeq.push(path2[i]);
}
// Resumable iterative phase-1 DFS. The stack lives in the view, so a budget
// stop mid-level resumes exactly where it left off (no prefix re-exploration).
function runLevel(v, budget) {
  rootCube = v.cube; curBest = v.best; foundSeq = v.seq; path1 = v.path1;
  nodes = 0; nodeLimit = budget;
  if (!v.lvl) {
    v.lvl = { bound: v.d1next, sp: 0 };
    v.fTw[0] = v.tw; v.fFl[0] = v.fl; v.fSl[0] = v.sl; v.fCp[0] = v.cp;
    v.fPrev[0] = -1; v.fH[0] = -1; v.fStage[0] = 0;
  }
  const L = v.lvl, bound = L.bound;
  const cP = v.cP, cE = v.cE;
  try {
    while (L.sp >= 0) {
      const d = L.sp;
      if (v.fStage[d] === 0) {
        if (++nodes > nodeLimit) throw BUDGET_OUT;
        const tw = v.fTw[d], fl = v.fFl[d], sl = v.fSl[d], cp = v.fCp[d];
        if (tw === 0 && fl === 0 && sl === 0 && d === bound) { handleLeaf(d); L.sp--; continue; }
        const rem = bound - d;
        let h;
        const hIn = v.fH[d];
        if (hIn >= 16) {
          h = hIn - 16; // exact phase-1 distance passed from frontier parent
        } else {
          h = hIn;
          if (h < 0) {
            h = pruneTS[tw * 495 + sl]; const b = pruneFS[fl * 495 + sl]; if (b > h) h = b; const c = pruneTF[tw * 2048 + fl]; if (c > h) h = c;
          }
          if (rem <= 7) {
            const dd = mitm1Dist(tw, fl, sl);
            h = dd >= 0 ? dd : (h < 8 ? 8 : h);
          }
        }
        if (h > rem || d + h + csMinK[cp * 9 + (rem > 8 ? 8 : rem)] >= curBest) { L.sp--; continue; }
        const base = d * 18;
        let nc = 0;
        const t18 = tw * 18, f18 = fl * 18, s18 = sl * 18, c18 = cp * 18;
        const prevFace = v.fPrev[d];
        const frontierParent = rem <= 8;
        const rem1 = rem - 1 > 8 ? 8 : rem - 1;
        for (let m = 0; m < 18; m++) {
          const face = (m / 3) | 0;
          if (face === prevFace || face === prevFace - 3) continue;
          const nt = twistMove[t18 + m], nf = flipMove[f18 + m], ns = sliceMove[s18 + m];
          let ch = pruneTS[nt * 495 + ns]; const b = pruneFS[nf * 495 + ns]; if (b > ch) ch = b; const c = pruneTF[nt * 2048 + nf]; if (c > ch) ch = c;
          if (d + 1 + ch > bound) continue;
          let ex = -1;
          if (frontierParent) {
            ex = mitm1Dist(nt, nf, ns);
            if (ex < 0) continue; // exact distance >= 8 > rem-1
            ch = ex;
          }
          const ncp = cornerMove[c18 + m];
          if (d + 1 + ch + csMinK[ncp * 9 + rem1] >= curBest) continue;
          cP[base + nc] = ((ch * 16 + csMin[ncp]) << 5) | m;
          cE[base + nc] = ex;
          nc++;
        }
        for (let i = 1; i < nc; i++) {
          const pv = cP[base + i], e = cE[base + i];
          let j = i - 1;
          while (j >= 0 && cP[base + j] > pv) { cP[base + j + 1] = cP[base + j]; cE[base + j + 1] = cE[base + j]; j--; }
          cP[base + j + 1] = pv; cE[base + j + 1] = e;
        }
        v.fNc[d] = nc; v.fI[d] = 0; v.fStage[d] = 1;
      }
      if (v.fI[d] < v.fNc[d]) {
        const i = v.fI[d]++;
        const m = cP[d * 18 + i] & 31;
        path1[d] = m;
        const nd = d + 1;
        v.fTw[nd] = twistMove[v.fTw[d] * 18 + m];
        v.fFl[nd] = flipMove[v.fFl[d] * 18 + m];
        v.fSl[nd] = sliceMove[v.fSl[d] * 18 + m];
        v.fCp[nd] = cornerMove[v.fCp[d] * 18 + m];
        v.fPrev[nd] = (m / 3) | 0;
        v.fH[nd] = cE[d * 18 + i] >= 0 ? cE[d * 18 + i] + 16 : (cP[d * 18 + i] >> 9);
        v.fStage[nd] = 0;
        L.sp = nd;
      } else L.sp--;
    }
    v.lvl = null;
    v.d1next++;
  } catch (e) { if (e !== BUDGET_OUT) throw e; }
  v.best = curBest; v.seq = foundSeq;
  return nodes;
}

// One view of a cube (the cube itself or its inverse).
function makeView(cube) {
  const tw = twistOf(cube.co), fl = flipOf(cube.eo), sl = sliceOf(cube.ep);
  return {
    cube, tw, fl, sl, cp: cornerPermOf(cube.cp),
    lb1: h1(tw, fl, sl),
    best: 100, seq: null, d1next: 0, proven: false, slice: 700000, started: false,
    lvl: null,
    fTw: new Int32Array(24), fFl: new Int32Array(24), fSl: new Int32Array(24), fCp: new Int32Array(24),
    fPrev: new Int8Array(24), fH: new Int8Array(24), fNc: new Int8Array(24), fI: new Int8Array(24), fStage: new Uint8Array(24),
    cP: new Uint16Array(24 * 18), cE: new Int8Array(24 * 18), path1: new Int8Array(24),
  };
}
// Greedy two-phase fallback: IDA* phase 1 to the first G1 leaf, then optimal
// phase 2. Guarantees a valid solution for pathological cubes (e.g. superflip)
// whose optimal-search levels are too large to reach a first leaf in budget.
// Returns a move array or null. Deterministic; node-capped.
function greedySolve(cube) {
  const tw0 = twistOf(cube.co), fl0 = flipOf(cube.eo), sl0 = sliceOf(cube.ep);
  const lb = h1tab(tw0, fl0, sl0);
  const path = [];
  let result = null;
  const dfs1 = (tw, fl, sl, depth, bound, prevFace) => {
    tick();
    if (result) return true;
    if (tw === 0 && fl === 0 && sl === 0) {
      let c = cube;
      for (const m of path) c = compose(c, MOVES[m]);
      const r = solvePhase2(cornerPermOf(c.cp), udPermOf(c.ep), slPermOf(c.ep), 24);
      if (r < 0) return false;
      result = path.slice();
      for (let i = 0; i < r; i++) result.push(path2[i]);
      return true;
    }
    const rem = bound - depth;
    if (rem === 0) return false;
    const cand = [];
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace || face === prevFace - 3) continue;
      const nt = twistMove[tw * 18 + m], nf = flipMove[fl * 18 + m], ns = sliceMove[sl * 18 + m];
      const ch = h1tab(nt, nf, ns);
      if (ch <= rem - 1) cand.push([ch, m, nt, nf, ns]);
    }
    cand.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    for (const [, m, nt, nf, ns] of cand) {
      path.push(m);
      if (dfs1(nt, nf, ns, depth + 1, bound, (m / 3) | 0)) return true;
      path.pop();
    }
    return false;
  };
  nodes = 0; nodeLimit = 3000000;
  try {
    for (let b = lb; b <= lb + 6 && !result; b++) dfs1(tw0, fl0, sl0, 0, b, -1);
  } catch (e) { if (e !== BUDGET_OUT) throw e; }
  return result;
}
// Advance the d1-outer optimal search by up to `budget` nodes.
function advance(v, budget) {
  if (v.proven) return 0;
  if (!v.started) { v.d1next = v.lb1; v.started = true; }
  let used = 0;
  while (used < budget && v.d1next < v.best && v.d1next <= 20) {
    used += runLevel(v, budget - used);
  }
  if (v.d1next >= v.best || v.d1next > 20) v.proven = true;
  return used;
}

// ---------- driver ----------
const TOTAL_BUDGET = 10000000; // nodes across the set; sized to stay well under the 60 s wall on a slower sandbox CPU
function solveSet(cubes) {
  const states = cubes.map((cube) => {
    if (!cube || isSolved(cube)) return null;
    return { cube, views: [makeView(cube), makeView(invertCube(cube))], stall: 0, alt: false };
  });
  let used = 0;
  for (const st of states) {
    if (!st) continue;
    for (const v of st.views) used += advance(v, 120000);
  }
  // Seed any cube still without a solution via the greedy fallback, so no
  // instance can score zero for want of a first leaf.
  for (const st of states) {
    if (!st || st.views[0].seq || st.views[1].seq) continue;
    const g = greedySolve(st.cube);
    used += nodes;
    if (g && isSolved(applySeq(st.cube, g))) {
      st.views[0].seq = g;
      st.views[0].best = g.length;
    }
  }
  const pick = (st) => {
    const a = st.views[0], b = st.views[1];
    if (st.alt) return a.best <= b.best ? b : a;
    return a.best <= b.best ? a : b;
  };
  const done = (st) => st.views[0].proven || st.views[1].proven;
  // Marginal-gain priority: points available (best vs lower bound) divided by
  // estimated level cost (grows ~6x per d1 level) — cheap gains first.
  const priority = (st) => {
    const v = pick(st);
    const lbTotal = Math.max(v.d1next, v.lb1 + csMinK[v.cp * 9 + 8]);
    const movesAvail = Math.max(0, v.best - lbTotal);
    const ptsPerMove = 1600 * (v.best - 2) * (v.best - 2) / (v.best * v.best * v.best);
    const costEst = Math.pow(6, Math.max(0, v.d1next - 12));
    return movesAvail * ptsPerMove / costEst;
  };
  while (used < TOTAL_BUDGET) {
    const active = states.filter((st) => st && !done(st));
    if (!active.length) break;
    active.sort((a, b) => priority(b) - priority(a));
    const st = active[0];
    const v = pick(st);
    const dBefore = v.d1next, bBefore = v.best;
    used += advance(v, Math.min(400000, TOTAL_BUDGET - used));
    if (!v.proven && v.d1next === dBefore && v.best === bBefore) {
      st.stall++;
      if (st.stall >= 3) { st.alt = !st.alt; st.stall = 0; }
    } else st.stall = 0;
  }
  if (process.env.SOLVER_DEBUG) {
    states.forEach((st, i) => {
      if (!st) { console.error(`cube ${i}: solved/null`); return; }
      const v = st.views[0].best <= st.views[1].best ? st.views[0] : st.views[1];
      console.error(`cube ${i}: best=${v.best} d1next=${v.d1next} proven=${v.proven} alt=${st.alt} views=[${st.views.map((x) => `${x.best}/${x.d1next}${x.proven ? 'P' : ''}`).join(' ')}]`);
    });
    console.error(`total nodes used: ${used}`);
  }
  return states.map((st) => {
    if (!st) return [];
    const ordered = st.views[0].best <= st.views[1].best ? [st.views[0], st.views[1]] : [st.views[1], st.views[0]];
    for (const v of ordered) {
      if (!v.seq) continue;
      const seq = v === st.views[1] ? v.seq.slice().reverse().map(invMove) : v.seq;
      if (isSolved(applySeq(st.cube, seq))) return seq;
    }
    const g = greedySolve(st.cube);
    return g && isSolved(applySeq(st.cube, g)) ? g : null;
  });
}

buildMoveTables();
buildPruneTables();
buildTF();
buildCsMin();
buildMITM1();
buildMITM2();

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const cubes = ids.map((id) => {
  try { return fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim()); }
  catch (e) { return null; }
});
let seqs = [];
try { seqs = solveSet(cubes); } catch (e) { seqs = []; }
ids.forEach((id, i) => {
  let out = '\n';
  const cube = cubes[i], seq = seqs[i];
  if (cube && seq && isSolved(applySeq(cube, seq))) out = seq.map(moveName).join(' ') + '\n';
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), out);
});
