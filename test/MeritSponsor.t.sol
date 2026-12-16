// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

import {ISponsor} from "../src/ISponsor.sol";
import {MeritSponsor} from "../src/MeritSponsor.sol";
import {MeritPass} from "../src/MeritPass.sol";
import {Base} from "./Base.sol";
import {Rogue} from "./mocks/Rogue.sol";
import {SelfRegistering} from "./mocks/SelfRegistering.sol";

contract MeritSponsorTest is Base {
    event Gas(string what, uint256 used);

    MeritSponsor.Reason internal constant OK = MeritSponsor.Reason.OK;

    function setUp() public {
        _baseSetUp();
    }

    // ------------------------------------------------------------------ gates, in order

    function test_gate_sender_mismatch() public {
        _buy(pass, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 1);
        require(!_willPayAs(BOB, ctx), "direct caller cannot spend ALICE's credit");
        _eq(sponsor.creditOf(address(pass), ALICE), PASS_FEE / 2, "alice credit intact");
    }

    function test_gate_paused() public {
        _buy(pass, ALICE);
        vm.prank(OWNER_);
        sponsor.setPaused(true);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 1);
        require(_reason(ctx) == MeritSponsor.Reason.PAUSED, "paused code");
        require(!_willPayAs(ALICE, ctx), "paused declines");
    }

    function test_gate_wrong_chain() public {
        _buy(pass, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 1);
        ctx.chainId = 1;
        require(_reason(ctx) == MeritSponsor.Reason.WRONG_CHAIN, "chain code");
        require(!_willPayAs(ALICE, ctx), "wrong chain declines");
    }

    function test_gate_not_single_call() public {
        _buy(pass, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 1);
        ctx.calls = new ISponsor.Call[](2);
        require(_reason(ctx) == MeritSponsor.Reason.NOT_SINGLE_CALL, "two calls");
        require(!_willPayAs(ALICE, ctx), "two calls decline");
        ctx.calls = new ISponsor.Call[](0);
        require(_reason(ctx) == MeritSponsor.Reason.NOT_SINGLE_CALL, "zero calls");
    }

    function test_gate_not_registered_and_inactive() public {
        MeritPass stranger = new MeritPass(address(sponsor), PASS_FEE);
        ISponsor.PaymentContext memory ctx = _useCtx(stranger, ALICE, 1);
        require(_reason(ctx) == MeritSponsor.Reason.NOT_REGISTERED, "unregistered");
        require(!_willPayAs(ALICE, ctx), "unregistered declines");

        _buy(pass, ALICE);
        vm.prank(TENANT);
        sponsor.setAppActive(address(pass), false);
        ctx = _useCtx(pass, ALICE, 1);
        require(_reason(ctx) == MeritSponsor.Reason.APP_INACTIVE, "inactive");
        require(!_willPayAs(ALICE, ctx), "inactive declines");
    }

    function test_gate_selector_not_allowed() public {
        _buy(pass, ALICE);
        ISponsor.PaymentContext memory ctx =
            _ctxRaw(address(pass), ALICE, abi.encodeCall(MeritPass.withdraw, (payable(ALICE))), 0, GAS, FEE_CAP);
        require(_reason(ctx) == MeritSponsor.Reason.SELECTOR_NOT_ALLOWED, "withdraw not allowed");
        ctx.calls[0].data = hex"0102";
        require(_reason(ctx) == MeritSponsor.Reason.SELECTOR_NOT_ALLOWED, "short data");
        ctx.calls[0].data = "";
        require(_reason(ctx) == MeritSponsor.Reason.SELECTOR_NOT_ALLOWED, "empty data");
        require(!_willPayAs(ALICE, ctx), "declines");
    }

    function test_gate_value_must_be_zero_for_spend_selector() public {
        _buy(pass, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 1);
        ctx.calls[0].value = 1;
        require(_reason(ctx) == MeritSponsor.Reason.VALUE_NOT_ZERO, "value");
        require(!_willPayAs(ALICE, ctx), "value declines");
        // The paid selector may carry value: it comes from the sender, not from the sponsor.
        require(_reason(_buyCtx(pass, ALICE)) == OK, "buy with value is fine");
    }

    function test_gate_gas_limit() public {
        _buy(pass, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 1);
        ctx.gasLimit = GAS_CAP + 1;
        require(_reason(ctx) == MeritSponsor.Reason.GAS_LIMIT_TOO_HIGH, "cap");
        ctx.gasLimit = 0;
        require(_reason(ctx) == MeritSponsor.Reason.GAS_LIMIT_TOO_HIGH, "zero gas");
        require(!_willPayAs(ALICE, ctx), "declines");
        ctx.gasLimit = GAS_CAP; // exactly at cap: reserve 4e14 <= credit 5e14
        require(_reason(ctx) == OK, "at cap passes");
    }

    function test_gate_fee_cap() public {
        _buy(pass, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 1);
        ctx.maxFeePerGas = FEE_CAP + 1;
        require(_reason(ctx) == MeritSponsor.Reason.FEE_TOO_HIGH, "fee above cap");
        ctx.maxFeePerGas = 10 gwei; // the kit gas sizer default
        require(_reason(ctx) == MeritSponsor.Reason.FEE_TOO_HIGH, "10 gwei");
        require(!_willPayAs(ALICE, ctx), "declines");
        ctx.maxFeePerGas = FEE_CAP;
        require(_reason(ctx) == OK, "exactly at cap passes");
    }

    function test_gate_order() public {
        vm.prank(OWNER_);
        sponsor.setPaused(true);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 1);
        ctx.chainId = 1;
        ctx.maxFeePerGas = 100 gwei;
        require(_reason(ctx) == MeritSponsor.Reason.PAUSED, "paused first");
        vm.prank(OWNER_);
        sponsor.setPaused(false);
        require(_reason(ctx) == MeritSponsor.Reason.WRONG_CHAIN, "chain before fee");
        ctx.chainId = CHAIN_ID;
        ctx.calls[0].data = hex"deadbeef";
        require(_reason(ctx) == MeritSponsor.Reason.SELECTOR_NOT_ALLOWED, "selector before fee");
        ctx.calls[0].data = abi.encodeCall(MeritPass.use, (1));
        ctx.gasLimit = GAS_CAP + 1;
        require(_reason(ctx) == MeritSponsor.Reason.GAS_LIMIT_TOO_HIGH, "gas before fee");
        ctx.gasLimit = GAS;
        require(_reason(ctx) == MeritSponsor.Reason.FEE_TOO_HIGH, "fee before credit");
    }

    // ------------------------------------------------------------------ earn -> spend

    function test_earn_then_spend_debits_exactly_the_reserve() public {
        _buy(pass, ALICE);
        _eq(sponsor.creditOf(address(pass), ALICE), PASS_FEE / 2, "cashback credited");

        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 1);
        (bool ok, MeritSponsor.Reason r, uint256 reserve, MeritSponsor.Source s) = _check(ctx);
        require(ok && r == OK && s == MeritSponsor.Source.CREDIT, "preview");
        _eq(reserve, RESERVE, "reserve = gasLimit * maxFee");

        require(_willPayAs(ALICE, ctx), "sponsored");
        _eq(sponsor.creditOf(address(pass), ALICE), PASS_FEE / 2 - RESERVE, "credit dropped by exactly the reserve");

        // 2e14 left < 3e14 reserve: next call is declined
        require(_reason(ctx) == MeritSponsor.Reason.NO_CREDIT, "no credit left");
        require(!_willPayAs(ALICE, ctx), "declined");
        _eq(sponsor.creditOf(address(pass), ALICE), PASS_FEE / 2 - RESERVE, "decline did not change credit");
    }

    function test_never_paid_user_cannot_use_spend_selector() public {
        ISponsor.PaymentContext memory ctx = _useCtx(pass, BOT, 1);
        require(_reason(ctx) == MeritSponsor.Reason.NO_CREDIT, "never-paid user declined");
        require(!_willPayAs(BOT, ctx), "declined");
        _eq(sponsor.firstTryPool(address(pass)), MIN_PREPAID, "pool untouched");
    }

    function test_reverting_approved_call_burns_the_users_own_credit() public {
        _buy(pass, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 0); // use(0) reverts in the body
        require(_willPayAs(ALICE, ctx), "policy approves; body would revert");
        _eq(sponsor.creditOf(address(pass), ALICE), PASS_FEE / 2 - RESERVE, "credit burned anyway");
        _eq(sponsor.firstTryPool(address(pass)), MIN_PREPAID, "pool unchanged");
    }

    function test_credit_is_capped_and_overflow_goes_to_pool() public {
        uint256 pool0 = sponsor.firstTryPool(address(pass));
        for (uint256 i = 0; i < 4; ++i) _buy(pass, ALICE); // 4 x 5e14 = perUserCap
        _eq(sponsor.creditOf(address(pass), ALICE), USER_CAP, "at cap");
        _eq(sponsor.firstTryPool(address(pass)), pool0, "no overflow yet");
        _buy(pass, ALICE);
        _eq(sponsor.creditOf(address(pass), ALICE), USER_CAP, "still at cap");
        _eq(sponsor.firstTryPool(address(pass)), pool0 + PASS_FEE / 2, "overflow to first-try pool");
    }

    function test_partial_overflow_split() public {
        for (uint256 i = 0; i < 3; ++i) _buy(pass, ALICE); // 1.5e15
        require(_willPayAs(ALICE, _useCtx(pass, ALICE, 1)), "spend"); // 1.2e15
        _buy(pass, ALICE); // 1.7e15
        _eq(sponsor.creditOf(address(pass), ALICE), 1.7e15, "1.7e15");
        uint256 pool0 = sponsor.firstTryPool(address(pass));
        _buy(pass, ALICE); // room 3e14, 2e14 overflows
        _eq(sponsor.creditOf(address(pass), ALICE), USER_CAP, "capped");
        _eq(sponsor.firstTryPool(address(pass)), pool0 + 2e14, "partial overflow");
    }

    // ------------------------------------------------------------------ first try

    function test_first_try_exactly_k_then_pool_empty() public {
        uint256 k = MIN_PREPAID / RESERVE;
        _eq(k, 16, "K");
        for (uint256 i = 0; i < k; ++i) {
            address newcomer = address(uint160(0x1000 + i));
            ISponsor.PaymentContext memory ctx = _buyCtx(pass, newcomer);
            (bool ok,,, MeritSponsor.Source s) = _check(ctx);
            require(ok && s == MeritSponsor.Source.FIRST_TRY, "first try preview");
            require(_willPayAs(newcomer, ctx), "newcomer approved");
        }
        _eq(sponsor.firstTryPool(address(pass)), MIN_PREPAID - k * RESERVE, "remainder");
        address late = address(uint160(0x2000));
        ISponsor.PaymentContext memory c2 = _buyCtx(pass, late);
        require(_reason(c2) == MeritSponsor.Reason.POOL_EMPTY, "pool empty");
        require(!_willPayAs(late, c2), "K+1 declined");
    }

    function test_first_try_is_one_shot_per_user() public {
        ISponsor.PaymentContext memory ctx = _buyCtx(pass, BOT);
        require(_willPayAs(BOT, ctx), "first try");
        (uint256 credit, uint256 owed, bool used) = sponsor.userInfo(address(pass), BOT);
        _eq(credit, 0, "no credit");
        _eq(owed, RESERVE, "owes the reserve");
        require(used, "marked used");
        require(_reason(ctx) == MeritSponsor.Reason.FIRST_TRY_USED, "second try declined");
        require(!_willPayAs(BOT, ctx), "declined");
        _eq(sponsor.firstTryPool(address(pass)), MIN_PREPAID - RESERVE, "pool only paid once");
    }

    function test_first_try_only_for_paid_selector() public view {
        require(_reason(_useCtx(pass, BOT, 1)) == MeritSponsor.Reason.NO_CREDIT, "use has no first try");
        require(_reason(_buyCtx(pass, BOT)) == OK, "buy has");
    }

    function test_first_purchase_repays_the_first_try() public {
        require(_willPayAs(BOT, _buyCtx(pass, BOT)), "first try");
        _eq(sponsor.firstTryPool(address(pass)), MIN_PREPAID - RESERVE, "debited");
        _buy(pass, BOT); // body of the sponsored buy: cashback of 5e14
        (uint256 credit, uint256 owed,) = sponsor.userInfo(address(pass), BOT);
        _eq(owed, 0, "owed cleared");
        _eq(sponsor.firstTryPool(address(pass)), MIN_PREPAID, "pool refilled by exactly the first-try cost");
        _eq(credit, PASS_FEE / 2 - RESERVE, "only the remainder is credit");
    }

    function test_partial_repay_when_cashback_smaller_than_owed() public {
        vm.startPrank(TENANT);
        MeritPass cheap = new MeritPass(address(sponsor), 1e12); // cashback 5e11
        bytes4[] memory spend = new bytes4[](1);
        spend[0] = MeritPass.use.selector;
        sponsor.registerApp{value: MIN_PREPAID}(address(cheap), MeritPass.buy.selector, spend, GAS_CAP, USER_CAP);
        vm.stopPrank();

        require(_willPayAs(BOT, _buyCtx(cheap, BOT)), "first try");
        vm.deal(BOT, 1 ether);
        vm.prank(BOT);
        cheap.buy{value: 1e12}();
        (uint256 credit, uint256 owed,) = sponsor.userInfo(address(cheap), BOT);
        _eq(credit, 0, "all cashback went to repay");
        _eq(owed, RESERVE - 5e11, "remaining debt");
        _eq(sponsor.firstTryPool(address(cheap)), MIN_PREPAID - RESERVE + 5e11, "partial repay in pool");
    }

    function test_flood_then_real_customers_refill_the_pool() public {
        uint256 k = MIN_PREPAID / RESERVE;
        for (uint256 i = 0; i < k; ++i) {
            address b = address(uint160(0x3000 + i));
            require(_willPayAs(b, _buyCtx(pass, b)), "bot first try");
        }
        address newcomer = address(uint160(0x4000));
        require(!_willPayAs(newcomer, _buyCtx(pass, newcomer)), "pool empty for the newcomer");
        _buy(pass, address(uint160(0x3000))); // one first-try user turns into a customer
        require(_willPayAs(newcomer, _buyCtx(pass, newcomer)), "refilled: newcomer gets in");
        address another = address(uint160(0x4001));
        require(!_willPayAs(another, _buyCtx(pass, another)), "exactly one slot was refilled");
    }

    // ------------------------------------------------------------------ never paid, isolation, rogue

    function test_never_paid_user_declined_everywhere() public {
        require(!_willPayAs(BOT, _useCtx(pass, BOT, 1)), "use");
        require(!_willPayAs(BOT, _useCtx(pass2, BOT, 1)), "use app2");
        (uint256 credit, uint256 owed, bool used) = sponsor.userInfo(address(pass), BOT);
        require(credit == 0 && owed == 0 && !used, "nothing written");
    }

    function test_tenant_isolation() public {
        _buy(pass, ALICE);
        require(_reason(_useCtx(pass, ALICE, 1)) == OK, "own tenant ok");
        require(_reason(_useCtx(pass2, ALICE, 1)) == MeritSponsor.Reason.NO_CREDIT, "other tenant: no credit");
        uint256 k = MIN_PREPAID / RESERVE;
        for (uint256 i = 0; i < k; ++i) {
            address b = address(uint160(0x5000 + i));
            require(_willPayAs(b, _buyCtx(pass, b)), "drain tenant 1");
        }
        _eq(sponsor.firstTryPool(address(pass2)), MIN_PREPAID, "tenant 2 pool intact");
        require(_willPayAs(BOT, _buyCtx(pass2, BOT)), "tenant 2 still serves newcomers");
        vm.prank(TENANT2);
        vm.expectRevert(MeritSponsor.NotTenantAdmin.selector);
        sponsor.setAppActive(address(pass), false);
    }

    function test_rogue_cashback_from_unregistered_contract_reverts() public {
        Rogue rogue = new Rogue();
        vm.expectRevert(MeritSponsor.NotRegisteredApp.selector);
        rogue.attack{value: 1 ether}(address(sponsor), BOT);
        _eq(sponsor.creditOf(address(rogue), BOT), 0, "no credit");
    }

    function test_cashback_from_eoa_and_tenant_admin_reverts() public {
        vm.deal(BOT, 1 ether);
        vm.prank(BOT);
        vm.expectRevert(MeritSponsor.NotRegisteredApp.selector);
        sponsor.cashback{value: 1 ether}(BOT);
        vm.deal(TENANT, 1 ether);
        vm.prank(TENANT);
        vm.expectRevert(MeritSponsor.NotRegisteredApp.selector);
        sponsor.cashback{value: 1 ether}(BOT);
    }

    function test_cashback_zero_value_zero_user_and_inactive_app_revert() public {
        vm.prank(address(pass));
        vm.expectRevert(MeritSponsor.ZeroValue.selector);
        sponsor.cashback(ALICE);
        vm.deal(address(pass), 1 ether);
        vm.prank(address(pass));
        vm.expectRevert(MeritSponsor.ZeroAddress.selector);
        sponsor.cashback{value: 1}(address(0));
        vm.prank(TENANT);
        sponsor.setAppActive(address(pass), false);
        vm.prank(address(pass));
        vm.expectRevert(MeritSponsor.AppInactive.selector);
        sponsor.cashback{value: 1}(ALICE);
        vm.deal(ALICE, 1 ether);
        vm.prank(ALICE);
        vm.expectRevert(MeritSponsor.AppInactive.selector);
        pass.buy{value: PASS_FEE}();
    }

    // ------------------------------------------------------------------ declines write nothing

    function test_decline_writes_no_state_and_no_slots() public {
        _buy(pass, ALICE);
        uint256 pool = sponsor.firstTryPool(address(pass));
        uint256 credit = sponsor.creditOf(address(pass), ALICE);

        ISponsor.PaymentContext[6] memory bad;
        bad[0] = _useCtx(pass, BOT, 1); // never paid
        bad[1] = _useCtx(pass, ALICE, 1);
        bad[1].maxFeePerGas = 3 gwei; // fee cap
        bad[2] = _useCtx(pass, ALICE, 1);
        bad[2].chainId = 7;
        bad[3] = _useCtx(pass2, ALICE, 1); // wrong tenant
        bad[4] = _buyCtx(pass, BOT);
        bad[4].gasLimit = GAS_CAP + 1;
        bad[5] = _useCtx(pass, ALICE, 1);
        bad[5].calls[0].value = 5;

        for (uint256 i = 0; i < bad.length; ++i) {
            vm.record();
            require(!_willPayAs(bad[i].sender, bad[i]), "declined");
            (, bytes32[] memory writes) = vm.accesses(address(sponsor));
            _eq(writes.length, 0, "decline: zero SSTOREs");
        }
        _eq(sponsor.firstTryPool(address(pass)), pool, "pool unchanged");
        _eq(sponsor.creditOf(address(pass), ALICE), credit, "credit unchanged");
        (uint256 c, uint256 o, bool u) = sponsor.userInfo(address(pass), BOT);
        require(c == 0 && o == 0 && !u, "bot untouched");
    }

    function testFuzz_decline_leaves_state_unchanged(uint64 gasLimit, uint256 fee, uint256 value, bytes4 sel) public {
        _buy(pass, ALICE);
        ISponsor.PaymentContext memory ctx = _ctxRaw(address(pass), BOT, abi.encodePacked(sel), value, gasLimit, fee);
        (bool ok,,,) = _check(ctx);
        uint256 pool = sponsor.firstTryPool(address(pass));
        bool res = _willPayAs(BOT, ctx);
        require(res == ok, "preview matches");
        if (!res) {
            _eq(sponsor.firstTryPool(address(pass)), pool, "pool");
            (uint256 c, uint256 o, bool u) = sponsor.userInfo(address(pass), BOT);
            require(c == 0 && o == 0 && !u, "bot untouched");
        }
    }

    // ------------------------------------------------------------------ parallelism

    function test_credit_path_writes_exactly_one_per_user_slot() public {
        _buy(pass, ALICE);
        vm.record();
        require(_willPayAs(ALICE, _useCtx(pass, ALICE, 1)), "approved");
        (, bytes32[] memory writes) = vm.accesses(address(sponsor));
        _eq(_unique(writes), 1, "one storage slot written on the credit path");
        _buy(pass, BOB);
        bytes32 first = writes[0];
        vm.record();
        require(_willPayAs(BOB, _useCtx(pass, BOB, 1)), "bob approved");
        (, bytes32[] memory writes2) = vm.accesses(address(sponsor));
        _eq(_unique(writes2), 1, "one slot for bob");
        require(writes2[0] != first, "per-user slots do not collide");
    }

    function test_first_try_path_writes_pool_and_user_slot_only() public {
        vm.record();
        require(_willPayAs(BOT, _buyCtx(pass, BOT)), "first try");
        (, bytes32[] memory writes) = vm.accesses(address(sponsor));
        _eq(_unique(writes), 2, "pool slot + user slot");
    }

    function _unique(bytes32[] memory a) internal pure returns (uint256 n) {
        for (uint256 i = 0; i < a.length; ++i) {
            bool seen;
            for (uint256 j = 0; j < i; ++j) {
                if (a[j] == a[i]) {
                    seen = true;
                    break;
                }
            }
            if (!seen) ++n;
        }
    }

    // ------------------------------------------------------------------ checkPayment == willPay

    function testFuzz_checkPayment_matches_willPay(
        uint8 buys,
        uint8 spends,
        uint64 gasLimit,
        uint256 fee,
        uint8 selPick,
        uint8 valuePick,
        bool alt
    ) public {
        buys = buys % 5;
        for (uint256 i = 0; i < buys; ++i) _buy(pass, ALICE);
        spends = spends % 4;
        for (uint256 i = 0; i < spends; ++i) _willPayAs(ALICE, _useCtx(pass, ALICE, 1));

        bytes memory data = selPick % 3 == 0
            ? abi.encodeCall(MeritPass.buy, ())
            : selPick % 3 == 1 ? abi.encodeCall(MeritPass.use, (1)) : abi.encodeCall(MeritPass.withdraw, (payable(ALICE)));
        ISponsor.PaymentContext memory ctx = _ctxRaw(
            address(alt ? pass : pass2), ALICE, data, valuePick % 2 == 0 ? 0 : PASS_FEE, gasLimit, fee % (4 gwei)
        );

        (bool ok, MeritSponsor.Reason r, uint256 reserve, MeritSponsor.Source s) = _check(ctx);
        address app = ctx.calls[0].to;
        uint256 credit = sponsor.creditOf(app, ALICE);
        uint256 pool = sponsor.firstTryPool(app);
        bool res = _willPayAs(ALICE, ctx);
        require(res == ok, "willPay == checkPayment.ok");
        require(ok == (r == OK), "ok iff reason OK");
        require(ok == (s != MeritSponsor.Source.NONE), "ok iff source");
        if (res && s == MeritSponsor.Source.CREDIT) {
            _eq(sponsor.creditOf(app, ALICE), credit - reserve, "credit debited by reserve");
            _eq(sponsor.firstTryPool(app), pool, "pool untouched");
        } else if (res) {
            _eq(sponsor.firstTryPool(app), pool - reserve, "pool debited by reserve");
            _eq(sponsor.creditOf(app, ALICE), credit, "credit untouched");
        }
    }

    // ------------------------------------------------------------------ registration

    function test_register_requires_prepaid_minimum() public {
        MeritPass p = new MeritPass(address(sponsor), PASS_FEE); // owner() == this test
        bytes4[] memory spend = new bytes4[](0);
        vm.deal(address(this), 1 ether);
        vm.expectRevert(MeritSponsor.PrepaidTooLow.selector);
        sponsor.registerApp{value: MIN_PREPAID - 1}(address(p), MeritPass.buy.selector, spend, GAS_CAP, USER_CAP);
        sponsor.registerApp{value: MIN_PREPAID}(address(p), MeritPass.buy.selector, spend, GAS_CAP, USER_CAP);
        (MeritSponsor.AppConfig memory cfg, uint256 pool) = sponsor.appInfo(address(p));
        require(cfg.admin == address(this) && cfg.registered && cfg.active, "registered");
        _eq(pool, MIN_PREPAID, "prepaid is the pool");
    }

    function test_register_cannot_squat_someone_elses_app() public {
        bytes4[] memory spend = new bytes4[](0);
        vm.deal(BOT, 1 ether);
        vm.prank(BOT);
        vm.expectRevert(MeritSponsor.AlreadyRegistered.selector);
        sponsor.registerApp{value: MIN_PREPAID}(address(pass), MeritPass.buy.selector, spend, GAS_CAP, USER_CAP);
        MeritPass fresh = new MeritPass(address(sponsor), PASS_FEE); // owned by this test, not BOT
        vm.prank(BOT);
        vm.expectRevert(MeritSponsor.NotAppOwner.selector);
        sponsor.registerApp{value: MIN_PREPAID}(address(fresh), MeritPass.buy.selector, spend, GAS_CAP, USER_CAP);
    }

    function test_register_twice_eoa_and_bad_config_revert() public {
        bytes4[] memory spend = new bytes4[](0);
        vm.prank(TENANT);
        vm.expectRevert(MeritSponsor.AlreadyRegistered.selector);
        sponsor.registerApp{value: MIN_PREPAID}(address(pass), MeritPass.buy.selector, spend, GAS_CAP, USER_CAP);
        vm.prank(TENANT);
        vm.expectRevert(MeritSponsor.ZeroAddress.selector);
        sponsor.registerApp{value: MIN_PREPAID}(address(0x1234), MeritPass.buy.selector, spend, GAS_CAP, USER_CAP);

        MeritPass p = new MeritPass(address(sponsor), PASS_FEE);
        vm.deal(address(this), 10 ether);
        vm.expectRevert(MeritSponsor.InvalidConfig.selector);
        sponsor.registerApp{value: MIN_PREPAID}(address(p), bytes4(0), spend, GAS_CAP, USER_CAP);
        vm.expectRevert(MeritSponsor.InvalidConfig.selector);
        sponsor.registerApp{value: MIN_PREPAID}(address(p), MeritPass.buy.selector, spend, 0, USER_CAP);
        vm.expectRevert(MeritSponsor.InvalidConfig.selector);
        sponsor.registerApp{value: MIN_PREPAID}(address(p), MeritPass.buy.selector, spend, GAS_CAP, 0);
        bytes4[] memory dup = new bytes4[](1);
        dup[0] = MeritPass.buy.selector;
        vm.expectRevert(MeritSponsor.InvalidConfig.selector);
        sponsor.registerApp{value: MIN_PREPAID}(address(p), MeritPass.buy.selector, dup, GAS_CAP, USER_CAP);
        bytes4[] memory many = new bytes4[](9);
        for (uint256 i = 0; i < 9; ++i) many[i] = bytes4(uint32(0x10000 + i));
        vm.expectRevert(MeritSponsor.InvalidConfig.selector);
        sponsor.registerApp{value: MIN_PREPAID}(address(p), MeritPass.buy.selector, many, GAS_CAP, USER_CAP);
    }

    function test_app_can_register_itself() public {
        SelfRegistering s = new SelfRegistering();
        vm.deal(address(this), 1 ether);
        s.register{value: MIN_PREPAID}(address(sponsor), SelfRegistering.ping.selector);
        (MeritSponsor.AppConfig memory cfg,) = sponsor.appInfo(address(s));
        require(cfg.admin == address(s) && cfg.registered, "self registered");
    }

    function test_tenant_admin_can_fund_and_deactivate_but_not_withdraw() public {
        vm.deal(TENANT, 1 ether);
        vm.prank(TENANT);
        sponsor.fundApp{value: 0.01 ether}(address(pass));
        _eq(sponsor.firstTryPool(address(pass)), MIN_PREPAID + 0.01 ether, "funded");

        vm.prank(TENANT);
        sponsor.setAppActive(address(pass), false);
        require(_reason(_buyCtx(pass, BOT)) == MeritSponsor.Reason.APP_INACTIVE, "inactive");
        vm.prank(BOT);
        vm.expectRevert(MeritSponsor.NotTenantAdmin.selector);
        sponsor.setAppActive(address(pass), true);
        vm.prank(TENANT);
        sponsor.setAppActive(address(pass), true);
        require(_reason(_buyCtx(pass, BOT)) == OK, "reactivated");

        vm.expectRevert(MeritSponsor.NotRegisteredApp.selector);
        sponsor.fundApp{value: 1}(address(0xdead));
        vm.expectRevert(MeritSponsor.ZeroValue.selector);
        sponsor.fundApp(address(pass));
    }

    // ------------------------------------------------------------------ vault and owner powers

    function test_funds_are_locked_into_the_registry() public {
        _eq(registry.lockedBalanceOf(address(sponsor)), 2 * MIN_PREPAID, "both prepaids locked");
        _eq(registry.maxGasPriceOf(address(sponsor)), FEE_CAP, "registry gas cap = immutable cap");
        _eq(address(sponsor).balance, 0, "nothing idle");
        _buy(pass, ALICE);
        _eq(address(sponsor).balance, PASS_FEE / 2, "cashback is idle until locked");
        sponsor.lockPending(); // permissionless
        _eq(registry.lockedBalanceOf(address(sponsor)), 2 * MIN_PREPAID + PASS_FEE / 2, "topped up");
    }

    function test_lock_requires_cap_first_and_cap_is_one_shot() public {
        vm.prank(OWNER_);
        MeritSponsor s2 = new MeritSponsor(address(registry), FEE_CAP, MIN_PREPAID);
        vm.deal(address(s2), 1 ether);
        vm.expectRevert(MeritSponsor.VaultCapNotSet.selector);
        s2.lockPending();
        vm.prank(OWNER_);
        s2.setVaultMaxGasPrice();
        vm.prank(OWNER_);
        vm.expectRevert(MeritSponsor.VaultCapAlreadySet.selector);
        s2.setVaultMaxGasPrice();
        s2.lockPending();
        vm.expectRevert(MeritSponsor.ZeroValue.selector);
        s2.lockPending();
    }

    function test_owner_powers_are_owner_only() public {
        vm.startPrank(BOT);
        vm.expectRevert(MeritSponsor.NotOwner.selector);
        sponsor.setPaused(true);
        vm.expectRevert(MeritSponsor.NotOwner.selector);
        sponsor.setVaultMaxGasPrice();
        vm.expectRevert(MeritSponsor.NotOwner.selector);
        sponsor.announceExit();
        vm.expectRevert(MeritSponsor.NotOwner.selector);
        sponsor.cancelExit();
        vm.expectRevert(MeritSponsor.NotOwner.selector);
        sponsor.requestVaultExit();
        vm.expectRevert(MeritSponsor.NotOwner.selector);
        sponsor.claimVaultExit();
        vm.expectRevert(MeritSponsor.NotOwner.selector);
        sponsor.transferOwnership(BOT);
        vm.stopPrank();
    }

    function test_exit_is_timelocked_and_blocks_new_tenants() public {
        vm.prank(OWNER_);
        vm.expectRevert(MeritSponsor.ExitNotAnnounced.selector);
        sponsor.requestVaultExit();

        vm.warp(1_000_000);
        vm.prank(OWNER_);
        sponsor.announceExit();
        MeritPass p = new MeritPass(address(sponsor), PASS_FEE);
        bytes4[] memory spend = new bytes4[](0);
        vm.deal(address(this), 1 ether);
        vm.expectRevert(MeritSponsor.ExitInProgress.selector);
        sponsor.registerApp{value: MIN_PREPAID}(address(p), MeritPass.buy.selector, spend, GAS_CAP, USER_CAP);
        require(_willPayAs(BOT, _buyCtx(pass, BOT)), "still sponsoring during the delay");

        vm.warp(1_000_000 + 3 days - 1);
        vm.prank(OWNER_);
        vm.expectRevert(MeritSponsor.ExitTimelocked.selector);
        sponsor.requestVaultExit();

        vm.warp(1_000_000 + 3 days);
        vm.prank(OWNER_);
        sponsor.requestVaultExit();
        (uint256 pending,) = registry.withdrawalOf(address(sponsor));
        _eq(pending, 2 * MIN_PREPAID, "registry exit pending");

        vm.prank(OWNER_);
        vm.expectRevert(MeritSponsor.ExitAlreadyRequested.selector);
        sponsor.cancelExit();

        vm.roll(block.number + 256);
        uint256 before = OWNER_.balance;
        vm.prank(OWNER_);
        sponsor.claimVaultExit();
        _eq(OWNER_.balance - before, 2 * MIN_PREPAID, "owner receives the claimed vault");
    }

    function test_exit_can_be_cancelled_before_request() public {
        vm.startPrank(OWNER_);
        sponsor.announceExit();
        vm.expectRevert(MeritSponsor.ExitAlreadyAnnounced.selector);
        sponsor.announceExit();
        sponsor.cancelExit();
        vm.expectRevert(MeritSponsor.ExitNotAnnounced.selector);
        sponsor.cancelExit();
        vm.expectRevert(MeritSponsor.ExitNotRequested.selector);
        sponsor.claimVaultExit();
        vm.stopPrank();
    }

    function test_claim_does_not_sweep_idle_tenant_funds() public {
        _buy(pass, ALICE); // idle cashback balance
        vm.warp(1_000_000);
        vm.prank(OWNER_);
        sponsor.announceExit();
        vm.warp(1_000_000 + 3 days);
        vm.prank(OWNER_);
        sponsor.requestVaultExit();
        vm.roll(block.number + 256);
        vm.prank(OWNER_);
        sponsor.claimVaultExit();
        _eq(address(sponsor).balance, PASS_FEE / 2, "idle cashback stays in the contract");
    }

    function test_transfer_ownership() public {
        vm.prank(OWNER_);
        sponsor.transferOwnership(BOB);
        vm.prank(OWNER_);
        vm.expectRevert(MeritSponsor.NotOwner.selector);
        sponsor.setPaused(true);
        vm.prank(BOB);
        sponsor.setPaused(true);
        vm.prank(BOB);
        vm.expectRevert(MeritSponsor.ZeroAddress.selector);
        sponsor.transferOwnership(address(0));
    }

    function test_constructor_validation() public {
        vm.expectRevert(MeritSponsor.ZeroAddress.selector);
        new MeritSponsor(address(0), FEE_CAP, MIN_PREPAID);
        vm.expectRevert(MeritSponsor.InvalidConfig.selector);
        new MeritSponsor(address(registry), 0, MIN_PREPAID);
        vm.expectRevert(MeritSponsor.InvalidConfig.selector);
        new MeritSponsor(address(registry), FEE_CAP, 0);
    }

    function test_gas_cap_times_fee_cap_must_fit_reserve_slot() public {
        MeritSponsor huge = new MeritSponsor(address(registry), type(uint128).max, 1);
        MeritPass p = new MeritPass(address(huge), PASS_FEE);
        bytes4[] memory spend = new bytes4[](0);
        vm.expectRevert(MeritSponsor.InvalidConfig.selector);
        huge.registerApp{value: 1}(address(p), MeritPass.buy.selector, spend, type(uint64).max, USER_CAP);
    }

    // ------------------------------------------------------------------ MeritPass

    function test_pass_buy_requires_exact_fee_and_splits_it() public {
        vm.deal(ALICE, 1 ether);
        vm.prank(ALICE);
        vm.expectRevert(MeritPass.WrongFee.selector);
        pass.buy{value: PASS_FEE - 1}();
        vm.prank(ALICE);
        pass.buy{value: PASS_FEE}();
        _eq(address(pass).balance, PASS_FEE / 2, "treasury is half");
        _eq(sponsor.creditOf(address(pass), ALICE), PASS_FEE / 2, "other half is ALICE's credit");
        _eq(pass.passes(ALICE), 1, "pass recorded");
    }

    function test_pass_owner_withdraws_treasury_only() public {
        _buy(pass, ALICE);
        vm.prank(BOT);
        vm.expectRevert(MeritPass.NotOwner.selector);
        pass.withdraw(payable(BOT));
        uint256 before = TENANT.balance;
        vm.prank(TENANT);
        pass.withdraw(payable(TENANT));
        _eq(TENANT.balance - before, PASS_FEE / 2, "treasury half");
        _eq(sponsor.creditOf(address(pass), ALICE), PASS_FEE / 2, "credit unaffected");
    }

    function test_pass_use_reverts_on_zero_and_writes_state() public {
        vm.prank(ALICE);
        vm.expectRevert(MeritPass.ZeroInput.selector);
        pass.use(0);
        vm.prank(ALICE);
        pass.use(3);
        _eq(pass.uses(ALICE), 3, "state write");
    }

    // ------------------------------------------------------------------ gas numbers

    function test_gas_numbers() public {
        _buy(pass, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE, 1);
        vm.prank(ALICE);
        uint256 g0 = gasleft();
        sponsor.willPay(ctx);
        emit Gas("willPay credit path", g0 - gasleft());

        ISponsor.PaymentContext memory ft = _buyCtx(pass, BOT);
        vm.prank(BOT);
        g0 = gasleft();
        sponsor.willPay(ft);
        emit Gas("willPay first-try path", g0 - gasleft());

        ISponsor.PaymentContext memory bad = _useCtx(pass, BOB, 1);
        vm.prank(BOB);
        g0 = gasleft();
        sponsor.willPay(bad);
        emit Gas("willPay decline NO_CREDIT", g0 - gasleft());
    }
}
