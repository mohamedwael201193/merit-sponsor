// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

import {ISponsor, ISponsorRegistry} from "./ISponsor.sol";

/**
 * @title MeritSponsor
 * @notice A gas sponsor for Pharos native sponsored transactions (type 0x53) that never approves
 *         more gas than has been paid in for that user.
 *
 * How it works
 *  1. While handling a payment, an app calls `cashback(user)` and forwards part of the fee. The
 *     amount becomes `creditOf[app][user]`.
 *  2. When `user` later sends a sponsored call to that app, `willPay` approves it only if the credit
 *     covers the worst-case fee, `gasLimit * maxFeePerGas`, and subtracts that amount.
 *  3. With no credit, `willPay` returns false: the target never runs and the sender pays the gas.
 *
 * The bound
 *  The sum of approved reservations can never exceed the sum of `cashback` payments. The registry
 *  charges at most the reservation, so the balance a funder locks to reach the registry's water
 *  level is collateral. Sponsored calls are paid for by `cashback` money, once `lockPending` has
 *  moved it into the registry.
 *
 * Nobody grants credit by hand: there is no signer, no allowlist, no registration and no pause.
 * The credit write touches one slot per (app, user), so different users do not serialise the payer.
 * `willPay` reads no time and no block number, and makes no external call.
 */
