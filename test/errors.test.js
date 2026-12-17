import test from 'node:test';
import assert from 'node:assert/strict';
import { toSolidity } from '../src/index.js';

const wrap = body => `contract A {\n${body}\n}`;
const first = src => { const r = toSolidity(src); assert.equal(r.ok, false, '오류가 나야 해요: ' + src); return r.errors[0]; };
const cases = [
  ['없는 이름', wrap('  public f() {\n    x = 1\n  }'), 3, /'x'을\(를\) 찾을 수 없어요/],
  ['보기에서 저장값 바꾸기', wrap('  n: number\n  view f() -> number {\n    n = 2\n    return n\n  }'), 4, /보기\(view\) 기능에서는 저장값을 바꿀 수 없어요/],
  ['보내기 뒤 저장값 변경', wrap('  n: number\n  public f() {\n    pay(sender, 1)\n    n = 1\n  }'), 5, /보내기\(pay\) 뒤에는 저장값을 바꿀 수 없어요/],
  ['정해지지 않은 반복', wrap('  n: number\n  public f() {\n    for i in 0..n {\n    }\n  }'), 4, /숫자로 정해야 해요/],
  ['너무 긴 반복', wrap('  public f() {\n    for i in 0..5000 {\n    }\n  }'), 3, /1,000번까지만/],
  ['입금 아닌데 보낸금액', wrap('  public f() {\n    require(value > 0, "x")\n  }'), 3, /입금\(payable\) 기능에서만/],
  ['타입 섞기', wrap('  n: number\n  public f() {\n    n = "글"\n  }'), 4, /숫자\(number\) 자리에 글\(text\)을\(를\) 넣을 수 없어요/],
  ['숫자 음수', wrap('  n: number\n  public f() {\n    n = -n\n  }'), 4, /음수가 없어요/],
  ['돌려주기 없음', wrap('  view f() -> number {\n  }'), 2, /돌려주기\(return\)가 없어요/],
  ['없는 사건', wrap('  public f() {\n    emit Gone(1)\n  }'), 3, /사건 'Gone'을\(를\) 찾을 수 없어요/],
  ['주인 이름 겹침', wrap('  owner: address'), 2, /주인\(owner\)으로 이미 있는/],
  ['없는 템플릿', wrap('  use Coin'), 2, /'Coin' 템플릿은 없어요/],
  ['템플릿 설정 빠짐', wrap('  use Token(name: "a", symbol: "B")'), 2, /'supply\(발행량\)' 설정이 필요해요/],
  ['비교 이어 쓰기', wrap('  view f(a: number) -> bool {\n    return 1 < a < 3\n  }'), 3, /비교를 두 번 이어 쓸 수 없어요/],
  ['닫히지 않은 글자', wrap('  public f() {\n    require(true, "abc)\n  }'), 3, /닫히지 않았어요/],
  ['잘못된 0x 주소', wrap('  public f() {\n    pay(0x1234, 1)\n  }'), 3, /16진수 40자리/],
  ['소수', wrap('  n: number\n  public f() {\n    n = 1.5\n  }'), 4, /소수는 금액/],
  ['한글 문법 오류', '계약 가 {\n  공개 나() {\n    확인(1, "이유")\n  }\n}', 3, /조건은 참거짓이어야 해요/],
];
for (const [name, src, line, re] of cases) test(`오류: ${name}`, () => {
  const e = first(src);
  assert.match(e.message, re);
  assert.equal(e.line, line, `${name}: ${e.line}줄 ${e.message}`);
});

test('여러 오류를 한 번에 줄 순서대로 알려 준다', () => {
  const r = toSolidity(wrap('  public f() {\n    a = 1\n    b = 2\n  }'));
  assert.deepEqual(r.errors.map(e => e.line), [3, 4]);
});

test('한글 이름은 k_ 로 바꾸고 이름표를 준다', () => {
  const r = toSolidity('계약 가게 {\n  손님수: 숫자\n}');
  assert.equal(r.ok, true);
  assert.match(r.solidity, /contract k_eab080eab28c is IeumBase/);
  assert.equal(r.contracts[0].names.k_eab080eab28c, '가게');
});

test('Solidity 예약어 이름은 뒤에 _를 붙인다', () => {
  const r = toSolidity(wrap('  mapping: number\n  public f(string: number) {\n    mapping = string\n  }'));
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.match(r.solidity, /uint256 public mapping_;/);
  assert.match(r.solidity, /mapping_ = string_;/);
});

test('글 비교는 keccak256으로, 주소는 체크섬으로 바꾼다', () => {
  const r = toSolidity(wrap('  t: text\n  view f() -> bool {\n    return t == "a" and sender != 0xd8da6bf26964af9d7eed9e03e53415d37aa96045\n  }'));
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.match(r.solidity, /keccak256\(bytes\(t\)\) == keccak256\(bytes\("a"\)\)/);
  assert.match(r.solidity, /0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045/);
});
