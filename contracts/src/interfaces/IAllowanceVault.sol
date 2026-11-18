// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title IAllowanceVault
/// @notice Parapet interface v1.0, FROZEN 2026-11-17. Do not change without the controller.
/// @dev Singleton vault. Many owners, each with their own tUSD8 balance and their own agents.
///      An agent is a session key (an address) that an owner authorises with rules.
///      The contract, not the AI, enforces the rules.
///
///      Rule violations by a configured agent do NOT revert. pay() returns status Blocked
///      and emits PaymentBlocked, so every attack leaves an on-chain audit trail.
///      A mined transaction is therefore not proof of payment. Read the returned status
///      or the events. Only a caller that is not a configured agent reverts (UnknownAgent).
///
///      Order of checks inside pay() and previewPay() is part of the interface:
///        1 agent exists (else revert UnknownAgent)
///        2 not revoked            -> AgentRevoked
///        3 not expired            -> AgentExpired
///        4 amount > 0             -> AmountZero
///        5 key not used           -> DuplicateKey
///        6 payee on allowlist     -> PayeeNotAllowed
///        7 registry record exists -> PayeeNotRegistered
///        8 registry address match -> PayeeNameMismatch
///        9 amount <= perPaymentCap -> ExceedsPerPaymentCap
///       10 spentToday + amount <= dailyBudget -> ExceedsDailyBudget
///       11 owner balance >= amount -> InsufficientBalance
///       12 amount > approvalThreshold -> Pending, otherwise Executed
interface IAllowanceVault {
    enum PaymentStatus {
        None, // no receipt exists
        Executed, // tokens moved
        Pending, // waiting for owner approval, tokens not moved
        Rejected // owner rejected a pending payment
    }

    enum BlockReason {
        None,
        AgentRevoked,
        AgentExpired,
        AmountZero,
        DuplicateKey,
        PayeeNotAllowed,
        PayeeNotRegistered,
        PayeeNameMismatch,
        ExceedsPerPaymentCap,
        ExceedsDailyBudget,
        InsufficientBalance
    }

    /// @dev All amounts are tUSD8 base units (6 decimals). 1 tUSD8 = 1_000_000.
    ///      The day is a fixed UTC day: block.timestamp / 1 days.
    ///      approvalThreshold: amounts strictly above it wait for owner approval.
    ///      0 means every payment waits. type(uint128).max means none waits.
    struct Rules {
        uint128 dailyBudget;
        uint128 perPaymentCap;
        uint128 approvalThreshold;
        uint64 expiry; // unix seconds
    }

    struct PaymentRequest {
        address owner; // whose vault the agent draws from
        address payee;
        uint128 amount;
        bytes32 payeeNameHash; // normalised invoice name, see INTERFACES.md section 6
        bytes32 invoiceId; // from the merchant 402 response
        bytes32 reasonHash; // keccak256 of the agent's stated reason
        bytes32 idempotencyKey; // stable across retries of one logical payment
    }

    struct Receipt {
        address owner;
        address agent;
        address payee;
        uint128 amount;
        PaymentStatus status;
        uint64 createdAt;
        uint64 executedAt; // 0 until Executed
        bytes32 payeeNameHash;
        bytes32 invoiceId;
        bytes32 reasonHash;
    }

    // ---------------------------------------------------------------- events

    event Deposited(address indexed owner, uint256 amount);
    event Withdrawn(address indexed owner, uint256 amount);

    event AgentSet(
        address indexed owner,
        address indexed agent,
        uint128 dailyBudget,
        uint128 perPaymentCap,
        uint128 approvalThreshold,
        uint64 expiry
    );
    event AgentRevoked(address indexed owner, address indexed agent);
    event PayeeAllowed(address indexed owner, address indexed agent, address indexed payee, bool allowed);

