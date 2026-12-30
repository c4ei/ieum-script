// Hardhat(또는 Foundry)으로 컴파일한 계약을 IEUM 체인에 ieum1(양자내성) 서명으로 배포·호출하는 예.
// 실행: IEUM_MNEMONIC="복구 문구 12단어" node deploy.mjs artifacts/contracts/Counter.sol/Counter.json
// 체인 v12부터 0x 서명(Hardhat 기본 계정·메타마스크)으로는 배포·호출이 안 되므로 서명만 IeumClient가 맡습니다.
import { readFileSync } from 'node:fs';
import { Interface } from 'ethers';
import { IeumClient } from 'ieum-script/client';

const artifact = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const iface = new Interface(artifact.abi);
const client = IeumClient.fromMnemonic(process.env.IEUM_MNEMONIC, { rpcUrl: process.env.IEUM_RPC || 'https://irpc.aah.name' });

console.log('보내는 계정', client.address, '· 계약에서 보이는 주소', client.evmAddress);
const { address } = await client.deploy({ data: artifact.bytecode + iface.encodeDeploy([]).slice(2) });
console.log('배포한 계약', address);

// 예: Counter.increment() 호출 후 count() 읽기
if (iface.getFunction('increment', []) && iface.getFunction('count', [])) {
  await client.send({ to: address, data: iface.encodeFunctionData('increment') });
  const [count] = iface.decodeFunctionResult('count', await client.call({ to: address, data: iface.encodeFunctionData('count') }));
  console.log('count =', count.toString());
}
