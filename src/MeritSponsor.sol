// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

import {ISponsor, ISponsorRegistry} from "./ISponsor.sol";

/**
 * @title MeritSponsor
 * @notice A sponsor policy for Pharos Atlantic native sponsored transactions (type 0x53).
 *
 * Paying customers' next transactions are free, funded by the fees they already paid. Callers that
 * never paid are declined inside `willPay` and pay their own gas. No signer, no admin grants.
 *
 * How it works
 *  - A tenant (any app owner) calls `registerApp` with a prepaid budget. The prepaid budget becomes
 *    the app's "first-try pool".
 *  - Inside its paid action, the app calls `cashback(user){value: x}`. The sponsor first repays the
 *    user's outstanding first-try cost into the pool, then credits the user (capped by `perUserCap`);
 *    any excess goes to the pool.
 *  - `willPay` approves a call only if the user has credit for the reservation (`gasLimit *
 *    maxFeePerGas`), or if it is the user's single capped first try at the paid selector.
 *  - There are no strikes. An approved call that reverts burns the user's own credit.
 *
 * Parallel execution
 *  The credit path writes one slot: `users[app][sender]`. The first-try path additionally writes
 *  `firstTry[app]`. Everything else `willPay` touches is read-only. There is no global counter.
 *
 * Determinism
 *  `willPay` reads no time, no block number and makes no external call. Decline = return false.
 *
 * Custody (read the README): funds are held by this contract and locked into the registry. Registry
 * exit is all-or-nothing, so the owner can exit the whole vault after the timelock. Per-tenant
 * balances are accounting only.
 */