contract MeritSponsor is ISponsor {
    /// @notice Result of the policy check. 0 is the only approval.
    enum Reason {
        OK,
        WRONG_CHAIN,
        NOT_SINGLE_CALL,
        FEE_TOO_HIGH,
        ZERO_RESERVATION,
        NOT_ENOUGH_CREDIT
    }

    uint256 public constant EXIT_DELAY = 3 days;

    ISponsorRegistry public immutable registry;
    /// @notice Highest `maxFeePerGas` this sponsor approves. Also its gas-price cap in the registry.
    uint256 public immutable maxFeeCap;
    /// @notice The only address a vault exit can pay. Fixed at deployment.
    address public immutable exitRecipient;
    /// @notice The deployer. Like `exitRecipient`, it can run a vault exit. Neither has another power.
    address public immutable exitAdmin;

    /// @notice Wei of reservation that `user` may still spend on calls to `app`.
    mapping(address app => mapping(address user => uint256)) public creditOf;

    /// @notice Timestamp of the exit announcement (0 = none).
    uint256 public exitAnnouncedAt;
    /// @notice True once an exit has been paid out. Final.
    bool public exitFinished;

    event Cashback(address indexed app, address indexed user, uint256 amount, uint256 credit);
    event Sponsored(address indexed app, address indexed user, uint64 nonce, uint256 reserved, uint256 credit);
    event VaultLocked(uint256 amount);
    event ExitAnnounced(uint256 executableAt);
    event ExitCancelled();
    event ExitRequested(uint256 amount);
    event ExitClaimed(address indexed to, uint256 amount);

    error NotExitAdmin();
    error ZeroAddress();
    error ZeroValue();
    error ExitPending();
    error ExitNotAnnounced();
    error ExitTimelocked();
    error TransferFailed();

    modifier onlyExitAdmin() {
        if (msg.sender != exitAdmin && msg.sender != exitRecipient) revert NotExitAdmin();
        _;
    }

    constructor(address registry_, uint256 maxFeeCap_, address exitRecipient_) {
        if (registry_ == address(0) || exitRecipient_ == address(0)) revert ZeroAddress();
        if (maxFeeCap_ == 0) revert ZeroValue();
        registry = ISponsorRegistry(registry_);
        maxFeeCap = maxFeeCap_;
        exitRecipient = exitRecipient_;
        exitAdmin = msg.sender;
        // Set before any lock: the registry's water level follows this cap.
        ISponsorRegistry(registry_).setMaxGasPrice(maxFeeCap_);
    }

    // ------------------------------------------------------------------ earn

    /**
     * @notice Adds `msg.value` to the gas credit of `user` for calls to the calling app.
     * @dev Open to any caller. The caller can only create credit for calls to itself, and only by
     *      paying for it in full, so there is nothing to allowlist. Not refundable.
     */
    function cashback(address user) external payable {
        if (user == address(0)) revert ZeroAddress();
        if (msg.value == 0) revert ZeroValue();
        if (exitAnnouncedAt != 0) revert ExitPending();
        uint256 credit = creditOf[msg.sender][user] + msg.value;
        creditOf[msg.sender][user] = credit;
        emit Cashback(msg.sender, user, msg.value, credit);
    }

    // ------------------------------------------------------------------ spend

    /// @inheritdoc ISponsor
    function willPay(PaymentContext calldata ctx) external override returns (bool) {
        // The node calls as the transaction sender, so a direct caller can only spend its own credit.
        if (ctx.sender != msg.sender) return false;
        (Reason reason, uint256 reserved) = _evaluate(ctx);
        if (reason != Reason.OK) return false;

        address app = ctx.calls[0].to;
        uint256 credit = creditOf[app][msg.sender] - reserved;
        creditOf[app][msg.sender] = credit;
        emit Sponsored(app, msg.sender, ctx.nonce, reserved, credit);
        return true;
    }

    /**
     * @notice Previews the `willPay` decision for `ctx`, with the reason.
     * @dev Does not check `ctx.sender == msg.sender`, because whoever previews is normally not the
     *      sender. An approval here is not a guarantee: another transaction from the same user can
     *      spend the credit first.
     */
    function checkPayment(PaymentContext calldata ctx)
        external
        view
        returns (bool ok, Reason reason, uint256 reserved)
    {
        (reason, reserved) = _evaluate(ctx);
        ok = reason == Reason.OK;
    }

    function _evaluate(PaymentContext calldata ctx) internal view returns (Reason, uint256 reserved) {
        if (ctx.chainId != block.chainid) return (Reason.WRONG_CHAIN, 0);
        if (ctx.calls.length != 1) return (Reason.NOT_SINGLE_CALL, 0);
        if (ctx.maxFeePerGas > maxFeeCap) return (Reason.FEE_TOO_HIGH, 0);
        reserved = uint256(ctx.gasLimit) * ctx.maxFeePerGas;
        if (reserved == 0) return (Reason.ZERO_RESERVATION, 0);
        if (creditOf[ctx.calls[0].to][ctx.sender] < reserved) return (Reason.NOT_ENOUGH_CREDIT, reserved);
        return (Reason.OK, reserved);
    }

    // ------------------------------------------------------------------ vault

    /// @notice Locks this contract's whole native balance into the registry. Anyone may call it.
    function lockPending() external {
        uint256 amount = address(this).balance;
        if (amount == 0) revert ZeroValue();
        registry.lockFor{value: amount}(address(this));
        emit VaultLocked(amount);
    }

    function vaultStatus()
        external
        view
        returns (uint256 lockedWei, uint256 maxGasPriceWei, uint256 pendingExitWei, uint256 exitReadyBlock)
    {
        lockedWei = registry.lockedBalanceOf(address(this));
        maxGasPriceWei = registry.maxGasPriceOf(address(this));
        (pendingExitWei, exitReadyBlock) = registry.withdrawalOf(address(this));
    }

    // ------------------------------------------------------------------ exit

    /// @notice Starts the public notice period. New cashback stops; existing credit still works.
    function announceExit() external onlyExitAdmin {
        if (exitAnnouncedAt != 0) revert ExitPending();
        exitAnnouncedAt = block.timestamp;
        emit ExitAnnounced(block.timestamp + EXIT_DELAY);
    }

    function cancelExit() external onlyExitAdmin {
        if (exitAnnouncedAt == 0) revert ExitNotAnnounced();
        (uint256 pending,) = registry.withdrawalOf(address(this));
        if (pending != 0 || exitFinished) revert ExitPending();
        exitAnnouncedAt = 0;
        emit ExitCancelled();
    }

    /// @notice Asks the registry for the full balance. Sponsorship stops from here on.
    function requestVaultExit() external onlyExitAdmin {
        if (exitAnnouncedAt == 0) revert ExitNotAnnounced();
        if (block.timestamp < exitAnnouncedAt + EXIT_DELAY) revert ExitTimelocked();
        uint256 amount = registry.lockedBalanceOf(address(this));
        registry.withdraw(amount);
        emit ExitRequested(amount);
    }

    /**
     * @notice Claims the exit and pays everything to `exitRecipient`.
     * @dev Final: the exit can no longer be cancelled, so this sponsor takes no new cashback. Do not
     *      lock new funds for it; remaining credit would be spent against them.
     */
    function claimVaultExit() external onlyExitAdmin {
        exitFinished = true;
        registry.claim();
        uint256 amount = address(this).balance;
        (bool ok,) = payable(exitRecipient).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit ExitClaimed(exitRecipient, amount);
    }

    /// @dev Receives registry claims. Anything else sent here can be locked with `lockPending`.
    receive() external payable {}
}
