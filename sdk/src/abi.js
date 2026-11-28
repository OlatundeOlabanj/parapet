// ABI built from the frozen Solidity interfaces. test/abi.test.js parses the .sol files and
// proves every function, event and error here has the same signature (so the same selector or topic).
// Enums are uint8 on the wire.
const RULES = '(uint128 dailyBudget, uint128 perPaymentCap, uint128 approvalThreshold, uint64 expiry)';
const REQ =
  '(address owner, address payee, uint128 amount, bytes32 payeeNameHash, bytes32 invoiceId, bytes32 reasonHash, bytes32 idempotencyKey)';
const RECEIPT =
  '(address owner, address agent, address payee, uint128 amount, uint8 status, uint64 createdAt, uint64 executedAt, bytes32 payeeNameHash, bytes32 invoiceId, bytes32 reasonHash)';

export const VAULT_ABI = [
  `function deposit(uint256 amount)`,
  `function withdraw(uint256 amount)`,
  `function setAgent(address agent, ${RULES} rules)`,
  `function updateRules(address agent, ${RULES} rules)`,
  `function revokeAgent(address agent)`,
  `function setPayeeAllowed(address agent, address payee, bool allowed)`,
  `function approvePayment(bytes32 receiptId)`,
  `function payBySig(${REQ} req, uint256 deadline, bytes signature) returns (bytes32 receiptId, uint8 status, uint8 reason)`,
  `function approvePaymentWithCode(bytes32 receiptId, bytes32 code)`,
  `function withdrawWithCode(uint256 amount, bytes32 code)`,
  `function setHashLock(bytes32 anchor, uint32 length, uint128 threshold, bytes32 code, bytes32 proof)`,
  `function setAgentWithCode(address agent, ${RULES} rules, bytes32 code)`,
  `function updateRulesWithCode(address agent, ${RULES} rules, bytes32 code)`,
  `function setPayeeAllowedWithCode(address agent, address payee, bool allowed, bytes32 code)`,
  `function hashLockOf(address owner) view returns (bytes32 head, uint32 remaining, uint128 threshold)`,
  `function DOMAIN_SEPARATOR() view returns (bytes32)`,
  `function APPROVAL_WINDOW() view returns (uint256)`,
  `function rejectPayment(bytes32 receiptId)`,
  `function pay(${REQ} req) returns (bytes32 receiptId, uint8 status, uint8 reason)`,
  `function previewPay(address agent, ${REQ} req) view returns (uint8 status, uint8 reason)`,
  `function balanceOf(address owner) view returns (uint256)`,
  `function getAgent(address owner, address agent) view returns (${RULES} rules, bool exists, bool revoked)`,
  `function spentToday(address owner, address agent) view returns (uint256)`,
  `function isPayeeAllowed(address owner, address agent, address payee) view returns (bool)`,
  `function getReceipt(bytes32 receiptId) view returns (${RECEIPT})`,
  `function receiptIdFor(address owner, bytes32 idempotencyKey) view returns (bytes32)`,
  `function token() view returns (address)`,
  `function registry() view returns (address)`,
  `event Deposited(address indexed owner, uint256 amount)`,
  `event Withdrawn(address indexed owner, uint256 amount)`,
  `event AgentSet(address indexed owner, address indexed agent, uint128 dailyBudget, uint128 perPaymentCap, uint128 approvalThreshold, uint64 expiry)`,
  `event AgentRevoked(address indexed owner, address indexed agent)`,
  `event PayeeAllowed(address indexed owner, address indexed agent, address indexed payee, bool allowed)`,
  `event PaymentExecuted(bytes32 indexed receiptId, address indexed owner, address indexed agent, address payee, uint128 amount, bytes32 invoiceId, bytes32 reasonHash)`,
  `event PaymentQueued(bytes32 indexed receiptId, address indexed owner, address indexed agent, address payee, uint128 amount, bytes32 invoiceId, bytes32 reasonHash)`,
  `event PaymentApproved(bytes32 indexed receiptId, address indexed owner)`,
  `event PaymentRejected(bytes32 indexed receiptId, address indexed owner)`,
  `event PaymentBlocked(address indexed owner, address indexed agent, bytes32 indexed idempotencyKey, address payee, uint128 amount, uint8 reason, bytes32 reasonHash)`,
  `error UnknownAgent()`,
  `error AgentAlreadyRevoked()`,
  `error InvalidRules()`,
  `error InsufficientVaultBalance()`,
  `error UnknownReceipt()`,
  `error NotPending()`,
  `error ApprovalBlocked(uint8 reason)`,
  `error SignatureExpired()`,
  `error BadSignature()`,
  `error ApprovalExpired()`,
  `event HashLockSet(address indexed owner, bytes32 anchor, uint32 length, uint128 threshold)`,
  `event HashLockUsed(address indexed owner, bytes32 indexed receiptId, uint32 remaining)`,
  `error HashLockRequired()`,
  `error BadHashCode()`,
  `error InvalidHashLock()`,
  `error NoActiveHashLock()`,
  `error LastCodeReserved()`,
  `error AnchorReused()`,
  `error BadHashProof()`,
];

export const REGISTRY_ABI = [
  `function register(bytes32 nameHash, string displayName)`,
  `function transferName(bytes32 nameHash, address newPayee)`,
  `function payeeOf(bytes32 nameHash) view returns (address)`,
  `function check(bytes32 nameHash, address payee) view returns (uint8)`,
  `event PayeeRegistered(bytes32 indexed nameHash, address indexed payee, string displayName)`,
  `event PayeeTransferred(bytes32 indexed nameHash, address indexed from, address indexed to)`,
  `error NameTaken()`,
  `error NotNameOwner()`,
  `error EmptyName()`,
  `error ZeroAddress()`,
];

// Enum names in the same order as the Solidity enums.
export const PAYMENT_STATUS = ['None', 'Executed', 'Pending', 'Rejected'];
export const BLOCK_REASON = [
  'None',
  'AgentRevoked',
  'AgentExpired',
  'AmountZero',
  'DuplicateKey',
  'PayeeNotAllowed',
  'PayeeNotRegistered',
  'PayeeNameMismatch',
  'ExceedsPerPaymentCap',
  'ExceedsDailyBudget',
  'InsufficientBalance',
];
export const PAYEE_STATUS = ['NoRecord', 'Match', 'Mismatch'];

// Plain language messages, INTERFACES.md section 9.
export const BLOCK_MESSAGES = {
  AgentRevoked: 'You turned this agent off. It can no longer spend.',
  AgentExpired: "This agent's time limit has passed.",
  AmountZero: 'The payment amount was zero.',
  DuplicateKey: 'This payment was already made. It was not sent twice.',
  PayeeNotAllowed: 'This payee is not on the approved list.',
  PayeeNotRegistered: 'No one has registered this payee name.',
  PayeeNameMismatch: 'The name on the invoice does not belong to this address.',
  ExceedsPerPaymentCap: 'This is more than the agent may spend in one payment.',
  ExceedsDailyBudget: 'The agent has used its daily budget.',
  InsufficientBalance: 'The vault does not hold enough tUSD8.',
};
