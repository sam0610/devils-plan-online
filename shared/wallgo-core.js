// 牆壁圍棋 II — 共用核心（伺服器、瀏覽器、電腦玩家共用）
//
// 棋盤 7×7。格子編號 i = r*7 + c。
// 橫牆 hw[r*7+c]：格 (r,c) 同 (r+1,c) 之間（r = 0..5）
// 直牆 vw[r*6+c]：格 (r,c) 同 (r,c+1) 之間（c = 0..5）
// 牆值 = 起牆玩家座位，-1 = 冇牆。棋盤外圍當係牆（唔行得、唔起得）。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WallGoCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const S = 7;
  const N = S * S;
  const DIRS = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };
  const PERP = { up: ['left', 'right'], down: ['left', 'right'], left: ['up', 'down'], right: ['up', 'down'] };
  const SIDES = ['up', 'down', 'left', 'right'];

  const rc = i => [Math.floor(i / S), i % S];
  function neighbour(i, dir) {
    const [r, c] = rc(i);
    const [dr, dc] = DIRS[dir];
    const r2 = r + dr, c2 = c + dc;
    if (r2 < 0 || r2 >= S || c2 < 0 || c2 >= S) return -1;
    return r2 * S + c2;
  }
  // 兩格之間嘅牆位：{ kind: 'h'|'v', idx }
  function edge(a, b) {
    const [ra, ca] = rc(a), [rb, cb] = rc(b);
    if (ca === cb) return { kind: 'h', idx: Math.min(ra, rb) * S + ca };
    return { kind: 'v', idx: ra * (S - 1) + Math.min(ca, cb) };
  }
  function sideEdge(i, side) {
    const j = neighbour(i, side);
    return j < 0 ? null : edge(i, j);
  }
  function wallVal(state, e) { return e.kind === 'h' ? state.hw[e.idx] : state.vw[e.idx]; }
  function setWall(state, e, v) { if (e.kind === 'h') state.hw[e.idx] = v; else state.vw[e.idx] = v; }
  const sameEdge = (a, b) => a && b && a.kind === b.kind && a.idx === b.idx;

  function piecesPerPlayer(n) { return n === 2 ? { square: 2, round: 2 } : { square: 1, round: 1 }; }

  function placeOrder(n, first) {
    const per = n === 2 ? 4 : 2;
    const order = [];
    for (let k = 0; k < per; k++) {
      const seq = [];
      for (let s = 0; s < n; s++) seq.push((first + s) % n);
      if (k % 2 === 1) seq.reverse();
      order.push(...seq);
    }
    return order;
  }

  function newState(n, first) {
    return {
      phase: 'place',
      n, size: S,
      pieces: [],            // { id, owner, kind: 'square'|'round', cell }
      hw: new Array((S - 1) * S).fill(-1),
      vw: new Array(S * (S - 1)).fill(-1),
      order: placeOrder(n, first),
      placeIdx: 0,
      first,
      turn: first,
      breaks: new Array(n).fill(n >= 3),   // 破牆道具：只限三人或以上
      moveCount: 0,
      lastMove: null,
      winner: undefined,
      endReason: null,
      result: null,
      deadline: null,
    };
  }

  const occupied = (state, i, exceptId) => state.pieces.some(p => p.cell === i && p.id !== exceptId);

  // 一步：'ok' / 'break'（要破牆先過到）/ false
  function step(state, from, to, pieceId, allowBreak) {
    if (to < 0 || occupied(state, to, pieceId)) return false;
    if (wallVal(state, edge(from, to)) >= 0) return allowBreak ? 'break' : false;
    return 'ok';
  }

  // 一粒棋嘅合法目的地：[{ to, breakEdge }]，同一目的地優先唔使破牆嘅行法
  function legalMoves(state, pieceId, allowBreak) {
    const p = state.pieces.find(x => x.id === pieceId);
    if (!p || p.cell < 0) return [];
    const best = new Map();
    const add = (to, brk) => {
      const cur = best.get(to);
      if (!cur || (cur.breakEdge && !brk)) best.set(to, { to, breakEdge: brk || null });
    };
    for (const d of SIDES) {
      const a = neighbour(p.cell, d);
      const r1 = step(state, p.cell, a, p.id, allowBreak);
      if (!r1) continue;
      const e1 = r1 === 'break' ? edge(p.cell, a) : null;
      add(a, e1);
      const nextDirs = p.kind === 'square' ? [d] : PERP[d];
      for (const d2 of nextDirs) {
        const b = neighbour(a, d2);
        const r2 = step(state, a, b, p.id, allowBreak && !e1);
        if (!r2) continue;
        add(b, e1 || (r2 === 'break' ? edge(a, b) : null));
      }
    }
    return [...best.values()];
  }

  function buildableSides(state, cell) {
    return SIDES.filter(s => { const e = sideEdge(cell, s); return e && wallVal(state, e) < 0; });
  }

  // 連通區域（被牆分隔）
  function regions(state) {
    const id = new Array(N).fill(-1);
    const list = [];
    for (let i = 0; i < N; i++) {
      if (id[i] >= 0) continue;
      const cells = [i];
      id[i] = list.length;
      for (let h = 0; h < cells.length; h++) {
        const x = cells[h];
        for (const d of SIDES) {
          const y = neighbour(x, d);
          if (y < 0 || id[y] >= 0 || wallVal(state, edge(x, y)) >= 0) continue;
          id[y] = list.length;
          cells.push(y);
        }
      }
      list.push({ cells, owners: new Set() });
    }
    for (const p of state.pieces) if (p.cell >= 0) list[id[p.cell]].owners.add(p.owner);
    return { id, list };
  }

  // 計分：只有一位玩家棋子嘅區域先計分
  function score(state) {
    const { id, list } = regions(state);
    const total = new Array(state.n).fill(0);
    const biggest = new Array(state.n).fill(0);
    const territory = new Array(N).fill(-1);
    for (const reg of list) {
      if (reg.owners.size !== 1) continue;
      const o = [...reg.owners][0];
      total[o] += reg.cells.length;
      biggest[o] = Math.max(biggest[o], reg.cells.length);
      for (const c of reg.cells) territory[c] = o;
    }
    const contested = list.some(r => r.owners.size > 1);
    return { total, biggest, territory, regionId: id, contested };
  }

  function sealed(state, seat, sc) {
    sc = sc || score(state);
    return state.pieces.filter(p => p.owner === seat).every(p => sc.territory[p.cell] === seat);
  }

  function canMoveAny(state, seat) {
    return state.pieces.some(p => p.owner === seat && legalMoves(state, p.id, false).length > 0);
  }

  function hasAnyAction(state, seat) {
    const mine = state.pieces.filter(p => p.owner === seat);
    const allowBreak = state.n >= 3 && state.breaks[seat];
    if (mine.some(p => legalMoves(state, p.id, allowBreak).length > 0)) return true;
    return mine.some(p => buildableSides(state, p.cell).length > 0);
  }

  function ranking(state, sc) {
    const seats = [...Array(state.n).keys()];
    seats.sort((a, b) => (sc.total[b] - sc.total[a]) || (sc.biggest[b] - sc.biggest[a]));
    return seats;
  }

  function finish(state, reason) {
    const sc = score(state);
    const rank = ranking(state, sc);
    const top = rank[0], second = rank[1];
    const tie = sc.total[top] === sc.total[second] && sc.biggest[top] === sc.biggest[second];
    state.phase = 'over';
    state.winner = tie ? null : top;
    state.endReason = reason;
    state.result = { total: sc.total, biggest: sc.biggest, ranking: rank };
  }

  // 輪到下一位：跳過已經被圍住、或者乜都做唔到嘅玩家
  function advance(state, from) {
    const sc = score(state);
    if (!sc.contested) return finish(state, '所有玩家都被牆圍喺各自領地內');
    for (let k = 1; k <= state.n; k++) {
      const s = (from + k) % state.n;
      if (!sealed(state, s, sc) && hasAnyAction(state, s)) { state.turn = s; return; }
    }
    finish(state, '冇玩家可以再行');
  }

  function applyPlace(state, seat, payload) {
    if (state.phase !== 'place') return { error: '而家唔係擺棋階段' };
    if (state.order[state.placeIdx] !== seat) return { error: '未輪到你擺棋' };
    const cell = payload && payload.cell, kind = payload && payload.kind;
    if (!Number.isInteger(cell) || cell < 0 || cell >= N) return { error: '位置唔啱' };
    if (kind !== 'square' && kind !== 'round') return { error: '棋子種類唔啱' };
    if (occupied(state, cell)) return { error: '呢格已經有棋' };
    const have = state.pieces.filter(p => p.owner === seat && p.kind === kind).length;
    if (have >= piecesPerPlayer(state.n)[kind]) return { error: kind === 'square' ? '你嘅方棋已經擺晒' : '你嘅圓棋已經擺晒' };
    state.pieces.push({ id: state.pieces.length, owner: seat, kind, cell });
    state.placeIdx++;
    if (state.placeIdx >= state.order.length) {
      state.phase = 'play';
      state.turn = state.first;
      if (!hasAnyAction(state, state.turn) || sealed(state, state.turn)) advance(state, state.turn);
    }
    return {};
  }

  // payload: { piece, to, wall: side|null, useBreak }
  function applyMove(state, seat, payload) {
    if (state.phase !== 'play') return { error: '而家唔係行棋階段' };
    if (state.turn !== seat) return { error: '未輪到你' };
    const p = state.pieces.find(x => x.id === (payload && payload.piece));
    if (!p || p.owner !== seat) return { error: '揀自己嘅棋' };
    const to = payload.to;
    const allowBreak = state.n >= 3 && state.breaks[seat];
    let breakEdge = null;
    if (to === p.cell) {
      if (canMoveAny(state, seat)) return { error: '仲有棋行得，一定要行' };
    } else {
      const mv = legalMoves(state, p.id, allowBreak).find(m => m.to === to);
      if (!mv) return { error: '行唔到去嗰格' };
      if (mv.breakEdge && !payload.useBreak) return { error: '要用破牆道具先去得嗰格' };
      breakEdge = mv.breakEdge;
    }
    // 起牆位置要喺落腳格四邊
    const sim = { ...state, hw: state.hw.slice(), vw: state.vw.slice() };
    if (breakEdge) setWall(sim, breakEdge, -1);
    const sides = buildableSides(sim, to);
    let wallEdge = null;
    if (sides.length) {
      if (!SIDES.includes(payload.wall) || !sides.includes(payload.wall)) return { error: '要喺棋子四邊揀一幅冇牆嘅邊起牆' };
      wallEdge = sideEdge(to, payload.wall);
    }
    // 執行
    if (breakEdge) { setWall(state, breakEdge, -1); state.breaks[seat] = false; }
    const from = p.cell;
    p.cell = to;
    if (wallEdge) setWall(state, wallEdge, seat);
    state.moveCount++;
    state.lastMove = { seat, piece: p.id, from, to, wall: wallEdge, broke: breakEdge };
    if (state.moveCount > 400) { finish(state, '回合太多，強制計分'); return {}; }
    advance(state, seat);
    return {};
  }

  // 超時：擺棋階段隨機擺；行棋階段唔行，系統喺自己隨機一粒棋旁邊隨機起一幅牆
  function applyTimeout(state) {
    const seat = state.phase === 'place' ? state.order[state.placeIdx] : state.turn;
    const rnd = a => a[Math.floor(Math.random() * a.length)];
    if (state.phase === 'place') {
      const per = piecesPerPlayer(state.n);
      const kinds = ['square', 'round'].filter(k => state.pieces.filter(p => p.owner === seat && p.kind === k).length < per[k]);
      const empty = [];
      for (let i = 0; i < N; i++) if (!occupied(state, i)) empty.push(i);
      return applyPlace(state, seat, { cell: rnd(empty), kind: rnd(kinds) });
    }
    if (state.phase !== 'play') return {};
    const options = [];
    for (const p of state.pieces.filter(q => q.owner === seat)) {
      for (const side of buildableSides(state, p.cell)) options.push({ p, side });
    }
    if (options.length) {
      const o = rnd(options);
      const e = sideEdge(o.p.cell, o.side);
      setWall(state, e, seat);
      state.lastMove = { seat, piece: o.p.id, from: o.p.cell, to: o.p.cell, wall: e, broke: null, timeout: true };
    }
    state.moveCount++;
    advance(state, seat);
    return {};
  }

  return {
    applyTimeout,
    S, N, SIDES, DIRS, neighbour, edge, sideEdge, wallVal, sameEdge,
    piecesPerPlayer, placeOrder, newState, legalMoves, buildableSides,
    regions, score, sealed, canMoveAny, hasAnyAction, ranking,
    applyPlace, applyMove,
  };
});
