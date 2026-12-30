# Hardhat 프로젝트에서 IEUM 체인에 배포하기

IEUM 체인은 EVM(cancun)이라 Solidity·Hardhat·Foundry로 만든 계약이 그대로 돌아요.
다만 체인 v12부터 **계약 배포·호출 서명은 ieum1(양자내성, ML-DSA-44) 계정만** 받아서,
Hardhat 기본 계정이나 메타마스크(0x 서명)로는 보낼 수 없어요. 컴파일은 Hardhat으로, 서명·전송은 `ieum-script/client`로 하면 됩니다.

```bash
npm i ieum-script ethers
npx ieum account new                 # 새 ieum1 계정(복구 문구) — 또는 iem.aah.name 웹 지갑의 문구
export IEUM_MNEMONIC="복구 문구 12단어"
npx hardhat compile
npx ieum deploy artifacts/contracts/Counter.sol/Counter.json   # 가장 간단한 배포
node deploy.mjs artifacts/contracts/Counter.sol/Counter.json   # 스크립트로 배포·호출
```

- 수수료로 쓸 IEUM이 ieum1 주소에 조금 있어야 해요(웹 지갑 "첫 IEUM 받기" 또는 Threads 이벤트).
- 계약 안의 `msg.sender`는 ieum1 주소의 별칭(0x)이에요. `npx ieum address`로 확인하세요.
- 읽기(`eth_call`, 잔액, 로그)는 표준 RPC라 ethers·viem·Hardhat 네트워크 설정(`https://irpc.aah.name`, chainId 21004)으로 그대로 됩니다.
