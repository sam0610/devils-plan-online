// 模擬兩個玩家跑完兩隻遊戲：npm test（會自己開伺服器）
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert');
const { io } = require('socket.io-client');
const Core = require('../shared/equation-core');

const PORT = 3999;
const URL = `http://localhost:${PORT}`;

function client() {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  s.last = null;
  s.on('room:state', st => { s.last = st; });
  return s;
}
const emit = (s, ev, data) => new Promise(r => s.emit(ev, data, r));
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return; await wait(20); }
  throw new Error('timeout waiting for condition');
}

function coreTests() {
  for (const eq of ['12+35=47', '2^3*5=40', '10/4*2=5', '9+2*3=15', '3*2^2=12', '19^0+3=4', '4^2^1=16']) {
    assert.ok(Core.validate(eq).ok, `${eq} 應該成立：${Core.validate(eq).error}`);
  }
  const reject = {
    '12+35=48': '唔成立', '12+35-47': '冇等號', '07+40=47': '0 開頭', '12+5=017': '右邊 0 開頭',
    '1/0+1=12': '除以零', '12=12+00': '右邊有運算', '-1+48=47': '一元負號', '0^0+5=61': '0^0',
    '1+2=3': '唔夠 8 格', '4^2^1=64': '次方係右結合，4^(2^1)=16',
  };
  for (const eq of Object.keys(reject)) assert.ok(!Core.validate(eq).ok, `${eq} 應該被拒（${reject[eq]}）`);
  assert.deepStrictEqual(Core.score('12+35=47', '12+35=47'), Array(8).fill('green'));
  assert.deepStrictEqual(Core.score('12+35=47', '13+34=47'), ['green', 'red', 'green', 'green', 'red', 'green', 'green', 'green']);
  // 重複字元：秘密只有一個 4，所以只得一格亮黃燈
  assert.deepStrictEqual(Core.score('12+35=47', '44+40=84'), ['yellow', 'red', 'green', 'red', 'red', 'green', 'red', 'red']);
  console.log('✓ 算式核心測試通過');
}

