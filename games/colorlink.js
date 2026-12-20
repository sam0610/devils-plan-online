// 顏色連線 — 伺服器端遊戲邏輯（按節目規則）
//
// - 14 種顏色（A–N），每種 2 個標記，共 28 個。
// - 第 1 回合擲硬幣決定先攻；之後由上回合輸家揀先攻／後攻。
// - 先攻先放 1 個標記；之後雙方輪流，每次放 2 個唔同顏色嘅標記（限時 3 分鐘，超時輸該回合）。
// - 同色標記之間嘅路線唔可以重疊或交叉，連埋兩端最少 6 格；落單標記之後都要接得到。
// - 輪到你時可以「宣告無法連線」：最後放置嘅玩家有 5 分鐘補齊落單標記並畫線證明。
//   證明成功 → 證明者得 1 分；失敗／超時 → 宣告者得 1 分。
// - 最多 5 回合，先得 3 分贏。
//
// 節目冇講棋盤大小：呢度用 10×10，每回合隨機放 0–8 格點對稱障礙。

const SIZE = 10;
const TOTAL = SIZE * SIZE;
const NUM_COLORS = 14;
const LETTERS = 'ABCDEFGHIJKLMN';
const MIN_PATH = 6;
const TARGET = 3;
const MAX_ROUNDS = 5;
const PLACE_MS = 3 * 60 * 1000;
const PROVE_MS = 5 * 60 * 1000;
const CHOOSE_MS = 60 * 1000;

const rand = n => Math.floor(Math.random() * n);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
function adjacent(a, b) {
  const ra = Math.floor(a / SIZE), ca = a % SIZE, rb = Math.floor(b / SIZE), cb = b % SIZE;
  return Math.abs(ra - rb) + Math.abs(ca - cb) === 1;
}

function makeBlocked() {
  const blocked = new Array(TOTAL).fill(false);
  const pairs = rand(5);
  for (let k = 0; k < pairs; k++) {
    const i = rand(TOTAL);
    blocked[i] = true;
    blocked[TOTAL - 1 - i] = true;
  }
  return blocked;
}

function colorCounts(markers) {
  const n = new Array(NUM_COLORS).fill(0);
  for (const m of markers) if (m >= 0) n[m]++;
  return n;
}

function placeNeed(state) {
  const available = colorCounts(state.markers).filter(c => c < 2).length;
  const free = state.markers.filter((m, i) => m < 0 && !state.blocked[i]).length;
  return Math.min(state.moveCount === 0 ? 1 : 2, available, free);
}

function startRound(state, first, now) {
  state.roundNo++;
  state.phase = 'place';
  state.blocked = makeBlocked();
  state.markers = new Array(TOTAL).fill(-1);
  state.turn = first;
  state.first = first;
  state.moveCount = 0;
  state.lastPlacer = null;
  state.lastPlaced = [];
  state.prover = null;
  state.declarer = null;
  state.chooser = null;
  state.deadline = now + PLACE_MS;
}

function create() {
  const state = {
    phase: 'place', points: [0, 0], roundNo: 0, history: [], lastRound: null,
    winner: undefined, endReason: null,
  };
  const first = rand(2); // 第 1 回合擲硬幣
  startRound(state, first, Date.now());
  state.coinToss = first;
  return state;
}

function endRound(state, winner, reason, now, proof) {
  state.points[winner]++;
  state.history.push({ round: state.roundNo, winner, reason });
  state.lastRound = {
    round: state.roundNo, winner, reason,
    blocked: state.blocked,
    markers: proof ? proof.markers : state.markers.slice(),
    paths: proof ? proof.paths : null,
  };
  state.prover = null;
  state.declarer = null;
  if (state.points[winner] >= TARGET || state.roundNo >= MAX_ROUNDS) {
    state.phase = 'over';
    state.deadline = null;
    const [a, b] = state.points;
    state.winner = a === b ? null : (a > b ? 0 : 1);
    state.endReason = `${a} : ${b}，先得 ${TARGET} 分`;
    return;
  }
  state.phase = 'choose';
  state.chooser = 1 - winner;
  state.deadline = now + CHOOSE_MS;
}

function validateProof(state, payload) {
  const markers = state.markers.slice();
  const counts = colorCounts(markers);
  const extra = Array.isArray(payload && payload.extra) ? payload.extra : [];
  const seenExtra = new Set();
  for (const e of extra) {
    const cell = e && e.cell, color = e && e.color;
    if (!isInt(cell, 0, TOTAL - 1) || !isInt(color, 0, NUM_COLORS - 1)) return { error: '補放嘅標記資料唔啱' };
    if (state.blocked[cell] || markers[cell] >= 0) return { error: '補放嘅標記要放喺空格' };
    if (counts[color] !== 1 || seenExtra.has(color)) return { error: `${LETTERS[color]} 唔係落單嘅標記` };
    seenExtra.add(color);
    markers[cell] = color;
    counts[color]++;
  }
  const missing = counts.map((c, k) => (c === 1 ? LETTERS[k] : null)).filter(Boolean);
  if (missing.length) return { error: `仲有落單標記未補：${missing.join('、')}` };

  const paths = (payload && payload.paths) || {};
  const used = new Array(TOTAL).fill(false);
  const cleanPaths = {};
  for (let c = 0; c < NUM_COLORS; c++) {
    if (counts[c] === 0) continue;
    const L = LETTERS[c];
    const ends = [];
    markers.forEach((m, i) => { if (m === c) ends.push(i); });
    const p = paths[c];
    if (!Array.isArray(p) || p.length < 2) return { error: `${L} 未畫線` };
    if (p.length < MIN_PATH) return { error: `${L} 條線連埋兩端要最少 ${MIN_PATH} 格（而家 ${p.length} 格）` };
    const a = p[0], b = p[p.length - 1];
    if (!((a === ends[0] && b === ends[1]) || (a === ends[1] && b === ends[0]))) return { error: `${L} 條線要由一個 ${L} 連去另一個 ${L}` };
    for (let k = 0; k < p.length; k++) {
      const cell = p[k];
      if (!isInt(cell, 0, TOTAL - 1)) return { error: `${L} 條線資料唔啱` };
      if (k > 0 && !adjacent(p[k - 1], cell)) return { error: `${L} 條線要一格接一格（唔可以打斜或者跳格）` };
      if (state.blocked[cell]) return { error: `${L} 條線穿過咗障礙格` };
      if (k > 0 && k < p.length - 1 && markers[cell] >= 0) return { error: `${L} 條線穿過咗其他標記` };
      if (used[cell]) return { error: `${L} 條線同其他線重疊或交叉` };
      used[cell] = true;
    }
    cleanPaths[c] = p.slice();
  }
  return { markers, paths: cleanPaths };
}

