import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import solc from 'solc';
import { parseEther } from 'ethers';
import { compile } from '../src/index.js';
import { chain } from './evm.js';

const ex = f => compile(readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8'), { solc, file: f });
const fn = (c, ko) => Object.entries(c.names).find(([, v]) => v === ko)[0];

test('예제 4개가 경고 없이 컴파일된다', () => {
  for (const f of ['memecoin.ieum', 'templates.ieum', 'escrow.ieum', '한글저금통.ieum']) {
    const r = ex(f);
    assert.equal(r.ok, true, f + JSON.stringify(r.errors));
    assert.deepEqual(r.warnings, [], f);
  }
});

test('예제 1: 직접 만든 토큰', async () => {
  const c = ex('memecoin.ieum').contracts.MemeCoin;
  const ch = await chain(); const [a, b] = ch.wallets;
  const t = await ch.deploy(c, [1000]);
  const logs = await t.send('send', [b.address, 300]);
  assert.equal(logs[0].name, 'Sent');
  assert.equal(await t.call('balanceOf', [a.address]), 700n);
  assert.equal(await t.call('balanceOf', [b.address]), 300n);
  await assert.rejects(t.send('send', [a.address, 301], { from: b }), /잔액 부족/);
  assert.equal(await t.call('owner'), a.address);
});

test('예제 2: Token·Nft 템플릿', async () => {
  const r = ex('templates.ieum');
  const ch = await chain(); const [a, b] = ch.wallets;
  const coin = await ch.deploy(r.contracts.MemeCoin);
  assert.equal(await coin.call('name'), '밈코인');
  assert.equal(await coin.call('decimals'), 18n);
  assert.equal(await coin.call('balanceOf', [a.address]), parseEther('1000000'));
  await coin.send('transfer', [b.address, parseEther('5')]);
  assert.equal(await coin.call('balanceOf', [b.address]), parseEther('5'));
  await coin.send('approve', [a.address, parseEther('2')], { from: b });
  await coin.send('transferFrom', [b.address, a.address, parseEther('2')]);
  await assert.rejects(coin.send('transferFrom', [b.address, a.address, 1n]), /허락된 양이 모자라요/);

  const nft = await ch.deploy(r.contracts.HealthBadge);
  await nft.send('award', [b.address, 'ipfs://badge-1']);
  assert.equal(await nft.call('ownerOf', [1n]), b.address);
  assert.equal(await nft.call('tokenURI', [1n]), 'ipfs://badge-1');
  assert.equal(await nft.call('supportsInterface', ['0x80ac58cd']), true);
  await assert.rejects(nft.send('award', [b.address, 'x'], { from: b }), /주인만 할 수 있어요/);
  await nft.send('transferFrom', [b.address, a.address, 1n], { from: b });
  assert.equal(await nft.call('ownerOf', [1n]), a.address);
});

test('예제 3: 에스크로는 확인하면 판매자에게 보낸다', async () => {
  const c = ex('escrow.ieum').contracts.Escrow;
  const ch = await chain(); const [buyer, seller, other] = ch.wallets;
  const price = parseEther('3');
  const e = await ch.deploy(c, [seller.address, price], { from: buyer });
  await assert.rejects(e.send('deposit', [], { from: other, value: price }), /구매자만 입금/);
  await assert.rejects(e.send('deposit', [], { from: buyer, value: 1n }), /금액이 다름/);
  await e.send('deposit', [], { from: buyer, value: price });
  const before = await ch.balance(seller.address);
  await e.send('confirm', [], { from: buyer });
  assert.equal(await ch.balance(seller.address) - before, price);
  await assert.rejects(e.send('confirm', [], { from: buyer }), /확인할 수 없음/);
});

test('예제 4: 한글 저금통', async () => {
  const c = ex('한글저금통.ieum').contracts['저금통'];
  const ch = await chain(); const [owner, kid] = ch.wallets;
  const p = await ch.deploy(c);
  const logs = await p.send(fn(c, '넣기'), [], { from: kid, value: parseEther('2') });
  assert.equal(c.names[logs[0].name], '넣음');
  assert.equal(await p.call(fn(c, '내가넣은돈'), [kid.address]), parseEther('2'));
  await assert.rejects(p.send(fn(c, '넣기'), [], { from: kid }), /0보다 많이 넣어 주세요/);
  await assert.rejects(p.send(fn(c, '꺼내기'), [1n], { from: kid }), /주인만 할 수 있어요/);
  await assert.rejects(p.send(fn(c, '꺼내기'), [parseEther('3')]), /모인 돈이 모자라요/);
  const before = await ch.balance(owner.address);
  await p.send(fn(c, '꺼내기'), [parseEther('2')]);
  assert.ok(await ch.balance(owner.address) > before);
  assert.equal(await p.call(fn(c, '모인돈')), 0n);
});

test('한글 낱말 모두: 반복·변수·만약·목록·이음 단위·토큰 템플릿', async () => {
  const src = `계약 반장선거 {
  사용 토큰(이름: "표", 기호: "VOTE", 발행량: 100)
  후보: 목록[주소]
  공개 등록() {
    확인(후보.길이 < 10, "후보가 너무 많아요")
    후보.추가(보낸사람)
  }
  보기 세기(n: 숫자) -> 숫자 {
    변수 합: 숫자 = 0
    반복 i 범위 0..5 {
      만약 i < n 그리고 아님 (i == 3) {
        합 += i
      } 아니면 {
        합 += 0
      }
    }
    돌려주기 합
  }
  공개 상(누구: 주소) 주인만 {
    발행(누구, 1)
  }
  보기 참가비() -> 숫자 {
    돌려주기 0.5 이음
  }
}`;
  const r = compile(src, { solc });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const c = r.contracts['반장선거'];
  const ch = await chain(); const [a, b] = ch.wallets;
  const v = await ch.deploy(c);
  await v.send(fn(c, '등록'), [], { from: b });
  assert.equal(await v.call(fn(c, '후보'), [0n]), b.address);
  assert.equal(await v.call(fn(c, '세기'), [5n]), 0n + 1n + 2n + 4n);
  assert.equal(await v.call(fn(c, '참가비')), parseEther('0.5'));
  await v.send(fn(c, '상'), [b.address]);
  assert.equal(await v.call('balanceOf', [b.address]), 1n);
  assert.equal(await v.call('symbol'), 'VOTE');
});
