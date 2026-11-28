// Fixtures for the Payee Shield: a look-alike address and a zero value Transfer log. FAKE: the look-alike has no key behind it.
// A real attacker grinds for a key whose address matches the ends of the victim's. Here we just write the digits.
import { getAddress, id, toBeHex, zeroPadValue } from 'ethers';

export const TRANSFER_TOPIC = id('Transfer(address,address,uint256)');

/** An address with the same first 4 and last 4 hex digits as `address` and a different middle. */
export function lookalikeAddress(address, seed = 1) {
  const a = getAddress(address.toLowerCase()).slice(2).toLowerCase();
  const middle = a.slice(4, -4).split('').map((c, i) => ((parseInt(c, 16) + 1 + ((i + seed) % 7)) % 16).toString(16)).join('');
  return getAddress(`0x${a.slice(0, 4)}${middle}${a.slice(-4)}`);
}

/** An ERC-20 Transfer log, ready to push into a MockProvider's `logs`. */
export function transferLog({ token, from, to, amount = 0n, blockNumber, index = 0, txHash }) {
  return {
    address: getAddress(token.toLowerCase()),
    topics: [TRANSFER_TOPIC, zeroPadValue(getAddress(from.toLowerCase()), 32), zeroPadValue(getAddress(to.toLowerCase()), 32)],
    data: toBeHex(BigInt(amount), 32),
    index,
    blockNumber,
    transactionHash: txHash ?? `0x${blockNumber.toString(16).padStart(64, '0')}`,
  };
}
