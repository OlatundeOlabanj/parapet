// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

import {IAllowanceVault} from "./interfaces/IAllowanceVault.sol";
import {IPayeeRegistry} from "./interfaces/IPayeeRegistry.sol";

/// @title AllowanceVault
/// @notice Singleton vault for Parapet. Many owners, each with a tUSD8 balance and any number of
///         agent keys. The contract, not the AI, enforces the spending rules.
/// @dev Design notes:
///      - Rule violations by a configured agent do not revert. pay() stores nothing, emits
///        PaymentBlocked and returns status None, so the key is not consumed. Only a caller that
///        is not a configured agent for that owner reverts (UnknownAgent). A token transfer that
///        fails (for example a token that blocks the payee) reverts the whole call, nothing stored.
///      - Order of checks is frozen in docs/INTERFACES.md section 3.3 and lives in _evaluate.
///      - There is no admin, no deployer privilege, no sweep, no upgrade path. Token and registry
///        are immutable. Only the token set at construction is ever held.
///      - The registry is trusted. It is read through check() only, one call, no state changes.
///      - Fee-on-transfer tokens: deposit credits what the vault actually received. Payouts debit
///        the full amount, so the vault never owes more than it holds.
///      - Expiry: an agent is blocked when block.timestamp is strictly greater than expiry.
contract AllowanceVault is IAllowanceVault, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @dev Constructor argument was the zero address.
    error ZeroAddress();

    /// @inheritdoc IAllowanceVault
    uint256 public constant APPROVAL_WINDOW = 24 hours;

    // EIP-712. Written out here, not taken from a library, so the vault gains exactly the functions in INTERFACES 1.5.
    bytes32 private constant _DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant _NAME_HASH = keccak256("Parapet");
    bytes32 private constant _VERSION_HASH = keccak256("1");
    bytes32 private constant _INTENT_TYPEHASH = keccak256(
        "PaymentIntent(address owner,address payee,uint128 amount,bytes32 payeeNameHash,bytes32 invoiceId,bytes32 reasonHash,bytes32 idempotencyKey,uint256 deadline)"
    );
    bytes32 private immutable _cachedDomainSeparator;
    uint256 private immutable _cachedChainId;

    struct AgentData {
        Rules rules;
        bool exists;
        bool revoked;
    }

    IERC20 private immutable _token;
    IPayeeRegistry private immutable _registry;

    mapping(address owner => uint256) private _balances;
    mapping(address owner => mapping(address agent => AgentData)) private _agents;
    mapping(address owner => mapping(address agent => mapping(uint256 day => uint256))) private _spent;
    mapping(address owner => mapping(address agent => mapping(address payee => bool))) private _allowed;
    mapping(bytes32 receiptId => Receipt) private _receipts;

    /// @dev One hash lock per owner. head 0 = no lock. A lock stays on until the owner replaces or disables it with a
    ///      code (setHashLock). `remaining` counts the codes usable for actions. The last code is reserved for
    ///      setHashLock, so a lock can never switch itself off by running out.
    struct HashLock {
        bytes32 head;
        uint32 remaining;
        uint128 threshold;
    }

    mapping(address owner => HashLock) private _locks;
    /// @dev Anchors an owner has used before. A reused anchor would make codes that were already revealed valid again.
    mapping(address owner => mapping(bytes32 anchor => bool)) private _usedAnchors;

    uint32 private constant _MAX_LOCK_LENGTH = 1000;

    /// @dev Commit then reveal for hash lock codes. A code is a bearer token once it is in the mempool, so every
    ///      WithCode call must be preceded by `commitCode(commitment)`, where the commitment binds the code to this
    ///      vault, this chain, this owner and ONE exact action (function and arguments). The commitment must be at
    ///      least COMMIT_MIN_AGE blocks old when the code is revealed, and it is spent by the reveal. Someone who copies
    ///      the code from a pending reveal cannot use it: they have no matching commitment, and a commitment made after
    ///      seeing the code is too young while the owner's own reveal is mined first.
    uint256 public constant COMMIT_MIN_AGE = 10;
    mapping(address owner => mapping(bytes32 commitment => uint256 blockNumber)) private _commits;

    event CodeCommitted(address indexed owner, bytes32 indexed commitment);
    error AlreadyCommitted();
    error NoCommit();
    error CommitTooYoung();

    constructor(address token_, address registry_) {
        if (token_ == address(0) || registry_ == address(0)) revert ZeroAddress();
        _token = IERC20(token_);
        _registry = IPayeeRegistry(registry_);
        _cachedChainId = block.chainid;
        _cachedDomainSeparator = _buildDomainSeparator();
    }

    // ------------------------------------------------------------------ owner: funds

    /// @inheritdoc IAllowanceVault
    /// @dev Credits the amount actually received, so a fee-on-transfer token cannot inflate a balance.
    function deposit(uint256 amount) external nonReentrant {
        uint256 before = _token.balanceOf(address(this));
        _token.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = _token.balanceOf(address(this)) - before;
        _balances[msg.sender] += received;
        emit Deposited(msg.sender, received);
    }

    /// @inheritdoc IAllowanceVault
    /// @dev With an active hash lock any withdrawal reverts HashLockRequired, whatever the amount. Use withdrawWithCode.
    ///      (A per call threshold would let an attacker holding the owner key drain the vault in small pieces.)
    function withdraw(uint256 amount) external nonReentrant {
        _requireNoLock();
        _withdraw(amount);
    }

    /// @inheritdoc IAllowanceVault
    /// @dev The code is checked and consumed first. A revert later rolls the code back.
    function withdrawWithCode(uint256 amount, bytes32 code) external nonReentrant {
        _useCode(code, bytes32(0), actionWithdraw(amount));
        _withdraw(amount);
    }

    function _withdraw(uint256 amount) private {
        uint256 bal = _balances[msg.sender];
        if (amount > bal) revert InsufficientVaultBalance();
        unchecked {
            _balances[msg.sender] = bal - amount;
        }
        _token.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    // ------------------------------------------------------------------ owner: agents

    /// @inheritdoc IAllowanceVault
    /// @dev Calling it again for a live agent replaces its rules, same as updateRules.
    function setAgent(address agent, Rules calldata rules) external {
        _requireNoLock();
        _setAgent(agent, rules);
    }

    /// @inheritdoc IAllowanceVault
    function setAgentWithCode(address agent, Rules calldata rules, bytes32 code) external {
        _useCode(code, bytes32(0), actionSetAgent(agent, rules));
        _setAgent(agent, rules);
    }

    function _setAgent(address agent, Rules calldata rules) private {
        AgentData storage a = _agents[msg.sender][agent];
        if (a.revoked) revert AgentAlreadyRevoked();
        _validate(rules);
        a.rules = rules;
        a.exists = true;
        emit AgentSet(msg.sender, agent, rules.dailyBudget, rules.perPaymentCap, rules.approvalThreshold, rules.expiry);
    }

    /// @inheritdoc IAllowanceVault
    function updateRules(address agent, Rules calldata rules) external {
        _requireNoLock();
        _updateRules(agent, rules);
    }

    /// @inheritdoc IAllowanceVault
    function updateRulesWithCode(address agent, Rules calldata rules, bytes32 code) external {
        _useCode(code, bytes32(0), actionUpdateRules(agent, rules));
        _updateRules(agent, rules);
    }

    function _updateRules(address agent, Rules calldata rules) private {
        AgentData storage a = _agents[msg.sender][agent];
        if (!a.exists) revert UnknownAgent();
        if (a.revoked) revert AgentAlreadyRevoked();
        _validate(rules);
        a.rules = rules;
        emit AgentSet(msg.sender, agent, rules.dailyBudget, rules.perPaymentCap, rules.approvalThreshold, rules.expiry);
    }

    /// @inheritdoc IAllowanceVault
    function revokeAgent(address agent) external {
        AgentData storage a = _agents[msg.sender][agent];
        if (!a.exists) revert UnknownAgent();
        if (a.revoked) revert AgentAlreadyRevoked();
        a.revoked = true;
        emit AgentRevoked(msg.sender, agent);
    }

    /// @inheritdoc IAllowanceVault
    function setPayeeAllowed(address agent, address payee, bool allowed) external {
        if (allowed) _requireNoLock(); // removing a payee is a tightening and never needs a code
        _setPayeeAllowed(agent, payee, allowed);
    }

    /// @inheritdoc IAllowanceVault
    function setPayeeAllowedWithCode(address agent, address payee, bool allowed, bytes32 code) external {
        _useCode(code, bytes32(0), actionSetPayeeAllowed(agent, payee, allowed));
        _setPayeeAllowed(agent, payee, allowed);
    }

    function _setPayeeAllowed(address agent, address payee, bool allowed) private {
        if (!_agents[msg.sender][agent].exists) revert UnknownAgent();
        _allowed[msg.sender][agent][payee] = allowed;
        emit PayeeAllowed(msg.sender, agent, payee, allowed);
    }

    // ------------------------------------------------------------------ agent: pay

    /// @inheritdoc IAllowanceVault
    function pay(PaymentRequest calldata req)
        external
        nonReentrant
        returns (bytes32 receiptId, PaymentStatus status, BlockReason reason)
    {
        return _pay(msg.sender, req);
    }

    /// @inheritdoc IAllowanceVault
    /// @dev The relayer (msg.sender) has no rights and is not recorded. Expiry is checked before the signature, so an
    ///      expired intent reports SignatureExpired even if its signature is also bad.
    function payBySig(PaymentRequest calldata req, uint256 deadline, bytes calldata signature)
        external
        nonReentrant
        returns (bytes32 receiptId, PaymentStatus status, BlockReason reason)
    {
        if (block.timestamp > deadline) revert SignatureExpired();
        // The third value of tryRecover only feeds the library's own revert messages (the bad length or the bad s). We
        // revert with BadSignature for every failure instead, so it is deliberately not read.
        // slither-disable-next-line unused-return
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(_intentDigest(req, deadline), signature);
        if (err != ECDSA.RecoverError.NoError || signer == address(0)) revert BadSignature();
        return _pay(signer, req);
    }

    /// @dev The one implementation behind pay() and payBySig(). `agent` is msg.sender or the recovered signer.
    function _pay(address agent, PaymentRequest calldata req)
        private
        returns (bytes32 receiptId, PaymentStatus status, BlockReason reason)
    {
        address owner = req.owner;
        AgentData storage a = _agents[owner][agent];
        if (!a.exists) revert UnknownAgent();

        receiptId = _receiptId(owner, req.idempotencyKey);
        (status, reason) = _evaluate(owner, agent, a, receiptId, req);

        if (reason != BlockReason.None) {
            emit PaymentBlocked(
                owner, agent, req.idempotencyKey, req.payee, req.amount, reason, req.reasonHash
            );
            return (receiptId, PaymentStatus.None, reason);
        }

        // Effects first.
        _receipts[receiptId] = Receipt({
            owner: owner,
            agent: agent,
            payee: req.payee,
            amount: req.amount,
            status: status,
            createdAt: uint64(block.timestamp),
            executedAt: status == PaymentStatus.Executed ? uint64(block.timestamp) : 0,
            payeeNameHash: req.payeeNameHash,
            invoiceId: req.invoiceId,
            reasonHash: req.reasonHash
        });

        if (status == PaymentStatus.Executed) {
            _spent[owner][agent][block.timestamp / 1 days] += req.amount;
            _balances[owner] -= req.amount;
            emit PaymentExecuted(receiptId, owner, agent, req.payee, req.amount, req.invoiceId, req.reasonHash);
            // Interaction last.
            _token.safeTransfer(req.payee, req.amount);
        } else {
            emit PaymentQueued(receiptId, owner, agent, req.payee, req.amount, req.invoiceId, req.reasonHash);
        }
    }

    // ------------------------------------------------------------------ owner: approval queue

    /// @inheritdoc IAllowanceVault
    /// @dev Reverts ApprovalExpired once block.timestamp is past createdAt + APPROVAL_WINDOW (rejecting stays possible).
    ///      Then re-checks at approval time, in the order of pay(): 2 (revoked), 6 (payee still on the allowlist),
    ///      7 and 8 (registry record still matches the payee address), 10 (daily budget) and 11 (balance), each as
    ///      ApprovalBlocked(reason). The agent's own expiry and the per-payment cap are not re-checked, the owner is
    ///      deciding now. Emits PaymentApproved and then PaymentExecuted so readers that only follow
    ///      PaymentExecuted see every payment that moved tokens.
    function approvePayment(bytes32 receiptId) external nonReentrant {
        Receipt storage r = _receipts[receiptId];
        if (r.status == PaymentStatus.None || r.owner != msg.sender) revert UnknownReceipt();
        if (r.status != PaymentStatus.Pending) revert NotPending();
        HashLock storage lock = _locks[msg.sender];
        if (lock.head != bytes32(0) && r.amount >= lock.threshold) revert HashLockRequired();
        _approve(receiptId, r);
    }

    /// @inheritdoc IAllowanceVault
    /// @dev Same checks and effects as approvePayment. The code is checked and consumed first. A revert anywhere after
    ///      that rolls the whole call back, so a failed approval never burns a code. Works below the threshold too.
    function approvePaymentWithCode(bytes32 receiptId, bytes32 code) external nonReentrant {
        Receipt storage r = _receipts[receiptId];
        if (r.status == PaymentStatus.None || r.owner != msg.sender) revert UnknownReceipt();
        if (r.status != PaymentStatus.Pending) revert NotPending();
        _useCode(code, receiptId, actionApprove(receiptId));
        _approve(receiptId, r);
    }

    /// @inheritdoc IAllowanceVault
    /// @dev Opt in. While a lock is on, replacing or disabling it needs the next valid code (even the reserved last one),
    ///      so an attacker with only the ECDSA key cannot swap it out. The code is not counted, the lock it belonged to is
    ///      gone. anchor 0 disables. A new lock must come with `proof`, the code just before the anchor (H(proof) == anchor).
    ///      That proves the owner derived the chain for this chain, vault and owner. The proof becomes the head, so it is
    ///      public from this moment and counts as the first code spent. length is the number of codes in the chain
    ///      (3 to 1000): one is the proof, one is reserved for the next setHashLock, the rest are usable.
    function setHashLock(bytes32 anchor, uint32 length, uint128 threshold, bytes32 code, bytes32 proof) external {
        HashLock storage lock = _locks[msg.sender];
        if (lock.head != bytes32(0)) {
            if (_hashStep(msg.sender, code) != lock.head) revert BadHashCode();
            _spendCommit(code, actionSetHashLock(anchor, length, threshold, proof));
        }
        if (anchor == bytes32(0)) {
            delete _locks[msg.sender];
            emit HashLockSet(msg.sender, bytes32(0), 0, 0);
            return;
        }
        if (length < 3 || length > _MAX_LOCK_LENGTH) revert InvalidHashLock();
        if (_usedAnchors[msg.sender][anchor]) revert AnchorReused();
        if (proof == bytes32(0) || _hashStep(msg.sender, proof) != anchor) revert BadHashProof();
        _usedAnchors[msg.sender][anchor] = true;
        lock.head = proof;
        lock.remaining = length - 2;
        lock.threshold = threshold;
        emit HashLockSet(msg.sender, anchor, length, threshold);
    }

    /// @dev Reverts HashLockRequired while the owner has a lock on.
    function _requireNoLock() private view {
        if (_locks[msg.sender].head != bytes32(0)) revert HashLockRequired();
    }

    /// @dev Checks and consumes one code for an action. Needs a lock and a usable code (the last one is reserved for
    ///      setHashLock). Whatever the caller does afterwards reverts the whole call, code included.
    function _useCode(bytes32 code, bytes32 receiptId, bytes32 action) private {
        HashLock storage lock = _locks[msg.sender];
        if (lock.head == bytes32(0)) revert NoActiveHashLock();
        if (lock.remaining == 0) revert LastCodeReserved();
        if (_hashStep(msg.sender, code) != lock.head) revert BadHashCode();
        _spendCommit(code, action);
        uint32 left = lock.remaining - 1;
        lock.head = code;
        lock.remaining = left;
        emit HashLockUsed(msg.sender, receiptId, left);
    }

    // ------------------------------------------------------------------ commit and reveal for codes

    /// @notice Step one of using a hash lock code: record a commitment (see `commitmentFor`). It reveals nothing about
    ///         the code. Reveal the code with the matching WithCode function at least COMMIT_MIN_AGE blocks later.
    function commitCode(bytes32 commitment) external {
        if (_commits[msg.sender][commitment] != 0) revert AlreadyCommitted();
        _commits[msg.sender][commitment] = block.number;
        emit CodeCommitted(msg.sender, commitment);
    }

    /// @notice The commitment for one code and one exact action, for one owner on this vault and chain.
    function commitmentFor(address owner, bytes32 code, bytes32 action) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), block.chainid, owner, code, action));
    }

    /// @notice Block at which `owner` made `commitment`, 0 if none.
    function commitBlock(address owner, bytes32 commitment) external view returns (uint256) {
        return _commits[owner][commitment];
    }

    function actionWithdraw(uint256 amount) public pure returns (bytes32) {
        return keccak256(abi.encode("withdraw", amount));
    }

    function actionSetAgent(address agent, Rules calldata rules) public pure returns (bytes32) {
        return keccak256(abi.encode("setAgent", agent, rules));
    }

    function actionUpdateRules(address agent, Rules calldata rules) public pure returns (bytes32) {
        return keccak256(abi.encode("updateRules", agent, rules));
    }

    function actionSetPayeeAllowed(address agent, address payee, bool allowed) public pure returns (bytes32) {
        return keccak256(abi.encode("setPayeeAllowed", agent, payee, allowed));
    }

    function actionApprove(bytes32 receiptId) public pure returns (bytes32) {
        return keccak256(abi.encode("approvePayment", receiptId));
    }

    function actionSetHashLock(bytes32 anchor, uint32 length, uint128 threshold, bytes32 proof)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode("setHashLock", anchor, length, threshold, proof));
    }

    /// @dev Checks that this owner committed to exactly this code and action, long enough ago, and spends the commitment.
    function _spendCommit(bytes32 code, bytes32 action) private {
        bytes32 c = commitmentFor(msg.sender, code, action);
        uint256 at = _commits[msg.sender][c];
        if (at == 0) revert NoCommit();
        if (block.number < at + COMMIT_MIN_AGE) revert CommitTooYoung();
        delete _commits[msg.sender][c];
    }

    /// @dev The shared body of both approval functions. The caller has already checked ownership and the lock.
    function _approve(bytes32 receiptId, Receipt storage r) private {
        if (r.status != PaymentStatus.Pending) revert NotPending();
        address owner_ = msg.sender;
        if (block.timestamp > uint256(r.createdAt) + APPROVAL_WINDOW) revert ApprovalExpired();

        AgentData storage a = _agents[owner_][r.agent];
        if (a.revoked) revert ApprovalBlocked(BlockReason.AgentRevoked);
        if (!_allowed[owner_][r.agent][r.payee]) revert ApprovalBlocked(BlockReason.PayeeNotAllowed);
        IPayeeRegistry.PayeeStatus ps = _registry.check(r.payeeNameHash, r.payee);
        if (ps == IPayeeRegistry.PayeeStatus.NoRecord) revert ApprovalBlocked(BlockReason.PayeeNotRegistered);
        if (ps == IPayeeRegistry.PayeeStatus.Mismatch) revert ApprovalBlocked(BlockReason.PayeeNameMismatch);
        uint256 day = block.timestamp / 1 days;
        uint256 spent = _spent[owner_][r.agent][day];
        if (spent + r.amount > a.rules.dailyBudget) revert ApprovalBlocked(BlockReason.ExceedsDailyBudget);
        if (_balances[owner_] < r.amount) revert ApprovalBlocked(BlockReason.InsufficientBalance);

        // Effects.
        r.status = PaymentStatus.Executed;
        r.executedAt = uint64(block.timestamp);
        _spent[owner_][r.agent][day] = spent + r.amount;
        _balances[owner_] -= r.amount;
        emit PaymentApproved(receiptId, owner_);
        emit PaymentExecuted(receiptId, owner_, r.agent, r.payee, r.amount, r.invoiceId, r.reasonHash);

        // Interaction.
        _token.safeTransfer(r.payee, r.amount);
    }

    /// @inheritdoc IAllowanceVault
    function rejectPayment(bytes32 receiptId) external {
        Receipt storage r = _receipts[receiptId];
        if (r.status == PaymentStatus.None || r.owner != msg.sender) revert UnknownReceipt();
        if (r.status != PaymentStatus.Pending) revert NotPending();
        r.status = PaymentStatus.Rejected;
        emit PaymentRejected(receiptId, msg.sender);
    }

    // ------------------------------------------------------------------ views

    /// @inheritdoc IAllowanceVault
    function previewPay(address agent, PaymentRequest calldata req)
        external
        view
        returns (PaymentStatus status, BlockReason reason)
    {
        AgentData storage a = _agents[req.owner][agent];
        if (!a.exists) revert UnknownAgent();
        (status, reason) = _evaluate(req.owner, agent, a, _receiptId(req.owner, req.idempotencyKey), req);
        if (reason != BlockReason.None) status = PaymentStatus.None;
    }

    /// @inheritdoc IAllowanceVault
    function balanceOf(address owner) external view returns (uint256) {
        return _balances[owner];
    }

    /// @inheritdoc IAllowanceVault
    function getAgent(address owner, address agent)
        external
        view
        returns (Rules memory rules, bool exists, bool revoked)
    {
        AgentData storage a = _agents[owner][agent];
        return (a.rules, a.exists, a.revoked);
    }

    /// @inheritdoc IAllowanceVault
    function spentToday(address owner, address agent) external view returns (uint256) {
        return _spent[owner][agent][block.timestamp / 1 days];
    }

    /// @inheritdoc IAllowanceVault
    function isPayeeAllowed(address owner, address agent, address payee) external view returns (bool) {
        return _allowed[owner][agent][payee];
    }

    /// @inheritdoc IAllowanceVault
    function hashLockOf(address owner) external view returns (bytes32 head, uint32 remaining, uint128 threshold) {
        HashLock storage l = _locks[owner];
        return (l.head, l.remaining, l.threshold);
    }

    /// @inheritdoc IAllowanceVault
    function getReceipt(bytes32 receiptId) external view returns (Receipt memory) {
        return _receipts[receiptId];
    }

    /// @inheritdoc IAllowanceVault
    function receiptIdFor(address owner, bytes32 idempotencyKey) external view returns (bytes32) {
        return _receiptId(owner, idempotencyKey);
    }

    /// @inheritdoc IAllowanceVault
    /// @dev Rebuilt when the chain id differs from the one at deployment (after a chain fork), so a signature
    ///      made for one chain can never be replayed on the other.
    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return block.chainid == _cachedChainId ? _cachedDomainSeparator : _buildDomainSeparator();
    }

    /// @inheritdoc IAllowanceVault
    function token() external view returns (address) {
        return address(_token);
    }

    /// @inheritdoc IAllowanceVault
    function registry() external view returns (address) {
        return address(_registry);
    }

    // ------------------------------------------------------------------ internals

    /// @dev H(x) for the hash lock. Bound to the chain, this vault and the owner, so a code cannot be replayed anywhere else.
    function _hashStep(address owner, bytes32 x) private view returns (bytes32) {
        return keccak256(abi.encodePacked("parapet-hashlock-v1", block.chainid, address(this), owner, x));
    }

    function _buildDomainSeparator() private view returns (bytes32) {
        return keccak256(abi.encode(_DOMAIN_TYPEHASH, _NAME_HASH, _VERSION_HASH, block.chainid, address(this)));
    }

    function _intentDigest(PaymentRequest calldata req, uint256 deadline) private view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                _INTENT_TYPEHASH,
                req.owner,
                req.payee,
                req.amount,
                req.payeeNameHash,
                req.invoiceId,
                req.reasonHash,
                req.idempotencyKey,
                deadline
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), structHash));
    }

    function _receiptId(address owner, bytes32 key) private view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), owner, key));
    }

    function _validate(Rules calldata rules) private view {
        if (
            rules.expiry <= block.timestamp || rules.perPaymentCap == 0 || rules.perPaymentCap > rules.dailyBudget
                || rules.approvalThreshold > rules.perPaymentCap
        ) revert InvalidRules();
    }

    /// @dev Steps 2 to 12 of docs/INTERFACES.md section 3.3, in order, stop at the first failure.
    ///      Step 1 (agent exists) is done by the callers because it reverts.
    ///      Returns (None, reason) when blocked, otherwise (Pending or Executed, None).
    function _evaluate(
        address owner,
        address agent,
        AgentData storage a,
        bytes32 receiptId,
        PaymentRequest calldata req
    ) private view returns (PaymentStatus, BlockReason) {
        // 2
        if (a.revoked) return (PaymentStatus.None, BlockReason.AgentRevoked);
        // 3
        if (block.timestamp > a.rules.expiry) return (PaymentStatus.None, BlockReason.AgentExpired);
        // 4
        if (req.amount == 0) return (PaymentStatus.None, BlockReason.AmountZero);
        // 5
        if (_receipts[receiptId].status != PaymentStatus.None) {
            return (PaymentStatus.None, BlockReason.DuplicateKey);
        }
        // 6
        if (!_allowed[owner][agent][req.payee]) return (PaymentStatus.None, BlockReason.PayeeNotAllowed);
        // 7 and 8
        IPayeeRegistry.PayeeStatus ps = _registry.check(req.payeeNameHash, req.payee);
        if (ps == IPayeeRegistry.PayeeStatus.NoRecord) return (PaymentStatus.None, BlockReason.PayeeNotRegistered);
        if (ps == IPayeeRegistry.PayeeStatus.Mismatch) return (PaymentStatus.None, BlockReason.PayeeNameMismatch);
        // 9
        if (req.amount > a.rules.perPaymentCap) return (PaymentStatus.None, BlockReason.ExceedsPerPaymentCap);
        // 10
        if (_spent[owner][agent][block.timestamp / 1 days] + req.amount > a.rules.dailyBudget) {
            return (PaymentStatus.None, BlockReason.ExceedsDailyBudget);
        }
        // 11
        if (_balances[owner] < req.amount) return (PaymentStatus.None, BlockReason.InsufficientBalance);
        // 12
        if (req.amount > a.rules.approvalThreshold) return (PaymentStatus.Pending, BlockReason.None);
        return (PaymentStatus.Executed, BlockReason.None);
    }
}
