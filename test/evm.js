// 시험용 작은 EVM(ethereumjs, Cancun). 계약을 배포하고 부르며, 실패하면 revert 이유를 돌려준다.
import { VM } from '@ethereumjs/vm';
import { Common, Chain, Hardfork } from '@ethereumjs/common';
import { LegacyTransaction } from '@ethereumjs/tx';
import { Account, Address, hexToBytes, bytesToHex } from '@ethereumjs/util';
import { Interface, Wallet, parseEther } from 'ethers';

export async function chain() {
  const common = new Common({ chain: Chain.Mainnet, hardfork: Hardfork.Cancun });
  const vm = await VM.create({ common });
  const wallets = [1, 2, 3].map(i => new Wallet('0x' + String(i).padStart(64, '0')));
  for (const w of wallets) await vm.stateManager.putAccount(Address.fromString(w.address), new Account(0n, parseEther('1000')));
  async function run(w, to, data, value = 0n) {
    const nonce = (await vm.stateManager.getAccount(Address.fromString(w.address))).nonce;
    const tx = LegacyTransaction.fromTxData({ nonce, gasPrice: 10n, gasLimit: 8_000_000n, to: to ? Address.fromString(to) : undefined, value, data: hexToBytes(data) }, { common })
      .sign(hexToBytes(w.privateKey));
    const r = await vm.runTx({ tx, skipBlockGasLimitValidation: true });
    return r;
  }
  const reason = ret => { try { return new Interface(['error Error(string)']).decodeErrorResult('Error', bytesToHex(ret)).at(0); } catch { return 'revert'; } };
  return {
    wallets,
    async balance(addr) { return (await vm.stateManager.getAccount(Address.fromString(addr)))?.balance ?? 0n; },
    async deploy(c, args = [], { from = wallets[0], value = 0n } = {}) {
      const iface = new Interface(c.abi);
      const r = await run(from, null, c.bytecode + iface.encodeDeploy(args).slice(2), value);
      if (r.execResult.exceptionError) throw new Error('배포 실패: ' + reason(r.execResult.returnValue));
      const address = r.createdAddress.toString();
      const self = {
        address, iface,
        async send(fn, args = [], { from = wallets[0], value = 0n } = {}) {
          const res = await run(from, address, iface.encodeFunctionData(fn, args), value);
          if (res.execResult.exceptionError) throw new Error(reason(res.execResult.returnValue));
          return res.receipt.logs.map(([a, topics, data]) => { try { return iface.parseLog({ topics: topics.map(bytesToHex), data: bytesToHex(data) }); } catch { return null; } }).filter(Boolean);
        },
        async call(fn, args = [], { from = wallets[0] } = {}) {
          const res = await vm.evm.runCall({ caller: Address.fromString(from.address), to: Address.fromString(address), data: hexToBytes(iface.encodeFunctionData(fn, args)), gasLimit: 8_000_000n });
          if (res.execResult.exceptionError) throw new Error(reason(res.execResult.returnValue));
          const out = iface.decodeFunctionResult(fn, bytesToHex(res.execResult.returnValue));
          return out.length === 1 ? out[0] : out;
        },
      };
      return self;
    },
  };
}
