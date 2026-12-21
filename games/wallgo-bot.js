// 牆壁圍棋 II — 電腦玩家
// 評估一個局面：已經圍好嘅領地（全計）＋未圍好嘅格入面「我最近」嘅格（打折計）。
const Core = require('../shared/wallgo-core');

const pick = a => a[Math.floor(Math.random() * a.length)];

function clone(st) {
  return { ...st, pieces: st.pieces.map(p => ({ ...p })), hw: st.hw.slice(), vw: st.vw.slice(), breaks: st.breaks.slice() };
}

// 每位玩家嘅估值
function values(st) {
  const sc = Core.score(st);
  const n = st.n;
  const val = sc.total.slice();
  // 未有主嘅格：多源 BFS（牆擋住），最近嘅玩家攞 0.6 格；同距離就冇人攞
  const dist = new Array(Core.N).fill(Infinity), owner = new Array(Core.N).fill(-1);
  const q = [];
  for (const p of st.pieces) {
    if (p.cell < 0) continue;
    if (dist[p.cell] === 0 && owner[p.cell] !== p.owner) owner[p.cell] = -2;
    else { dist[p.cell] = 0; owner[p.cell] = p.owner; q.push(p.cell); }
  }
  for (let h = 0; h < q.length; h++) {
    const x = q[h];
    for (const s of Core.SIDES) {
      const y = Core.neighbour(x, s);
      if (y < 0 || Core.wallVal(st, Core.edge(x, y)) >= 0) continue;
      const d = dist[x] + 1;
      if (d < dist[y]) { dist[y] = d; owner[y] = owner[x]; q.push(y); }
      else if (d === dist[y] && owner[y] !== owner[x]) owner[y] = -2;
    }
  }
  for (let i = 0; i < Core.N; i++) {
    if (sc.territory[i] >= 0) continue;
    if (owner[i] >= 0) val[owner[i]] += 0.6;
  }
  if (st.phase === 'over') for (let s = 0; s < n; s++) val[s] = sc.total[s] * 10;
  return val;
}

function evalFor(st, seat) {
  const v = values(st);
  let best = -Infinity;
  for (let s = 0; s < st.n; s++) if (s !== seat) best = Math.max(best, v[s]);
  return v[seat] - best;
}

// 列出所有行法（電腦唔用破牆）
function actions(st, seat) {
  const out = [];
  const mine = st.pieces.filter(p => p.owner === seat);
  const anyMove = Core.canMoveAny(st, seat);
  for (const p of mine) {
    const dests = anyMove ? Core.legalMoves(st, p.id, false).map(m => m.to) : [p.cell];
    for (const to of dests) {
      const sim = clone(st);
      sim.pieces.find(x => x.id === p.id).cell = to;
      const sides = Core.buildableSides(sim, to);
      if (!sides.length) out.push({ piece: p.id, to, wall: null });
      for (const w of sides) out.push({ piece: p.id, to, wall: w });
    }
  }
  return out;
}

function simulate(st, seat, a) {
  const sim = clone(st);
  const r = Core.applyMove(sim, seat, a);
  return r.error ? null : sim;
}

function needsAction(state, seat) {
  if (state.phase === 'place') return state.order[state.placeIdx] === seat;
  return state.phase === 'play' && state.turn === seat;
}

function act(state, seat, difficulty) {
  const hard = difficulty !== 'easy';

  if (state.phase === 'place') {
    const per = Core.piecesPerPlayer(state.n);
    const kinds = ['square', 'round'].filter(k => state.pieces.filter(p => p.owner === seat && p.kind === k).length < per[k]);
    const empty = [];
    for (let i = 0; i < Core.N; i++) if (!state.pieces.some(p => p.cell === i)) empty.push(i);
    if (!hard) return { type: 'place', payload: { cell: pick(empty), kind: pick(kinds) } };
    // 困難：圓棋比較靈活，先擺方棋；揀令自己就近格數最多嘅位
    const kind = kinds.includes('square') && kinds.length > 1 && Math.random() < 0.5 ? 'square' : kinds[0];
    let best = [], bestV = -Infinity;
    for (const cell of empty) {
      const sim = clone(state);
      sim.pieces.push({ id: sim.pieces.length, owner: seat, kind, cell });
      const v = evalFor(sim, seat);
      if (v > bestV + 1e-9) { bestV = v; best = [cell]; } else if (Math.abs(v - bestV) < 1e-9) best.push(cell);
    }
    return { type: 'place', payload: { cell: pick(best), kind } };
  }

  const list = actions(state, seat);
  if (!list.length) return null;
  const scored = [];
  for (const a of list) {
    const sim = simulate(state, seat, a);
    if (sim) scored.push({ a, sim, v: evalFor(sim, seat) });
  }
  scored.sort((x, y) => y.v - x.v);

  if (!hard) {
    // 簡單：一半機會亂行，一半喺前一半好嘅行法入面隨機揀
    if (Math.random() < 0.5) return { type: 'move', payload: pick(scored).a };
    return { type: 'move', payload: pick(scored.slice(0, Math.max(1, Math.ceil(scored.length / 2)))).a };
  }

  // 困難：兩人局多睇一步（假設對手會揀對佢最好嘅回應）
  if (state.n === 2) {
    const t0 = Date.now();
    let bestA = scored[0].a, bestV = -Infinity;
    for (const cand of scored.slice(0, 14)) {
      if (Date.now() - t0 > 2500) break;
      let worst = cand.v;
      if (cand.sim.phase === 'play' && cand.sim.turn !== seat) {
        const opp = cand.sim.turn;
        worst = Infinity;
        for (const r of actions(cand.sim, opp)) {
          const s2 = simulate(cand.sim, opp, r);
          if (!s2) continue;
          worst = Math.min(worst, evalFor(s2, seat));
        }
        if (worst === Infinity) worst = cand.v;
      }
      if (worst > bestV) { bestV = worst; bestA = cand.a; }
    }
    return { type: 'move', payload: bestA };
  }
  const top = scored.filter(x => x.v >= scored[0].v - 1e-9);
  return { type: 'move', payload: pick(top).a };
}

function fallback(state, seat) {
  if (state.phase === 'play') {
    const list = actions(state, seat);
    if (list.length) return { type: 'move', payload: list[0] };
  }
  return null;
}

module.exports = { needsAction, act, fallback };
