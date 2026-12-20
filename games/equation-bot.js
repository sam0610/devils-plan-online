// 算式紅綠燈 — 電腦玩家
// 用預先計算好嘅所有合法算式（shared/equations.txt），按紅綠燈提示篩選候選。
const fs = require('fs');
const path = require('path');
const Core = require('../shared/equation-core');

let ALL = null;
let SECRETS = null;
function load() {
  if (ALL) return;
  ALL = fs.readFileSync(path.join(__dirname, '..', 'shared', 'equations.txt'), 'utf8').split('\n').filter(Boolean);
  // 出題用：避開「乘 0」呢類太悶嘅算式
  const boring = /(^|[+\-*/^])0[*/]|[*/]0($|[^0-9])|^0[+\-]|[+\-]0($|[^0-9])|\*1($|[^0-9])|(^|[+\-*/])1\*/;
  SECRETS = ALL.filter(e => !boring.test(e.split('=')[0]));
}

const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const sameFb = (a, b) => a.every((x, i) => x === b[i]);
const distinct = e => new Set(e).size;

function consistent(cands, guess, fb) {
  return cands.filter(c => sameFb(Core.score(c, guess), fb));
}

// 揀令剩低候選最少嘅估法（樣本 + 分組平方和）
function bestSplit(cands) {
  const pool = cands.length <= 150 ? cands : Array.from({ length: 150 }, () => pick(cands));
  let best = null, bestScore = Infinity;
  for (const g of pool) {
    const groups = new Map();
    for (const c of cands) {
      const k = Core.score(c, g).join('');
      groups.set(k, (groups.get(k) || 0) + 1);
    }
    let s = 0;
    for (const n of groups.values()) s += n * n;
    if (s < bestScore) { bestScore = s; best = g; }
  }
  return best;
}

function needsAction(state, seat) {
  if (state.phase === 'setup') return !state.secrets[seat];
  return state.phase === 'play' && state.turn === seat;
}

function act(state, seat, difficulty, mem) {
  load();
  if (state.phase === 'setup') return { type: 'secret', payload: { equation: pick(SECRETS) } };

  const history = state.guesses[seat].filter(g => g.fb);
  let cands;
  if (difficulty === 'easy') {
    // 簡單：只記得最近兩次提示
    cands = ALL;
    for (const g of history.slice(-2)) cands = consistent(cands, g.eq, g.fb);
  } else {
    if (!mem.cands) { mem.cands = ALL; mem.used = 0; }
    for (const g of history.slice(mem.used)) mem.cands = consistent(mem.cands, g.eq, g.fb);
    mem.used = history.length;
    cands = mem.cands;
  }
  if (!cands.length) cands = ALL;

  let guess;
  if (difficulty === 'easy') guess = pick(cands);
  else if (cands.length <= 1500) guess = bestSplit(cands);
  else {
    const top = Math.max(...cands.slice(0, 5000).map(distinct));
    guess = pick(cands.filter(e => distinct(e) >= top));
  }
  return { type: 'guess', payload: { equation: guess } };
}

module.exports = { needsAction, act };
