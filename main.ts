// Nonogram solver v2: line DP (forward/backward reachability) + propagation to a
// fixpoint + deterministic backtracking search, budgeted by work, never by time.
// Plain JavaScript in a .ts file (erasable syntax only, Node 22 type-stripping).
// Input:  /input/<id>/puzzle.txt  ("W H", H row-clue lines, W column-clue lines)
// Output: /output/<id>/solution.txt, one line per row of '#' / '.'.
// Env overrides (as in the kit starter): MAKEFUN_INPUT_DIR, MAKEFUN_OUTPUT_DIR.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Cell states: 0 = unknown, 1 = filled, 2 = empty.
const UNKNOWN = 0, FILLED = 1, EMPTY = 2;

// ---- Work budgets (deterministic: counted in operations, never wall time) ----
// A "line solve" is one DP over one line; a "node" is one search branch.
// These caps keep a 10-puzzle set far inside the 60 s wall on 1 CPU.
const MAX_LINE_SOLVES_PER_PUZZLE = 120000;
const MAX_NODES_PER_PUZZLE = 20000;
const MAX_LINE_SOLVES_TOTAL = 350000;
// Probing trials (one trial = one hypothetical value + propagation). Bounded by
// count, never by time, so runs are deterministic.
const MAX_PROBE_TRIALS_PER_PUZZLE = 30000;

// ---- Line solver scratch (reused; max line length 70, max blocks ~70) ----
// DP arrays are indexed with a per-call stride S = k+1, so fills only clear
// the rectangle actually used.
const MAXN = 80, MAXK = 80;
const fwd = new Uint8Array((MAXN + 1) * (MAXK + 1));
const suf = new Uint8Array((MAXN + 1) * (MAXK + 1));
const cnt = new Float64Array((MAXN + 1) * (MAXK + 1));
const sufCnt = new Float64Array((MAXN + 1) * (MAXK + 1));
const prefEmpty = new Int32Array(MAXN + 1);
const diff = new Int32Array(MAXN + 1);
const canFill = new Uint8Array(MAXN);
const canEmpty = new Uint8Array(MAXN);
const forced = new Int8Array(MAXN);
const filledCnt = new Float64Array(MAXN);
const emptyCnt = new Float64Array(MAXN);
const COUNT_CAP = 1000000000;

let lineSolves = 0; // global counter across all puzzles

