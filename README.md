# 이음 스크립트 (IEUM Script)

**한글로도 쓰는 쉬운 스마트 계약 언어.** `.ieum` 파일을 Solidity 0.8로 바꾼 뒤 검증된 `solc`로 컴파일해서 [IEUM Chain](https://github.com/c4ei/ieum-chain)(chainId 21004)이나 다른 EVM 체인에 배포합니다.

- 세미콜론, `function`, `uint256`, `msg.sender` 같은 낯선 낱말이 없어요.
- 영어 낱말과 한글 낱말을 섞어 써도 돼요. 이름(계약·저장값·기능)도 한글로 지을 수 있어요.
- 오류는 원본 줄 번호와 한국어 문장으로 알려 줘요.
- 무한 반복, 보내기 뒤 저장값 변경(재진입), 음수 숫자 같은 흔한 실수는 컴파일 전에 막아요.
- 만들어진 Solidity도 함께 내주어 감사하거나 Solidity를 배우는 데 쓸 수 있어요.

> 브라우저에서 바로 써 보기: [iem.aah.name/dev](https://iem.aah.name/dev) 개발 놀이터에서 "이음 스크립트"를 고르세요.

## 한글로 쓴 예제

```ieum
계약 저금통 {
  넣은돈: 표[주소 -> 숫자]
  모인돈: 숫자

  사건 넣음(누가: 주소, 얼마: 숫자)

  공개 넣기() 입금 {
    확인(보낸금액 > 0, "0보다 많이 넣어 주세요")
    넣은돈[보낸사람] += 보낸금액
    모인돈 += 보낸금액
    기록 넣음(보낸사람, 보낸금액)
  }

  공개 꺼내기(얼마: 숫자) 주인만 {
    확인(얼마 <= 잔고, "모인 돈이 모자라요")
    모인돈 -= 얼마
    보내기(주인, 얼마)
  }

  보기 내가넣은돈(누구: 주소) -> 숫자 {
    돌려주기 넣은돈[누구]
  }
}
```

같은 계약을 영어 낱말로 쓰면 `contract`, `map[address -> number]`, `public`, `payable`, `require`, `sender`, `value` … 가 됩니다. 예제는 [`examples/`](examples)에 있어요.

## 설치와 명령

```bash
npm install -g github:c4ei/ieum-script
ieum new 저금통          # 예제로 새 파일 만들기 (token · templates · escrow · 저금통)
ieum check 저금통.ieum   # 검사만
ieum build 저금통.ieum   # build/저금통.sol 과 계약별 ABI·바이트코드 JSON
```

라이브러리로 쓰기:

```js
import solc from 'solc';
import { compile, toSolidity } from 'ieum-script';
const r = compile(source, { solc });   // { ok, errors:[{line,col,message}], solidity, contracts:{ 이름: { abi, bytecode, names } } }
```

브라우저용 한 파일 묶음은 `dist/ieum-script.js`(ESM)입니다. `toSolidity`는 solc 없이 돌아가고, 바이트코드는 solc-js(0.8.28)로 만듭니다.

## IEUM 체인에 배포하기 (0.2.0)

IEUM 체인은 체인 v12부터 **계약 배포·호출을 ieum1(양자내성, ML-DSA-44) 서명으로만** 받아요. 메타마스크·Hardhat 기본 계정(0x 서명)으로는 보낼 수 없어서, `ieum` 명령과 `ieum-script/client`가 서명을 맡아요. 같은 복구 문구면 [웹 지갑](https://iem.aah.name/wallet)과 같은 주소가 나와요.

```bash
npx ieum account new                         # 새 ieum1 계정(복구 문구)
export IEUM_MNEMONIC="복구 문구 12단어"        # 또는 --mnemonic-file 파일
npx ieum address                             # ieum1 주소 · 계약에서 보이는 주소(msg.sender)
npx ieum balance
npx ieum deploy examples/memecoin.ieum --args '["1000000"]'
npx ieum deploy artifacts/contracts/Counter.sol/Counter.json   # Hardhat·Foundry 산출물도 그대로
```

코드에서 쓰기:

```js
import { IeumClient } from 'ieum-script/client';
import { Interface } from 'ethers';

const client = IeumClient.fromMnemonic(process.env.IEUM_MNEMONIC);   // 기본 RPC https://irpc.aah.name
const { address } = await client.deploy({ data: bytecode });           // 배포 → 계약 주소
const iface = new Interface(abi);
await client.send({ to: address, data: iface.encodeFunctionData('increment') });   // 상태 변경
const out = await client.call({ to: address, data: iface.encodeFunctionData('count') });  // 읽기
await client.transfer('ieum1…', 10n ** 15n);                           // 0.001 IEUM 보내기
```

- 가스는 계약 별칭 주소로 추정하고, 양자내성 서명·calldata 바이트 요금만큼 더 잡아요(웹 지갑과 같은 계산).
- 계약 안의 `msg.sender`는 ieum1 주소의 별칭(0x)이에요.
- 읽기(`eth_call`, 잔액, 로그)는 표준 RPC라 ethers·viem으로 그대로 됩니다. Hardhat 예제: [examples/hardhat](examples/hardhat).
- 복구 문구는 화면·로그·저장소에 남기지 마세요. `ieum` 명령은 `account new` 말고는 문구를 출력하지 않아요.

## 문법

| 영어 | 한글 | 뜻 | 바뀌는 Solidity |
| --- | --- | --- | --- |
| `contract 이름 { }` | `계약` | 계약 하나 | `contract` |
| `이름: 타입` | | 체인에 저장되는 값 | `public` 상태 변수 |
| `init(...) { }` | `처음` | 배포할 때 한 번 실행 | `constructor` |
| `public 이름(...) { }` | `공개` | 누구나 부르는 기능 | `public` 함수 |
| `view 이름(...) -> 타입 { }` | `보기` | 읽기 전용, 수수료 없음 | `view` 함수 |
| `only owner` | `주인만` | 배포한 사람만 부를 수 있음 | `onlyOwner` |
| `payable` | `입금` | IEUM을 함께 받음 | `payable` |
| `require(조건, "이유")` | `확인` | 아니면 전체 취소 | `require` |
| `event` / `emit` | `사건` / `기록` | 기록 남기기 | `event` / `emit` |
| `pay(받는이, 금액)` | `보내기` | IEUM 보내기(재진입 방지 자동) | `call{value:}` + 가드 |
| `for i in 0..10 { }` | `반복 i 범위 0..10` | 정해진 횟수 반복(끝 숫자 제외, 최대 1,000번) | `for` |
| `let 이름: 타입 = 값` | `변수` | 기능 안의 임시 값 | 지역 변수 |
| `if` / `else` | `만약` / `아니면` | 조건 | `if` / `else` |
| `return 값` | `돌려주기` | 값 돌려주기 | `return` |
| `and` `or` `not` | `그리고` `또는` `아님` | 참거짓 계산 | `&&` `\|\|` `!` |
| `true` `false` | `참` `거짓` | | |
| `use Token(...)` | `사용 토큰(...)` | 표준 템플릿 | 상속 |

**미리 있는 값:** `sender`(보낸사람), `value`(보낸금액), `now`(현재시각), `balance`(잔고: 이 계약이 가진 IEUM), `owner`(주인).
**목록:** `목록.push(값)`(`추가`), `목록.length`(`길이`). **주소 잔액:** `주소값.balance`.

**타입:** `number`(숫자, 음수 없음) · `int`(정수) · `bool`(참거짓) · `address`(주소) · `text`(글) · `map[키 -> 값]`(표) · `list[타입]`(목록). 소수는 없고, 금액은 `1 ieum`, `0.5 이음`처럼 쓰면 wei로 바뀝니다. 0x 주소는 그대로 쓰면 체크섬으로 바꿔 줘요. 글끼리 `==` 비교도 됩니다.

### 템플릿

| 템플릿 | 설정 | 들어 있는 것 | 스크립트에서 |
| --- | --- | --- | --- |
| `Token`(`토큰`) | `name`(이름), `symbol`(기호), `supply`(발행량, 소수점 18자리 단위 전 개수) | ERC-20: `transfer`, `approve`, `transferFrom`, `balanceOf` … | `mint(받는이, 양)`(`발행`) |
| `Nft`(`엔에프티`) | `name`(이름), `symbol`(기호) | ERC-721: `ownerOf`, `tokenURI`, `transferFrom`, `safeTransferFrom` … | `mint(받는이, 주소글)` → 번호 |

모든 계약은 `owner()`(배포한 주소)를 가집니다. 템플릿 코드는 생성된 Solidity 안에 그대로 들어 있어 따로 받을 것이 없어요.

## 한글 이름은 어떻게 바뀌나요?

Solidity와 ABI는 영문 이름만 받기 때문에, 한글 이름은 `k_` + UTF-8 16진수로 바꿉니다(예: `저금통` → `k_eca080eab888ed86b5`). 생성 코드 줄 끝에 원래 이름을 주석으로 남기고, 컴파일 결과의 `names` 표로 원래 이름을 돌려줍니다. 개발 놀이터는 이 표로 기능 이름을 한글로 보여 줘요. 다른 지갑·탐색기에는 바뀐 이름이 보입니다.

## 안전장치와 한계

- 정수 넘침은 Solidity 0.8이 막고, `pay`가 있는 기능에는 재진입 방지를 자동으로 붙입니다. `pay` 뒤에는 저장값을 바꿀 수 없어요.
- 컴파일은 `solc 0.8.28`, 최적화 200, `evmVersion: cancun`입니다.
- 첫 버전(0.1)이라 구조체, 계약 간 호출, 상속, 사용자 오류 타입은 아직 없어요. 큰 금액을 다루는 계약은 생성된 Solidity를 감사받은 뒤 쓰세요.

## 개발

```bash
npm ci
npm test               # 예제를 실제 EVM(ethereumjs, Cancun)에서 배포·호출하고, 오류 문장을 확인
npm run build:browser  # dist/ieum-script.js
```

라이선스: MIT
