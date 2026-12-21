// 牆壁圍棋 II — 伺服器端遊戲模組（2–4 人，冇時限）
const Core = require('../shared/wallgo-core');

// options.timeLimit：每步秒數（0 = 無限）
function create(firstSeat, n, options) {
  const st = Core.newState(n || 2, firstSeat % (n || 2));
  st.turnMs = options && options.timeLimit > 0 ? options.timeLimit * 1000 : 0;
  resetClock(st, Date.now());
  return st;
}

function resetClock(st, now) {
  st.deadline = st.turnMs && st.phase !== 'over' ? now + st.turnMs : null;
}

function handle(state, seat, type, payload, now) {
  let r;
  if (type === 'place') r = Core.applyPlace(state, seat, payload);
  else if (type === 'move') r = Core.applyMove(state, seat, payload);
  else return { error: '未知動作' };
  if (!r.error) resetClock(state, now || Date.now());
  return r;
}

function onTimeout(state, now) {
  Core.applyTimeout(state);
  resetClock(state, now || Date.now());
}

function view(state) {
  const sc = Core.score(state);
  return {
    phase: state.phase,
    n: state.n,
    size: state.size,
    pieces: state.pieces,
    hw: state.hw,
    vw: state.vw,
    order: state.order,
    placeIdx: state.placeIdx,
    turn: state.phase === 'place' ? state.order[state.placeIdx] : state.turn,
    breaks: state.breaks,
    lastMove: state.lastMove,
    moveCount: state.moveCount,
    territory: sc.territory,
    totals: sc.total,
    winner: state.winner,
    endReason: state.endReason,
    result: state.result,
    deadline: state.deadline,
    timeLimit: state.turnMs ? state.turnMs / 1000 : 0,
  };
}

module.exports = {
  name: '牆壁圍棋 II',
  minPlayers: 2, maxPlayers: 4,
  create, handle, view,
  onTimeout,
  isOver: s => s.phase === 'over',
  winner: s => s.winner,
};
