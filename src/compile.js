// 검사기와 Solidity 변환기. 검사를 모두 통과한 트리만 Solidity 0.8 소스로 바꾼다.
import { keccak_256 } from '@noble/hashes/sha3';
import { parse } from './parser.js';
import { IeumError } from './errors.js';
import { BASE, TEMPLATES, TEMPLATE_KO } from './stdlib.js';

export const VERSION = '0.2.1';
export const SOLC_SETTINGS = { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun' };

const T = k => ({ k });
const NUM = T('number'), INT = T('int'), BOOL = T('bool'), ADDR = T('address'), TEXT = T('text'), LIT = T('lit');
const KO_TYPE = { number: '숫자(number)', int: '정수(int)', bool: '참거짓(bool)', address: '주소(address)', text: '글(text)', lit: '숫자', map: '표(map)', list: '목록(list)' };
const show = t => !t ? '?' : t.k === 'map' ? `표[${show(t.key)} -> ${show(t.val)}]` : t.k === 'list' ? `목록[${show(t.elem)}]` : KO_TYPE[t.k];
const simple = t => ['number', 'int', 'bool', 'address', 'text'].includes(t?.k);
const numeric = t => ['number', 'int', 'lit'].includes(t?.k);
function same(a, b) {
  if (!a || !b) return true; // 이미 다른 오류로 알린 값
  if (a.k === 'lit') return b.k === 'number' || b.k === 'int' || b.k === 'lit';
  if (b.k === 'lit') return a.k === 'number' || a.k === 'int';
  if (a.k !== b.k) return false;
  if (a.k === 'map') return same(a.key, b.key) && same(a.val, b.val);
  if (a.k === 'list') return same(a.elem, b.elem);
  return true;
}

const SOL_RESERVED = new Set(`abstract after alias anonymous apply assembly assert auto block break byte bytes calldata case catch constant constructor
continue contract copyof days default define delete do else emit enum error ether event external fallback false final for function gwei
hours if immutable implements import in indexed inline interface internal is let library macro mapping match memory minutes modifier msg
mutable new null of override partial payable pragma private promise public pure receive reference relocatable require return returns revert
sealed seconds selfdestruct sizeof static storage string struct super supports switch this throw true try tx type typedef typeof unchecked
unicode using var view virtual weeks wei while years address bool int uint fixed ufixed owner nonReentrant onlyOwner IeumBase IeumToken IeumNft
IIeumNftReceiver keccak256 sha256 ecrecover gasleft blockhash abi now`.split(/\s+/));

const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
// 한글 이름은 Solidity에 쓸 수 없어 k_<UTF-8 16진수>로 바꾸고, 원래 이름은 names 표로 돌려준다.
function solName(name) {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    if (SOL_RESERVED.has(name) || /^(u?int|bytes|u?fixed)\d+/.test(name) || /^k_[0-9a-f]+$/.test(name) || name.startsWith('_ieum')) return name + '_';
    return name;
  }
  return 'k_' + hex(new TextEncoder().encode(name));
}
function checksum(addr) {
  const h = hex(keccak_256(new TextEncoder().encode(addr)));
  return '0x' + [...addr].map((c, i) => parseInt(h[i], 16) >= 8 ? c.toUpperCase() : c).join('');
}
const note = name => solName(name) === name ? '' : ` // ${name}`;
function solString(s) {
  const esc = s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
  return /[^\x20-\x7e]/.test(s.replace(/[\n\t]/g, '')) ? `unicode"${esc}"` : `"${esc}"`;
}
function solType(t, loc) {
  const base = t.k === 'number' ? 'uint256' : t.k === 'int' ? 'int256' : t.k === 'text' ? 'string'
    : t.k === 'map' ? `mapping(${solType(t.key)} => ${solType(t.val)})` : t.k === 'list' ? `${solType(t.elem)}[]` : t.k;
  return loc && (t.k === 'text' || t.k === 'list') ? `${base} ${loc}` : base;
}

