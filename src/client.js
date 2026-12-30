// IEUM 체인 개발자 클라이언트: ieum1(양자내성) 계정으로 계약을 배포·호출하고 IEUM을 보냅니다.
// 체인 v12부터 0x 서명(메타마스크·Hardhat 기본 서명)으로는 계약 배포·호출이 안 되므로, 이 클라이언트가 서명을 맡습니다.
// 조회(eth_call·eth_getBalance 등)는 표준 RPC라 ethers·viem 그대로 써도 됩니다.
import {
  accountFromMnemonic, accountFromSeed, evmAlias, isPqAddress, quoteFee,
  signContractCall, signTransfer, ML_DSA44_SIGNATURE_HEX, EVM_ADDRESS,
} from './pq.js';

export const DEFAULT_RPC = 'https://irpc.aah.name';
export const CHAIN_ID = 21004;
const GWEI = 1_000_000_000n;
const hexOf = v => `0x${BigInt(v).toString(16)}`;

/** 계정 없이 RPC 한 번 부르기(조회용). */
export async function rpcCall(rpcUrl, method, params = [], { headers = {}, fetch: fetchImpl = globalThis.fetch } = {}) {
  const res = await fetchImpl(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const body = await res.json().catch(() => ({}));
  if (body.error) { const e = new Error(`${method}: ${body.error.message || '오류'}`); e.code = body.error.code; e.data = body.error.data; throw e; }
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  return body.result;
}

export class IeumClient {
  /**
   * @param {{account:{address:string,publicKey:Uint8Array,secretKey:Uint8Array}, rpcUrl?:string, headers?:Record<string,string>, fetch?:typeof fetch}} options
   */
  constructor({ account, rpcUrl = DEFAULT_RPC, headers = {}, fetch: fetchImpl = globalThis.fetch } = {}) {
    if (!account?.address || !isPqAddress(account.address)) throw new Error('ieum1 계정이 필요해요(IeumClient.fromMnemonic 등).');
    this.account = account;
    this.rpcUrl = rpcUrl;
    this.headers = headers;
    this.fetch = fetchImpl;
  }
  static fromMnemonic(phrase, options = {}) { return new IeumClient({ ...options, account: accountFromMnemonic(phrase) }); }
  static fromSeed(seedHex, options = {}) { return new IeumClient({ ...options, account: accountFromSeed(seedHex) }); }

  /** 내 ieum1 주소 */
  get address() { return this.account.address; }
  /** 계약에서 보이는 내 주소(msg.sender) */
  get evmAddress() { return evmAlias(this.account.address); }

  async rpc(method, params = []) {
    return rpcCall(this.rpcUrl, method, params, { headers: this.headers, fetch: this.fetch });
  }
  async balanceOf(address) { return BigInt(await this.rpc('eth_getBalance', [address, 'latest'])); }
  /** 내 잔액(ieum1 + 계약 별칭에 잠시 머문 몫) */
  async balance() {
    const [own, alias] = await Promise.all([this.balanceOf(this.address), this.balanceOf(this.evmAddress)]);
    return own + alias;
  }
  async nonce() { return Number(BigInt(await this.rpc('eth_getTransactionCount', [this.address, 'pending']))); }
  async feeQuote() {
    try { return (await this.rpc('ieum_feeQuote', [{ address: this.address }])) || {}; }
    catch { return {}; }
  }
  async sendSigned(signed) {
    return (await this.rpc('ieum_sendSignedTransaction', [signed.tx])) || signed.hash;
  }
  async waitForReceipt(hash, { timeoutMs = 120_000, intervalMs = 2_000 } = {}) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const receipt = await this.rpc('eth_getTransactionReceipt', [hash]).catch(() => null);
      if (receipt) {
        if (receipt.status && receipt.status !== '0x1') { const e = new Error(`거래가 실패했어요(${hash}).`); e.receipt = receipt; throw e; }
        return receipt;
      }
      await new Promise(r => setTimeout(r, intervalMs));
    }
    throw new Error(`아직 블록에 담기지 않았어요(${hash}). 잠시 후 다시 확인하세요.`);
  }

  /** IEUM 보내기(받는 주소: ieum1… 또는 0x…). value는 wei(10^18 = 1 IEUM). */
  async transfer(to, value, { wait = true } = {}) {
    const target = String(to || '').trim();
    if (!isPqAddress(target) && !EVM_ADDRESS.test(target)) throw new Error('받는 주소는 ieum1… 또는 0x… 여야 해요.');
    const [nonce, quote] = await Promise.all([this.nonce(), this.feeQuote()]);
    const signed = signTransfer(this.account, { to: target, value: BigInt(value), nonce, fee: quoteFee(quote, ML_DSA44_SIGNATURE_HEX) });
    const hash = await this.sendSigned(signed);
    return { hash, receipt: wait ? await this.waitForReceipt(hash) : null };
  }

  /** 가스 추정(계약 별칭 기준) + 서명·calldata 바이트 요금만큼 가스를 더 잡습니다(웹 지갑과 같은 계산). */
  async prepare({ to = '', data = '0x', value = 0n, gasLimit }) {
    const [quote, nonce] = await Promise.all([this.feeQuote(), this.nonce()]);
    const rate = BigInt(quote.baseFeePerByte || GWEI), gasPrice = rate > GWEI ? rate : GWEI;
    let limit = gasLimit ? BigInt(gasLimit) : null;
    if (!limit) {
      const req = { from: this.evmAddress, data, value: hexOf(value) };
      if (to) req.to = to;
      let estimated;
      try { estimated = BigInt(await this.rpc('eth_estimateGas', [req])); }
      catch (e) { throw new Error(`실행하면 되돌려져요: ${e.message}`); }
      const byteFee = quoteFee(quote, ML_DSA44_SIGNATURE_HEX, BigInt(String(data).replace(/^0x/, '').length));
      limit = estimated * 12n / 10n + (byteFee + gasPrice - 1n) / gasPrice;
    }
    return { nonce, gasLimit: limit, gasPrice };
  }

  /** 계약 배포. data = 바이트코드(+ 생성자 인자 ABI 인코딩). 결과의 address가 새 계약 주소예요. */
  async deploy({ data, value = 0n, gasLimit } = {}) {
    if (!/^0x[0-9a-fA-F]+$/.test(String(data || ''))) throw new Error('배포할 바이트코드(0x…)가 필요해요.');
    const { nonce, gasLimit: limit, gasPrice } = await this.prepare({ data, value, gasLimit });
    const signed = signContractCall(this.account, { to: '', value: BigInt(value), nonce, data, gasLimit: limit, gasPrice });
    const hash = await this.sendSigned(signed);
    const receipt = await this.waitForReceipt(hash);
    if (!receipt.contractAddress) throw new Error(`배포 영수증에 계약 주소가 없어요(${hash}).`);
    return { address: receipt.contractAddress, hash, receipt };
  }
  /** 계약 함수 실행(상태 변경). data = ABI 인코딩한 calldata. */
  async send({ to, data = '0x', value = 0n, gasLimit, wait = true } = {}) {
    if (!EVM_ADDRESS.test(String(to || ''))) throw new Error('계약 주소(0x…)가 필요해요.');
    const { nonce, gasLimit: limit, gasPrice } = await this.prepare({ to, data, value, gasLimit });
    const signed = signContractCall(this.account, { to, value: BigInt(value), nonce, data, gasLimit: limit, gasPrice });
    const hash = await this.sendSigned(signed);
    return { hash, receipt: wait ? await this.waitForReceipt(hash) : null };
  }
  /** 계약 읽기(eth_call, 내 계약 별칭 주소로). */
  async call({ to, data = '0x', value = 0n, block = 'latest' } = {}) {
    return this.rpc('eth_call', [{ from: this.evmAddress, to, data, value: hexOf(value) }, block]);
  }
}
