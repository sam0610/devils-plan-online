// 算式紅綠燈 — 共用核心（伺服器同瀏覽器都用同一份）
// 用分數（BigInt）運算，避免浮點誤差。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EquationCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LENGTH = 8;          // 每條算式固定 8 格
  const MAX_GUESSES = 8;     // 每人最多估 8 次
  const MAX_EXPONENT = 10;   // 指數上限
  const SYMBOLS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '+', '-', '*', '/', '^', '='];
  const OPERATORS = ['+', '-', '*', '/', '^'];
  const DISPLAY = { '*': '×', '/': '÷' };

  // ---------- 分數 ----------
  function abs(a) { return a < 0n ? -a : a; }
  function gcd(a, b) { a = abs(a); b = abs(b); while (b) { [a, b] = [b, a % b]; } return a; }
  function frac(n, d = 1n) {
    if (d === 0n) throw new Error('唔可以除以 0');
    if (d < 0n) { n = -n; d = -d; }
    const g = gcd(n, d) || 1n;
    return { n: n / g, d: d / g };
  }
  const add = (a, b) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
  const sub = (a, b) => frac(a.n * b.d - b.n * a.d, a.d * b.d);
  const mul = (a, b) => frac(a.n * b.n, a.d * b.d);
  const div = (a, b) => { if (b.n === 0n) throw new Error('唔可以除以 0'); return frac(a.n * b.d, a.d * b.n); };
  function pow(a, b) {
    if (b.d !== 1n || b.n < 0n) throw new Error('指數要係 0 或正整數');
    if (b.n > BigInt(MAX_EXPONENT)) throw new Error('指數最大係 ' + MAX_EXPONENT);
    if (a.n === 0n && b.n === 0n) throw new Error('0^0 冇定義');
    return frac(a.n ** b.n, a.d ** b.n);
  }

  // ---------- 解析 ----------
  function isDigit(c) { return c >= '0' && c <= '9'; }

  function tokenizeSide(str) {
    const tokens = [];
    let num = '';
    for (const c of str) {
      if (isDigit(c)) { num += c; continue; }
      if (!OPERATORS.includes(c)) throw new Error('有唔接受嘅符號：' + c);
      if (num === '') throw new Error('運算符號前後都要有數字');
      tokens.push(num); num = '';
      tokens.push(c);
    }
    if (num === '') throw new Error('運算符號前後都要有數字');
    tokens.push(num);
    for (const t of tokens) {
      if (isDigit(t[0]) && t.length > 1 && t[0] === '0') throw new Error('數字唔可以用 0 開頭（例如 07）');
    }
    return tokens;
  }

  // 優先次序：^（右結合）> × ÷ > + −
  function evaluate(tokens) {
    let i = 0;
    const peek = () => tokens[i];
    const next = () => tokens[i++];
    function primary() { return frac(BigInt(next())); }
    function power() {
      const base = primary();
      if (peek() === '^') { next(); return pow(base, power()); }
      return base;
    }
    function term() {
      let v = power();
      while (peek() === '*' || peek() === '/') {
        const op = next();
        v = op === '*' ? mul(v, power()) : div(v, power());
      }
      return v;
    }
    function expr() {
      let v = term();
      while (peek() === '+' || peek() === '-') {
        const op = next();
        v = op === '+' ? add(v, term()) : sub(v, term());
      }
      return v;
    }
    const v = expr();
    if (i !== tokens.length) throw new Error('算式格式唔啱');
    return v;
  }

  // 回傳 { ok: true } 或 { ok: false, error }
  function validate(eq) {
    try {
      if (typeof eq !== 'string') throw new Error('算式格式唔啱');
      if (eq.length !== LENGTH) throw new Error('算式要啱啱好 ' + LENGTH + ' 格');
      for (const c of eq) if (!SYMBOLS.includes(c)) throw new Error('有唔接受嘅符號：' + c);
      const parts = eq.split('=');
      if (parts.length !== 2) throw new Error('要有而且只可以有一個「=」');
      const [left, right] = parts;
      if (!left) throw new Error('「=」左邊要有算式');
      if (!right) throw new Error('「=」右邊要有答案');
      if (!/^\d+$/.test(right)) throw new Error('「=」右邊只可以係一個數字');
      if (right.length > 1 && right[0] === '0') throw new Error('數字唔可以用 0 開頭（例如 07）');
      const lv = evaluate(tokenizeSide(left));
      const rv = frac(BigInt(right));
      if (lv.n !== rv.n || lv.d !== rv.d) throw new Error('算式唔成立（左右兩邊唔相等）');
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  // 估嘅算式唔使成立：只要啱啱好 8 格、全部係可用符號就得
  function validateGuess(eq) {
    if (typeof eq !== 'string' || eq.length !== LENGTH) return { ok: false, error: '要啱啱好 ' + LENGTH + ' 格' };
    for (const c of eq) if (!SYMBOLS.includes(c)) return { ok: false, error: '有唔接受嘅符號：' + c };
    return { ok: true };
  }

  // 紅綠燈判定：green = 啱字啱位；yellow = 有呢個字但位置唔啱；red = 冇（或已用晒）
  function score(secret, guess) {
    const res = new Array(LENGTH).fill('red');
    const remaining = {};
    for (let i = 0; i < LENGTH; i++) {
      if (guess[i] === secret[i]) res[i] = 'green';
      else remaining[secret[i]] = (remaining[secret[i]] || 0) + 1;
    }
    for (let i = 0; i < LENGTH; i++) {
      if (res[i] !== 'green' && remaining[guess[i]] > 0) {
        res[i] = 'yellow';
        remaining[guess[i]]--;
      }
    }
    return res;
  }

  function display(eq) { return [...eq].map(c => DISPLAY[c] || c).join(''); }

  return { LENGTH, MAX_GUESSES, MAX_EXPONENT, SYMBOLS, DISPLAY, validate, validateGuess, score, display };
});
