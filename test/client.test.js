import test from 'node:test';
import assert from 'node:assert/strict';
import { IeumClient, rpcCall } from '../src/client.js';
import { accountFromMnemonic, evmAlias, isPqAddress, verifyTransaction, quoteFee, ML_DSA44_SIGNATURE_HEX } from '../src/pq.js';

const PHRASE = 'test test test test test test test test test test test junk';

// 같은 복구 문구 → 웹 지갑(iem.aah.name)과 같은 주소(매니저 lib/pq-browser.js로 확인한 값).
test('복구 문구에서 웹 지갑과 같은 ieum1 주소·계약 별칭을 만든다', () => {
  const a = accountFromMnemonic(PHRASE);
  assert.ok(isPqAddress(a.address));
  assert.equal(a.address, 'ieum1q9mywptqhw8p4mwg2u3sxq22upc6ftrw9nxxwlp0rgzw3e78ve6v55eawy6');
  assert.equal(evmAlias(a.address), '0x4d82ca73d48323ffb1e3b49177b6cd44c31015a6');
  assert.throws(() => accountFromMnemonic('too short phrase'), /단어/);
});

function mockRpc(overrides = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ url, method, params, headers: init.headers });
    const table = {
      eth_getTransactionCount: '0x7',
      ieum_feeQuote: { baseFeePerByte: '2000000000' },
      eth_estimateGas: '0x186a0',
      eth_getBalance: '0xde0b6b3a7640000',
      ieum_sendSignedTransaction: '0x' + 'ab'.repeat(32),
      eth_getTransactionReceipt: { status: '0x1', contractAddress: '0x' + '42'.repeat(20) },
      eth_call: '0x01',
      ...overrides,
    };
    const result = typeof table[method] === 'function' ? table[method](params) : table[method];
    if (result instanceof Error) return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: result.message } }) };
    return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
  };
  return { fetch, calls };
}

test('배포: 별칭으로 가스 추정 → 바이트 요금 더함 → ieum1 PqEvm 서명 → 영수증의 계약 주소', async () => {
  const m = mockRpc();
  const c = IeumClient.fromMnemonic(PHRASE, { rpcUrl: 'http://rpc.test', fetch: m.fetch, headers: { 'x-api-key': 'k' } });
  const r = await c.deploy({ data: '0x6080' });
  assert.equal(r.address, '0x' + '42'.repeat(20));
  const est = m.calls.find(x => x.method === 'eth_estimateGas').params[0];
  assert.equal(est.from, c.evmAddress); assert.equal(est.to, undefined);
  const sent = m.calls.find(x => x.method === 'ieum_sendSignedTransaction').params[0];
  assert.equal(sent.from, c.address); assert.equal(sent.to, ''); assert.equal(sent.nonce, 7);
  assert.equal(sent.action.type, 'pq_evm'); assert.equal(sent.action.data, '6080'); assert.equal(sent.action.gas_price, 2_000_000_000);
  const byteGas = (quoteFee({ baseFeePerByte: '2000000000' }, ML_DSA44_SIGNATURE_HEX, 4n) + 2_000_000_000n - 1n) / 2_000_000_000n;
  assert.equal(BigInt(sent.action.gas_limit), 100_000n * 12n / 10n + byteGas);
  assert.equal(BigInt(sent.fee), BigInt(sent.action.gas_limit) * 2_000_000_000n);
  assert.ok(verifyTransaction(sent), '서명이 검증돼야 함');
  assert.ok(m.calls.every(x => x.url === 'http://rpc.test' && x.headers['x-api-key'] === 'k'));
});

test('계약 호출·읽기·송금', async () => {
  const m = mockRpc();
  const c = IeumClient.fromMnemonic(PHRASE, { rpcUrl: 'http://rpc.test', fetch: m.fetch });
  const to = '0x' + 'Ab'.repeat(20);
  await c.send({ to, data: '0xa9059cbb', value: 5n });
  const sent = m.calls.find(x => x.method === 'ieum_sendSignedTransaction').params[0];
  assert.equal(sent.to, to.toLowerCase()); assert.equal(sent.amount, '5'); assert.ok(verifyTransaction(sent));
  assert.equal(await c.call({ to, data: '0x70a08231' }), '0x01');
  assert.equal(m.calls.find(x => x.method === 'eth_call').params[0].from, c.evmAddress);
  m.calls.length = 0;
  await c.transfer('0x' + 'CD'.repeat(20), 10n ** 15n);
  const t = m.calls.find(x => x.method === 'ieum_sendSignedTransaction').params[0];
  assert.equal(t.to, '0x' + 'cd'.repeat(20), '0x 받는 주소는 소문자로'); assert.equal(t.action, undefined); assert.ok(verifyTransaction(t));
  await assert.rejects(c.transfer('not-an-address', 1n), /받는 주소/);
  assert.equal(await c.balance(), 2n * 10n ** 18n);
});

test('오류: 되돌림·실패 영수증·RPC 오류를 알기 쉽게', async () => {
  const c1 = IeumClient.fromMnemonic(PHRASE, { rpcUrl: 'x', fetch: mockRpc({ eth_estimateGas: new Error('execution reverted: no') }).fetch });
  await assert.rejects(c1.send({ to: '0x' + '11'.repeat(20), data: '0x' }), /되돌려져요/);
  const c2 = IeumClient.fromMnemonic(PHRASE, { rpcUrl: 'x', fetch: mockRpc({ eth_getTransactionReceipt: { status: '0x0' } }).fetch });
  await assert.rejects(c2.send({ to: '0x' + '11'.repeat(20), data: '0x' }), /실패/);
  await assert.rejects(rpcCall('x', 'eth_chainId', [], { fetch: mockRpc({ eth_chainId: new Error('method_not_allowed') }).fetch }), /method_not_allowed/);
  assert.throws(() => new IeumClient({ account: { address: '0x' + '11'.repeat(20) } }), /ieum1/);
});

test('CLI: 옵션이 첫 자리에 와도 읽는다(ieum address --mnemonic-file 파일)', async () => {
  const { execFileSync } = await import('node:child_process');
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const file = `${mkdtempSync(`${tmpdir()}/ieum-`)}/m`;
  writeFileSync(file, PHRASE);
  const out = execFileSync(process.execPath, [new URL('../bin/ieum.js', import.meta.url).pathname, 'address', '--mnemonic-file', file], { encoding: 'utf8', env: { ...process.env, IEUM_MNEMONIC: '' } });
  assert.match(out, /ieum1q9mywptqhw8p4mwg2u3sxq22upc6ftrw9nxxwlp0rgzw3e78ve6v55eawy6/);
  assert.doesNotMatch(out, /test test/, '복구 문구를 출력하지 않음');
});