async function equationGame() {
  const a = client(), b = client();
  const created = await emit(a, 'room:create', { game: 'equation', name: 'Sam', playerId: 'player-aaaa-1111' });
  assert.ok(created.ok);
  const joined = await emit(b, 'room:join', { code: created.code, name: 'Bob', playerId: 'player-bbbb-2222' });
  assert.ok(joined.ok);
  await until(() => a.last && a.last.state && b.last && b.last.state);
  assert.strictEqual(a.last.state.phase, 'setup');

  const bad = await emit(a, 'game:action', { type: 'secret', payload: { equation: '12+35=48' } });
  assert.ok(bad.error, '唔成立嘅算式應該被拒');
  assert.ok((await emit(a, 'game:action', { type: 'secret', payload: { equation: '12+35=47' } })).ok);
  assert.ok((await emit(b, 'game:action', { type: 'secret', payload: { equation: '2^3*5=40' } })).ok);
  await until(() => a.last.state.phase === 'play' && b.last.state.phase === 'play');
  // 對手秘密唔應該喺遊戲中洩漏
  assert.strictEqual(a.last.state.oppSecret, null);
  assert.ok(!JSON.stringify(a.last).includes('2^3*5=40'), '秘密算式唔應該送去對手');

  const first = a.last.state.turn; // round 1 → seat 0 先
  assert.strictEqual(first, 0);
  const wrongTurn = await emit(b, 'game:action', { type: 'guess', payload: { equation: '12+35=47' } });
  assert.ok(wrongTurn.error);

  // 估嘅唔使成立：唔夠 8 格／怪符號會被拒，亂砌 8 格就得
  assert.ok((await emit(a, 'game:action', { type: 'guess', payload: { equation: '1234' } })).error);
  assert.ok((await emit(a, 'game:action', { type: 'guess', payload: { equation: '1234567x' } })).error);
  // Sam 用唔成立嘅「算式」估一次、Bob 估錯一次、Sam 估中、Bob 估錯 → Sam 贏
  assert.ok((await emit(a, 'game:action', { type: 'guess', payload: { equation: '++==1234' } })).ok);
  await until(() => b.last.state.turn === 1);
  assert.ok((await emit(b, 'game:action', { type: 'guess', payload: { equation: '11+36=47' } })).ok);
  await until(() => a.last.state.turn === 0);
  assert.ok((await emit(a, 'game:action', { type: 'guess', payload: { equation: '2^3*5=40' } })).ok);
  await until(() => b.last.state.turn === 1);
  assert.strictEqual(a.last.state.phase, 'play', '要等對手同一回合估完先判');
  assert.ok((await emit(b, 'game:action', { type: 'guess', payload: { equation: '13+34=47' } })).ok);
  await until(() => a.last.state.phase === 'over');
  assert.strictEqual(a.last.state.winner, 0);
  assert.strictEqual(a.last.state.oppSecret, '2^3*5=40');
  assert.deepStrictEqual(a.last.score, [1, 0]);

  // 再嚟一局：Bob 先手
  await emit(a, 'room:rematch', {});
  await emit(b, 'room:rematch', {});
  await until(() => a.last.round === 2 && a.last.state.phase === 'setup');
  await emit(a, 'game:action', { type: 'secret', payload: { equation: '12+35=47' } });
  await emit(b, 'game:action', { type: 'secret', payload: { equation: '12+35=47' } });
  await until(() => a.last.state.phase === 'play');
  assert.strictEqual(a.last.state.turn, 1);
  // 同一回合雙方都估中 → 打和
  await emit(b, 'game:action', { type: 'guess', payload: { equation: '12+35=47' } });
  await until(() => a.last.state.turn === 0);
  await emit(a, 'game:action', { type: 'guess', payload: { equation: '12+35=47' } });
  await until(() => a.last.state.phase === 'over');
  assert.strictEqual(a.last.state.winner, null);

  // 重新連線：用同一個 playerId 返入房
  b.disconnect();
  await until(() => a.last.players[1].connected === false);
  const b2 = client();
  const rejoin = await emit(b2, 'room:join', { code: created.code, name: 'Bob', playerId: 'player-bbbb-2222' });
  assert.ok(rejoin.ok);
  await until(() => b2.last && b2.last.you === 1 && a.last.players[1].connected);
  // 第三個人入唔到
  const c = client();
  const full = await emit(c, 'room:join', { code: created.code, name: 'Eve', playerId: 'player-cccc-3333' });
  assert.ok(full.error);
  [a, b2, c].forEach(s => s.disconnect());
  console.log('✓ 算式紅綠燈對局測試通過');
}

function bfsPath(st, from, to, used) {
  const N = st.size, prev = new Map([[from, -1]]), q = [from];
  while (q.length) {
    const c = q.shift();
    if (c === to) break;
    const r = Math.floor(c / N), k = c % N;
    for (const n of [r > 0 && c - N, r < N - 1 && c + N, k > 0 && c - 1, k < N - 1 && c + 1]) {
      if (n === false || prev.has(n) || st.blocked[n] || used.has(n)) continue;
      if (n !== to && st.markers[n] >= 0) continue;
      prev.set(n, c); q.push(n);
    }
  }
  if (!prev.has(to)) return null;
  const path = []; for (let c = to; c !== -1; c = prev.get(c)) path.unshift(c);
  return path;
}
function freeCellInRow(st, row, fromRight) {
  for (let t = 0; t < st.size; t++) {
    const c = row * st.size + (fromRight ? st.size - 1 - t : t);
    if (!st.blocked[c] && st.markers[c] < 0) return c;
  }
  return null;
}