    event PaymentExecuted(
        bytes32 indexed receiptId,
        address indexed owner,
        address indexed agent,
        address payee,
        uint128 amount,
        bytes32 invoiceId,
        bytes32 reasonHash
    );
    event PaymentQueued(
        bytes32 indexed receiptId,
        address indexed owner,
        address indexed agent,
        address payee,
        uint128 amount,
        bytes32 invoiceId,
        bytes32 reasonHash
    );
    event PaymentApproved(bytes32 indexed receiptId, address indexed owner);
    event PaymentRejected(bytes32 indexed receiptId, address indexed owner);
    event PaymentBlocked(
        address indexed owner,
        address indexed agent,
        bytes32 indexed idempotencyKey,
        address payee,
        uint128 amount,
        BlockReason reason,
        bytes32 reasonHash
    );

    // ---------------------------------------------------------------- reverts

    error UnknownAgent(); // pay() caller is not configured for this owner
    error AgentAlreadyRevoked(); // a revoked key stays revoked, use a new key
    error InvalidRules();
    error InsufficientVaultBalance(); // withdraw more than the owner balance
    error UnknownReceipt();
    error NotPending();
    error ApprovalBlocked(BlockReason reason); // approvePayment re-checks 2, 10, 11

    // ---------------------------------------------------------------- owner actions (msg.sender is the owner)

    /// @notice Pulls tUSD8 from the owner. The owner must approve the vault on the token first.
    function deposit(uint256 amount) external;

    /// @notice Sends tUSD8 back to the owner. Reverts with InsufficientVaultBalance.
    function withdraw(uint256 amount) external;

    /// @notice Authorises a new agent key. Reverts InvalidRules or AgentAlreadyRevoked.
    ///         Valid rules: expiry > now, perPaymentCap > 0, perPaymentCap <= dailyBudget,
    ///         approvalThreshold <= perPaymentCap.
    function setAgent(address agent, Rules calldata rules) external;

    /// @notice Replaces the rules of an existing, not revoked agent. Same validity rules.
    function updateRules(address agent, Rules calldata rules) external;

    /// @notice Permanently disables the agent. Pending payments from it can no longer be approved.
    function revokeAgent(address agent) external;

    /// @notice Adds or removes a payee on one agent's allowlist.
    function setPayeeAllowed(address agent, address payee, bool allowed) external;

    /// @notice Executes a Pending payment. Re-checks revoked, daily budget and balance.
    ///         Reverts ApprovalBlocked(reason) if any fails. Counts against the daily budget now.
    function approvePayment(bytes32 receiptId) external;

    /// @notice Marks a Pending payment Rejected.
    function rejectPayment(bytes32 receiptId) external;

    // ---------------------------------------------------------------- agent action (msg.sender is the agent)

    /// @notice Attempts a payment. Never reverts for rule violations, see the contract notes.
    /// @return receiptId deterministic, see receiptIdFor. Meaningful when status is not None.
    /// @return status Executed, Pending, or None when blocked.
    /// @return reason None unless blocked.
    function pay(PaymentRequest calldata req)
        external
        returns (bytes32 receiptId, PaymentStatus status, BlockReason reason);

    // ---------------------------------------------------------------- views

    /// @notice Dry run of pay() for a given agent. Same check order. Changes no state.
    function previewPay(address agent, PaymentRequest calldata req)
        external
        view
        returns (PaymentStatus status, BlockReason reason);

    function balanceOf(address owner) external view returns (uint256);

    function getAgent(address owner, address agent)
        external
        view
        returns (Rules memory rules, bool exists, bool revoked);

    function spentToday(address owner, address agent) external view returns (uint256);

    function isPayeeAllowed(address owner, address agent, address payee) external view returns (bool);

    function getReceipt(bytes32 receiptId) external view returns (Receipt memory);

    /// @notice keccak256(abi.encode(block.chainid, address(this), owner, idempotencyKey))
    function receiptIdFor(address owner, bytes32 idempotencyKey) external view returns (bytes32);

    /// @notice The tUSD8 token this vault holds. Set once in the constructor.
    function token() external view returns (address);

    /// @notice The payee registry this vault reads. Set once in the constructor.
    function registry() external view returns (address);
}
