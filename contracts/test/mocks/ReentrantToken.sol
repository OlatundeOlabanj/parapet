// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IAllowanceVault} from "../../src/interfaces/IAllowanceVault.sol";

interface IHook {
    function onTokenHook() external;
}

/// @dev Malicious token. After a transfer or transferFrom it calls back into `hookTarget` once.
///      The hook is armed for one call only, so it cannot loop forever. Tests only.
contract ReentrantToken is ERC20 {
    address public hookTarget;
    bool public armed;

    constructor() ERC20("Reentrant", "RE") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(address target) external {
        hookTarget = target;
        armed = true;
    }

    function transfer(address to, uint256 amount) public override returns (bool ok) {
        ok = super.transfer(to, amount);
        _hook();
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool ok) {
        ok = super.transferFrom(from, to, amount);
        _hook();
    }

    function _hook() internal {
        if (armed) {
            armed = false;
            IHook(hookTarget).onTokenHook();
        }
    }
}

/// @dev Acts as both the owner and the agent. When the malicious token calls back, it tries to
///      re-enter the vault and records what happened. Tests only.
contract ReentrantActor is IHook {
    enum Attack {
        None,
        Withdraw,
        Pay,
        Approve,
        Deposit,
        PayBySig,
        ApproveWithCode
    }

    IAllowanceVault public immutable vault;
    ReentrantToken public immutable tok;

    Attack public attack;
    uint256 public attempts;
    bool public reentrySucceeded;
    bytes4 public lastError;
    uint256 public balanceSeenInHook;
    IAllowanceVault.PaymentRequest internal hookReq;
    bytes32 internal hookReceipt;
    uint256 internal hookDeadline;
    bytes internal hookSig;
    bytes32 internal hookCode;

    constructor(IAllowanceVault v, ReentrantToken t) {
        vault = v;
        tok = t;
    }

    function setup(IAllowanceVault.Rules calldata rules, address payee, uint256 amount) external {
        tok.approve(address(vault), type(uint256).max);
        vault.deposit(amount);
        vault.setAgent(address(this), rules);
        vault.setPayeeAllowed(address(this), payee, true);
    }

    /// @dev Like setup() but the agent is another address (a signer that never sends a transaction).
    function setupWithAgent(IAllowanceVault.Rules calldata rules, address agentAddr, address payee, uint256 amount) external {
        tok.approve(address(vault), type(uint256).max);
        vault.deposit(amount);
        vault.setAgent(agentAddr, rules);
        vault.setPayeeAllowed(agentAddr, payee, true);
    }

    /// @dev Arms a payBySig attack: when the token calls back, try to submit this signed intent.
    function prepareSig(IAllowanceVault.PaymentRequest calldata req, uint256 deadline, bytes calldata sig) external {
        attack = Attack.PayBySig;
        hookReq = req;
        hookDeadline = deadline;
        hookSig = sig;
        tok.arm(address(this));
    }

    function doSetHashLock(bytes32 anchor, uint32 length, uint128 threshold, bytes32 code) external {
        vault.setHashLock(anchor, length, threshold, code);
    }

    function doApproveWithCode(bytes32 id, bytes32 code) external {
        vault.approvePaymentWithCode(id, code);
    }

    /// @dev Arms an attack: when the token calls back, try approvePaymentWithCode(receipt, code).
    function prepareCode(bytes32 receipt, bytes32 code) external {
        attack = Attack.ApproveWithCode;
        hookReceipt = receipt;
        hookCode = code;
        tok.arm(address(this));
    }

    function prepare(Attack a, IAllowanceVault.PaymentRequest calldata req, bytes32 receiptToApprove) external {
        attack = a;
        hookReq = req;
        hookReceipt = receiptToApprove;
        tok.arm(address(this));
    }

    function doWithdraw(uint256 amount) external {
        vault.withdraw(amount);
    }

    function doDeposit(uint256 amount) external {
        vault.deposit(amount);
    }

    function doPay(IAllowanceVault.PaymentRequest calldata req)
        external
        returns (bytes32, IAllowanceVault.PaymentStatus, IAllowanceVault.BlockReason)
    {
        return vault.pay(req);
    }

    function doApprove(bytes32 id) external {
        vault.approvePayment(id);
    }

    function onTokenHook() external {
        require(msg.sender == address(tok), "only token");
        attempts++;
        balanceSeenInHook = vault.balanceOf(address(this));
        Attack a = attack;
        if (a == Attack.Withdraw) {
            try vault.withdraw(1) {
                reentrySucceeded = true;
            } catch (bytes memory e) {
                lastError = bytes4(e);
            }
        } else if (a == Attack.Pay) {
            try vault.pay(hookReq) {
                reentrySucceeded = true;
            } catch (bytes memory e) {
                lastError = bytes4(e);
            }
        } else if (a == Attack.Approve) {
            try vault.approvePayment(hookReceipt) {
                reentrySucceeded = true;
            } catch (bytes memory e) {
                lastError = bytes4(e);
            }
        } else if (a == Attack.ApproveWithCode) {
            try vault.approvePaymentWithCode(hookReceipt, hookCode) {
                reentrySucceeded = true;
            } catch (bytes memory e) {
                lastError = bytes4(e);
            }
        } else if (a == Attack.PayBySig) {
            try vault.payBySig(hookReq, hookDeadline, hookSig) {
                reentrySucceeded = true;
            } catch (bytes memory e) {
                lastError = bytes4(e);
            }
        } else if (a == Attack.Deposit) {
            try vault.deposit(1) {
                reentrySucceeded = true;
            } catch (bytes memory e) {
                lastError = bytes4(e);
            }
        }
    }
}
