#!/usr/bin/env node
// ieum 명령: new(예제로 시작) · check(검사만) · build(Solidity·ABI·바이트코드 만들기)
// 0.2.0: account(새 ieum1 계정) · address · balance · deploy(ieum1 양자내성 서명으로 배포)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createRequire } from 'node:module';
import { compile, toSolidity, VERSION } from '../src/index.js';
import { IeumClient, DEFAULT_RPC, rpcCall } from '../src/client.js';
import { Interface, Wallet, formatEther, parseEther } from 'ethers';

const EXAMPLES = { token: 'memecoin.ieum', templates: 'templates.ieum', nft: 'templates.ieum', escrow: 'escrow.ieum', 저금통: '한글저금통.ieum', piggy: '한글저금통.ieum' };
const [cmd, arg, ...rest] = process.argv.slice(2);
// 옵션은 어디에 와도 읽는다(ieum address --mnemonic-file 파일처럼 첫 자리에 와도).
const argv = process.argv.slice(3);
const flag = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const show = (file, errs) => { for (const e of errs) console.error(`${file}:${e.line}:${e.col} ${e.message}`); };

function help() {
  console.log(`이음 스크립트 ${VERSION}
  ieum new <${Object.keys(EXAMPLES).join('|')}> [파일]   예제로 새 파일 만들기
  ieum check <파일.ieum>                       검사만 하기
  ieum build <파일.ieum> [--out 폴더]           Solidity·ABI·바이트코드 만들기 (기본 폴더 build)

  체인(IEUM, chainId 21004) — 복구 문구는 IEUM_MNEMONIC 환경변수나 --mnemonic-file 파일로 넘겨요(화면에 찍지 않아요)
  ieum account new                             새 ieum1 계정(복구 문구) 만들기
  ieum address                                 내 ieum1 주소와 계약에서 보이는 주소(0x)
  ieum balance [주소]                          잔액(IEUM)
  ieum deploy <파일.ieum|.sol.json|artifact.json> [--contract 이름] [--args '[1,"a"]'] [--value IEUM]
                                               ieum1 양자내성 서명으로 배포 (기본 RPC ${DEFAULT_RPC}, --rpc로 바꾸기)`);
}
function mnemonic() {
  const file = flag('--mnemonic-file');
  const phrase = file ? readFileSync(file, 'utf8') : process.env.IEUM_MNEMONIC;
  if (!phrase || !phrase.trim()) { console.error('복구 문구가 필요해요: IEUM_MNEMONIC 환경변수 또는 --mnemonic-file 파일'); process.exit(1); }
  return phrase;
}
const client = () => IeumClient.fromMnemonic(mnemonic(), { rpcUrl: flag('--rpc') || process.env.IEUM_RPC || DEFAULT_RPC });
const fmt = wei => formatEther(wei).replace(/\.0$/, '');
// .ieum은 그 자리에서 컴파일하고, JSON은 ieum build 결과나 Hardhat·Foundry 산출물(abi + bytecode)을 받습니다.
function loadArtifact(file, name) {
  if (file.endsWith('.ieum')) {
    const solc = createRequire(import.meta.url)('solc');
    const r = compile(readFileSync(file, 'utf8'), { solc, file: basename(file) });
    if (!r.ok) { show(file, r.errors); process.exit(1); }
    const names = Object.keys(r.contracts);
    const pick = name || names[names.length - 1];
    if (!r.contracts[pick]) { console.error(`계약 ${pick}이(가) 없어요. 있는 계약: ${names.join(', ')}`); process.exit(1); }
    return { name: pick, ...r.contracts[pick] };
  }
  const j = JSON.parse(readFileSync(file, 'utf8'));
  const bytecode = typeof j.bytecode === 'string' ? j.bytecode : j.bytecode?.object;
  if (!j.abi || !bytecode) { console.error('abi와 bytecode가 든 JSON이어야 해요(ieum build·Hardhat·Foundry 산출물).'); process.exit(1); }
  return { name: j.contractName || basename(file), abi: j.abi, bytecode: bytecode.startsWith('0x') ? bytecode : `0x${bytecode}` };
}