// Solve one line: cells[0..n) with clues[0..k).
// Writes forced[0..n) (0 = not forced, 1 = filled, 2 = empty) for unknown cells.
// Returns { contra: boolean, completions: number }.
// completions = number of completions of the line (capped at COUNT_CAP).
//
// DP states:
//   fwd[i][j]: prefix [0..i) filled with the first j blocks, closed at i:
//     cell i-1 is empty, or i==0; at i==n no trailing condition.
//   suf[i][j]: suffix [i..n) filled with blocks j..k-1, separator before the
//     first of those blocks already satisfied, so it may start at i.
// A cell is possibly filled iff some block can cover it (prefix closed before
// it, separator + suffix after it); possibly empty iff some split (prefix
// with j blocks, the prefix's last block allowed to end exactly at the cell,
// then the empty cell, then the suffix) works.
function lineSolve(cells, n, clues, k) {
  lineSolves++;
  const S = k + 1;
  prefEmpty[0] = 0;
  for (let i = 0; i < n; i++) prefEmpty[i + 1] = prefEmpty[i] + (cells[i] === EMPTY ? 1 : 0);
  const emptyIn = (a, b) => prefEmpty[b] - prefEmpty[a];

  fwd.fill(0, 0, (n + 1) * S);
  cnt.fill(0, 0, (n + 1) * S);
  fwd[0] = 1;
  cnt[0] = 1;
  for (let i = 0; i <= n; i++) {
    const base = i * S;
    for (let j = 0; j <= k; j++) {
      const c = cnt[base + j];
      if (c === 0) continue;
      // Cell i empty.
      if (i < n && cells[i] !== FILLED) {
        fwd[base + S + j] = 1;
        const nc = cnt[base + S + j] + c;
        cnt[base + S + j] = nc > COUNT_CAP ? COUNT_CAP : nc;
      }
      // Place block j starting at i.
      if (j < k) {
        const L = clues[j];
        if (i + L <= n && emptyIn(i, i + L) === 0) {
          if (i + L === n) {
            fwd[n * S + j + 1] = 1;
            const nc = cnt[n * S + j + 1] + c;
            cnt[n * S + j + 1] = nc > COUNT_CAP ? COUNT_CAP : nc;
          } else if (cells[i + L] !== FILLED) {
            const t = (i + L + 1) * S + j + 1;
            fwd[t] = 1;
            const nc = cnt[t] + c;
            cnt[t] = nc > COUNT_CAP ? COUNT_CAP : nc;
          }
        }
      }
    }
  }
  const completions = cnt[n * S + k];
  if (fwd[n * S + k] === 0) {
    for (let p = 0; p < n; p++) forced[p] = cells[p];
    return { contra: true, completions: 0 };
  }

  // Suffix DP, computed from the right.
  suf.fill(0, 0, (n + 1) * S);
  for (let j = 0; j <= k; j++) suf[n * S + j] = j === k ? 1 : 0;
  for (let i = n - 1; i >= 0; i--) {
    const base = i * S;
    for (let j = 0; j <= k; j++) {
      let ok = 0;
      // Cell i empty, skip it.
      if (cells[i] !== FILLED && suf[base + S + j] === 1) ok = 1;
      // Block j starts at i.
      if (!ok && j < k) {
        const L = clues[j];
        if (i + L <= n && emptyIn(i, i + L) === 0) {
          if (i + L === n) {
            if (j + 1 === k) ok = 1;
          } else if (cells[i + L] !== FILLED && suf[(i + L + 1) * S + j + 1] === 1) {
            ok = 1;
          }
        }
      }
      suf[base + j] = ok;
    }
  }

  // Possibly-filled cells: union of all placeable block positions (difference array).
  diff.fill(0, 0, n + 1);
  for (let j = 0; j < k; j++) {
    const L = clues[j];
    for (let s = 0; s + L <= n; s++) {
      if (fwd[s * S + j] === 0) continue;
      if (emptyIn(s, s + L) !== 0) continue;
      if (s + L === n) {
        if (j + 1 !== k) continue;
      } else if (cells[s + L] === FILLED || suf[(s + L + 1) * S + j + 1] === 0) {
        continue;
      }
      diff[s]++; diff[s + L]--;
    }
  }
  let cov = 0;
  for (let p = 0; p < n; p++) {
    cov += diff[p];
    canFill[p] = cov > 0 ? 1 : 0;
  }
  // Possibly-empty cells: split the line at p (cell p empty). The prefix may
  // end with a block ending exactly at p, so use H[p][j] = fwd[p][j] or a
  // block j-1 placed at [p-L, p) on a closed prefix.
  for (let p = 0; p < n; p++) {
    if (cells[p] === FILLED) { canEmpty[p] = 0; continue; }
    let ok = 0;
    for (let j = 0; j <= k; j++) {
      if (suf[(p + 1) * S + j] === 0) continue;
      let h = fwd[p * S + j] === 1;
      if (!h && j > 0) {
        const L = clues[j - 1];
        if (p - L >= 0 && fwd[(p - L) * S + j - 1] === 1 && emptyIn(p - L, p) === 0) h = true;
      }
      if (h) { ok = 1; break; }
    }
    canEmpty[p] = ok;
  }
  for (let p = 0; p < n; p++) {
    if (cells[p] !== UNKNOWN) forced[p] = cells[p];
    else if (canFill[p] === 1 && canEmpty[p] === 0) forced[p] = FILLED;
    else if (canEmpty[p] === 1 && canFill[p] === 0) forced[p] = EMPTY;
    else forced[p] = UNKNOWN;
  }
  return { contra: false, completions };
}

