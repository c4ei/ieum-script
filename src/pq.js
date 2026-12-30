// IEUM 양자내성(ieum1, ML-DSA-44) 계정과 서명. IEUM Core(pq.rs)·웹 지갑(ieum-pq.js)·ieum-wallet과 같은 규칙입니다.
// 체인 v12(높이 100)부터 계약 배포·호출은 ieum1 계정의 PqEvm 거래로만 받습니다.
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { sha256, sha512 } from '@noble/hashes/sha2';
import { sha3_256, keccak_256 } from '@noble/hashes/sha3';
import { hmac } from '@noble/hashes/hmac';
import { pbkdf2 } from '@noble/hashes/pbkdf2';

const enc = new TextEncoder();
const HRP = 'ieum';
const CONTEXT = enc.encode('ieum-v1');
const ADDRESS_DOMAIN = enc.encode('IEUM-PQ-ADDR-V1');
const ACTION_DOMAIN = enc.encode('IEUM-TX-ACTION-V1');
const EVM_ALIAS_DOMAIN = enc.encode('IEUM-PQ-EVM-V1');
const SEED_DOMAIN = enc.encode('IEUM-PQ-WALLET-SEED-V1');

export const PQ_ADDRESS = /^ieum1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{59}$/;
export const EVM_ADDRESS = /^0x[0-9a-f]{40}$/i;

// 수수료(Core fee_market.rs와 같은 식). 노드 요금이 올라도 거절되지 않게 50%를 더 냅니다.
const BASE_BYTES = 200n, FLOOR_FEE_PER_BYTE = 1_000_000_000n, MIN_FEE = 21_000n, BPS = 10_000n;
export const ML_DSA44_SIGNATURE_HEX = 2n * (1312n + 2420n);
export function quoteFee(quote, signatureHex = ML_DSA44_SIGNATURE_HEX, actionBytes = 0n) {
  const rate = BigInt(quote?.baseFeePerByte ?? FLOOR_FEE_PER_BYTE);
  const perByte = rate > FLOOR_FEE_PER_BYTE ? rate : FLOOR_FEE_PER_BYTE;
  const discount = BigInt(Math.min(Math.max(Number(quote?.discountBps) || 0, 0), 10_000));
  const full = (BASE_BYTES + signatureHex + actionBytes) * perByte * (BPS - discount);
  const fee = (((full + BPS - 1n) / BPS) * 3n + 1n) / 2n;
  return fee > MIN_FEE ? fee : MIN_FEE;
}

/** 32바이트 시드(hex)로 ieum1 계정을 만듭니다. */
export function accountFromSeed(seedHex) {
  const hex = String(seedHex || '').trim().replace(/^0x/i, '');
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('시드는 64자리 hex(32바이트)여야 합니다.');
  const { publicKey, secretKey } = ml_dsa44.keygen(fromHex(hex));
  return { address: pqAddress(publicKey), publicKey, secretKey };
}
/** 복구 문구(BIP-39 영어 12·24단어)로 ieum1 계정을 만듭니다. 웹 지갑·설치형 지갑과 같은 주소가 나옵니다. */
export function accountFromMnemonic(phrase) {
  const normalized = String(phrase || '').trim().toLowerCase().replace(/\s+/g, ' ').normalize('NFKD');
  const words = normalized.split(' ');
  if (![12, 15, 18, 21, 24].includes(words.length)) throw new Error('복구 문구는 12·15·18·21·24단어여야 합니다.');
  const bip39Seed = pbkdf2(sha512, enc.encode(normalized), enc.encode('mnemonic'), { c: 2048, dkLen: 64 });
  return accountFromSeed(toHex(hmac(sha512, SEED_DOMAIN, bip39Seed).slice(0, 32)));
}
export function pqAddress(publicKey) {
  if (publicKey.length !== 1312) throw new Error('ML-DSA-44 공개키 길이가 잘못되었습니다.');
  return bech32mEncode(HRP, concat(Uint8Array.of(1), sha3_256(concat(ADDRESS_DOMAIN, Uint8Array.of(1), publicKey))));
}
export function isPqAddress(value) {
  if (!PQ_ADDRESS.test(String(value || ''))) return false;
  try { const { hrp, payload } = bech32mDecode(value); return hrp === HRP && payload.length === 33 && (payload[0] === 1 || payload[0] === 2); }
  catch { return false; }
}
/** ieum1 계정이 계약을 부를 때 계약에서 보이는 0x 주소(msg.sender). */
export function evmAlias(address) {
  if (!isPqAddress(address)) throw new Error('ieum1 주소가 아닙니다.');
  const { payload } = bech32mDecode(address);
  return `0x${toHex(keccak_256(concat(EVM_ALIAS_DOMAIN, payload))).slice(-40)}`;
}

function actionBytes(action) {
  if (!action || action.type === 'transfer') return new Uint8Array();
  if (action.type === 'pq_evm') return concat(ACTION_DOMAIN, Uint8Array.of(10), text(action.data), u64(BigInt(action.gas_limit)), u64(BigInt(action.gas_price)));
  throw new Error(`지원하지 않는 거래 종류: ${action.type}`);
}
const signingBytes = tx => concat(text(tx.from), text(tx.to), u128(BigInt(tx.amount)), u128(BigInt(tx.fee)), u64(BigInt(tx.nonce)), actionBytes(tx.action));
export const transactionId = tx => `0x${toHex(sha256(concat(signingBytes(tx), enc.encode(tx.signature))))}`;

