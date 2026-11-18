// SIMULATED registry that follows IPayeeRegistry exactly. Used by tests and by mock mode.
import { getAddress, ZeroAddress, ZeroHash } from 'ethers';

export class MockRevert extends Error {
  constructor(name, args = []) {
    super(`reverted: ${name}`);
    this.name = 'MockRevert';
    this.revertName = name;
    this.revertArgs = args;
  }
}

export class MockRegistry {
  constructor({ address }) {
    this.address = getAddress(address);
    this.records = new Map(); // nameHash -> { payee, displayName }
  }

  /** msg.sender registers an unclaimed name. Returns events to emit. */
  register(sender, nameHash, displayName) {
    if (nameHash === ZeroHash) throw new MockRevert('EmptyName');
    if (this.records.has(nameHash)) throw new MockRevert('NameTaken');
    const payee = getAddress(sender);
    this.records.set(nameHash, { payee, displayName });
    return [{ name: 'PayeeRegistered', args: { nameHash, payee, displayName } }];
  }

  transferName(sender, nameHash, newPayee) {
    const rec = this.records.get(nameHash);
    if (!rec || rec.payee !== getAddress(sender)) throw new MockRevert('NotNameOwner');
    if (newPayee === ZeroAddress) throw new MockRevert('ZeroAddress');
    const to = getAddress(newPayee);
    const from = rec.payee;
    rec.payee = to;
    return [{ name: 'PayeeTransferred', args: { nameHash, from, to } }];
  }

  payeeOf(nameHash) {
    return this.records.get(nameHash)?.payee ?? ZeroAddress;
  }

  /** 0 NoRecord, 1 Match, 2 Mismatch */
  check(nameHash, payee) {
    const rec = this.records.get(nameHash);
    if (!rec) return 0;
    return rec.payee === getAddress(payee) ? 1 : 2;
  }
}
