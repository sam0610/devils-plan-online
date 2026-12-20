// 預先計算所有合法 8 格算式，寫入 shared/equations.txt（電腦玩家用）
// 用法：node scripts/build-equations.js
const fs = require('fs');
const path = require('path');
const Core = require('../shared/equation-core');

const DIGITS = '0123456789';
const OPS = '+-*/^';
const out = [];

function floatEval(s) {
  // 快速近似計算（^ 右結合 > * / > + -），只用嚟篩選，最後用 Core.validate 精確確認
  const t = s.match(/\d+|[+\-*/^]/g);
  let i = 0;
  const prim = () => Number(t[i++]);
  const pow = () => { const b = prim(); if (t[i] === '^') { i++; return Math.pow(b, pow()); } return b; };
  const term = () => { let v = pow(); while (t[i] === '*' || t[i] === '/') { const o = t[i++]; const r = pow(); v = o === '*' ? v * r : v / r; } return v; };
  const expr = () => { let v = term(); while (t[i] === '+' || t[i] === '-') { const o = t[i++]; const r = term(); v = o === '+' ? v + r : v - r; } return v; };
  return expr();
}

function gen(prefix, len, lastWasOp, curNumLen, hasOp, cb) {
  if (prefix.length === len) { if (!lastWasOp && hasOp) cb(prefix); return; }
  for (const d of DIGITS) {
    if (curNumLen >= 1 && prefix[prefix.length - curNumLen] === '0') continue; // 0 開頭
    gen(prefix + d, len, false, curNumLen + 1, hasOp, cb);
  }
  if (!lastWasOp && prefix.length > 0 && prefix.length < len - 1) {
    for (const o of OPS) gen(prefix + o, len, true, 0, true, cb);
  }
}

for (let L = 3; L <= 6; L++) {
  const R = 8 - 1 - L;
  gen('', L, true, 0, false, left => {
    const v = floatEval(left);
    if (!isFinite(v) || v < 0) return;
    const r = Math.round(v);
    if (Math.abs(v - r) > 1e-9) return;
    const rs = String(r);
    if (rs.length !== R) return;
    const eq = left + '=' + rs;
    if (Core.validate(eq).ok) out.push(eq);
  });
}
fs.writeFileSync(path.join(__dirname, '..', 'shared', 'equations.txt'), out.join('\n') + '\n');
console.log('equations:', out.length);
