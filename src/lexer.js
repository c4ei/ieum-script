// 이음 스크립트 낱말 나누기. 한글 예약어는 여기서 영어 표준 낱말로 바꿔, 뒤 단계는 한 가지 낱말만 본다.
import { IeumError } from './errors.js';

export const KO = {
  계약: 'contract', 처음: 'init', 공개: 'public', 보기: 'view', 입금: 'payable',
  확인: 'require', 사건: 'event', 기록: 'emit', 보내기: 'pay', 반복: 'for', 범위: 'in',
  사용: 'use', 돌려주기: 'return', 만약: 'if', 아니면: 'else', 그리고: 'and', 또는: 'or', 아님: 'not',
  참: 'true', 거짓: 'false', 변수: 'let', 보낸사람: 'sender', 보낸금액: 'value', 현재시각: 'now',
  잔고: 'balance', 주인: 'owner', 숫자: 'number', 정수: 'int', 참거짓: 'bool', 주소: 'address',
  글: 'text', 표: 'map', 목록: 'list', 이음: 'ieum', 추가: 'push', 길이: 'length',
};
// '주인만'은 영어 'only owner' 두 낱말이 된다.
const KO_MULTI = { 주인만: ['only', 'owner'] };

export const KEYWORDS = new Set(['contract', 'init', 'public', 'view', 'only', 'payable', 'require', 'event', 'emit',
  'pay', 'for', 'in', 'use', 'return', 'if', 'else', 'and', 'or', 'not', 'true', 'false', 'let']);

const PUNCT = ['->', '..', '+=', '-=', '*=', '/=', '==', '!=', '<=', '>=', '{', '}', '(', ')', '[', ']', ',', ':', '.', '=', '<', '>', '+', '-', '*', '/', '%', ';'];
const isStart = c => /[\p{L}_]/u.test(c);
const isPart = c => /[\p{L}\p{N}_]/u.test(c);

export function lex(src) {
  const out = [];
  let i = 0, line = 1, col = 1;
  const adv = n => { for (let k = 0; k < n; k++) { if (src[i] === '\n') { line++; col = 1; } else col++; i++; } };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n' || c === ' ' || c === '\t' || c === '\r') { adv(1); continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') adv(1); continue; }
    const at = { line, col };
    if (c === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
      let j = i + 2; while (j < src.length && /[0-9a-fA-F]/.test(src[j])) j++;
      if (j - i - 2 !== 40 || isPart(src[j] || ' ')) throw new IeumError('0x 주소는 0x 뒤에 16진수 40자리여야 해요.', at);
      out.push({ t: 'addr', v: src.slice(i + 2, j).toLowerCase(), ...at }); adv(j - i); continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i; while (j < src.length && /[0-9_]/.test(src[j])) j++;
      if (src[j] === '.' && /[0-9]/.test(src[j + 1] || '')) { j++; while (j < src.length && /[0-9_]/.test(src[j])) j++; }
      out.push({ t: 'num', v: src.slice(i, j).replace(/_/g, ''), ...at }); adv(j - i); continue;
    }
    if (c === '"') {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\n') throw new IeumError('글자("…")가 닫히지 않았어요.', at);
        if (src[j] === '\\') { const e = src[j + 1]; s += e === 'n' ? '\n' : e === 't' ? '\t' : e; j += 2; } else s += src[j++];
      }
      if (j >= src.length) throw new IeumError('글자("…")가 닫히지 않았어요.', at);
      out.push({ t: 'str', v: s, ...at }); adv(j + 1 - i); continue;
    }
    if (isStart(c)) {
      let j = i; while (j < src.length && isPart(src[j])) j++;
      const w = src.slice(i, j); adv(j - i);
      if (KO_MULTI[w]) { for (const x of KO_MULTI[w]) out.push({ t: KEYWORDS.has(x) ? 'kw' : 'id', v: x, ...at }); continue; }
      const v = KO[w] || w;
      out.push({ t: KEYWORDS.has(v) ? 'kw' : 'id', v, ...at, raw: w });
      continue;
    }
    const p = PUNCT.find(x => src.startsWith(x, i));
    if (!p) throw new IeumError(`알 수 없는 글자 '${c}'예요.`, at);
    out.push({ t: 'p', v: p, ...at }); adv(p.length);
  }
  out.push({ t: 'eof', v: '', line, col });
  return out;
}