if (cmd === 'new') {
  const ex = EXAMPLES[arg];
  if (!ex) { help(); process.exit(1); }
  const out = rest[0] || `${arg}.ieum`;
  if (existsSync(out)) { console.error(`${out}이(가) 이미 있어요.`); process.exit(1); }
  writeFileSync(out, readFileSync(new URL(`../examples/${ex}`, import.meta.url)));
  console.log(`${out}을(를) 만들었어요. 다음: ieum build ${out}`);
} else if (cmd === 'check' && arg) {
  const r = toSolidity(readFileSync(arg, 'utf8'), { file: basename(arg) });
  if (!r.ok) { show(arg, r.errors); process.exit(1); }
  console.log(`${arg}: 문제없어요 (계약 ${r.contracts.map(c => c.name).join(', ')})`);
} else if (cmd === 'build' && arg) {
  const solc = createRequire(import.meta.url)('solc');
  const r = compile(readFileSync(arg, 'utf8'), { solc, file: basename(arg) });
  if (!r.ok) { show(arg, r.errors); process.exit(1); }
  for (const w of r.warnings) console.warn(`${arg}:${w.line} 경고: ${w.message}`);
  const dir = flag('--out') || 'build';
  mkdirSync(dir, { recursive: true });
  const base = basename(arg).replace(/\.ieum$/, '');
  writeFileSync(join(dir, `${base}.sol`), r.solidity);
  for (const [name, c] of Object.entries(r.contracts))
    writeFileSync(join(dir, `${base}.${name}.json`), JSON.stringify({ contractName: name, compiler: r.compiler, settings: r.settings, ...c }, null, 2) + '\n');
  console.log(`${dir}/${base}.sol 과 계약 ${Object.keys(r.contracts).length}개의 ABI·바이트코드를 만들었어요.`);
} else if (cmd === 'account' && arg === 'new') {
  const w = Wallet.createRandom();
  const c = IeumClient.fromMnemonic(w.mnemonic.phrase);
  console.log(`새 계정을 만들었어요.
  ieum1 주소: ${c.address}
  계약에서 보이는 주소: ${c.evmAddress}
  복구 문구(아무에게도 보여 주지 말고 안전한 곳에 적어 두세요):
  ${w.mnemonic.phrase}
같은 문구를 iem.aah.name 웹 지갑에서 불러오면 같은 주소가 나와요. 배포 수수료로 쓸 IEUM을 이 ieum1 주소로 조금 받아 오세요.`);
} else if (cmd === 'address') {
  const c = client();
  console.log(`ieum1 주소: ${c.address}\n계약에서 보이는 주소(msg.sender): ${c.evmAddress}`);
} else if (cmd === 'balance') {
  const rpcUrl = flag('--rpc') || process.env.IEUM_RPC || DEFAULT_RPC;
  if (arg && !arg.startsWith('--')) {
    console.log(`${fmt(BigInt(await rpcCall(rpcUrl, 'eth_getBalance', [arg, 'latest'])))} IEUM`);
  } else { const c = client(); console.log(`${fmt(await c.balance())} IEUM (${c.address})`); }
} else if (cmd === 'deploy' && arg && !arg.startsWith('--')) {
  const art = loadArtifact(arg, flag('--contract'));
  const iface = new Interface(art.abi);
  const inputs = (iface.deploy?.inputs || []).map(i => `${i.name || '_'}:${i.type}`).join(', ');
  let data;
  try { data = iface.encodeDeploy(flag('--args') ? JSON.parse(flag('--args')) : []); }
  catch (e) { console.error(`생성자 인자가 맞지 않아요. 필요한 인자: (${inputs || '없음'}) → --args '[...]' 로 넘겨 주세요.`); process.exit(1); }
  const c = client();
  console.log(`배포 중… 계약 ${art.name} · 보내는 계정 ${c.address}`);
  try {
    const r = await c.deploy({ data: art.bytecode + data.slice(2), value: flag('--value') ? parseEther(flag('--value')) : 0n });
    console.log(`배포했어요.\n  계약 주소: ${r.address}\n  거래: ${r.hash}\n  탐색기: https://iem.aah.name/address/${r.address}`);
  } catch (e) { console.error(`배포하지 못했어요: ${e.message}`); process.exit(1); }
} else { help(); process.exit(cmd ? 1 : 0); }