// After lineSolve(cells, n, clues, k), compute for each cell the number of
// completions with it filled / empty (capped), using the fresh fwd/cnt/suf.
// Returns { y: index, filledFirst: boolean, marginal: number } for the unknown
// cell whose filled-marginal is closest to 1/2, or null when the line is
// fully decided. Also leaves filledCnt/emptyCnt filled for the caller.
function lineMarginals(cells, n, clues, k) {
  const S = k + 1;
  // sufCnt[i][j]: ways to fill suffix [i..n) with blocks j.., separator satisfied.
  sufCnt.fill(0, 0, (n + 1) * S);
  for (let j = 0; j <= k; j++) sufCnt[n * S + j] = j === k ? 1 : 0;
  for (let i = n - 1; i >= 0; i--) {
    const base = i * S;
    for (let j = 0; j <= k; j++) {
      let v = 0;
      if (cells[i] !== FILLED) v += sufCnt[base + S + j];
      if (j < k) {
        const L = clues[j];
        if (i + L <= n && prefEmpty[i + L] - prefEmpty[i] === 0) {
          if (i + L === n) {
            if (j + 1 === k) v += 1;
          } else if (cells[i + L] !== FILLED) {
            v += sufCnt[(i + L + 1) * S + j + 1];
          }
        }
      }
      sufCnt[base + j] = v > COUNT_CAP ? COUNT_CAP : v;
    }
  }
  filledCnt.fill(0, 0, n);
  emptyCnt.fill(0, 0, n);
  // Filled counts: every placeable block placement contributes its completions.
  for (let j = 0; j < k; j++) {
    const L = clues[j];
    for (let s = 0; s + L <= n; s++) {
      if (fwd[s * S + j] === 0) continue;
      if (prefEmpty[s + L] - prefEmpty[s] !== 0) continue;
      let ways;
      if (s + L === n) {
        if (j + 1 !== k) continue;
        ways = cnt[s * S + j];
      } else {
        if (cells[s + L] === FILLED) continue;
        ways = cnt[s * S + j] * sufCnt[(s + L + 1) * S + j + 1];
      }
      if (ways === 0) continue;
      if (ways > COUNT_CAP) ways = COUNT_CAP;
      for (let p = s; p < s + L; p++) {
        const nv = filledCnt[p] + ways;
        filledCnt[p] = nv > COUNT_CAP ? COUNT_CAP : nv;
      }
    }
  }
  // Empty counts: every prefix/suffix split at p.
  for (let p = 0; p < n; p++) {
    if (cells[p] === FILLED) continue;
    let tot = 0;
    for (let j = 0; j <= k; j++) {
      const sc = sufCnt[(p + 1) * S + j];
      if (sc === 0) continue;
      let h = cnt[p * S + j];
      if (j > 0) {
        const L = clues[j - 1];
        if (p - L >= 0 && prefEmpty[p] - prefEmpty[p - L] === 0) h += cnt[(p - L) * S + j - 1];
      }
      if (h === 0) continue;
      tot += h * sc;
      if (tot > COUNT_CAP) { tot = COUNT_CAP; break; }
    }
    emptyCnt[p] = tot;
  }
  let best = -1, bestScore = Infinity, bestFilledFirst = true, bestMarginal = 0.5;
  for (let p = 0; p < n; p++) {
    if (cells[p] !== UNKNOWN) continue;
    const f = filledCnt[p], e = emptyCnt[p];
    if (f === 0 && e === 0) continue;
    const m = f / (f + e);
    const score = Math.abs(m - 0.5);
    if (score < bestScore) {
      bestScore = score; best = p; bestFilledFirst = f >= e; bestMarginal = m;
    }
  }
  if (best < 0) return null;
  return { y: best, filledFirst: bestFilledFirst, marginal: bestMarginal };
}

// ---- Puzzle solving ----

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [w, h] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    w, h,
    rows: lines.slice(1, 1 + h).map(clue),
    cols: lines.slice(1 + h, 1 + h + w).map(clue),
  };
}

// Per-puzzle mutable state, copied on each search branch.
function newState(p) {
  const { w: W, h: H } = p;
  return {
    W, H,
    g: new Int8Array(W * H),
    rowU: new Int32Array(H).fill(W),
    colU: new Int32Array(W).fill(H),
    rowComp: new Float64Array(H).fill(Infinity),
    colComp: new Float64Array(W).fill(Infinity),
  };
}

const rowBuf = new Int8Array(80);
const colBuf = new Int8Array(80);
const margBuf = new Int8Array(80);

