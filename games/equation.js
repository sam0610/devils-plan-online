// 算式紅綠燈 — 伺服器端遊戲邏輯（伺服器保管雙方嘅秘密算式）
const Core = require('../shared/equation-core');

const TURN_MS = 120 * 1000;

function create(firstSeat) {
  return {
    phase: 'setup',            // setup → play → over
    secrets: [null, null],
    guesses: [[], []],         // guesses[p] = 玩家 p 估對手嘅紀錄 { eq, fb, timeout }
    solvedAt: [null, null],
    turn: firstSeat,
    deadline: null,
    winner: undefined,         // 0 / 1 / null（打和）
    endReason: null,
  };
}

function best(list) {
  let g = 0, y = 0;
  for (const r of list) {
    if (!r.fb) continue;
    const gg = r.fb.filter(x => x === 'green').length;
    const yy = r.fb.filter(x => x === 'yellow').length;
    if (gg > g || (gg === g && yy > y)) { g = gg; y = yy; }
  }
  return { g, y };
}

function finish(state, winner, reason) {
  state.phase = 'over';
  state.winner = winner;
  state.endReason = reason;
  state.deadline = null;
}

function afterGuess(state, seat, now) {
  const last = state.guesses[seat][state.guesses[seat].length - 1];
  if (last.fb && last.fb.every(x => x === 'green')) state.solvedAt[seat] = state.guesses[seat].length;

  const a = state.guesses[0].length, b = state.guesses[1].length;
  if (a === b) { // 一個回合完結，雙方次數相同先判勝負
    const s0 = state.solvedAt[0] !== null, s1 = state.solvedAt[1] !== null;
    if (s0 && s1) return finish(state, null, '雙方同一回合估中，打和');
    if (s0) return finish(state, 0, '用較少次數估中對手算式');
    if (s1) return finish(state, 1, '用較少次數估中對手算式');
    if (a >= Core.MAX_GUESSES) {
      const b0 = best(state.guesses[0]), b1 = best(state.guesses[1]);
      if (b0.g !== b1.g) return finish(state, b0.g > b1.g ? 0 : 1, '雙方都估唔中，比最多綠燈');
      if (b0.y !== b1.y) return finish(state, b0.y > b1.y ? 0 : 1, '綠燈一樣多，比最多黃燈');
      return finish(state, null, '綠燈黃燈都一樣，打和');
    }
  }
  state.turn = 1 - seat;
  state.deadline = now + TURN_MS;
}

function handle(state, seat, type, payload, now) {
  if (type === 'secret') {
    if (state.phase !== 'setup') return { error: '已經過咗設定階段' };
    if (state.secrets[seat]) return { error: '你已經設定咗算式' };
    const eq = String(payload && payload.equation || '');
    const v = Core.validate(eq);
    if (!v.ok) return { error: v.error };
    state.secrets[seat] = eq;
    if (state.secrets[0] && state.secrets[1]) {
      state.phase = 'play';
      state.deadline = now + TURN_MS;
    }
    return {};
  }
  if (type === 'guess') {
    if (state.phase !== 'play') return { error: '而家唔係估算式階段' };
    if (state.turn !== seat) return { error: '未輪到你' };
    const eq = String(payload && payload.equation || '');
    const v = Core.validateGuess(eq); // 估嘅唔使係成立嘅算式
    if (!v.ok) return { error: v.error };
    state.guesses[seat].push({ eq, fb: Core.score(state.secrets[1 - seat], eq) });
    afterGuess(state, seat, now);
    return {};
  }
  return { error: '未知動作' };
}

function onTimeout(state, now) {
  if (state.phase !== 'play') return;
  const seat = state.turn;
  state.guesses[seat].push({ eq: null, fb: null, timeout: true });
  afterGuess(state, seat, now);
}

function view(state, seat) {
  const opp = 1 - seat;
  return {
    phase: state.phase,
    length: Core.LENGTH,
    maxGuesses: Core.MAX_GUESSES,
    mySecret: state.secrets[seat],
    oppReady: !!state.secrets[opp],
    oppSecret: state.phase === 'over' ? state.secrets[opp] : null,
    myGuesses: state.guesses[seat],
    oppGuesses: state.guesses[opp],
    turn: state.turn,
    deadline: state.deadline,
    winner: state.winner,
    endReason: state.endReason,
  };
}

module.exports = {
  name: '算式紅綠燈',
  create, handle, onTimeout, view,
  isOver: s => s.phase === 'over',
  winner: s => s.winner,
};