async function colorLinkGame() {
  const a = client(), b = client();
  const { code } = await emit(a, 'room:create', { game: 'colorlink', name: 'Sam', playerId: 'player-aaaa-1111' });
  await emit(b, 'room:join', { code, name: 'Bob', playerId: 'player-bbbb-2222' });
  await until(() => a.last && a.last.state && b.last && b.last.state);
  const socks = [a, b];
  let st = a.last.state;
  assert.strictEqual(st.phase, 'place');
  assert.strictEqual(st.need, 1);
  const P = st.turn, Q = 1 - P;

  // 先攻放 1 個；放 2 個應該被拒
  const c0 = freeCellInRow(st, 1), c0b = freeCellInRow(st, 2);
  assert.ok((await emit(socks[P], 'game:action', { type: 'place', payload: { cells: [{ cell: c0, color: 0 }, { cell: c0b, color: 1 }] } })).error);
  assert.ok((await emit(socks[P], 'game:action', { type: 'place', payload: { cells: [{ cell: c0, color: 0 }] } })).ok);
  await until(() => a.last.state.turn === Q);
  st = a.last.state;
  assert.strictEqual(st.need, 2);
  const c1 = freeCellInRow(st, 4), c2 = freeCellInRow(st, 7);
  assert.ok((await emit(socks[Q], 'game:action', { type: 'place', payload: { cells: [{ cell: c1, color: 1 }, { cell: c2, color: 1 }] } })).error, '同色應該被拒');
  assert.ok((await emit(socks[Q], 'game:action', { type: 'place', payload: { cells: [{ cell: c1, color: 1 }, { cell: c2, color: 2 }] } })).ok);
  await until(() => a.last.state.turn === P);

  // P 宣告無法連線 → Q 證明
  assert.ok((await emit(socks[P], 'game:action', { type: 'challenge' })).ok);
  await until(() => a.last.state.phase === 'prove');
  st = a.last.state;
  assert.strictEqual(st.prover, Q);
  // 未補落單標記 → 被拒但唔扣分
  assert.ok((await emit(socks[Q], 'game:action', { type: 'proof', payload: { extra: [], paths: {} } })).error);
  // 太短嘅線 → 被拒
  const nb = c0 + 1;
  const shortTry = await emit(socks[Q], 'game:action', { type: 'proof', payload: { extra: [{ cell: nb, color: 0 }], paths: { 0: [c0, nb] } } });
  assert.ok(shortTry.error, '未補齊／太短應該被拒');
  // 正確證明：每色喺同一行最右邊補放，用 BFS 畫線
  const used = new Set();
  const extra = [], paths = {};
  const work = { ...st, markers: st.markers.slice() };
  for (const [color, cell, row] of [[0, c0, 1], [1, c1, 4], [2, c2, 7]]) {
    const end = freeCellInRow(work, row, true);
    work.markers[end] = color;
    extra.push({ cell: end, color });
  }
  for (const [color, cell] of [[0, c0], [1, c1], [2, c2]]) {
    const end = extra.find(x => x.color === color).cell;
    const path = bfsPath(work, cell, end, used);
    assert.ok(path && path.length >= 6, 'test board should allow a path');
    path.forEach(x => used.add(x));
    paths[color] = path;
  }
  const good = await emit(socks[Q], 'game:action', { type: 'proof', payload: { extra, paths } });
  assert.ok(good.ok, good.error);
  await until(() => a.last.state.phase === 'choose');
  st = a.last.state;
  assert.strictEqual(st.points[Q], 1);
  assert.strictEqual(st.chooser, P, '輸家揀先後攻');
  assert.ok(st.lastRound.paths && st.lastRound.paths[0]);

  // P 揀自己先攻；之後用「宣告 + 放棄證明」快速打完
  assert.ok((await emit(socks[P], 'game:action', { type: 'choose', payload: { first: 'me' } })).ok);
  await until(() => a.last.state.phase === 'place' && a.last.state.roundNo === 2);
  assert.strictEqual(a.last.state.turn, P);
  let guard = 0;
  while (a.last.state.phase !== 'over' && guard++ < 10) {
    st = a.last.state;
    if (st.phase === 'choose') {
      await emit(socks[st.chooser], 'game:action', { type: 'choose', payload: { first: 'me' } });
      await until(() => a.last.state.phase === 'place');
      continue;
    }
    const placer = st.turn, other = 1 - placer;
    const cell = freeCellInRow(st, 0);
    await emit(socks[placer], 'game:action', { type: 'place', payload: { cells: [{ cell, color: 5 }] } });
    await until(() => a.last.state.turn === other);
    await emit(socks[other], 'game:action', { type: 'challenge' });
    await until(() => a.last.state.phase === 'prove');
    await emit(socks[placer], 'game:action', { type: 'giveup' });
    await until(() => a.last.state.phase !== 'prove');
  }
  st = a.last.state;
  assert.strictEqual(st.phase, 'over');
  assert.ok(Math.max(...st.points) === 3);
  assert.strictEqual(a.last.score[st.winner], 1);
  console.log(`✓ 顏色連線對局測試通過（${st.roundNo} 回合，比分 ${st.points[0]}:${st.points[1]}）`);
  a.disconnect(); b.disconnect();

  // 超時
  const CL = require('../games/colorlink');
  const s2 = CL.create();
  const t = s2.turn;
  CL.onTimeout(s2, Date.now());
  assert.strictEqual(s2.points[1 - t], 1, '放置超時應該輸該回合');
  assert.strictEqual(s2.phase, 'choose');
  CL.onTimeout(s2, Date.now());
  assert.strictEqual(s2.phase, 'place');
  assert.strictEqual(s2.turn, t, '揀先後攻超時：輸家自己先攻');
  console.log('✓ 顏色連線超時測試通過');

  // 證明檢查：太短、重疊
  const { validateProof } = CL._internal;
  const base = { blocked: new Array(100).fill(false), markers: new Array(100).fill(-1) };
  base.markers[0] = 0; base.markers[5] = 0; base.markers[10] = 1; base.markers[12] = 1;
  assert.ok(validateProof(base, { paths: { 0: [0, 1, 2, 3, 4, 5], 1: [10, 11, 12] } }).error.includes('最少'));
  assert.ok(validateProof(base, { paths: { 0: [0, 1, 2, 3, 4, 5], 1: [10, 20, 21, 22, 12] } }).error, '太短');
  assert.ok(validateProof(base, { paths: { 0: [0, 1, 2, 3, 4, 5], 1: [10, 20, 30, 31, 32, 22, 12] } }).ok === undefined);
  assert.ok(!validateProof(base, { paths: { 0: [0, 1, 2, 3, 4, 5], 1: [10, 20, 30, 31, 32, 22, 12] } }).error);
  assert.ok(validateProof(base, { paths: { 0: [0, 1, 11, 12, 13, 3, 4, 5], 1: [10, 20, 30, 31, 32, 22, 12] } }).error, '穿過標記');
  assert.ok(validateProof(base, { paths: { 0: [0, 1, 2, 3, 4, 5], 1: [10, 11, 1, 2, 12].length ? [10, 20, 21, 11, 1, 2, 12] : [] } }).error, '重疊');
  console.log('✓ 顏色連線證明檢查測試通過');
}