export function toSolidity(src, { file = 'main.ieum' } = {}) {
  const errors = [];
  const err = (msg, at) => errors.push(new IeumError(msg, at));
  let ast;
  try { ast = parse(src); } catch (e) { if (e instanceof IeumError) return { ok: false, errors: [e.toJSON()] }; throw e; }

  const lines = []; // { text, src }
  const out = (text, at) => lines.push({ text, src: at?.line || 0 });
  out('// SPDX-License-Identifier: MIT');
  out(`// 이음 스크립트 ${VERSION}이(가) ${file}에서 만든 코드입니다. 직접 고치지 말고 원본을 고치세요.`);
  out('pragma solidity ^0.8.24;');
  out('');
  for (const l of BASE.split('\n')) out(l);
  const usedTemplates = new Set();
  const seenContracts = new Map();
  const info = [];

  for (const c of ast.contracts) {
    if (seenContracts.has(c.name)) err(`계약 이름 '${c.name}'이(가) 겹쳐요.`, c);
    seenContracts.set(c.name, true);
    const names = { [solName(c.name)]: c.name };
    const states = new Map(), events = new Map(), funcs = new Map();
    let init = null, use = null;
    const taken = new Set(['owner']);
    const declare = (map, m, what) => {
      if (map.has(m.name) || states.has(m.name) && map !== states || funcs.has(m.name) && map !== funcs || events.has(m.name) && map !== events)
        return err(`이름 '${m.name}'이(가) 이미 있어요.`, m);
      if (taken.has(m.name)) return err(`'${m.name}'은(는) ${m.name === 'owner' ? '주인(owner)으로 이미 있는' : '템플릿이 이미 쓰는'} 이름이에요. 다른 이름을 쓰세요.`, m);
      map.set(m.name, m); names[solName(m.name)] = m.name;
    };
    for (const m of c.members) if (m.m === 'use') {
      if (use) { err('사용(use)은 계약마다 하나만 쓸 수 있어요.', m); continue; }
      const key = TEMPLATE_KO[m.name] || m.name;
      if (!TEMPLATES[key]) { err(`'${m.name}' 템플릿은 없어요. Token(토큰)·Nft(엔에프티)를 쓸 수 있어요.`, m); continue; }
      use = { ...m, key, tpl: TEMPLATES[key] };
      for (const n of use.tpl.taken) taken.add(n);
    }
    for (const m of c.members) {
      if (m.m === 'state') {
        declare(states, m);
        if (m.type.k === 'list' && !simple(m.type.elem)) err('목록(list)에는 숫자·정수·참거짓·주소·글만 담을 수 있어요.', m.type);
      } else if (m.m === 'event') {
        declare(events, m);
        for (const p of m.params) { if (!simple(p.type)) err('사건(event) 값에는 표·목록을 쓸 수 없어요.', p); names[solName(p.name)] = p.name; }
      } else if (m.m === 'func') declare(funcs, m);
      else if (m.m === 'init') { if (init) err('처음(init)은 하나만 쓸 수 있어요.', m); init = m; }
    }

    // ---- 식 검사와 변환 ----
    function fnCtx(f, isInit) {
      return { f, isInit, view: f.kind === 'view', payable: !!f.payable, locals: [new Map(f.params.map(p => [p.name, { type: p.type, param: true }]))], paid: false, hasPay: false };
    }
    const lookup = (ctx, name) => { for (let i = ctx.locals.length - 1; i >= 0; i--) if (ctx.locals[i].has(name)) return ctx.locals[i].get(name); return null; };

    function ex(x, ctx) { // → [solidity, type]
      switch (x.e) {
        case 'num': {
          if (x.unit) return [`${x.v} ether`, NUM];
          return [x.v, LIT];
        }
        case 'str': return [solString(x.v), TEXT];
        case 'bool': return [String(x.v), BOOL];
        case 'addr': return [checksum(x.v), ADDR];
        case 'id': {
          const l = lookup(ctx, x.name);
          if (l) return [solName(x.name), l.type];
          if (states.has(x.name)) return [solName(x.name), states.get(x.name).type];
          switch (x.name) {
            case 'sender': return ['msg.sender', ADDR];
            case 'value':
              if (!ctx.payable) err('보낸금액(value)은 입금(payable) 기능에서만 쓸 수 있어요.', x);
              return ['msg.value', NUM];
            case 'now': return ['block.timestamp', NUM];
            case 'balance': return ['address(this).balance', NUM];
            case 'owner': return ['owner', ADDR];
          }
          if (funcs.has(x.name) || events.has(x.name)) err(`'${x.name}'은(는) 값이 아니라 기능·사건이에요.`, x);
          else err(`'${x.name}'을(를) 찾을 수 없어요. 저장값·매개변수·변수로 먼저 만들어 주세요.`, x);
          return ['0', null];
        }
        case 'index': {
          const [o, ot] = ex(x.obj, ctx); const [i, it] = ex(x.idx, ctx);
          if (ot?.k === 'map') { if (!same(ot.key, it)) err(`표의 열쇠는 ${show(ot.key)}인데 ${show(it)}을(를) 넣었어요.`, x.idx); return [`${o}[${i}]`, ot.val]; }
          if (ot?.k === 'list') { if (!same(NUM, it)) err('목록의 자리 번호는 숫자(number)여야 해요.', x.idx); return [`${o}[${i}]`, ot.elem]; }
          if (ot) err(`${show(ot)}에는 [ ]를 쓸 수 없어요. 표·목록에만 써요.`, x);
          return ['0', null];
        }
        case 'member': {
          const [o, ot] = ex(x.obj, ctx);
          if (x.name === 'length' && ot?.k === 'list') return [`${o}.length`, NUM];
          if (x.name === 'balance' && ot?.k === 'address') return [`${o}.balance`, NUM];
          if (ot) err(`${show(ot)}에는 '.${x.name}'이(가) 없어요.`, x);
          return ['0', null];
        }
        case 'call': return call(x, ctx, false);
        case 'un': {
          const [v, t] = ex(x.x, ctx);
          if (x.op === 'not') { if (t && t.k !== 'bool') err(`아님(not)은 참거짓에만 써요. 지금 값은 ${show(t)}이에요.`, x); return [`!(${v})`, BOOL]; }
          if (t?.k === 'number') err('숫자(number)는 음수가 없어요. 음수가 필요하면 정수(int)를 쓰세요.', x);
          else if (t && !numeric(t)) err(`${show(t)}에는 -를 쓸 수 없어요.`, x);
          return [`-(${v})`, t?.k === 'lit' ? LIT : t];
        }
        case 'bin': {
          const [l, lt] = ex(x.l, ctx); const [r, rt] = ex(x.r, ctx);
          if (x.op === 'and' || x.op === 'or') {
            for (const [t, at] of [[lt, x.l], [rt, x.r]]) if (t && t.k !== 'bool') err(`${x.op === 'and' ? '그리고(and)' : '또는(or)'} 양쪽은 참거짓이어야 해요. 지금 값은 ${show(t)}이에요.`, at);
            return [`(${l} ${x.op === 'and' ? '&&' : '||'} ${r})`, BOOL];
          }
          if (x.op === '==' || x.op === '!=') {
            if (lt && rt && !same(lt, rt)) err(`${show(lt)}와(과) ${show(rt)}은(는) 비교할 수 없어요.`, x);
            if (lt && (lt.k === 'map' || lt.k === 'list')) err('표·목록은 통째로 비교할 수 없어요.', x);
            if (lt?.k === 'text') return [`(keccak256(bytes(${l})) ${x.op} keccak256(bytes(${r})))`, BOOL];
            return [`(${l} ${x.op} ${r})`, BOOL];
          }
          if (lt && !numeric(lt)) err(`'${x.op}'는 숫자에만 쓸 수 있어요. 왼쪽 값은 ${show(lt)}이에요.`, x.l);
          if (rt && !numeric(rt)) err(`'${x.op}'는 숫자에만 쓸 수 있어요. 오른쪽 값은 ${show(rt)}이에요.`, x.r);
          if (lt && rt && numeric(lt) && numeric(rt) && !same(lt, rt)) err('숫자(number)와 정수(int)는 섞어 계산할 수 없어요.', x);
          const t = lt?.k === 'lit' ? rt : lt;
          if (['<', '<=', '>', '>='].includes(x.op)) return [`(${l} ${x.op} ${r})`, BOOL];
          return [`(${l} ${x.op} ${r})`, t?.k === 'lit' || !t ? (lt?.k === 'lit' && rt?.k === 'lit' ? LIT : t) : t];
        }
      }
      throw new Error('알 수 없는 식 ' + x.e);
    }

    function call(x, ctx, asStmt) {
      const args = () => x.args.map(a => ex(a, ctx));
      if (x.callee.e === 'member') {
        const name = x.callee.name;
        const [o, ot] = ex(x.callee.obj, ctx);
        if (name === 'push' && ot?.k === 'list') {
          if (!asStmt) err('추가(push)는 문장으로만 써요.', x);
          if (ctx.view) err('보기(view) 기능에서는 목록에 추가할 수 없어요.', x);
          checkStateWrite(x.callee.obj, ctx, x);
          const a = args(); if (a.length !== 1) err('추가(push)에는 값 하나를 넣어요.', x);
          else if (!same(ot.elem, a[0][1])) err(`이 목록에는 ${show(ot.elem)}만 넣을 수 있어요.`, x.args[0]);
          return [`${o}.push(${a[0]?.[0] ?? ''})`, null];
        }
        if (ot) err(`${show(ot)}에는 '${name}' 기능이 없어요.`, x);
        return ['0', null];
      }
      const name = x.callee.name === '발행' ? 'mint' : x.callee.name;
      const a = args();
      if (use && use.tpl.fns[name] && !funcs.has(name)) {
        const spec = use.tpl.fns[name];
        if (ctx.view) err('보기(view) 기능에서는 발행(mint)할 수 없어요.', x);
        if (ctx.paid) err('보내기(pay) 뒤에는 저장값을 바꿀 수 없어요. 저장값을 먼저 바꾸고 마지막에 보내세요.', x);
        if (a.length !== spec.params.length) err(`발행(mint)에는 값 ${spec.params.length}개(${spec.params.map(k => KO_TYPE[k]).join(', ')})를 넣어요.`, x);
        else a.forEach(([, t], i) => { if (!same(T(spec.params[i]), t)) err(`발행(mint)의 ${i + 1}번째 값은 ${KO_TYPE[spec.params[i]]}이어야 해요.`, x.args[i]); });
        return [`${spec.sol}(${a.map(v => v[0]).join(', ')})`, spec.ret ? T(spec.ret) : null];
      }
      const f = funcs.get(x.callee.name);
      if (!f) { err(lookup(ctx, x.callee.name) || states.has(x.callee.name) ? `'${x.callee.name}'은(는) 부를 수 있는 기능이 아니에요.` : `'${x.callee.name}' 기능을 찾을 수 없어요.`, x); return ['0', null]; }
      if (ctx.view && f.kind !== 'view') err(`보기(view) 기능에서는 공개(public) 기능 '${f.name}'을(를) 부를 수 없어요.`, x);
      if (f.payable) err(`입금(payable) 기능 '${f.name}'은(는) 안에서 부를 수 없어요.`, x);
      if (f.onlyOwner || f.body.some(hasPayDeep)) err(`'${f.name}'은(는) 주인만·보내기가 있어 안에서 부를 수 없어요.`, x);
      if (ctx.paid && f.kind !== 'view') err('보내기(pay) 뒤에는 저장값을 바꾸는 기능을 부를 수 없어요.', x);
      if (a.length !== f.params.length) err(`'${f.name}'에는 값 ${f.params.length}개를 넣어요.`, x);
      else a.forEach(([, t], i) => { if (!same(f.params[i].type, t)) err(`'${f.name}'의 ${i + 1}번째 값은 ${show(f.params[i].type)}이어야 해요.`, x.args[i]); });
      if (!asStmt && !f.ret) err(`'${f.name}'은(는) 돌려주는 값이 없어요.`, x);
      return [`${solName(f.name)}(${a.map(v => v[0]).join(', ')})`, f.ret];
    }

    function rootState(t) { while (t.e === 'index' || t.e === 'member') t = t.obj; return t.e === 'id' ? t.name : null; }
    function checkStateWrite(target, ctx, at) {
      const r = rootState(target); if (!r || lookup(ctx, r)) return;
      if (states.has(r)) {
        if (ctx.view) err('보기(view) 기능에서는 저장값을 바꿀 수 없어요.', at);
        if (ctx.paid) err('보내기(pay) 뒤에는 저장값을 바꿀 수 없어요. 저장값을 먼저 바꾸고 마지막에 보내세요(재진입 방지).', at);
      }
    }
    function hasPayDeep(s) { return s.s === 'pay' || (s.then || []).some(hasPayDeep) || (s.else || []).some(hasPayDeep) || (s.body || []).some(hasPayDeep); }
    function returnsDeep(body) { return body.some(s => s.s === 'return' && s.value || (s.then || []).length && returnsDeep(s.then) || (s.else || []).length && returnsDeep(s.else) || (s.body && returnsDeep(s.body))); }

    function stmts(body, ctx, ind) {
      ctx.locals.push(new Map());
      for (const s of body) st(s, ctx, ind);
      ctx.locals.pop();
    }
    function st(s, ctx, ind) {
      const pad = ' '.repeat(ind);
      switch (s.s) {
        case 'let': {
          if (!simple(s.type)) err('변수(let)에는 숫자·정수·참거짓·주소·글만 쓸 수 있어요.', s);
          if (lookup(ctx, s.name) || states.has(s.name)) err(`이름 '${s.name}'이(가) 이미 있어요.`, s);
          const [v, t] = ex(s.value, ctx);
          if (!same(s.type, t)) err(`'${s.name}'은(는) ${show(s.type)}인데 ${show(t)}을(를) 넣었어요.`, s.value);
          ctx.locals[ctx.locals.length - 1].set(s.name, { type: s.type });
          names[solName(s.name)] = s.name;
          return out(`${pad}${solType(s.type, 'memory')} ${solName(s.name)} = ${v};`, s);
        }
        case 'assign': {
          const [tv, tt] = ex(s.target, ctx);
          const r = s.target.e === 'id' ? lookup(ctx, s.target.name) : null;
          if (r?.loop) err('반복 변수는 바꿀 수 없어요.', s);
          if (s.target.e === 'id' && !r && !states.has(s.target.name)) { /* ex가 이미 알림 */ }
          else if (s.target.e === 'id' && ['sender', 'value', 'now', 'balance', 'owner'].includes(s.target.name) && !r && !states.has(s.target.name)) err(`'${s.target.name}'은(는) 바꿀 수 없어요.`, s);
          checkStateWrite(s.target, ctx, s);
          if (tt && (tt.k === 'map' || tt.k === 'list')) err('표·목록은 통째로 바꿀 수 없어요. 칸 하나씩 넣으세요.', s);
          const [v, t] = ex(s.value, ctx);
          if (s.op !== '=' && tt && !numeric(tt)) err(`'${s.op}'는 숫자에만 쓸 수 있어요.`, s);
          if (!same(tt, t)) err(`${show(tt)} 자리에 ${show(t)}을(를) 넣을 수 없어요.`, s.value);
          return out(`${pad}${tv} ${s.op} ${v};`, s);
        }
        case 'require': {
          const [c, t] = ex(s.cond, ctx);
          if (t && t.k !== 'bool') err(`확인(require)의 조건은 참거짓이어야 해요. 지금 값은 ${show(t)}이에요.`, s.cond);
          return out(`${pad}require(${c}, ${solString(s.msg ?? '조건이 맞지 않아요')});`, s);
        }
        case 'emit': {
          const e = events.get(s.name);
          if (ctx.view) err('보기(view) 기능에서는 기록(emit)할 수 없어요.', s);
          const a = s.args.map(x => ex(x, ctx));
          if (!e) { err(`사건 '${s.name}'을(를) 찾을 수 없어요. 계약 안에 사건(event)으로 먼저 만들어 주세요.`, s); return; }
          if (a.length !== e.params.length) err(`사건 '${e.name}'에는 값 ${e.params.length}개를 넣어요.`, s);
          else a.forEach(([, t], i) => { if (!same(e.params[i].type, t)) err(`사건 '${e.name}'의 ${i + 1}번째 값은 ${show(e.params[i].type)}이어야 해요.`, s.args[i]); });
          return out(`${pad}emit ${solName(e.name)}(${a.map(v => v[0]).join(', ')});`, s);
        }
        case 'pay': {
          if (ctx.view) err('보기(view) 기능에서는 보낼 수 없어요.', s);
          if (ctx.isInit) err('처음(init)에서는 보낼 수 없어요.', s);
          const [to, tt] = ex(s.to, ctx); const [am, at] = ex(s.amount, ctx);
          if (tt && tt.k !== 'address') err(`보내기(pay)의 받는이는 주소여야 해요. 지금 값은 ${show(tt)}이에요.`, s.to);
          if (at && !(at.k === 'number' || at.k === 'lit')) err(`보내기(pay)의 금액은 숫자(number)여야 해요. 지금 값은 ${show(at)}이에요.`, s.amount);
          ctx.paid = true; ctx.hasPay = true;
          return out(`${pad}_ieumPay(${to}, ${am});`, s);
        }
        case 'return': {
          const f = ctx.f;
          if (ctx.isInit) { if (s.value) err('처음(init)은 값을 돌려줄 수 없어요.', s); return out(`${pad}return;`, s); }
          if (!s.value) { if (f.ret) err(`'${f.name}'은(는) ${show(f.ret)}을(를) 돌려줘야 해요.`, s); return out(`${pad}return;`, s); }
          const [v, t] = ex(s.value, ctx);
          if (!f.ret) err(`'${f.name}'은(는) 돌려주는 타입이 없어요. 이름 뒤에 -> 타입을 쓰세요.`, s);
          else if (!same(f.ret, t)) err(`'${f.name}'은(는) ${show(f.ret)}을(를) 돌려줘야 하는데 ${show(t)}이에요.`, s.value);
          return out(`${pad}return ${v};`, s);
        }
        case 'if': {
          const [c, t] = ex(s.cond, ctx);
          if (t && t.k !== 'bool') err(`만약(if)의 조건은 참거짓이어야 해요. 지금 값은 ${show(t)}이에요.`, s.cond);
          out(`${pad}if (${c}) {`, s);
          const before = ctx.paid; stmts(s.then, ctx, ind + 4); const afterThen = ctx.paid;
          if (s.else) { ctx.paid = before; out(`${pad}} else {`, s); stmts(s.else, ctx, ind + 4); ctx.paid = ctx.paid || afterThen; }
          return out(`${pad}}`, s);
        }
        case 'for': {
          if (s.from.e !== 'num' || s.to.e !== 'num' || s.from.unit || s.to.unit) { err('반복(for) 범위는 0..10처럼 숫자로 정해야 해요(무한 반복 방지).', s); return; }
          const a = BigInt(s.from.v), b = BigInt(s.to.v);
          if (b <= a) err('반복 범위의 끝은 시작보다 커야 해요. 끝 숫자는 포함하지 않아요.', s);
          if (b - a > 1000n) err('반복은 한 번에 1,000번까지만 할 수 있어요.', s);
          if (lookup(ctx, s.name) || states.has(s.name)) err(`이름 '${s.name}'이(가) 이미 있어요.`, s);
          const v = solName(s.name); names[v] = s.name;
          out(`${pad}for (uint256 ${v} = ${s.from.v}; ${v} < ${s.to.v}; ${v}++) {`, s);
          ctx.locals.push(new Map([[s.name, { type: NUM, loop: true }]]));
          stmts(s.body, ctx, ind + 4);
          ctx.locals.pop();
          return out(`${pad}}`, s);
        }
        case 'expr': {
          const [v] = call(s.expr, ctx, true);
          return out(`${pad}${v};`, s);
        }
      }
    }
    function params(ps, ctx) {
      return ps.map(p => {
        if (p.type.k === 'map') err('매개변수에는 표(map)를 쓸 수 없어요.', p);
        if (p.type.k === 'list' && !simple(p.type.elem)) err('목록 매개변수에는 숫자·정수·참거짓·주소·글만 담을 수 있어요.', p);
        names[solName(p.name)] = p.name;
        return `${solType(p.type, 'memory')} ${solName(p.name)}`;
      }).join(', ');
    }

    // ---- 계약 출력 ----
    const tplArgs = [];
    if (use) {
      usedTemplates.add(use.key);
      const given = new Map();
      for (const a of use.args) {
        const spec = use.tpl.args.find(s => s.key === a.key || s.ko === a.key);
        if (!spec) { err(`${use.key} 템플릿에는 '${a.key}' 설정이 없어요. ${use.tpl.args.map(s => `${s.key}(${s.ko})`).join('·')}를 쓸 수 있어요.`, a); continue; }
        if (given.has(spec.key)) err(`'${a.key}' 설정이 겹쳐요.`, a);
        if (spec.type === 'text' ? a.value.e !== 'str' : a.value.e !== 'num' || a.value.unit || a.value.v.includes('.')) err(`'${a.key}'에는 ${spec.type === 'text' ? '"글자"' : '숫자'}를 바로 써 주세요.`, a);
        given.set(spec.key, a.value);
      }
      for (const s of use.tpl.args) {
        const v = given.get(s.key);
        if (!v) err(`${use.key} 템플릿에는 '${s.key}(${s.ko})' 설정이 필요해요.`, use);
        tplArgs.push(v ? (v.e === 'str' ? solString(v.v) : v.v) : s.type === 'text' ? '""' : '0');
      }
    }
    out('');
    out(`contract ${solName(c.name)} is ${use ? use.tpl.base : 'IeumBase'} {${note(c.name)}`, c);
    for (const m of states.values()) out(`    ${solType(m.type)} public ${solName(m.name)};${note(m.name)}`, m);
    for (const e of events.values()) out(`    event ${solName(e.name)}(${e.params.map(p => `${solType(p.type)} ${solName(p.name)}`)
      .join(', ')});${note(e.name)}`, e);
    if (init || use) {
      const ctx = fnCtx(init || { params: [], body: [] }, true);
      const ps = init ? params(init.params, ctx) : '';
      if (init?.onlyOwner) err('처음(init)에는 주인만(only owner)을 쓸 수 없어요.', init);
      out('', init);
      out(`    constructor(${ps})${init?.payable ? ' payable' : ''}${use ? ` ${use.tpl.base}(${tplArgs.join(', ')})` : ''} {`, init || use);
      if (init) stmts(init.body, ctx, 8);
      out('    }', init || use);
    }
    for (const f of funcs.values()) {
      const ctx = fnCtx(f, false);
      if (f.kind === 'view' && f.payable) err('보기(view) 기능에는 입금(payable)을 쓸 수 없어요.', f);
      if (f.ret && !simple(f.ret) && f.ret.k !== 'list') err('돌려주는 값에는 표(map)를 쓸 수 없어요.', f.ret);
      const ps = params(f.params, ctx);
      const startLine = lines.length;
      out('', f);
      out('', f);
      const bodyStart = lines.length;
      stmts(f.body, ctx, 8);
      if (f.ret && !returnsDeep(f.body)) err(`'${f.name}'은(는) ${show(f.ret)}을(를) 돌려줘야 하는데 돌려주기(return)가 없어요.`, f);
      const mods = [f.kind === 'view' ? 'view' : f.payable ? 'payable' : '', f.onlyOwner ? 'onlyOwner' : '', ctx.hasPay ? 'nonReentrant' : ''].filter(Boolean).join(' ');
      lines[startLine + 1] = { text: `    function ${solName(f.name)}(${ps}) public${mods ? ' ' + mods : ''}${f.ret ? ` returns (${solType(f.ret, 'memory')})` : ''} {${note(f.name)}`, src: f.line };
      if (bodyStart === lines.length) { /* 빈 기능 */ }
      out('    }', f);
    }
    out('}', c);
    info.push({ name: c.name, solName: solName(c.name), names });
  }

  if (errors.length) return { ok: false, errors: errors.sort((a, b) => a.line - b.line || a.col - b.col).map(e => e.toJSON()) };
  // 템플릿 원본은 BASE 바로 뒤에 넣는다.
  const head = lines.findIndex(l => l.text === '}') + 1;
  const tpl = [...usedTemplates].flatMap(k => TEMPLATES[k].src.flatMap(s => ['', ...s.split('\n')])).map(text => ({ text, src: 0 }));
  lines.splice(head, 0, ...tpl);
  return { ok: true, errors: [], solidity: lines.map(l => l.text).join('\n') + '\n', lineMap: lines.map(l => l.src), contracts: info };
}

