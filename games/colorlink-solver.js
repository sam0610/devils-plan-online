// 顏色連線 — 啟發式求解器
// 俾一個棋盤（障礙 + 已放標記），嘗試：為落單標記搵另一半位置，再為每種顏色畫唔重疊、
// 唔交叉、最少 minPath 格嘅路線。搵到就回傳解；限時內搵唔到就回傳 null（即「可能連唔通」）。

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeGrid(size) {
  const N = size * size;
  const nb = new Array(N);
  for (let i = 0; i < N; i++) {
    const r = Math.floor(i / size), c = i % size, list = [];
    if (r > 0) list.push(i - size);
    if (r < size - 1) list.push(i + size);
    if (c > 0) list.push(i - 1);
    if (c < size - 1) list.push(i + 1);
    nb[i] = list;
  }
  return { size, N, nb };
}

// 隨機化 BFS：由 a 出發，occ[x]=1 嘅格唔行得（target 例外）
function bfs(grid, a, occ, target) {
  const prev = new Int16Array(grid.N).fill(-1);
  const dist = new Int16Array(grid.N).fill(-1);
  dist[a] = 0;
  const q = [a];
  for (let h = 0; h < q.length; h++) {
    const x = q[h];
    if (x === target) break;
    for (const y of shuffle(grid.nb[x].slice())) {
      if (dist[y] >= 0) continue;
      if (occ[y] && y !== target) continue;
      dist[y] = dist[x] + 1;
      prev[y] = x;
      q.push(y);
    }
  }
  return { prev, dist, order: q };
}

function trace(prev, a, b) {
  const p = [];
  for (let x = b; x !== -1; x = x === a ? -1 : prev[x]) p.unshift(x);
  return p;
}

// 太短就喺路線中間「凸出去」一格，每次加 2 格
function lengthen(grid, path, occ, minPath) {
  const S = grid.size;
  let guard = 0;
  while (path.length < minPath && guard++ < 50) {
    const inPath = new Set(path);
    const options = [];
    for (let i = 0; i < path.length - 1; i++) {
      const u = path[i], v = path[i + 1];
      const horizontal = Math.abs(u - v) === 1;
      const dirs = horizontal ? [-S, S] : [-1, 1];
      for (const d of dirs) {
        const u2 = u + d, v2 = v + d;
        if (u2 < 0 || v2 < 0 || u2 >= grid.N || v2 >= grid.N) continue;
        if (!horizontal && (Math.floor(u2 / S) !== Math.floor(u / S) || Math.floor(v2 / S) !== Math.floor(v / S))) continue;
        if (occ[u2] || occ[v2] || inPath.has(u2) || inPath.has(v2)) continue;
        options.push([i, u2, v2]);
      }
    }
    if (!options.length) return null;
    const [i, u2, v2] = options[Math.floor(Math.random() * options.length)];
    path.splice(i + 1, 0, u2, v2);
  }
  return path.length >= minPath ? path : null;
}

/**
 * board: { size, blocked: bool[], markers: int[] (-1 = 空) }
 * opts:  { minPath = 6, timeMs = 500, hint }  hint = 之前搵到嘅解，會先試沿用
 * return { extra: [{cell,color}], paths: {color: cells[]}, attempts } 或 null
 */
function solve(board, opts = {}) {
  const minPath = opts.minPath || 6;
  const deadline = Date.now() + (opts.timeMs || 500);
  const grid = makeGrid(board.size);
  const ends = {};
  board.markers.forEach((m, i) => { if (m >= 0) (ends[m] = ends[m] || []).push(i); });
  const colors = Object.keys(ends).map(Number);
  if (!colors.length) return { extra: [], paths: {}, attempts: 0 };

  function freshOcc() {
    const occ = new Uint8Array(grid.N);
    board.blocked.forEach((b, i) => { if (b) occ[i] = 1; });
    board.markers.forEach((m, i) => { if (m >= 0) occ[i] = 1; });
    return occ;
  }

  // 為一種顏色畫線；落單就順便揀另一半位置
  function route(c, occ) {
    const e = ends[c];
    if (e.length === 2) {
      const [a, b] = Math.random() < 0.5 ? e : [e[1], e[0]];
      const { prev, dist } = bfs(grid, a, occ, b);
      if (dist[b] < 0) return null;
      let path = trace(prev, a, b);
      if (path.length < minPath) path = lengthen(grid, path, occ, minPath);
      return path ? { path } : null;
    }
    const a = e[0];
    const { prev, dist, order: reach } = bfs(grid, a, occ, -1);
    const near = reach.filter(x => dist[x] >= minPath - 1 && dist[x] <= minPath + 2);
    const far = reach.filter(x => dist[x] >= minPath - 1);
    const pool = near.length ? near : far;
    if (pool.length) {
      const b = pool[Math.floor(Math.random() * pool.length)];
      return { path: trace(prev, a, b), extra: { cell: b, color: c } };
    }
    const any = reach.filter(x => x !== a);
    if (!any.length) return null;
    const b = any[Math.floor(Math.random() * any.length)];
    occ[b] = 1;
    const path = lengthen(grid, trace(prev, a, b), occ, minPath);
    occ[b] = 0;
    return path ? { path, extra: { cell: b, color: c } } : null;
  }

  function attempt(order, keep) {
    const occ = freshOcc();
    const paths = {}, extra = [];
    for (const c in keep) {
      for (const x of keep[c].path) occ[x] = 1;
      paths[c] = keep[c].path;
      if (keep[c].extra) extra.push(keep[c].extra);
    }
    for (const c of order) {
      if (paths[c]) continue;
      const r = route(c, occ);
      if (!r) return { failed: c };
      for (const x of r.path) occ[x] = 1;
      paths[c] = r.path;
      if (r.extra) extra.push(r.extra);
    }
    return { extra, paths };
  }

  let attempts = 0;
  // 先試沿用提示：仍然有效嘅舊路線保留，只為新增／失效嘅顏色重新畫線
  if (opts.hint && opts.hint.paths) {
    const keep = {};
    const taken = new Set();
    for (const key in opts.hint.paths) {
      const c = Number(key), p = opts.hint.paths[key], e = ends[c];
      if (!e || p.length < minPath) continue;
      const a = p[0], b = p[p.length - 1];
      const endOk = x => board.markers[x] === c || (board.markers[x] < 0 && !board.blocked[x]);
      if (!endOk(a) || !endOk(b) || !(e.includes(a) || e.includes(b))) continue;
      if (e.length === 2 && !(e.includes(a) && e.includes(b))) continue;
      const inner = p.slice(1, -1);
      if (inner.some(x => board.markers[x] >= 0 || board.blocked[x])) continue;
      if (p.some(x => taken.has(x))) continue;
      p.forEach(x => taken.add(x));
      const free = [a, b].find(x => board.markers[x] < 0);
      keep[c] = { path: p, extra: free !== undefined ? { cell: free, color: c } : null };
    }
    attempts++;
    const r = attempt(shuffle(colors.slice()), keep);
    if (r.failed === undefined) return { ...r, attempts };
  }

  let order = shuffle(colors.slice());
  while (Date.now() < deadline) {
    attempts++;
    const r = attempt(order, {});
    if (r.failed === undefined) return { ...r, attempts };
    // 撞板：將失敗嗰色擺最前，再隨機打亂其他（rip-up and reroute）
    order = [r.failed, ...shuffle(order.filter(c => c !== r.failed))];
  }
  return null;
}

module.exports = { solve };