// Propagate a grid to a fixpoint. seedRows/seedCols are arrays of line indices
// initially dirty (null = all lines). Mutates st. Returns false on contradiction.
function propagate(st, p, seedRows, seedCols) {
  const { W, H, g, rowU, colU, rowComp, colComp } = st;
  const { rows: rowClues, cols: colClues } = p;
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  const queue = [];
  if (seedRows === null) {
    for (let y = 0; y < H; y++) { rowDirty[y] = 1; queue.push(y); }
    for (let x = 0; x < W; x++) { colDirty[x] = 1; queue.push(H + x); }
  } else {
    for (const y of seedRows) { if (!rowDirty[y]) { rowDirty[y] = 1; queue.push(y); } }
    for (const x of seedCols) { if (!colDirty[x]) { colDirty[x] = 1; queue.push(H + x); } }
  }
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    if (id < H) {
      const y = id;
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      const base = y * W;
      for (let x = 0; x < W; x++) rowBuf[x] = g[base + x];
      const r = lineSolve(rowBuf, W, rowClues[y], rowClues[y].length);
      if (r.contra) return false;
      rowComp[y] = r.completions;
      for (let x = 0; x < W; x++) {
        if (rowBuf[x] === UNKNOWN && forced[x] !== UNKNOWN) {
          g[base + x] = forced[x];
          rowU[y]--; colU[x]--;
          if (!colDirty[x]) { colDirty[x] = 1; queue.push(H + x); }
        }
      }
    } else {
      const x = id - H;
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      for (let y = 0; y < H; y++) colBuf[y] = g[y * W + x];
      const r = lineSolve(colBuf, H, colClues[x], colClues[x].length);
      if (r.contra) return false;
      colComp[x] = r.completions;
      for (let y = 0; y < H; y++) {
        if (colBuf[y] === UNKNOWN && forced[y] !== UNKNOWN) {
          g[y * W + x] = forced[y];
          rowU[y]--; colU[x]--;
          if (!rowDirty[y]) { rowDirty[y] = 1; queue.push(y); }
        }
      }
    }
  }
  return true;
}

// Pick the branch line: the line with the fewest completions (> 0 unknowns),
// tie-broken by fewest unknowns. Returns { isRow, idx } or null if solved.
function pickBranchLine(st) {
  const { W, H, rowU, colU, rowComp, colComp } = st;
  let bestComp = Infinity, bestU = Infinity, bestIsRow = true, bestIdx = -1;
  for (let y = 0; y < H; y++) {
    const u = rowU[y];
    if (u > 0 && (rowComp[y] < bestComp || (rowComp[y] === bestComp && u < bestU))) {
      bestComp = rowComp[y]; bestU = u; bestIsRow = true; bestIdx = y;
    }
  }
  for (let x = 0; x < W; x++) {
    const u = colU[x];
    if (u > 0 && (colComp[x] < bestComp || (colComp[x] === bestComp && u < bestU))) {
      bestComp = colComp[x]; bestU = u; bestIsRow = false; bestIdx = x;
    }
  }
  if (bestIdx < 0) return null;
  return { isRow: bestIsRow, idx: bestIdx };
}

function cloneState(st) {
  return {
    W: st.W, H: st.H,
    g: new Int8Array(st.g),
    rowU: new Int32Array(st.rowU),
    colU: new Int32Array(st.colU),
    rowComp: new Float64Array(st.rowComp),
    colComp: new Float64Array(st.colComp),
  };
}

// Iterative probing to a fixpoint: for every unknown cell, try each value with
// propagation; when a value contradicts, the cell must be the other value, so
// fix it and re-propagate (which can cascade and make further cells probe-able).
// Repeats passes until a pass fixes nothing. Bounded by maxTrials and by the
// line-solve cap, both counted, never by time. Mutates st.
// Returns { ok: boolean, trials: number }.
function probeFixpoint(st, p, maxTrials, lineSolveCap) {
  const { W, g } = st;
  let trials = 0;
  while (true) {
    let fixedThisPass = 0;
    for (let idx = 0; idx < g.length; idx++) {
      if (g[idx] !== UNKNOWN) continue;
      if (trials >= maxTrials || lineSolves >= lineSolveCap) return { ok: true, trials };
      const y = (idx / W) | 0, x = idx % W;
      for (const v of [FILLED, EMPTY]) {
        if (trials >= maxTrials || lineSolves >= lineSolveCap) return { ok: true, trials };
        trials++;
        const st2 = cloneState(st);
        st2.g[idx] = v;
        st2.rowU[y]--; st2.colU[x]--;
        if (!propagate(st2, p, [y], [x])) {
          const ov = v === FILLED ? EMPTY : FILLED;
          g[idx] = ov;
          st.rowU[y]--; st.colU[x]--;
          if (!propagate(st, p, [y], [x])) return { ok: false, trials };
          fixedThisPass++;
          break;
        }
      }
    }
    if (fixedThisPass === 0) break;
  }
  return { ok: true, trials };
}