function handle(state, seat, type, payload, now) {
  switch (type) {
    case 'place': {
      if (state.phase !== 'place') return { error: '而家唔係放置階段' };
      if (state.turn !== seat) return { error: '未輪到你' };
      const need = placeNeed(state);
      if (need === 0) return { error: '所有標記已經放完，請宣告無法連線或者認輸' };
      const cells = Array.isArray(payload && payload.cells) ? payload.cells : [];
      if (cells.length !== need) return { error: need === 1 ? '今次要放 1 個標記' : `今次要放 ${need} 個唔同顏色嘅標記` };
      const counts = colorCounts(state.markers);
      const seenCell = new Set(), seenColor = new Set();
      for (const x of cells) {
        const cell = x && x.cell, color = x && x.color;
        if (!isInt(cell, 0, TOTAL - 1) || !isInt(color, 0, NUM_COLORS - 1)) return { error: '標記資料唔啱' };
        if (state.blocked[cell] || state.markers[cell] >= 0 || seenCell.has(cell)) return { error: '標記要放喺空格' };
        if (seenColor.has(color)) return { error: '同一次放嘅標記要唔同顏色' };
        if (counts[color] >= 2) return { error: `${LETTERS[color]} 已經放滿 2 個` };
        seenCell.add(cell); seenColor.add(color);
      }
      for (const x of cells) state.markers[x.cell] = x.color;
      state.moveCount++;
      state.lastPlacer = seat;
      state.lastPlaced = cells.map(x => x.cell);
      state.turn = 1 - seat;
      state.deadline = now + PLACE_MS;
      return {};
    }
    case 'challenge': {
      if (state.phase !== 'place' || state.turn !== seat) return { error: '而家唔可以宣告' };
      if (state.lastPlacer !== 1 - seat) return { error: '對手未放過標記' };
      state.phase = 'prove';
      state.prover = 1 - seat;
      state.declarer = seat;
      state.deadline = now + PROVE_MS;
      return {};
    }
    case 'concede': {
      if (state.phase !== 'place' || state.turn !== seat) return { error: '而家唔可以認輸' };
      endRound(state, 1 - seat, '對手認輸本回合', now);
      return {};
    }
    case 'proof': {
      if (state.phase !== 'prove' || state.prover !== seat) return { error: '而家唔係你證明' };
      const result = validateProof(state, payload);
      if (result.error) return { error: result.error };
      endRound(state, seat, '證明成功：所有標記都可以連線', now, result);
      return {};
    }
    case 'giveup': {
      if (state.phase !== 'prove' || state.prover !== seat) return { error: '而家唔係你證明' };
      endRound(state, state.declarer, '證明者放棄，宣告成立', now);
      return {};
    }
    case 'choose': {
      if (state.phase !== 'choose' || state.chooser !== seat) return { error: '而家唔係你揀' };
      const first = payload && payload.first === 'opp' ? 1 - seat : seat;
      startRound(state, first, now);
      return {};
    }
    default:
      return { error: '未知動作' };
  }
}

function onTimeout(state, now) {
  if (state.phase === 'place') endRound(state, 1 - state.turn, '時限內未能完成放置', now);
  else if (state.phase === 'prove') endRound(state, state.declarer, '證明超時，宣告成立', now);
  else if (state.phase === 'choose') startRound(state, state.chooser, now);
}

function view(state) {
  return {
    phase: state.phase,
    size: SIZE, numColors: NUM_COLORS, letters: LETTERS, minPath: MIN_PATH, target: TARGET, maxRounds: MAX_ROUNDS,
    roundNo: state.roundNo,
    points: state.points,
    blocked: state.blocked,
    markers: state.markers,
    counts: colorCounts(state.markers),
    turn: state.turn,
    first: state.first,
    coinToss: state.roundNo === 1 ? state.coinToss : null,
    moveCount: state.moveCount,
    need: state.phase === 'place' ? placeNeed(state) : 0,
    lastPlacer: state.lastPlacer,
    lastPlaced: state.lastPlaced,
    prover: state.prover,
    declarer: state.declarer,
    chooser: state.chooser,
    lastRound: state.lastRound,
    history: state.history,
    deadline: state.deadline,
    winner: state.winner,
    endReason: state.endReason,
  };
}

module.exports = {
  name: '顏色連線',
  create, handle, onTimeout, view,
  isOver: s => s.phase === 'over',
  winner: s => s.winner,
  _internal: { validateProof, SIZE, NUM_COLORS },
};