async function botGames() {
  // 算式紅綠燈 vs 電腦（困難）
  const a = client();
  const r = await emit(a, 'room:create', { game: 'equation', name: 'Sam', playerId: 'player-aaaa-1111', opponent: 'hard' });
  assert.ok(r.ok);
  await until(() => a.last && a.last.state && a.last.vsBot && a.last.players[1].bot);
  assert.ok((await emit(a, 'game:action', { type: 'secret', payload: { equation: '12+35=47' } })).ok);
  await until(() => a.last.state.phase === 'play', 8000);
  let guard = 0;
  while (a.last.state.phase === 'play' && guard++ < 20) {
    if (a.last.state.turn === 0) {
      await emit(a, 'game:action', { type: 'guess', payload: { equation: '2^3*5=40' } });
    }
    await until(() => a.last.state.phase !== 'play' || a.last.state.turn === 0, 10000);
  }
  const st = a.last.state;
  assert.strictEqual(st.phase, 'over');
  assert.ok(st.oppGuesses.length >= 1, '電腦應該有估過');
  assert.strictEqual(a.last.rematch[1], true, '電腦自動同意再嚟');
  console.log(`✓ 算式紅綠燈 vs 電腦（電腦用 ${st.oppGuesses.length} 次，${st.winner === 1 ? '電腦贏' : st.winner === 0 ? '你贏' : '打和'}）`);
  a.disconnect();

  // 顏色連線 vs 電腦（困難）：放一步，等電腦放，再宣告 → 電腦應該證明到
  const b = client();
  await emit(b, 'room:create', { game: 'colorlink', name: 'Sam', playerId: 'player-aaaa-1111', opponent: 'hard' });
  await until(() => b.last && b.last.state && b.last.state.phase === 'place');
  if (b.last.state.turn === 1) await until(() => b.last.state.turn === 0, 15000); // 電腦先攻
  let s2 = b.last.state;
  const movesBefore = s2.moveCount;
  const cell = freeCellInRow(s2, 5);
  const color = s2.counts.findIndex(n => n === 0);
  assert.ok((await emit(b, 'game:action', { type: 'place', payload: { cells: s2.need === 1 ? [{ cell, color }] : [{ cell, color }, { cell: freeCellInRow(s2, 8), color: color + 1 }] } })).ok);
  await until(() => b.last.state.phase !== 'place' || b.last.state.moveCount >= movesBefore + 2, 20000);
  if (b.last.state.phase === 'place') {
    const ch = await emit(b, 'game:action', { type: 'challenge' });
    assert.ok(ch.ok, JSON.stringify(ch));
    await until(() => b.last.state.phase === 'choose' || b.last.state.phase === 'over', 20000);
    s2 = b.last.state;
    assert.strictEqual(s2.points[1], 1, `電腦應該證明成功：${s2.lastRound && s2.lastRound.reason}`);
    console.log('✓ 顏色連線 vs 電腦（電腦證明成功）');
  } else {
    console.log(`✓ 顏色連線 vs 電腦（電腦選擇咗：${b.last.state.phase}）`);
  }
  b.disconnect();
}

