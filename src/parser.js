// 낱말 목록을 구문 트리로 만든다. 세미콜론은 없어도 되고, 있으면 건너뛴다.
import { lex } from './lexer.js';
import { IeumError } from './errors.js';

const TYPE_NAMES = new Set(['number', 'int', 'bool', 'address', 'text']);
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=']);
const SHOW = { contract: '계약(contract)', init: '처음(init)', public: '공개(public)', view: '보기(view)', '{': '{', '}': '}', '(': '(', ')': ')', ':': ':', '->': '->', '..': '..', ',': ',', '=': '=', in: '범위(in)', eof: '파일 끝' };

export function parse(src) {
  const toks = lex(src);
  let p = 0;
  const peek = (k = 0) => toks[p + k];
  const at = t => ({ line: t.line, col: t.col });
  const is = (v, k = 0) => { const t = peek(k); return (t.t === 'p' || t.t === 'kw') && t.v === v; };
  const fail = (msg, t = peek()) => { throw new IeumError(msg, at(t)); };
  const shown = t => t.t === 'eof' ? '파일 끝' : `'${t.raw || t.v}'`;
  const eat = v => { if (!is(v)) fail(`${SHOW[v] || `'${v}'`}이(가) 와야 하는데 ${shown(peek())}이(가) 있어요.`); return toks[p++]; };
  const opt = v => { if (is(v)) { p++; return true; } return false; };
  const ident = what => { const t = peek(); if (t.t !== 'id') fail(`${what} 이름이 와야 하는데 ${shown(t)}이(가) 있어요.`); p++; return t; };
  const semis = () => { while (opt(';')); };

  function type() {
    const t = peek();
    if (t.t === 'id' && t.v === 'map') {
      p++; eat('['); const key = type(); eat('->'); const val = type(); eat(']');
      if (!['number', 'int', 'bool', 'address', 'text'].includes(key.k)) fail('표(map)의 열쇠는 숫자·정수·참거짓·주소·글만 쓸 수 있어요.', t);
      return { k: 'map', key, val, ...at(t) };
    }
    if (t.t === 'id' && t.v === 'list') { p++; eat('['); const elem = type(); eat(']'); return { k: 'list', elem, ...at(t) }; }
    if (t.t === 'id' && TYPE_NAMES.has(t.v)) { p++; return { k: t.v, ...at(t) }; }
    fail(`타입이 와야 해요(숫자·정수·참거짓·주소·글·표·목록). ${shown(t)}은(는) 타입이 아니에요.`, t);
  }
  function params() {
    eat('('); const list = [];
    if (!is(')')) do { const n = ident('매개변수'); eat(':'); list.push({ name: n.v, type: type(), ...at(n) }); } while (opt(','));
    eat(')'); return list;
  }
  function mods() {
    const m = { onlyOwner: false, payable: false, ret: null };
    for (;;) {
      if (is('only')) { const t = toks[p++]; const o = peek(); if (o.t !== 'id' || o.v !== 'owner') fail("'only' 뒤에는 'owner'가 와야 해요.", t); p++; m.onlyOwner = true; }
      else if (is('payable')) { p++; m.payable = true; }
      else if (is('->')) { p++; m.ret = type(); }
      else return m;
    }
  }
  function block() {
    eat('{'); const body = []; semis();
    while (!is('}')) { if (peek().t === 'eof') fail("'}'로 닫히지 않았어요."); body.push(stmt()); semis(); }
    eat('}'); return body;
  }
  function stmt() {
    const t = peek();
    if (is('let')) { p++; const n = ident('변수'); eat(':'); const ty = type(); eat('='); return { s: 'let', name: n.v, type: ty, value: expr(), ...at(t) }; }
    if (is('require')) {
      p++; eat('('); const cond = expr(); let msg = null;
      if (opt(',')) { const m = peek(); if (m.t !== 'str') fail('확인(require)의 두 번째 값은 "이유" 글자여야 해요.', m); p++; msg = m.v; }
      eat(')'); return { s: 'require', cond, msg, ...at(t) };
    }
    if (is('emit')) { p++; const n = ident('사건'); return { s: 'emit', name: n.v, args: callArgs(), ...at(t) }; }
    if (is('pay')) { p++; eat('('); const to = expr(); eat(','); const amount = expr(); eat(')'); return { s: 'pay', to, amount, ...at(t) }; }
    if (is('return')) { p++; const value = is('}') || is(';') ? null : expr(); return { s: 'return', value, ...at(t) }; }
    if (is('if')) return ifStmt();
    if (is('for')) {
      p++; const v = ident('반복 변수'); eat('in'); const from = expr(); eat('..'); const to = expr();
      return { s: 'for', name: v.v, from, to, body: block(), ...at(t) };
    }
    const e = expr();
    const o = peek();
    if (o.t === 'p' && ASSIGN.has(o.v)) {
      p++;
      if (!['id', 'index'].includes(e.e)) fail('이 자리에는 값을 넣을 수 없어요.', o);
      return { s: 'assign', target: e, op: o.v, value: expr(), ...at(t) };
    }
    if (e.e !== 'call') fail('문장은 값 넣기(=), 기능 부르기, 확인·기록·보내기·돌려주기 중 하나여야 해요.', t);
    return { s: 'expr', expr: e, ...at(t) };
  }
  function ifStmt() {
    const t = eat('if'); const cond = expr(); const then = block(); let other = null;
    if (opt('else')) other = is('if') ? [ifStmt()] : block();
    return { s: 'if', cond, then, else: other, ...at(t) };
  }
  function callArgs() { eat('('); const a = []; if (!is(')')) do a.push(expr()); while (opt(',')); eat(')'); return a; }

  const CMP = ['==', '!=', '<', '<=', '>', '>='];
  const LEVELS = [['or'], ['and'], 'not', CMP, ['+', '-'], ['*', '/', '%']];
  function expr(level = 0) {
    if (level === LEVELS.length) return unary();
    if (LEVELS[level] === 'not') { const t = peek(); if (is('not')) { p++; return { e: 'un', op: 'not', x: expr(level), ...at(t) }; } return expr(level + 1); }
    let l = expr(level + 1);
    for (;;) {
      const t = peek();
      if ((t.t === 'p' || t.t === 'kw') && LEVELS[level].includes(t.v)) {
        p++; const r = expr(level + 1);
        l = { e: 'bin', op: t.v, l, r, ...at(t) };
        if (LEVELS[level] === CMP) { const n = peek(); if (n.t === 'p' && CMP.includes(n.v)) fail('비교를 두 번 이어 쓸 수 없어요. 그리고(and)로 나눠 쓰세요.', n); return l; }
      } else return l;
    }
  }
  function unary() {
    const t = peek();
    if (is('-')) { p++; return { e: 'un', op: '-', x: unary(), ...at(t) }; }
    return postfix(primary());
  }
  function postfix(x) {
    for (;;) {
      const t = peek();
      if (is('[')) { p++; const idx = expr(); eat(']'); x = { e: 'index', obj: x, idx, ...at(t) }; }
      else if (is('.') && !is('.', 1)) { p++; const n = ident('속성'); x = { e: 'member', obj: x, name: n.v, ...at(n) }; }
      else if (is('(')) { if (!['id', 'member'].includes(x.e)) fail('이 값은 부를 수 없어요.', t); x = { e: 'call', callee: x, args: callArgs(), ...at(t) }; }
      else return x;
    }
  }
  function primary() {
    const t = peek();
    if (t.t === 'num') {
      p++; const u = peek();
      if (u.t === 'id' && u.v === 'ieum') { p++; return { e: 'num', v: t.v, unit: 'ieum', ...at(t) }; }
      if (t.v.includes('.')) fail('소수는 금액(예: 0.5 ieum)에만 쓸 수 있어요.', t);
      return { e: 'num', v: t.v, unit: null, ...at(t) };
    }
    if (t.t === 'addr') { p++; return { e: 'addr', v: t.v, ...at(t) }; }
    if (t.t === 'str') { p++; return { e: 'str', v: t.v, ...at(t) }; }
    if (is('true') || is('false')) { p++; return { e: 'bool', v: t.v === 'true', ...at(t) }; }
    if (t.t === 'id') { p++; return { e: 'id', name: t.v, ...at(t) }; }
    if (is('(')) { p++; const x = expr(); eat(')'); return x; }
    fail(`값이 와야 하는데 ${shown(t)}이(가) 있어요.`, t);
  }

  function member(c) {
    const t = peek();
    if (is('event')) { p++; const n = ident('사건'); return { m: 'event', name: n.v, params: params(), ...at(n) }; }
    if (is('init')) { p++; const ps = params(); const md = mods(); if (md.ret) fail('처음(init)은 값을 돌려줄 수 없어요.', t); return { m: 'init', params: ps, ...md, body: block(), ...at(t) }; }
    if (is('public') || is('view')) {
      p++; const n = ident('기능'); const ps = params(); const md = mods();
      return { m: 'func', kind: t.v, name: n.v, params: ps, ...md, body: block(), ...at(n) };
    }
    if (is('use')) {
      p++; const n = ident('템플릿'); const args = [];
      if (opt('(')) { if (!is(')')) do { const k = ident('설정'); eat(':'); args.push({ key: k.v, value: expr(), ...at(k) }); } while (opt(',')); eat(')'); }
      return { m: 'use', name: n.v, args, ...at(n) };
    }
    if (t.t === 'id' && is(':', 1)) { p += 2; return { m: 'state', name: t.v, type: type(), ...at(t) }; }
    if (is('}')) fail(`계약 '${c}'에 쓸 수 없는 '}'예요.`, t);
    fail(`계약 안에는 저장값(이름: 타입), 사건, 처음, 공개, 보기, 사용만 쓸 수 있어요. ${shown(t)}은(는) 쓸 수 없어요.`, t);
  }

  const contracts = [];
  semis();
  while (peek().t !== 'eof') {
    const t = eat('contract'); const n = ident('계약'); eat('{'); const members = []; semis();
    while (!is('}')) { if (peek().t === 'eof') fail(`계약 '${n.v}'이(가) '}'로 닫히지 않았어요.`); members.push(member(n.v)); semis(); }
    eat('}'); semis();
    contracts.push({ name: n.v, members, ...at(t) });
  }
  if (!contracts.length) throw new IeumError('계약(contract)이 하나도 없어요.', { line: 1, col: 1 });
  return { contracts };
}