/** ieum1 → ieum1/0x 일반 송금. raw는 ieum_sendSignedTransaction에 넣는 JSON 문자열입니다. */
export function signTransfer(account, { to, value, nonce, fee, action }) {
  let target = String(to || '').trim();
  // 0x 받는 주소는 소문자로(체인은 대소문자 섞인 0x 받는 주소를 거절합니다).
  if (EVM_ADDRESS.test(target)) target = target.toLowerCase();
  if (BigInt(nonce) > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('nonce가 너무 큽니다.');
  const tx = { from: account.address, to: target, amount: BigInt(value).toString(), fee: BigInt(fee).toString(), nonce: Number(nonce) };
  if (action && action.type !== 'transfer') tx.action = action;
  const signature = ml_dsa44.sign(signingBytes(tx), account.secretKey, { context: CONTEXT });
  const signed = { ...tx, signature: toHex(concat(account.publicKey, signature)) };
  return { raw: JSON.stringify(signed), tx: signed, hash: transactionId(signed) };
}
/** ieum1 계정의 계약 배포(to 없음)·호출(PqEvm). fee = gasLimit × gasPrice, 쓰고 남은 가스는 돌려받습니다. */
export function signContractCall(account, { to = '', value = 0n, nonce, data = '0x', gasLimit, gasPrice }) {
  const hex = String(data || '0x').replace(/^0x/i, '').toLowerCase();
  if (!/^([0-9a-f]{2})*$/.test(hex)) throw new Error('calldata가 올바른 hex가 아닙니다.');
  const target = String(to || '').toLowerCase();
  if (target && !EVM_ADDRESS.test(target)) throw new Error('계약 주소는 0x 주소여야 합니다.');
  const action = { type: 'pq_evm', data: hex, gas_limit: Number(gasLimit), gas_price: Number(gasPrice) };
  if (!Number.isSafeInteger(action.gas_limit) || !Number.isSafeInteger(action.gas_price) || action.gas_limit <= 0 || action.gas_price <= 0)
    throw new Error('gasLimit·gasPrice가 올바르지 않습니다.');
  return signTransfer(account, { to: target, value, nonce, fee: BigInt(gasLimit) * BigInt(gasPrice), action });
}
/** 서명 검증(시험·감사용). */
export function verifyTransaction(signed) {
  const sig = fromHex(signed.signature);
  const publicKey = sig.slice(0, 1312), signature = sig.slice(1312);
  if (pqAddress(publicKey) !== signed.from) return false;
  const { signature: _omit, ...tx } = signed;
  return ml_dsa44.verify(signature, signingBytes(tx), publicKey, { context: CONTEXT });
}

function text(value) { const bytes = enc.encode(value); return concat(u64(BigInt(bytes.length)), bytes); }
function u64(value) { const out = new Uint8Array(8); new DataView(out.buffer).setBigUint64(0, value); return out; }
function u128(value) { if (value < 0n || value >= 1n << 128n) throw new Error('금액 범위를 벗어났습니다.'); return concat(u64(value >> 64n), u64(value & 0xffff_ffff_ffff_ffffn)); }
function concat(...parts) { const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }
export function toHex(bytes) { return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''); }
export function fromHex(hex) { const h = String(hex).replace(/^0x/i, ''); if (h.length % 2) throw new Error('hex 길이 오류'); return Uint8Array.from(h.match(/../g) || [], b => parseInt(b, 16)); }

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l', BECH32M = 0x2bc830a3;
function polymod(values) { const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]; let chk = 1; for (const v of values) { const top = chk >>> 25; chk = ((chk & 0x1ffffff) << 5) ^ v; for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= gen[i]; } return chk >>> 0; }
const hrpExpand = hrp => { const c = [...hrp].map(x => x.charCodeAt(0)); return [...c.map(x => x >> 5), 0, ...c.map(x => x & 31)]; };
function convertBits(data, from, to, pad) { let acc = 0, bits = 0; const out = [], max = (1 << to) - 1; for (const v of data) { acc = (acc << from) | v; bits += from; while (bits >= to) { bits -= to; out.push((acc >> bits) & max); } } if (pad && bits > 0) out.push((acc << (to - bits)) & max); else if (!pad && (bits >= from || ((acc << (to - bits)) & max))) throw new Error('bech32m 패딩 오류'); return out; }
function bech32mEncode(hrp, payload) { const data = convertBits(payload, 8, 5, true), mod = polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ BECH32M; return `${hrp}1${[...data, ...Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31)].map(v => CHARSET[v]).join('')}`; }
function bech32mDecode(value) { const lower = value.toLowerCase(); if (value !== lower) throw new Error('bech32m 대문자'); const split = lower.lastIndexOf('1'); const hrp = lower.slice(0, split); const data = [...lower.slice(split + 1)].map(c => { const i = CHARSET.indexOf(c); if (i < 0) throw new Error('bech32m 문자 오류'); return i; }); if (polymod([...hrpExpand(hrp), ...data]) !== BECH32M) throw new Error('bech32m 체크섬 오류'); return { hrp, payload: Uint8Array.from(convertBits(data.slice(0, -6), 5, 8, false)) }; }
