// 顏色連線 — 電腦玩家
const { solve } = require('./colorlink-solver');

const rand = n => Math.floor(Math.random() * n);
const pick = a => a[rand(a.length)];

function boardOf(state, markers) {
  return { size: state.size, blocked: state.blocked, markers: markers || state.markers };
}
function counts(markers, n) {
  const c = new Array(n).fill(0);
  for (const m of markers) if (m >= 0) c[m]++;
  return c;
}

function needsAction(state, seat) {
  if (state.phase === 'place') return state.turn === seat;
  if (state.phase === 'prove') return state.prover === seat;
  if (state.phase === 'choose') return state.chooser === seat;
  return false;
}

function randomMove(state, need) {
  const cnt = counts(state.markers, state.numColors);
  const unpaired = [], unused = [];
  cnt.forEach((n, k) => { if (n === 1) unpaired.push(k); else if (n === 0) unused.push(k); });
  const colors = [];
  for (let i = 0; i < need; i++) {
    const fromUnpaired = unpaired.filter(k => !colors.includes(k));
    const fromUnused = unused.filter(k => !colors.includes(k));
    // 一半機會補齊落單嘅顏色，一半開新色
    const usePaired = fromUnpaired.length && (!fromUnused.length || Math.random() < 0.5);
    const k = usePaired ? pick(fromUnpaired) : (fromUnused.length ? pick(fromUnused) : null);
    if (k === null) break;
    colors.push(k);
  }
  const free = [];
  state.markers.forEach((m, i) => { if (m < 0 && !state.blocked[i]) free.push(i); });
  const cells = [];
  for (const k of colors) {
    const options = free.filter(i => !cells.some(x => x.cell === i));
    if (!options.length) break;
    cells.push({ cell: pick(options), color: k });
  }
  return cells;
}

// 按一個已知解出手：落單顏色就放喺解入面預留嘅另一半位置；新顏色就放喺冇路線經過嘅空格
function guidedMove(state, need, base) {
  const cnt = counts(state.markers, state.numColors);
  const used = new Set();
  for (const c in base.paths) for (const x of base.paths[c]) used.add(x);
  const partner = {};
  for (const e of base.extra) partner[e.color] = e.cell;
  const freeOff = [];
  state.markers.forEach((m, i) => { if (m < 0 && !state.blocked[i] && !used.has(i)) freeOff.push(i); });
  const unpaired = Object.keys(partner).map(Number);
  const unused = [];
  cnt.forEach((n, k) => { if (n === 0) unused.push(k); });
  const cells = [];
  for (let i = 0; i < need; i++) {
    const canPair = unpaired.filter(k => !cells.some(x => x.color === k));
    const canNew = unused.filter(k => !cells.some(x => x.color === k));
    const spots = freeOff.filter(c => !cells.some(x => x.cell === c));
    const doNew = canNew.length && spots.length && (!canPair.length || Math.random() < 0.55);
    if (doNew) cells.push({ cell: pick(spots), color: pick(canNew) });
    else if (canPair.length) { const k = pick(canPair); cells.push({ cell: partner[k], color: k }); }
    else break;
  }
  return cells;
}

function act(raw, seat, difficulty, mem) {
  const state = require('./colorlink').view(raw); // 包含 need、minPath 等計好嘅欄位
  const hard = difficulty !== 'easy';

  if (state.phase === 'choose') {
    return { type: 'choose', payload: { first: Math.random() < 0.5 ? 'me' : 'opp' } };
  }

  if (state.phase === 'prove') {
    // 優先用自己放標記時已經搵到嘅解
    if (mem.solution && mem.solutionFor === state.markers.join(',')) {
      return { type: 'proof', payload: { extra: mem.solution.extra, paths: mem.solution.paths } };
    }
    const sol = solve(boardOf(state), { minPath: state.minPath, timeMs: 4000 });
    if (sol) return { type: 'proof', payload: { extra: sol.extra, paths: sol.paths } };
    return { type: 'giveup' };
  }

  // 放置階段
  const oppJustPlaced = state.lastPlacer === 1 - seat;
  let base = mem.solution && mem.solutionFor === state.markers.join(',') ? mem.solution : null;
  if (oppJustPlaced || !base) {
    const sol = solve(boardOf(state), { minPath: state.minPath, timeMs: hard ? 1500 : 500 });
    base = sol;
    if (!sol && oppJustPlaced) {
      // 搵唔到解 → 宣告無法連線（簡單模式有時會睇漏）
      if (hard || Math.random() < 0.6) return { type: 'challenge' };
    } else if (state.need === 0) {
      return { type: 'challenge' }; // 棋盤已滿又連得通：只可以搏對手證明唔到
    }
  }
  if (state.need === 0) return { type: 'challenge' };

  // 簡單模式有兩成機會唔檢查就亂放
  if (!hard && Math.random() < 0.2) {
    mem.solution = null;
    return { type: 'place', payload: { cells: randomMove(state, state.need) } };
  }

  const found = [];
  const t0 = Date.now();
  for (let tries = 0; tries < 120 && Date.now() - t0 < 3000; tries++) {
    // 大部分用已知解嚟出手（穩陣），小部分完全隨機（令佈局更難估）
    const cells = base && (tries % 4 !== 0) ? guidedMove(state, state.need, base) : randomMove(state, state.need);
    if (cells.length !== state.need) continue;
    const markers = state.markers.slice();
    for (const x of cells) markers[x.cell] = x.color;
    const sol = solve(boardOf(state, markers), { minPath: state.minPath, timeMs: hard ? 120 : 60, hint: base });
    if (!sol) continue;
    found.push({ cells, sol, markers });
    if (!hard || found.length >= 5) break;
  }
  if (!found.length) {
    // 第二輪：俾多啲時間深入搜尋幾個候選
    const t1 = Date.now();
    while (Date.now() - t1 < (hard ? 3000 : 1000)) {
      const cells = base ? guidedMove(state, state.need, base) : randomMove(state, state.need);
      if (cells.length !== state.need) continue;
      const markers = state.markers.slice();
      for (const x of cells) markers[x.cell] = x.color;
      const sol = solve(boardOf(state, markers), { minPath: state.minPath, timeMs: 700, hint: base });
      if (sol) { found.push({ cells, sol, markers }); break; }
    }
  }
  if (!found.length) {
    // 真係搵唔到安全步：照放，搏對手睇唔出（佢宣告嘅話就會放棄證明）
    mem.solution = null;
    return { type: 'place', payload: { cells: randomMove(state, state.need) } };
  }
  // 困難：揀求解器要試最多次先搵到解嘅（即係對對手嚟講最難睇得出）
  found.sort((a, b) => b.sol.attempts - a.sol.attempts);
  const choice = found[0];
  mem.solution = choice.sol;
  mem.solutionFor = choice.markers.join(',');
  return { type: 'place', payload: { cells: choice.cells } };
}

// 出錯時嘅後備動作，避免電腦卡住
function fallback(raw) {
  const state = raw;
  if (state.phase === 'place') return { type: 'concede' };
  if (state.phase === 'prove') return { type: 'giveup' };
  if (state.phase === 'choose') return { type: 'choose', payload: { first: 'me' } };
  return null;
}

module.exports = { needsAction, act, fallback };