// solc(solc-js 모듈: node의 require('solc') 또는 브라우저 wrapper)로 바이트코드·ABI까지 만든다.
export function compile(src, { solc, file = 'main.ieum' } = {}) {
  const r = toSolidity(src, { file });
  if (!r.ok) return r;
  if (!solc) throw new Error('solc가 필요해요.');
  const input = { language: 'Solidity', sources: { 'Main.sol': { content: r.solidity } }, settings: { ...SOLC_SETTINGS, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } };
  const res = JSON.parse(solc.compile(JSON.stringify(input)));
  const diags = (res.errors || []).map(e => {
    const genLine = e.sourceLocation ? r.solidity.slice(0, e.sourceLocation.start).split('\n').length : 0;
    return { severity: e.severity, line: r.lineMap[genLine - 1] || 0, col: 0, message: e.message, solidity: e.formattedMessage };
  });
  const errors = diags.filter(d => d.severity === 'error');
  if (errors.length) return { ok: false, errors, warnings: [], solidity: r.solidity };
  const contracts = {};
  for (const c of r.contracts) {
    const o = res.contracts['Main.sol'][c.solName];
    contracts[c.name] = { solName: c.solName, abi: o.abi, bytecode: '0x' + o.evm.bytecode.object, names: c.names };
  }
  return { ok: true, errors: [], warnings: diags.filter(d => d.severity !== 'error'), solidity: r.solidity, contracts, compiler: `solc ${solc.version()}`, settings: SOLC_SETTINGS };
}