contract MeritSponsor is ISponsor {
    // ------------------------------------------------------------------ types

    /// @notice Result of the policy check. 0 is the only approval.
    enum Reason {
        OK,
        SENDER_MISMATCH,
        PAUSED,
        WRONG_CHAIN,
        NOT_SINGLE_CALL,
        NOT_REGISTERED,
        APP_INACTIVE,
        SELECTOR_NOT_ALLOWED,
        VALUE_NOT_ZERO,
        GAS_LIMIT_TOO_HIGH,
        FEE_TOO_HIGH,
        NO_CREDIT,
        FIRST_TRY_USED,
        POOL_EMPTY
    }

    /// @notice Which balance pays an approved call.
    enum Source {
        NONE,
        CREDIT,
        FIRST_TRY
    }

    /// @dev Read-only on the `willPay` path.
    struct AppConfig {
        address admin; // tenant admin
        uint64 perTxGasCap;
        bool registered;
        bool active;
        uint128 perUserCap;
        bytes4 paidSelector;
    }

    /// @dev One slot per (app, user). The credit path writes only this slot.
    struct UserState {
        uint128 credit; // wei of reservation the user may still spend
        uint112 owed; // first-try cost not yet repaid by a purchase
        bool usedFirstTry;
    }

    uint8 internal constant KIND_SPEND = 1;
    uint8 internal constant KIND_PAID = 2;
    uint256 public constant MAX_SPEND_SELECTORS = 8;
    uint256 public constant EXIT_DELAY = 3 days;

    // ------------------------------------------------------------------ storage

    mapping(address => AppConfig) internal _apps;
    mapping(address => mapping(bytes4 => uint8)) internal _kind;
    mapping(address => mapping(address => UserState)) internal _users;
    /// @notice Prepaid funds plus repaid and overflow cashback for each app. Pays first tries.
    mapping(address => uint256) public firstTry;

    ISponsorRegistry public immutable registry;
    /// @notice Highest `maxFeePerGas` this sponsor approves. Also the registry gas-price cap.
    uint256 public immutable maxFeeCap;
    uint256 public immutable minPrepaid;

    address public owner;
    bool public paused;
    bool public vaultCapSet;
    /// @notice Timestamp at which the owner announced a vault exit (0 = none).
    uint256 public exitAnnouncedAt;
    bool public exitRequested;

    // ------------------------------------------------------------------ events

    event AppRegistered(
        address indexed app,
        address indexed admin,
        bytes4 paidSelector,
        uint64 perTxGasCap,
        uint128 perUserCap,
        uint256 prepaid
    );
    event SpendSelectorAllowed(address indexed app, bytes4 selector);
    event AppFunded(address indexed app, address indexed from, uint256 amount, uint256 pool);
    event AppActiveSet(address indexed app, bool active);
    event Cashback(address indexed app, address indexed user, uint256 repaid, uint256 credited, uint256 toPool);
    event Sponsored(address indexed app, address indexed user, uint8 source, uint256 reserve);
    event PausedSet(bool paused);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event VaultCapSet(uint256 priceWei);
    event VaultLocked(uint256 amount);
    event ExitAnnounced(uint256 executableAt);
    event ExitCancelled();
    event ExitRequested(uint256 amount);
    event ExitClaimed(address indexed to, uint256 amount);

    // ------------------------------------------------------------------ errors

    error NotOwner();
    error NotTenantAdmin();
    error NotRegisteredApp();
    error AppInactive();
    error ZeroAddress();
    error InvalidConfig();
    error AlreadyRegistered();
    error NotAppOwner();
    error PrepaidTooLow();
    error ZeroValue();
    error VaultCapNotSet();
    error VaultCapAlreadySet();
    error ExitAlreadyAnnounced();
    error ExitNotAnnounced();
    error ExitTimelocked();
    error ExitAlreadyRequested();
    error ExitNotRequested();
    error ExitInProgress();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @dev Deploys paused. Call `setVaultMaxGasPrice`, `lockPending`, then `setPaused(false)`.
    constructor(address registry_, uint256 maxFeeCap_, uint256 minPrepaid_) {
        if (registry_ == address(0)) revert ZeroAddress();
        if (maxFeeCap_ == 0 || minPrepaid_ == 0) revert InvalidConfig();
        registry = ISponsorRegistry(registry_);
        maxFeeCap = maxFeeCap_;
        minPrepaid = minPrepaid_;
        owner = msg.sender;
        paused = true;
        emit OwnershipTransferred(address(0), msg.sender);
        emit PausedSet(true);
    }

    // ------------------------------------------------------------------ sponsorship (node)

    /// @inheritdoc ISponsor
    function willPay(PaymentContext calldata ctx) external override returns (bool) {
        // The node calls as the recovered sender; a direct caller can only describe itself.
        if (ctx.sender != msg.sender) return false;
        (Reason reason, uint256 reserve, Source source, address app) = _evaluate(ctx);
        if (reason != Reason.OK) return false;

        UserState storage u = _users[app][msg.sender];
        if (source == Source.CREDIT) {
            u.credit -= uint128(reserve);
        } else {
            firstTry[app] -= reserve;
            u.owed = uint112(reserve);
            u.usedFirstTry = true;
        }
        emit Sponsored(app, msg.sender, uint8(source), reserve);
        return true;
    }

    /**
     * @notice Read-only preview of what `willPay` would decide if `ctx.sender` sent `ctx`.
     * @dev The sender gate is not applied: the caller of a preview is not the sender. A transaction
     *      in the same block can still change the outcome.
     */
    function checkPayment(PaymentContext calldata ctx)
        external
        view
        returns (bool ok, uint8 reason, uint256 reserve, uint8 source)
    {
        Reason r;
        Source s;
        (r, reserve, s,) = _evaluate(ctx);
        return (r == Reason.OK, uint8(r), reserve, uint8(s));
    }

    function _evaluate(PaymentContext calldata ctx)
        internal
        view
        returns (Reason, uint256 reserve, Source, address app)
    {
        if (paused) return (Reason.PAUSED, 0, Source.NONE, address(0));
        if (ctx.chainId != block.chainid) return (Reason.WRONG_CHAIN, 0, Source.NONE, address(0));
        if (ctx.calls.length != 1) return (Reason.NOT_SINGLE_CALL, 0, Source.NONE, address(0));

        Call calldata c = ctx.calls[0];
        app = c.to;
        AppConfig storage cfg = _apps[app];
        if (!cfg.registered) return (Reason.NOT_REGISTERED, 0, Source.NONE, app);
        if (!cfg.active) return (Reason.APP_INACTIVE, 0, Source.NONE, app);

        uint8 kind = c.data.length < 4 ? 0 : _kind[app][bytes4(c.data[:4])];
        if (kind == 0) return (Reason.SELECTOR_NOT_ALLOWED, 0, Source.NONE, app);
        if (kind == KIND_SPEND && c.value != 0) return (Reason.VALUE_NOT_ZERO, 0, Source.NONE, app);
        if (ctx.gasLimit == 0 || ctx.gasLimit > cfg.perTxGasCap) {
            return (Reason.GAS_LIMIT_TOO_HIGH, 0, Source.NONE, app);
        }
        if (ctx.maxFeePerGas > maxFeeCap) return (Reason.FEE_TOO_HIGH, 0, Source.NONE, app);

        // Cannot overflow uint112: registerApp enforces perTxGasCap * maxFeeCap <= type(uint112).max.
        reserve = uint256(ctx.gasLimit) * ctx.maxFeePerGas;

        UserState storage u = _users[app][ctx.sender];
        if (u.credit >= reserve && reserve != 0) return (Reason.OK, reserve, Source.CREDIT, app);

        if (kind != KIND_PAID) return (Reason.NO_CREDIT, reserve, Source.NONE, app);
        if (u.usedFirstTry) return (Reason.FIRST_TRY_USED, reserve, Source.NONE, app);
        if (reserve == 0 || firstTry[app] < reserve) return (Reason.POOL_EMPTY, reserve, Source.NONE, app);
        return (Reason.OK, reserve, Source.FIRST_TRY, app);
    }

    // ------------------------------------------------------------------ tenants

    /**
     * @notice Registers `app` as a tenant. Permissionless, with a non-refundable prepaid budget.
     * @dev The caller must be the app itself or the app's `owner()`, so nobody can squat an address
     *      that belongs to someone else. The caller becomes the tenant admin. `msg.value` goes to the
     *      app's first-try pool and cannot be withdrawn. `paidSelector` may carry value (the user
     *      pays it); spend selectors must carry zero value.
     */
    function registerApp(
        address app,
        bytes4 paidSelector,
        bytes4[] calldata spendSelectors,
        uint64 perTxGasCap,
        uint128 perUserCap
    ) external payable {
        if (exitAnnouncedAt != 0) revert ExitInProgress();
        if (app == address(0) || app.code.length == 0) revert ZeroAddress();
        if (_apps[app].registered) revert AlreadyRegistered();
        if (msg.sender != app && _ownerOf(app) != msg.sender) revert NotAppOwner();
        if (msg.value < minPrepaid) revert PrepaidTooLow();
        if (paidSelector == bytes4(0) || perTxGasCap == 0 || perUserCap == 0) revert InvalidConfig();
        if (spendSelectors.length > MAX_SPEND_SELECTORS) revert InvalidConfig();
        if (uint256(perTxGasCap) * maxFeeCap > type(uint112).max) revert InvalidConfig();

        _apps[app] = AppConfig({
            admin: msg.sender,
            perTxGasCap: perTxGasCap,
            registered: true,
            active: true,
            perUserCap: perUserCap,
            paidSelector: paidSelector
        });
        _kind[app][paidSelector] = KIND_PAID;
        for (uint256 i = 0; i < spendSelectors.length; ++i) {
            bytes4 s = spendSelectors[i];
            if (s == bytes4(0) || _kind[app][s] != 0) revert InvalidConfig();
            _kind[app][s] = KIND_SPEND;
            emit SpendSelectorAllowed(app, s);
        }
        firstTry[app] = msg.value;
        emit AppRegistered(app, msg.sender, paidSelector, perTxGasCap, perUserCap, msg.value);
        emit AppFunded(app, msg.sender, msg.value, msg.value);
    }

    /// @notice Adds prepaid funds to an app's first-try pool. Anyone may add; nobody may withdraw.
    function fundApp(address app) external payable {
        if (!_apps[app].registered) revert NotRegisteredApp();
        if (msg.value == 0) revert ZeroValue();
        uint256 pool = firstTry[app] + msg.value;
        firstTry[app] = pool;
        emit AppFunded(app, msg.sender, msg.value, pool);
    }

    /// @notice A tenant admin can switch its own tenant off and on. It cannot withdraw anything.
    function setAppActive(address app, bool active) external {
        AppConfig storage cfg = _apps[app];
        if (!cfg.registered) revert NotRegisteredApp();
        if (msg.sender != cfg.admin) revert NotTenantAdmin();
        cfg.active = active;
        emit AppActiveSet(app, active);
    }

    // ------------------------------------------------------------------ cashback (apps)

    /**
     * @notice Called by a registered app from inside its paid action. `msg.value` is the cashback.
     * @dev Order: (1) repay the user's outstanding first-try cost into the pool, (2) credit the user
     *      up to `perUserCap`, (3) send the excess to the app's pool. The app chooses the fraction.
     */
    function cashback(address user) external payable {
        AppConfig storage cfg = _apps[msg.sender];
        if (!cfg.registered) revert NotRegisteredApp();
        if (!cfg.active) revert AppInactive();
        if (user == address(0)) revert ZeroAddress();
        if (msg.value == 0) revert ZeroValue();

        UserState storage u = _users[msg.sender][user];
        uint256 rest = msg.value;
        uint256 toPool;

        uint256 owed = u.owed;
        uint256 repaid;
        if (owed != 0) {
            repaid = owed < rest ? owed : rest;
            u.owed = uint112(owed - repaid);
            rest -= repaid;
            toPool = repaid;
        }

        uint256 credit = u.credit;
        uint256 room = cfg.perUserCap > credit ? cfg.perUserCap - credit : 0;
        uint256 credited = rest < room ? rest : room;
        if (credited != 0) u.credit = uint128(credit + credited);
        toPool += rest - credited;

        if (toPool != 0) firstTry[msg.sender] += toPool;
        emit Cashback(msg.sender, user, repaid, credited, toPool - repaid);
    }

    // ------------------------------------------------------------------ views

    function creditOf(address app, address user) external view returns (uint256) {
        return _users[app][user].credit;
    }

    function userInfo(address app, address user)
        external
        view
        returns (uint256 credit, uint256 owed, bool usedFirstTry)
    {
        UserState storage u = _users[app][user];
        return (u.credit, u.owed, u.usedFirstTry);
    }

    function appInfo(address app) external view returns (AppConfig memory cfg, uint256 pool) {
        return (_apps[app], firstTry[app]);
    }

    function firstTryPool(address app) external view returns (uint256) {
        return firstTry[app];
    }

    function selectorKind(address app, bytes4 selector) external view returns (uint8) {
        return _kind[app][selector];
    }

    // ------------------------------------------------------------------ owner powers

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        emit PausedSet(paused_);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    /// @notice One-shot. Sets the registry gas-price cap to the immutable `maxFeeCap`. Must come
    ///         before the first lock because raising the cap raises the registry water level.
    function setVaultMaxGasPrice() external onlyOwner {
        if (vaultCapSet) revert VaultCapAlreadySet();
        vaultCapSet = true;
        registry.setMaxGasPrice(maxFeeCap);
        emit VaultCapSet(maxFeeCap);
    }

    function announceExit() external onlyOwner {
        if (exitAnnouncedAt != 0) revert ExitAlreadyAnnounced();
        exitAnnouncedAt = block.timestamp;
        emit ExitAnnounced(block.timestamp + EXIT_DELAY);
    }

    function cancelExit() external onlyOwner {
        if (exitAnnouncedAt == 0) revert ExitNotAnnounced();
        if (exitRequested) revert ExitAlreadyRequested();
        exitAnnouncedAt = 0;
        emit ExitCancelled();
    }

    /// @notice Starts the registry's full exit. Needs a prior `announceExit` older than EXIT_DELAY.
    ///         Sponsorship stops as soon as the registry sees the pending withdrawal.
    function requestVaultExit() external onlyOwner {
        if (exitAnnouncedAt == 0) revert ExitNotAnnounced();
        if (block.timestamp < exitAnnouncedAt + EXIT_DELAY) revert ExitTimelocked();
        if (exitRequested) revert ExitAlreadyRequested();
        exitRequested = true;
        uint256 amount = registry.lockedBalanceOf(address(this));
        registry.withdraw(amount);
        emit ExitRequested(amount);
    }

    /// @notice Claims an exit after the registry delay and sends only the claimed amount to the owner.
    function claimVaultExit() external onlyOwner {
        if (!exitRequested) revert ExitNotRequested();
        uint256 before = address(this).balance;
        registry.claim();
        uint256 got = address(this).balance - before;
        exitRequested = false;
        exitAnnouncedAt = 0;
        (bool ok,) = payable(owner).call{value: got}("");
        if (!ok) revert TransferFailed();
        emit ExitClaimed(owner, got);
    }

    // ------------------------------------------------------------------ vault (anyone)

    /// @notice Locks this contract's whole native balance into the registry for this sponsor.
    function lockPending() external {
        if (!vaultCapSet) revert VaultCapNotSet();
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

    // ------------------------------------------------------------------ internals

    /// @dev Reads `owner()` with a fixed 32-byte return buffer (no return-data bomb).
    function _ownerOf(address app) internal view returns (address who) {
        bool ok;
        uint256 raw;
        bytes4 sel = 0x8da5cb5b; // owner()
        assembly {
            mstore(0x00, sel)
            ok := staticcall(30000, app, 0x00, 0x04, 0x00, 0x20)
            if lt(returndatasize(), 0x20) { ok := 0 }
            raw := mload(0x00)
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        if (ok && raw <= type(uint160).max) who = address(uint160(raw));
    }

    /// @dev Receives cashback overflow, registry claims and stray transfers. All of it is lockable.
    receive() external payable {}
}
