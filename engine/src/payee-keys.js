// Reads the PayeeKeys contract (the on-chain hash of a payee's post-quantum public key). View calls only.
import { Interface, getAddress } from 'ethers';

export const PAYEE_KEYS_ABI = [
  'function keyOf(bytes32 nameHash) view returns (bytes32 active, bytes32 pending, uint64 pendingAt, uint64 committedAt, bool locked)',
  'function CHANGE_DELAY() view returns (uint64)',
];
const ZERO = '0x' + '00'.repeat(32);

export class PayeeKeysClient {
  constructor({ address, rpc }) {
    this.address = getAddress(address);
    this.rpc = rpc;
    this.iface = new Interface(PAYEE_KEYS_ABI);
  }

  /** @returns {{active: string|null, pending: string|null, pendingAt: number, committedAt: number, locked: boolean}} */
  async keyOf(nameHash) {
    const out = await this.rpc.call({ to: this.address, data: this.iface.encodeFunctionData('keyOf', [nameHash]) });
    const [active, pending, pendingAt, committedAt, locked] = this.iface.decodeFunctionResult('keyOf', out);
    return {
      active: active === ZERO ? null : active,
      pending: pending === ZERO ? null : pending,
      pendingAt: Number(pendingAt),
      committedAt: Number(committedAt),
      locked,
    };
  }
}