function wallgoCoreTests() {
  const W = require('../shared/wallgo-core');
  // 擺棋次序
  assert.deepStrictEqual(W.placeOrder(2, 0), [0, 1, 1, 0, 0, 1, 1, 0]);
  assert.deepStrictEqual(W.placeOrder(3, 0), [0, 1, 2, 2, 1, 0]);
  const st = W.newState(3, 0);
  // 擺棋：0 號方棋喺 (3,3)=24、圓棋喺 0；其他人擺遠啲
  const place = (seat, cell, kind) => assert.ok(!W.applyPlace(st, seat, { cell, kind }).error, `place ${seat} ${cell}`);
  place(0, 24, 'square'); place(1, 6, 'square'); place(2, 42, 'square');
  assert.ok(W.applyPlace(st, 1, { cell: 5, kind: 'square' }).error, '方棋已經擺晒');
  place(2, 48, 'round'); place(1, 13, 'round'); place(0, 0, 'round');
  assert.strictEqual(st.phase, 'play');
  // 方棋直行 1–2 格；圓棋行隔籬或斜角，唔可以直行兩格
  const sq = W.legalMoves(st, 0, false).map(m => m.to).sort((a, b) => a - b);
  assert.deepStrictEqual(sq, [10, 17, 22, 23, 25, 26, 31, 38]);
  const rd = W.legalMoves(st, 5, false).map(m => m.to).sort((a, b) => a - b);
  assert.deepStrictEqual(rd, [1, 7, 8]);
  // 喺 24 右邊起牆，再試破牆
  st.vw[3 * 6 + 3] = 2;
  assert.ok(!W.legalMoves(st, 0, false).some(m => m.to === 25), '有牆唔行得');
  const brk = W.legalMoves(st, 0, true).find(m => m.to === 25);
  assert.ok(brk && brk.breakEdge, '可以破牆過去');
  assert.ok(W.applyMove(st, 0, { piece: 0, to: 25, wall: 'up' }).error, '未確認破牆應該被拒');
  assert.ok(!W.applyMove(st, 0, { piece: 0, to: 25, wall: 'up', useBreak: true }).error);
  assert.strictEqual(st.vw[3 * 6 + 3], -1, '破咗嘅牆冇咗');
  assert.strictEqual(st.breaks[0], false, '破牆道具用咗');
  assert.strictEqual(st.hw[2 * 7 + 4], 0, '喺 25 上面起咗牆');
  assert.strictEqual(st.turn, 1);
  // 兩人局冇破牆
  const s2 = W.newState(2, 0);
  assert.deepStrictEqual(s2.breaks, [false, false]);
  // 計分：圍一個 2×2 角落畀玩家 0
  const s3 = W.newState(2, 0);
  s3.pieces = [{ id: 0, owner: 0, kind: 'square', cell: 0 }, { id: 1, owner: 1, kind: 'square', cell: 48 }];
  s3.hw[1 * 7 + 0] = 0; s3.hw[1 * 7 + 1] = 0; s3.vw[0 * 6 + 1] = 0; s3.vw[1 * 6 + 1] = 0;
  const sc = W.score(s3);
  assert.strictEqual(sc.total[0], 4);
  assert.strictEqual(sc.total[1], 45);
  assert.strictEqual(sc.contested, false);
  console.log('✓ 牆壁圍棋核心測試通過');
}

