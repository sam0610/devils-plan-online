// 牆壁圍棋 II — 伺服器端遊戲模組（2–4 人，冇時限）
const Core = require('../shared/wallgo-core');

function create(firstSeat, n) {
  return Core.newState(n || 2, firstSeat % (n || 2));
}

function handle(state, seat, type, payload) {
  if (type === 'place') return Core.applyPlace(state, seat, payload);
  if (type === 'move') return Core.applyMove(state, seat, payload);
  return { error: '未知動作' };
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
    deadline: null,
  };
}

module.exports = {
  name: '牆壁圍棋 II',
  minPlayers: 2, maxPlayers: 4,
  create, handle, view,
  onTimeout() {},
  isOver: s => s.phase === 'over',
  winner: s => s.winner,
};
