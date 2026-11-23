// A simulated chain for tests and demos: a vault that follows the frozen check order, a registry, and an RPC that
// verifies signed transactions, enforces nonce order and same-nonce replacement. It is NOT a chain.
export { MockProvider } from './mock-provider.js';
export { MockVault } from './mock-vault.js';
export { MockRegistry, MockRevert } from './mock-registry.js';
export { lookalikeAddress, transferLog, TRANSFER_TOPIC } from './shield-fixtures.js';
