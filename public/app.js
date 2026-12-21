/* 魔鬼的計謀 — 線上對戰前端 */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const Core = window.EquationCore;

  // ---------- 本機資料 ----------
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };
  let playerId = store.get('dp_player');
  if (!playerId) {
    playerId = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
    store.set('dp_player', playerId);
  }
  $('#nameInput').value = store.get('dp_name') || '';

  // ---------- 狀態 ----------
  let room = null;          // 伺服器送嚟嘅最新房間狀態
  let clockOffset = 0;      // 伺服器時間 − 本機時間
  let draft = '';           // 算式輸入中
  let eqError = '';
  let busy = false;

  const socket = io(); // 先用 HTTP 長輪詢，再自動升級做 WebSocket（公司網絡擋 WebSocket 都用得）

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 2600);
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function myName() {
    const n = $('#nameInput').value.trim().slice(0, 16);
    if (n) store.set('dp_name', n);
    return n || '玩家';
  }
  function show(id) { ['#lobby', '#waiting', '#game'].forEach(v => { $(v).hidden = v !== id; }); }

  // ---------- 房間 ----------
  let opponent = store.get('dp_opponent') || 'human';
  function setOpponent(v) {
    opponent = v;
    store.set('dp_opponent', v);
    $$('.seg').forEach(b => {
      const on = b.dataset.opponent === v;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on);
    });
  }
  setOpponent(opponent);
  let wgTime = Number(store.get('dp_wgtime') || 0);
  function setWgTime(v) {
    wgTime = v;
    store.set('dp_wgtime', String(v));
    $$('[data-time]').forEach(b => {
      const on = Number(b.dataset.time) === v;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on);
    });
  }
  setWgTime(wgTime);
  $$('[data-time]').forEach(b => b.addEventListener('click', () => setWgTime(Number(b.dataset.time))));
  $$('.seg').forEach(b => b.addEventListener('click', () => setOpponent(b.dataset.opponent)));

  let inLobby = false;   // 喺房入面但暫時返咗大廳

  function confirmSwitch() {
    return !room || !room.state || room.state.phase === 'over' || confirm(`房間 ${room.code} 嘅對局仲未完，開新房會離開佢，確定？`);
  }

  function createRoom(game, players) {
    if (!confirmSwitch()) return;
    inLobby = false;
    socket.emit('room:create', { game, name: myName(), playerId, opponent, players, timeLimit: game === 'wallgo' ? wgTime : 0 }, res => {
      if (res.error) return toast(res.error);
      store.set('dp_room', res.code);
    });
  }
  function joinRoom(code, silent) {
    code = String(code || '').trim().toUpperCase();
    if (code.length !== 4) { if (!silent) toast('請輸入 4 位房間碼'); return; }
    if (!silent && room && room.code !== code && !confirmSwitch()) return;
    socket.emit('room:join', { code, name: myName(), playerId }, res => {
      if (res.error) {
        if (store.get('dp_room') === code) store.del('dp_room');
        if (!silent) toast(res.error);
        return;
      }
      inLobby = false;
      store.set('dp_room', res.code);
    });
  }
  function leaveRoom() {
    socket.emit('room:leave');
    store.del('dp_room');
    room = null;
    inLobby = false;
    $('#lobbyBtn').hidden = true;
    $('#backBanner').hidden = true;
    history.replaceState(null, '', location.pathname);
    $('#roomBadge').hidden = true;
    show('#lobby');
  }
  function action(type, payload) {
    if (busy) return;
    busy = true;
    socket.emit('game:action', { type, payload }, res => {
      busy = false;
      if (res.error) {
        if (room && room.game === 'equation') { eqError = res.error; render(); }
        else toast(res.error);
        return;
      }
      draft = ''; eqError = '';
    });
  }

  socket.on('connect', () => {
    const saved = store.get('dp_room');
    const fromUrl = new URLSearchParams(location.search).get('room');
    if (saved) joinRoom(saved, true);
    else if (fromUrl && store.get('dp_name')) joinRoom(fromUrl, false);
    else if (fromUrl) $('#codeInput').value = fromUrl.toUpperCase();
  });
  socket.on('disconnect', () => { if (room) toast('連線中斷，嘗試重新連接…'); });
  socket.on('room:kicked', msg => { toast(msg); room = null; inLobby = false; render(); });

  // 返大廳／返回房間
  $('#lobbyBtn').addEventListener('click', () => { inLobby = true; render(); });
  $('#backBtn').addEventListener('click', () => { inLobby = false; render(); window.scrollTo(0, 0); });
  $('#backLeaveBtn').addEventListener('click', () => {
    if (!room || !room.state || room.state.phase === 'over' || confirm('對局仲未完，確定離開房間？')) leaveRoom();
  });

  // 而家係咪等緊我出手
  function myMove() {
    const st = room && room.state;
    if (!st) return '等緊對手加入';
    const you = room.you;
    if (st.phase === 'over') return '今局完結';
    if (room.game === 'equation') {
      if (st.phase === 'setup') return st.mySecret ? '等對手設定算式' : '輪到你設定算式';
      return st.turn === you ? '輪到你估' : '對手估緊';
    }
    if (room.game === 'wallgo') {
      if (st.phase === 'place') return st.turn === you ? '輪到你擺棋' : '等其他人擺棋';
      return st.turn === you ? '輪到你行棋' : '其他人行緊';
    }
    if (st.phase === 'place') return st.turn === you ? '輪到你放標記' : '對手放緊標記';
    if (st.phase === 'prove') return st.prover === you ? '對手宣告無法連線，輪到你證明！' : '等對手證明';
    if (st.phase === 'choose') return st.chooser === you ? '輪到你揀先後攻' : '等對手揀先後攻';
    return '';
  }
  socket.on('room:state', st => {
    const prevRound = room && room.round;
    clockOffset = st.serverNow - Date.now();
    room = st;
    if (prevRound !== st.round) { draft = ''; eqError = ''; }
    render();
  });

  // ---------- 大廳事件 ----------
  $$('[data-game]').forEach(b => b.addEventListener('click', () => createRoom(b.dataset.game, Number(b.dataset.players) || 2)));
  $('#joinBtn').addEventListener('click', () => joinRoom($('#codeInput').value));
  $('#codeInput').addEventListener('keydown', e => { if (e.key === 'Enter') joinRoom(e.target.value); });
  $$('.leaveBtn').forEach(b => b.addEventListener('click', leaveRoom));
  $('#copyLinkBtn').addEventListener('click', async () => {
    const url = `${location.origin}${location.pathname}?room=${room.code}`;
    try { await navigator.clipboard.writeText(url); toast('已複製邀請連結'); }
    catch { prompt('複製呢條連結畀對手：', url); }
  });
  $('#rematchBtn').addEventListener('click', () => {
    socket.emit('room:rematch', {}, res => { if (res.error) toast(res.error); });
  });

  // ---------- 計時 ----------
  setInterval(() => {
    const el = $('#timer');
    if (!el || !room || !room.state || !room.state.deadline) return;
    const left = Math.max(0, Math.ceil((room.state.deadline - (Date.now() + clockOffset)) / 1000));
    el.textContent = `${left}s`;
    el.classList.toggle('low', left <= 10);
  }, 250);

  // ---------- 主渲染 ----------
  function render() {
    $('#lobbyBtn').hidden = !room || inLobby;
    if (!room || inLobby) {
      show('#lobby');
      $('#roomBadge').hidden = true;
      const banner = $('#backBanner');
      banner.hidden = !room;
      if (room) {
        const msg = myMove();
        banner.classList.toggle('mine', /輪到你/.test(msg));
        $('#backTitle').textContent = `房間 ${room.code} · ${room.gameName}`;
        $('#backSub').textContent = msg;
      }
      return;
    }
    $('#backBanner').hidden = true;
    $('#roomBadge').hidden = false;
    $('#roomBadge').innerHTML = `<span class="rb-game">${esc(room.gameName)} · </span>${esc(room.code)}`;
    if (!room.state) {
      show('#waiting');
      $('#waitCode').textContent = room.code;
      $('#waitGame').textContent = room.gameName + (room.size > 2 ? `（${room.size} 人）` : '') +
        (room.game === 'wallgo' ? (room.options && room.options.timeLimit ? ` · 每步 ${room.options.timeLimit} 秒` : ' · 無限時') : '');
      $('#waitCount').textContent = `等緊玩家加入…（${room.players.length}/${room.size}）`;
      return;
    }
    show('#game');
    renderScorebar();
    if (room.game === 'equation') renderEquation();
    else if (room.game === 'wallgo') renderWallGo();
    else renderColorLink();
    renderEnd();
  }

  function renderScorebar() {
    const you = room.you;
    const bar = $('.scorebar');
    const tagOf = (p, seat) => seat === you ? '你' : (p.bot ? '電腦' : (p.connected ? '對手' : '對手（離線）'));
    if (room.size > 2) {
      bar.classList.add('multi');
      bar.innerHTML = room.players.map((p, seat) => `
        <div class="player${p.connected ? '' : ' offline'}">
          <span class="dot" style="background:var(--wg${seat})"></span>
          <div><div class="name">${esc(p.name)}<span class="wins">${room.score[seat]}</span></div><div class="tag">${tagOf(p, seat)}</div></div>
        </div>`).join('');
      return;
    }
    bar.classList.remove('multi');
    const color = seat => room.game === 'colorlink' ? `var(--p${seat})` : room.game === 'wallgo' ? `var(--wg${seat})` : '';
    const mark = seat => color(seat)
      ? `<span class="dot" style="background:${color(seat)};${room.game === 'colorlink' && seat === 1 ? 'border-radius:2px' : ''}"></span>` : '';
    const block = seat => {
      const p = room.players[seat] || { name: '—', connected: false };
      const inner = `<div><div class="name">${esc(p.name)}</div><div class="tag">${tagOf(p, seat)}</div></div>`;
      return `<div class="player${seat === 1 ? ' right' : ''}${p.connected ? '' : ' offline'}">${seat === 1 ? inner + mark(seat) : mark(seat) + inner}</div>`;
    };
    bar.innerHTML = block(0) + `<div class="series">${room.score[0]} : ${room.score[1]}</div>` + block(1);
  }

  function setStatus(text, mine, withTimer) {
    const s = $('#status');
    s.className = 'status' + (mine ? ' mine' : '');
    s.innerHTML = `<span>${text}</span>` + (withTimer ? '<span id="timer" class="timer"></span>' : '');
  }

  function renderEnd() {
    const st = room.state;
    const over = st.phase === 'over';
    $('#endPanel').hidden = !over;
    if (!over) return;
    const you = room.you;
    $('#endTitle').textContent = st.winner === null ? '打和' : (st.winner === you ? '🏆 你贏咗！' :
      (room.size > 2 ? `${(room.players[st.winner] || {}).name} 贏咗` : '你輸咗'));
    $('#endReason').textContent = st.endReason || '';
    let extra = '';
    if (room.game === 'equation') {
      extra = `<p>對手嘅算式：<span class="secret-line">${esc(Core.display(st.oppSecret || ''))}</span></p>`;
    }
    if (room.game === 'colorlink') {
      extra = '<ul class="cl-history">' + st.history.map(h =>
        `<li>第 ${h.round} 回合：${esc((room.players[h.winner] || {}).name || '')} 得分 · ${esc(h.reason)}</li>`).join('') + '</ul>';
    }
    if (room.game === 'wallgo' && st.result) {
      extra = '<ol class="wg-rank">' + st.result.ranking.map((seat, k) =>
        `<li><b>${k + 1}.</b><span class="sw" style="background:var(--wg${seat})"></span>${esc(room.players[seat].name)}` +
        `<span class="muted">${st.result.total[seat]} 格（最大一塊 ${st.result.biggest[seat]}）</span></li>`).join('') + '</ol>';
    }
    $('#endExtra').innerHTML = extra;
    const voted = room.rematch[you];
    const oppVoted = room.rematch.some((v, i) => i !== you && v && !(room.players[i] || {}).bot);
    $('#rematchBtn').disabled = voted;
    $('#rematchBtn').textContent = voted ? '等對手確認…' : (oppVoted && !room.vsBot ? '對手想再嚟，接受' : '再嚟一局');
    setStatus('今局完結', false, false);
  }

  // ---------- 算式紅綠燈 ----------
  function tileRow(eq, fb, opts = {}) {
    let html = '<div class="tiles">';
    if (opts.timeout) {
      html += `<div class="tile timeout" style="grid-column:span 8;aspect-ratio:auto;padding:6px">超時</div>`;
    } else {
      for (let i = 0; i < 8; i++) {
        const c = eq[i];
        const cls = fb ? fb[i] : (c ? '' : 'empty') + (opts.cursor && i === eq.length ? ' cursor' : '');
        html += `<div class="tile ${cls}">${c ? esc(Core.DISPLAY[c] || c) : '·'}</div>`;
      }
    }
    return html + '</div>';
  }

  function keyStates(guesses) {
    const rank = { red: 1, yellow: 2, green: 3 };
    const out = {};
    for (const g of guesses) {
      if (!g.fb) continue;
      [...g.eq].forEach((c, i) => {
        const s = g.fb[i];
        // 「紅」只喺呢個符號從未出現過黃/綠先標記
        if (!out[c] || rank[s] > rank[out[c]]) out[c] = s;
      });
    }
    return out;
  }

  function keyboard(states, disabled) {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '+', '-', '*', '/', '^', '='];
    let html = '<div class="keyboard">';
    for (const k of keys) {
      html += `<button class="key ${states[k] || ''}" data-key="${k}" ${disabled ? 'disabled' : ''}>${esc(Core.DISPLAY[k] || k)}</button>`;
    }
    html += `<button class="key wide" data-key="back" ${disabled ? 'disabled' : ''}>⌫ 刪除</button>`;
    html += `<button class="key wide" data-key="clear" ${disabled ? 'disabled' : ''}>清除</button>`;
    html += `<button class="key wide" data-key="enter" style="grid-column:span 4;background:var(--accent);color:#fff" ${disabled ? 'disabled' : ''}>確定</button>`;
    return html + '</div>';
  }

  function eqCanType() {
    const st = room && room.state;
    if (!st || room.game !== 'equation') return false;
    if (st.phase === 'setup') return !st.mySecret;
    return st.phase === 'play' && st.turn === room.you;
  }

  function eqInput(key) {
    if (!eqCanType()) return;
    if (key === 'back') draft = draft.slice(0, -1);
    else if (key === 'clear') draft = '';
    else if (key === 'enter') {
      const v = room.state.phase === 'setup' ? Core.validate(draft) : Core.validateGuess(draft);
      if (!v.ok) { eqError = v.error; render(); return; }
      action(room.state.phase === 'setup' ? 'secret' : 'guess', { equation: draft });
      return;
    } else if (draft.length < 8) draft += key;
    eqError = '';
    render();
  }

  function renderEquation() {
    const st = room.state;
    const you = room.you;
    const body = $('#gameBody');
    let html = '';

    if (st.phase === 'setup') {
      if (!st.mySecret) {
        setStatus('設定你嘅秘密算式（8 格，要成立）', true, false);
        html += `<div class="card eq-entry">${tileRow(draft, null, { cursor: true })}
          <div class="eq-error">${esc(eqError)}</div>${keyboard({}, false)}</div>`;
      } else {
        setStatus(st.oppReady ? '開始中…' : (room.vsBot ? '電腦設定緊算式…' : '等對手設定算式…'), false, false);
        html += `<div class="card center"><div class="muted">你嘅秘密算式</div>
          <div class="secret-line">${esc(Core.display(st.mySecret))}</div></div>`;
      }
      body.innerHTML = html;
      return;
    }

    const myTurn = st.phase === 'play' && st.turn === you;
    if (st.phase === 'play') {
      setStatus(myTurn ? `輪到你估（第 ${st.myGuesses.length + 1} / ${st.maxGuesses} 次）` : (room.vsBot ? '電腦諗緊…' : '對手估緊…'), myTurn, true);
    }
    if (myTurn) {
      html += `<div class="card eq-entry">${tileRow(draft, null, { cursor: true })}
        <div class="eq-error">${esc(eqError)}</div>${keyboard(keyStates(st.myGuesses), false)}</div>`;
    }

    const board = (title, list, extra) => {
      let h = `<div class="card board"><h3><span>${title}</span><span>${list.length}/${st.maxGuesses}</span></h3>${extra || ''}`;
      if (!list.length) h += '<div class="muted small">未有紀錄</div>';
      for (const g of list) h += tileRow(g.eq || '', g.fb, { timeout: g.timeout });
      return h + '</div>';
    };
    html += '<div class="eq-boards">';
    html += board('你估對手', st.myGuesses);
    html += board('對手估你', st.oppGuesses,
      `<div class="muted small" style="margin-bottom:8px">你嘅算式：<span class="secret-line" style="font-size:15px">${esc(Core.display(st.mySecret))}</span></div>`);
    html += '</div>';
    body.innerHTML = html;
  }

  $('#gameBody').addEventListener('click', e => {
    const k = e.target.closest('[data-key]');
    if (k) return eqInput(k.dataset.key);
    if (room && room.game === 'colorlink') clClick(e);
    if (room && room.game === 'wallgo') wgClick(e);
  });

  document.addEventListener('keydown', e => {
    if (!eqCanType() || e.target.tagName === 'INPUT') return;
    let k = e.key;
    if (k === 'x' || k === 'X') k = '*';
    if (k === 'Backspace') k = 'back';
    else if (k === 'Enter') k = 'enter';
    else if (k === 'Escape') k = 'clear';
    else if (!Core.SYMBOLS.includes(k)) return;
    e.preventDefault();
    eqInput(k);
  });

  // ---------- 顏色連線 ----------
  const cl = { key: '', color: null, pending: [], extra: [], paths: {}, drag: null };

  function clReset(st) {
    const key = [st.roundNo, st.phase, st.turn, st.moveCount].join('|');
    if (key === cl.key) return;
    cl.key = key; cl.color = null; cl.pending = []; cl.extra = []; cl.paths = {}; cl.drag = null;
  }
  const clName = seat => esc((room.players[seat] || {}).name || '玩家');
  function clAdj(a, b, n) {
    return Math.abs(Math.floor(a / n) - Math.floor(b / n)) + Math.abs((a % n) - (b % n)) === 1;
  }
  function clProving() { const st = room.state; return st.phase === 'prove' && st.prover === room.you; }
  function clMarkerAt(i) {
    const st = room.state;
    if (st.markers[i] >= 0) return st.markers[i];
    const e = cl.extra.find(x => x.cell === i);
    return e ? e.color : -1;
  }
  function clPathOwner(i) {
    for (const c in cl.paths) if (cl.paths[c].includes(i)) return Number(c);
    return -1;
  }
  function clComplete(c) {
    const p = cl.paths[c];
    return !!p && p.length >= 2 && p[p.length - 1] !== p[0] && clMarkerAt(p[p.length - 1]) === c;
  }

  function clBoardHTML(src) {
    const { size, blocked, markers, paths, pending, lastPlaced, letters } = src;
    const owner = {};
    if (paths) for (const c in paths) for (const i of paths[c]) owner[i] = Number(c);
    let h = `<div class="cl-board" id="clBoard" style="grid-template-columns:repeat(${size},1fr)">`;
    for (let i = 0; i < size * size; i++) {
      const pend = pending && pending.find(x => x.cell === i);
      const m = markers[i] >= 0 ? markers[i] : (pend ? pend.color : -1);
      let cls = 'cell';
      let style = '';
      let inner = '';
      if (blocked[i]) cls += ' blocked';
      else if (owner[i] !== undefined) { cls += ' path'; style = `--pc:var(--k${owner[i]})`; }
      if (m >= 0) {
        const mcls = 'marker' + (pend && pend.pending ? ' pending' : '') + (lastPlaced && lastPlaced.includes(i) ? ' last' : '');
        inner = `<span class="${mcls}" style="background:var(--k${m})">${letters[m]}</span>`;
      }
      h += `<div class="${cls}" data-cell="${i}" style="${style}">${inner}</div>`;
    }
    return h + '</div>';
  }

  function clCurrentBoard() {
    const st = room.state;
    const proving = clProving();
    const pending = [...cl.pending.map(x => ({ ...x, pending: true })), ...(proving ? cl.extra.map(x => ({ ...x, pending: true })) : [])];
    return clBoardHTML({
      size: st.size, letters: st.letters, blocked: st.blocked, markers: st.markers,
      paths: proving ? cl.paths : null, pending, lastPlaced: st.phase === 'place' ? st.lastPlaced : null,
    });
  }

  function clDrawBoard() {
    const el = $('#clBoard');
    if (el) el.outerHTML = clCurrentBoard();
    const pal = $('#clPalette');
    if (pal) pal.outerHTML = clPaletteHTML();
    const act = $('#clActions');
    if (act) act.outerHTML = clActionsHTML();
  }

  function clPaletteHTML() {
    const st = room.state;
    const myPlace = st.phase === 'place' && st.turn === room.you;
    const proving = clProving();
    let h = '<div class="cl-palette" id="clPalette">';
    for (let k = 0; k < st.numColors; k++) {
      const n = st.counts[k];
      let sub = '●'.repeat(2 - n) + '○'.repeat(n);
      let disabled = true;
      let extraCls = '';
      if (myPlace) {
        const inPending = cl.pending.some(x => x.color === k);
        disabled = n >= 2 || (inPending && cl.color !== k);
        if (inPending) extraCls = ' used';
      } else if (proving) {
        const unpaired = n === 1;
        const hasExtra = cl.extra.some(x => x.color === k);
        if (unpaired && !hasExtra) { disabled = false; sub = '要補放'; extraCls = ' need'; }
        else if (unpaired && hasExtra) { disabled = false; sub = '已補（撳取消）'; }
        if (n > 0) {
          const p = cl.paths[k];
          if (clComplete(k)) sub = p.length >= st.minPath ? `✓ ${p.length} 格` : `✗ ${p.length} 格`;
          else if (n === 2 || hasExtra) sub = p ? `${p.length} 格…` : '未畫';
        }
        if (n === 0) sub = '—';
      }
      if (cl.color === k) extraCls += ' selected';
      h += `<button class="chip${extraCls}" data-cl-act="color" data-color="${k}" ${disabled ? 'disabled' : ''}>
        <span class="chip-dot" style="background:var(--k${k})">${st.letters[k]}</span><span class="chip-sub">${sub}</span></button>`;
    }
    return h + '</div>';
  }

  function clActionsHTML() {
    const st = room.state;
    const you = room.you;
    let h = '<div class="row gap" id="clActions">';
    if (st.phase === 'place' && st.turn === you) {
      if (st.need > 0) {
        h += `<button class="btn primary" data-cl-act="confirm" ${cl.pending.length === st.need ? '' : 'disabled'}>確定放置（${cl.pending.length}/${st.need}）</button>`;
      }
      if (st.lastPlacer === 1 - you) h += '<button class="btn danger" data-cl-act="challenge">宣告無法連線</button>';
      if (st.need === 0) h += '<button class="btn ghost" data-cl-act="concede">認輸本回合</button>';
    } else if (clProving()) {
      h += '<button class="btn primary" data-cl-act="proof">提交證明</button>';
      h += '<button class="btn" data-cl-act="clearPaths">清除所有線</button>';
      h += '<button class="btn ghost" data-cl-act="giveup">放棄證明</button>';
    } else if (st.phase === 'choose' && st.chooser === you) {
      h += '<button class="btn primary" data-cl-act="first" data-first="me">我先攻</button>';
      h += '<button class="btn" data-cl-act="first" data-first="opp">對手先攻</button>';
    }
    return h + '</div>';
  }

  function renderColorLink() {
    const st = room.state;
    const you = room.you;
    clReset(st);

    if (st.phase === 'place') {
      const mine = st.turn === you;
      let txt;
      if (mine) {
        if (st.need === 0) txt = '28 個標記已經放完：你要宣告無法連線，或者認輸本回合';
        else if (st.need === 1 && st.moveCount === 0) txt = '你先攻：揀顏色，放 1 個標記';
        else txt = `輪到你：放 ${st.need} 個唔同顏色嘅標記`;
      } else txt = room.vsBot ? '電腦諗緊放邊度…' : `${clName(st.turn)} 放置緊標記…`;
      setStatus(txt, mine, true);
    } else if (st.phase === 'prove') {
      if (st.prover === you) setStatus(`${clName(st.declarer)} 宣告無法連線！補齊落單標記，畫線證明全部連得通`, true, true);
      else setStatus(`你宣告咗無法連線，等 ${clName(st.prover)} 證明…`, false, true);
      // 電腦證明期間顯示佢諗緊
    } else if (st.phase === 'choose') {
      setStatus(st.chooser === you ? '你上回合輸咗：揀下回合先攻定後攻' : `等 ${clName(st.chooser)} 揀先後攻…`, st.chooser === you, true);
    }

    let h = '<div class="card cl-wrap">';
    h += `<div class="cl-info"><span>第 ${st.roundNo} 回合</span>
      <span class="cl-points"><b>${clName(0)}</b> ${st.points[0]} : ${st.points[1]} <b>${clName(1)}</b></span>
      <span>先得 ${st.target} 分</span></div>`;

    if (st.lastRound && (st.phase === 'choose' || st.phase === 'over')) {
      const lr = st.lastRound;
      h += `<div class="cl-result">第 ${lr.round} 回合：<b>${clName(lr.winner)}</b> 得 1 分 · ${esc(lr.reason)}</div>`;
      h += clBoardHTML({ size: st.size, letters: st.letters, blocked: lr.blocked, markers: lr.markers, paths: lr.paths });
    } else {
      if (st.phase === 'place' && st.roundNo === 1 && st.moveCount === 0 && st.coinToss !== null) {
        h += `<div class="cl-result">擲硬幣結果：<b>${clName(st.coinToss)}</b> 先攻</div>`;
      }
      if (clProving()) {
        h += `<div class="muted small cl-help">由標記開始拖（或逐格撳）畫線；每條線連埋兩端最少 ${st.minPath} 格，唔可以重疊、交叉或者穿過其他標記同障礙。撳顏色可以補放落單標記。</div>`;
      } else if (st.phase === 'place' && st.turn === you && st.need > 0) {
        h += '<div class="muted small cl-help">先撳下面顏色，再撳棋盤空格放標記；再撳一次可以收返。</div>';
      }
      h += clCurrentBoard();
    }
    if (st.phase === 'place' || st.phase === 'prove') h += clPaletteHTML();
    h += clActionsHTML();
    h += '</div>';
    $('#gameBody').innerHTML = h;
  }

  function clClick(e) {
    const st = room.state;
    const btn = e.target.closest('[data-cl-act]');
    if (btn && !btn.disabled) {
      const act = btn.dataset.clAct;
      if (act === 'color') {
        const k = Number(btn.dataset.color);
        if (clProving()) {
          const ex = cl.extra.findIndex(x => x.color === k);
          if (ex >= 0) { cl.extra.splice(ex, 1); delete cl.paths[k]; cl.color = null; }
          else if (st.counts[k] === 1) cl.color = cl.color === k ? null : k;
        } else {
          cl.color = cl.color === k ? null : k;
        }
        clDrawBoard();
      } else if (act === 'confirm') {
        action('place', { cells: cl.pending.map(x => ({ cell: x.cell, color: x.color })) });
      } else if (act === 'challenge') {
        if (confirm('確定宣告無法連線？對手會有 5 分鐘證明；證明成功佢得分，失敗你得分。')) action('challenge', {});
      } else if (act === 'concede') {
        if (confirm('確定認輸本回合？')) action('concede', {});
      } else if (act === 'proof') {
        const paths = {};
        for (const c in cl.paths) paths[c] = cl.paths[c];
        action('proof', { extra: cl.extra, paths });
      } else if (act === 'clearPaths') {
        cl.paths = {}; clDrawBoard();
      } else if (act === 'giveup') {
        if (confirm('確定放棄證明？對手會得 1 分。')) action('giveup', {});
      } else if (act === 'first') {
        action('choose', { first: btn.dataset.first });
      }
      return;
    }
    // 放置階段：撳格
    const cellEl = e.target.closest('#clBoard [data-cell]');
    if (!cellEl || !(st.phase === 'place' && st.turn === room.you)) return;
    const i = Number(cellEl.dataset.cell);
    const pi = cl.pending.findIndex(x => x.cell === i);
    if (pi >= 0) { cl.pending.splice(pi, 1); clDrawBoard(); return; }
    if (st.blocked[i] || st.markers[i] >= 0) return;
    if (cl.color === null) { toast('先揀一隻顏色'); return; }
    const same = cl.pending.findIndex(x => x.color === cl.color);
    if (same >= 0) cl.pending[same].cell = i;
    else if (cl.pending.length >= st.need) { toast(`今次只可以放 ${st.need} 個`); return; }
    else cl.pending.push({ cell: i, color: cl.color });
    cl.color = null;
    clDrawBoard();
  }

  // 證明階段：拖拉畫線
  function clCellFromPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    const c = el && el.closest('#clBoard [data-cell]');
    return c ? Number(c.dataset.cell) : null;
  }
  function clDown(i) {
    const st = room.state;
    if (cl.color !== null) {
      if (!st.blocked[i] && clMarkerAt(i) < 0 && clPathOwner(i) < 0) {
        cl.extra.push({ cell: i, color: cl.color });
        cl.color = null;
      }
      return clDrawBoard();
    }
    const m = clMarkerAt(i);
    if (m >= 0) { cl.paths[m] = [i]; cl.drag = m; return clDrawBoard(); }
    const c = clPathOwner(i);
    if (c >= 0) {
      const p = cl.paths[c];
      cl.paths[c] = p.slice(0, p.indexOf(i) + 1);
      cl.drag = c;
      return clDrawBoard();
    }
  }
  function clMove(i) {
    const st = room.state;
    const c = cl.drag;
    if (c === null || c === undefined) return;
    const p = cl.paths[c];
    const last = p[p.length - 1];
    if (i === last) return;
    if (p.length >= 2 && i === p[p.length - 2]) { p.pop(); return clDrawBoard(); }
    if (!clAdj(last, i, st.size) || clComplete(c) || st.blocked[i]) return;
    const m = clMarkerAt(i);
    if (m >= 0 && (m !== c || i === p[0])) return;
    const owner = clPathOwner(i);
    if (owner >= 0) return;
    p.push(i);
    clDrawBoard();
  }
  const gb = $('#gameBody');
  gb.addEventListener('pointerdown', e => {
    if (!room || room.game !== 'colorlink' || !clProving()) return;
    const i = clCellFromPoint(e.clientX, e.clientY);
    if (i === null) return;
    e.preventDefault();
    clDown(i);
  });
  gb.addEventListener('pointermove', e => {
    if (cl.drag === null || cl.drag === undefined) return;
    const i = clCellFromPoint(e.clientX, e.clientY);
    if (i !== null) clMove(i);
  });
  window.addEventListener('pointerup', () => { cl.drag = null; });
  window.addEventListener('pointercancel', () => { cl.drag = null; });
  // ---------- 牆壁圍棋 II ----------
  const WG = window.WallGoCore;
  const wg = { key: '', kind: null, sel: null, dest: null, brk: null };
  const WGC = 50, WGM = 12;                       // 每格大小、邊距（SVG 單位）
  const wgXY = i => [WGM + (i % 7) * WGC, WGM + Math.floor(i / 7) * WGC];

  function wgReset(st) {
    const key = [room.round, st.phase, st.turn, st.moveCount, st.placeIdx].join('|');
    if (key === wg.key) return;
    wg.key = key; wg.sel = null; wg.dest = null; wg.brk = null;
    if (st.phase === 'place') {
      const left = wgLeft(st, room.you);
      if (!wg.kind || !left[wg.kind]) wg.kind = left.square ? 'square' : (left.round ? 'round' : null);
    }
  }
  function wgLeft(st, seat) {
    const per = WG.piecesPerPlayer(st.n);
    const has = k => st.pieces.filter(p => p.owner === seat && p.kind === k).length;
    return { square: per.square - has('square'), round: per.round - has('round') };
  }
  const wgMyTurn = st => st.phase !== 'over' && st.turn === room.you;
  const wgAllowBreak = st => st.n >= 3 && st.breaks[room.you];

  // 模擬：棋子行到目的地、破咗嘅牆拆走
  function wgSim(st) {
    const sim = { ...st, pieces: st.pieces.map(p => ({ ...p })), hw: st.hw.slice(), vw: st.vw.slice() };
    if (wg.sel !== null && wg.dest !== null) {
      sim.pieces.find(p => p.id === wg.sel).cell = wg.dest;
      if (wg.brk) { if (wg.brk.kind === 'h') sim.hw[wg.brk.idx] = -1; else sim.vw[wg.brk.idx] = -1; }
    }
    return sim;
  }

  function wgWallLine(kind, idx, owner, extra = '') {
    let x1, y1, x2, y2;
    if (kind === 'h') { const r = Math.floor(idx / 7), c = idx % 7; x1 = WGM + c * WGC; x2 = x1 + WGC; y1 = y2 = WGM + (r + 1) * WGC; }
    else { const r = Math.floor(idx / 6), c = idx % 6; y1 = WGM + r * WGC; y2 = y1 + WGC; x1 = x2 = WGM + (c + 1) * WGC; }
    return `<line pointer-events="none" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--wg${owner})" stroke-width="7" stroke-linecap="round" ${extra}/>`;
  }
  function wgSideLine(cell, side, attrs) {
    const [x, y] = wgXY(cell);
    const L = { up: [x, y, x + WGC, y], down: [x, y + WGC, x + WGC, y + WGC], left: [x, y, x, y + WGC], right: [x + WGC, y, x + WGC, y + WGC] }[side];
    return `<line x1="${L[0]}" y1="${L[1]}" x2="${L[2]}" y2="${L[3]}" ${attrs}/>`;
  }

  function wgBoard(st) {
    const mine = wgMyTurn(st);
    const sim = wgSim(st);
    const W = WGM * 2 + WGC * 7;
    let h = `<svg class="wg-board" id="wgBoard" viewBox="0 0 ${W} ${W}" xmlns="http://www.w3.org/2000/svg">`;
    h += `<rect x="0" y="0" width="${W}" height="${W}" rx="10" fill="#8a5a2b"/>`;
    // 目的地
    let dests = [];
    if (mine && st.phase === 'play' && wg.sel !== null && wg.dest === null) dests = WG.legalMoves(st, wg.sel, wgAllowBreak(st));
    for (let i = 0; i < 49; i++) {
      const [x, y] = wgXY(i);
      const t = st.territory[i];
      const fill = t >= 0 ? `color-mix(in srgb, var(--wg${t}) 45%, #f3d9a8)` : '#f3d9a8';
      const d = dests.find(m => m.to === i);
      let extra = '';
      if (d && !d.breakEdge) extra = `<rect pointer-events="none" x="${x + 4}" y="${y + 4}" width="${WGC - 8}" height="${WGC - 8}" rx="6" fill="var(--accent)" fill-opacity=".28"/>`;
      if (d && d.breakEdge) extra = `<rect pointer-events="none" x="${x + 5}" y="${y + 5}" width="${WGC - 10}" height="${WGC - 10}" rx="6" fill="none" stroke="var(--light-red)" stroke-width="2.5" stroke-dasharray="5 4"/>`;
      const lm = st.lastMove && st.lastMove.to === i && !(wg.sel !== null)
        ? `<rect pointer-events="none" x="${x + 2}" y="${y + 2}" width="${WGC - 4}" height="${WGC - 4}" rx="4" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="2"/>` : '';
      h += `<rect data-cell="${i}" x="${x}" y="${y}" width="${WGC}" height="${WGC}" fill="${fill}" stroke="#b08454" stroke-width="1"/>${extra}${lm}`;
    }
    // 牆（拆緊嗰幅唔畫）
    st.hw.forEach((o, idx) => { if (o >= 0 && !(wg.brk && wg.brk.kind === 'h' && wg.brk.idx === idx)) h += wgWallLine('h', idx, o); });
    st.vw.forEach((o, idx) => { if (o >= 0 && !(wg.brk && wg.brk.kind === 'v' && wg.brk.idx === idx)) h += wgWallLine('v', idx, o); });
    h += `<rect pointer-events="none" x="${WGM}" y="${WGM}" width="${WGC * 7}" height="${WGC * 7}" fill="none" stroke="#5b3a17" stroke-width="5"/>`;
    // 起牆位
    if (mine && st.phase === 'play' && wg.sel !== null && wg.dest !== null) {
      for (const side of WG.buildableSides(sim, wg.dest)) {
        h += wgSideLine(wg.dest, side, `pointer-events="none" stroke="var(--wg${room.you})" stroke-opacity=".45" stroke-width="9" stroke-linecap="round" stroke-dasharray="6 5"`);
        h += wgSideLine(wg.dest, side, `data-side="${side}" class="wg-slot" stroke-width="22" stroke-opacity="0" stroke="#000"`);
      }
    }
    // 棋子
    for (const p of sim.pieces) {
      const [x, y] = wgXY(p.cell);
      const cx = x + WGC / 2, cy = y + WGC / 2;
      const selected = p.id === wg.sel;
      const stroke = selected ? '#fff' : 'rgba(0,0,0,.45)';
      const sw = selected ? 3.5 : 1.5;
      const click = mine && st.phase === 'play' && p.owner === room.you ? `data-piece="${p.id}"` : 'pointer-events="none"';
      if (p.kind === 'square') h += `<rect ${click} x="${cx - 14}" y="${cy - 14}" width="28" height="28" rx="4" fill="var(--wg${p.owner})" stroke="${stroke}" stroke-width="${sw}"/>`;
      else h += `<circle ${click} cx="${cx}" cy="${cy}" r="15" fill="var(--wg${p.owner})" stroke="${stroke}" stroke-width="${sw}"/>`;
      if (selected && wg.dest !== null && wg.dest !== st.pieces.find(q => q.id === p.id).cell) {
        const [ox, oy] = wgXY(st.pieces.find(q => q.id === p.id).cell);
        h += `<circle pointer-events="none" cx="${ox + WGC / 2}" cy="${oy + WGC / 2}" r="6" fill="var(--wg${p.owner})" fill-opacity=".5"/>`;
      }
    }
    return h + '</svg>';
  }

  function wgPlayers(st) {
    return '<div class="wg-players">' + room.players.map((p, seat) => {
      const left = wgLeft(st, seat);
      const meta = st.phase === 'place'
        ? `未擺：方 ${left.square}・圓 ${left.round}`
        : `${st.totals[seat]} 格` + (st.n >= 3 ? `・破牆 ${st.breaks[seat] ? '✓' : '✗'}` : '');
      return `<div class="wg-p${st.turn === seat && st.phase !== 'over' ? ' turn' : ''}"><span class="sw" style="background:var(--wg${seat})"></span>
        <div style="min-width:0"><div class="nm">${esc(p.name)}${seat === room.you ? '（你）' : ''}</div><div class="meta">${meta}</div></div></div>`;
    }).join('') + '</div>';
  }

  function renderWallGo() {
    const st = room.state;
    wgReset(st);
    const mine = wgMyTurn(st);
    const who = esc((room.players[st.turn] || {}).name || '');
    let help = '';
    if (st.phase === 'place') {
      setStatus(mine ? '輪到你擺棋：揀方棋或圓棋，再撳空格' : `${who} 擺緊棋…`, mine, !!st.deadline);
    } else if (st.phase === 'play') {
      if (!mine) setStatus(`${who} 行緊…`, false, !!st.deadline);
      else {
        const canMove = WG.canMoveAny(st, room.you);
        if (wg.sel === null) {
          setStatus(canMove ? '輪到你：揀一粒自己嘅棋' : '你嘅棋都行唔到：揀一粒棋，喺旁邊起牆', true, !!st.deadline);
          if (canMove && wgAllowBreak(st)) help = '紅色虛線格要用破牆道具先去得（每人只得一次）。';
        } else if (wg.dest === null) {
          setStatus('揀目的地（再撳棋子取消）', true, !!st.deadline);
        } else {
          const sides = WG.buildableSides(wgSim(st), wg.dest);
          setStatus(sides.length ? '揀一邊起牆（虛線位置）' : '呢格四邊都有牆，起唔到牆', true, !!st.deadline);
        }
      }
    }
    let h = '<div class="card wg-wrap">';
    h += wgPlayers(st);
    if (mine && st.phase === 'place') {
      const left = wgLeft(st, room.you);
      h += `<div class="wg-kinds">
        <button class="btn${wg.kind === 'square' ? ' on' : ''}" data-wg="kind" data-kind="square" ${left.square ? '' : 'disabled'}>■ 方棋（${left.square}）</button>
        <button class="btn${wg.kind === 'round' ? ' on' : ''}" data-wg="kind" data-kind="round" ${left.round ? '' : 'disabled'}>● 圓棋（${left.round}）</button></div>`;
    }
    if (help) h += `<div class="muted small wg-help">${help}</div>`;
    h += wgBoard(st);
    if (mine && st.phase === 'play' && wg.sel !== null) {
      const sides = wg.dest !== null ? WG.buildableSides(wgSim(st), wg.dest) : [1];
      h += '<div class="row gap">';
      if (wg.dest !== null && !sides.length) h += '<button class="btn primary" data-wg="nowall">確定（唔起牆）</button>';
      h += '<button class="btn ghost" data-wg="cancel">取消</button></div>';
    }
    h += '</div>';
    $('#gameBody').innerHTML = h;
  }

  function wgSend(side) {
    const st = room.state;
    action('move', { piece: wg.sel, to: wg.dest, wall: side, useBreak: !!wg.brk });
  }

  function wgClick(e) {
    const st = room.state;
    if (!st || !wgMyTurn(st)) return;
    const btn = e.target.closest('[data-wg]');
    if (btn) {
      const a = btn.dataset.wg;
      if (a === 'kind') { wg.kind = btn.dataset.kind; renderWallGo(); }
      else if (a === 'cancel') { wg.sel = null; wg.dest = null; wg.brk = null; renderWallGo(); }
      else if (a === 'nowall') wgSend(null);
      return;
    }
    const sideEl = e.target.closest('[data-side]');
    if (sideEl) return wgSend(sideEl.dataset.side);

    if (st.phase === 'place') {
      const c = e.target.closest('[data-cell]');
      if (!c) return;
      const cell = Number(c.dataset.cell);
      if (st.pieces.some(p => p.cell === cell)) return toast('呢格已經有棋');
      if (!wg.kind) return;
      action('place', { cell, kind: wg.kind });
      return;
    }

    const pieceEl = e.target.closest('[data-piece]');
    if (pieceEl) {
      const id = Number(pieceEl.dataset.piece);
      if (wg.sel === id && wg.dest === null) { wg.sel = null; renderWallGo(); return; }
      wg.sel = id; wg.dest = null; wg.brk = null;
      if (!WG.canMoveAny(st, room.you)) wg.dest = st.pieces.find(p => p.id === id).cell; // 行唔到：原地起牆
      else if (!WG.legalMoves(st, id, wgAllowBreak(st)).length) { wg.sel = null; toast('呢粒棋行唔到，揀另一粒'); }
      renderWallGo();
      return;
    }
    const c = e.target.closest('[data-cell]');
    if (c && wg.sel !== null && wg.dest === null) {
      const to = Number(c.dataset.cell);
      const mv = WG.legalMoves(st, wg.sel, wgAllowBreak(st)).find(m => m.to === to);
      if (!mv) return;
      if (mv.breakEdge && !confirm('要用破牆道具推倒擋路嘅牆先去得呢格。破牆道具每人只得一次，確定使用？')) return;
      wg.dest = to;
      wg.brk = mv.breakEdge || null;
      renderWallGo();
    }
  }
})();
