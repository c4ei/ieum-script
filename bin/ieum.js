#!/usr/bin/env node
// ieum 명령: new(예제로 시작) · check(검사만) · build(Solidity·ABI·바이트코드 만들기)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createRequire } from 'node:module';
import { compile, toSolidity, VERSION } from '../src/index.js';

const EXAMPLES = { token: 'memecoin.ieum', templates: 'templates.ieum', nft: 'templates.ieum', escrow: 'escrow.ieum', 저금통: '한글저금통.ieum', piggy: '한글저금통.ieum' };
const [cmd, arg, ...rest] = process.argv.slice(2);
const flag = n => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : null; };
const show = (file, errs) => { for (const e of errs) console.error(`${file}:${e.line}:${e.col} ${e.message}`); };

function help() {
  console.log(`이음 스크립트 ${VERSION}
  ieum new <${Object.keys(EXAMPLES).join('|')}> [파일]   예제로 새 파일 만들기
  ieum check <파일.ieum>                       검사만 하기
  ieum build <파일.ieum> [--out 폴더]           Solidity·ABI·바이트코드 만들기 (기본 폴더 build)`);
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
} else { help(); process.exit(cmd ? 1 : 0); }