function solvePuzzle(p) {
  const { w: W, h: H, rows: rowClues, cols: colClues } = p;
  const startSolves = lineSolves;
  let nodes = 0;
  const budgetLeft = () =>
    nodes < MAX_NODES_PER_PUZZLE &&
    lineSolves - startSolves < MAX_LINE_SOLVES_PER_PUZZLE &&
    lineSolves < MAX_LINE_SOLVES_TOTAL;

  const dfs = (st) => {
    if (!budgetLeft()) return null;
    const line = pickBranchLine(st);
    if (line === null) return st.g; // solved: no unknowns left
    // Fresh solve of the branch line for marginal-based cell choice.
    let cell, filledFirst;
    if (line.isRow) {
      const y = line.idx, base = y * W;
      for (let x = 0; x < W; x++) margBuf[x] = st.g[base + x];
      lineSolve(margBuf, W, rowClues[y], rowClues[y].length);
      const m = lineMarginals(margBuf, W, rowClues[y], rowClues[y].length);
      if (m === null) return null; // line fully decided but unknowns remain: stale state
      cell = [y, m.y]; filledFirst = m.filledFirst;
    } else {
      const x = line.idx;
      for (let y = 0; y < H; y++) margBuf[y] = st.g[y * W + x];
      lineSolve(margBuf, H, colClues[x], colClues[x].length);
      const m = lineMarginals(margBuf, H, colClues[x], colClues[x].length);
      if (m === null) return null;
      cell = [m.y, x]; filledFirst = m.filledFirst;
    }
    nodes++;
    const [y, x] = cell;
    const order = filledFirst ? [FILLED, EMPTY] : [EMPTY, FILLED];
    for (const v of order) {
      if (!budgetLeft()) return null;
      const st2 = cloneState(st);
      st2.g[y * W + x] = v;
      st2.rowU[y]--; st2.colU[x]--;
      if (!propagate(st2, p, [y], [x])) continue;
      const r = dfs(st2);
      if (r !== null) return r;
    }
    return null;
  };

  const st0 = newState(p);
  if (!propagate(st0, p, null, null)) {
    return { grid: st0.g, solved: false, nodes, probeTrials: 0, lineSolves: lineSolves - startSolves };
  }
  // Iterative probing to a fixpoint: cheap at the root, it collapses the
  // search space (a probe fix can cascade through propagation). Bounded by
  // trial count and by the per-puzzle line-solve cap.
  const probeRes = probeFixpoint(st0, p, MAX_PROBE_TRIALS_PER_PUZZLE, Math.min(startSolves + MAX_LINE_SOLVES_PER_PUZZLE, MAX_LINE_SOLVES_TOTAL));
  const probeTrials = probeRes.trials;
  if (!probeRes.ok) {
    return { grid: st0.g, solved: false, nodes, probeTrials, lineSolves: lineSolves - startSolves };
  }
  let totalUnknown = 0;
  for (let y = 0; y < H; y++) totalUnknown += st0.rowU[y];
  if (totalUnknown === 0) {
    return { grid: st0.g, solved: true, nodes, probeTrials, lineSolves: lineSolves - startSolves };
  }
  const r = dfs(st0);
  if (r !== null) return { grid: r, solved: true, nodes, probeTrials, lineSolves: lineSolves - startSolves };
  // Unsolved within budget: return the propagated partial grid (unknowns -> '.').
  return { grid: st0.g, solved: false, nodes, probeTrials, lineSolves: lineSolves - startSolves };
}

function gridToText(g, W, H) {
  const lines = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    const base = y * W;
    for (let x = 0; x < W; x++) s += g[base + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

// ---- Main: one run answers every instance in the input dir ----
const ids = readdirSync(INPUT_DIR).sort().filter((id) => id.startsWith('i'));
for (const id of ids) {
  const p = parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'));
  const res = solvePuzzle(p);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), gridToText(res.grid, p.w, p.h));
}