async function wallgoGame() {
  // 兩人 vs 電腦（困難）：一直揀第一個合法行法，直到完局
  const W = require('../shared/wallgo-core');
  const a = client();
  await emit(a, 'room:create', { game: 'wallgo', name: 'Sam', playerId: 'player-aaaa-1111', opponent: 'hard', players: 2 });
  await until(() => a.last && a.last.state && a.last.size === 2);
  let guard = 0;
  while (a.last.state.phase !== 'over' && guard++ < 200) {
    await until(() => a.last.state.phase === 'over' || a.last.state.turn === 0, 15000);
    const st = a.last.state;
    if (st.phase === 'over') break;
    const before = JSON.stringify([st.placeIdx, st.moveCount]);
    if (st.phase === 'place') {
      const free = [...Array(49).keys()].filter(i => !st.pieces.some(p => p.cell === i));
      const kind = st.pieces.filter(p => p.owner === 0 && p.kind === 'square').length < 2 ? 'square' : 'round';
      assert.ok((await emit(a, 'game:action', { type: 'place', payload: { cell: free[0], kind } })).ok);
    } else {
      const canMove = W.canMoveAny(st, 0);
      let sent = false;
      for (const p of st.pieces.filter(q => q.owner === 0)) {
        const dests = canMove ? W.legalMoves(st, p.id, false).map(m => m.to) : [p.cell];
        for (const to of dests) {
          const sim = { ...st, pieces: st.pieces.map(q => ({ ...q, cell: q.id === p.id ? to : q.cell })) };
          const sides = W.buildableSides(sim, to);
          const r = await emit(a, 'game:action', { type: 'move', payload: { piece: p.id, to, wall: sides[0] || null } });
          assert.ok(r.ok, r.error);
          sent = true; break;
        }
        if (sent) break;
      }
      assert.ok(sent, '應該有行法');
    }
    await until(() => JSON.stringify([a.last.state.placeIdx, a.last.state.moveCount]) !== before || a.last.state.phase === 'over', 15000);
  }
  const st = a.last.state;
  assert.strictEqual(st.phase, 'over');
  console.log(`✓ 牆壁圍棋 vs 電腦（${st.result.total.join(' : ')}，${st.endReason}）`);
  a.disconnect();

  // 三人房：真人要等齊三個先開始
  const p1 = client(), p2 = client(), p3 = client();
  const r = await emit(p1, 'room:create', { game: 'wallgo', name: 'A', playerId: 'player-aaaa-1111', players: 3 });
  await emit(p2, 'room:join', { code: r.code, name: 'B', playerId: 'player-bbbb-2222' });
  await wait(200);
  assert.strictEqual(p1.last.state, null, '未夠人唔應該開始');
  await emit(p3, 'room:join', { code: r.code, name: 'C', playerId: 'player-cccc-3333' });
  await until(() => p1.last.state && p1.last.state.n === 3);
  assert.deepStrictEqual(p1.last.state.breaks, [true, true, true]);
  const p4 = client();
  assert.ok((await emit(p4, 'room:join', { code: r.code, name: 'D', playerId: 'player-dddd-4444' })).error, '滿人');
  [p1, p2, p3, p4].forEach(x => x.disconnect());
  console.log('✓ 牆壁圍棋三人房測試通過');
}

(async () => {
  coreTests();
  wallgoCoreTests();
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, BOT_DELAY: '30' }, stdio: 'inherit' });
  try {
    await wait(800);
    await equationGame();
    await colorLinkGame();
    await botGames();
    await wallgoGame();
    console.log('全部測試通過');
  } catch (e) {
    console.error('✗ 測試失敗：', e);
    process.exitCode = 1;
  } finally {
    srv.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 200);
  }
})();
