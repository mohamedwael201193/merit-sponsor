// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

import {ISponsor} from "../src/ISponsor.sol";
import {MeritSponsor} from "../src/MeritSponsor.sol";
import {MeritPass} from "../src/MeritPass.sol";
import {Base} from "./Base.sol";

contract MeritSponsorTest is Base {
    uint256 internal constant HALF = PASS_FEE / 2;

    function setUp() public {
        _baseSetUp();
    }

    // ---------------------------------------------------------------- never paid

    function test_never_paid_is_declined_on_every_function_of_the_app() public {
        bytes[4] memory data = [
            abi.encodeCall(MeritPass.use, (1)),
            abi.encodeCall(MeritPass.buy, ()),
            abi.encodeCall(MeritPass.buyFor, (BOT)),
            bytes("")
        ];
        for (uint256 i = 0; i < data.length; ++i) {
            ISponsor.PaymentContext memory ctx = _ctx(address(pass), BOT, data[i], 0, GAS, FEE_CAP);
            _is(_reason(ctx), MeritSponsor.Reason.NOT_ENOUGH_CREDIT, "reason");
            require(!_willPayAs(BOT, ctx), "declined");
        }
    }

    function testFuzz_never_paid_is_always_declined(address bot, address to, bytes calldata data, uint64 gas_, uint256 fee)
        public
    {
        require(!_willPayAs(bot, _ctx(to, bot, data, 0, gas_, fee)), "declined");
    }

    function test_decline_writes_nothing() public {
        vm.record();
        _willPayAs(BOT, _useCtx(pass, BOT));
        (, bytes32[] memory writes) = vm.accesses(address(sponsor));
        _eq(writes.length, 0, "no writes");
    }

    // ---------------------------------------------------------------- earn, then spend

    function test_same_call_flips_from_declined_to_approved_after_payment() public {
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE);
        require(!_willPayAs(ALICE, ctx), "declined before");
        _buyFor(pass, BOB, ALICE); // someone else pays; Alice spends nothing
        _eq(sponsor.creditOf(address(pass), ALICE), HALF, "credit = half the fee");
        require(_willPayAs(ALICE, ctx), "approved after");
        _eq(sponsor.creditOf(address(pass), ALICE), HALF - RESERVE, "credit drops by the reservation");
    }

    function test_credit_boundary_is_exact_to_one_wei() public {
        address app = address(0xA99);
        vm.deal(app, 2 * RESERVE);
        ISponsor.PaymentContext memory ctx = _ctx(app, ALICE, "", 0, GAS, FEE_CAP);

        vm.prank(app);
        sponsor.cashback{value: RESERVE - 1}(ALICE);
        _is(_reason(ctx), MeritSponsor.Reason.NOT_ENOUGH_CREDIT, "one wei short");
        require(!_willPayAs(ALICE, ctx), "declined");

        vm.prank(app);
        sponsor.cashback{value: 1}(ALICE);
        require(_willPayAs(ALICE, ctx), "approved at exactly the reservation");
        _eq(sponsor.creditOf(app, ALICE), 0, "spent to zero");
        require(!_willPayAs(ALICE, ctx), "declined again");
    }

    function test_one_pass_funds_six_calls_then_stops() public {
        _buyFor(pass, ALICE, ALICE);
        for (uint256 i = 0; i < 6; ++i) {
            require(_willPayAs(ALICE, _useCtx(pass, ALICE)), "funded");
        }
        require(!_willPayAs(ALICE, _useCtx(pass, ALICE)), "seventh declined");
    }

    function test_paying_customer_can_have_the_next_purchase_sponsored() public {
        _buyFor(pass, ALICE, ALICE);
        ISponsor.PaymentContext memory ctx =
            _ctx(address(pass), ALICE, abi.encodeCall(MeritPass.buy, ()), PASS_FEE, GAS, FEE_CAP);
        require(_willPayAs(ALICE, ctx), "value comes from the sender, gas from credit");
    }

    // ---------------------------------------------------------------- isolation

    function test_credit_is_per_app() public {
        _buyFor(pass, ALICE, ALICE);
        require(!_willPayAs(ALICE, _useCtx(pass2, ALICE)), "other app declined");
        _eq(sponsor.creditOf(address(pass), ALICE), HALF, "credit untouched");
    }

    function test_credit_is_per_user() public {
        _buyFor(pass, ALICE, ALICE);
        require(!_willPayAs(BOB, _useCtx(pass, BOB)), "other user declined");
    }

    function test_cannot_spend_someone_elses_credit() public {
        _buyFor(pass, ALICE, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE);
        ctx.payerData = abi.encode(ALICE);
        require(!_willPayAs(BOT, ctx), "claimed sender is ignored");
        _eq(sponsor.creditOf(address(pass), ALICE), HALF, "credit untouched");
    }

    function test_credit_path_writes_exactly_one_slot() public {
        _buyFor(pass, ALICE, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE);
        vm.record();
        _willPayAs(ALICE, ctx);
        (, bytes32[] memory writes) = vm.accesses(address(sponsor));
        _eq(writes.length, 1, "one write");
    }

    // ---------------------------------------------------------------- other gates

    function test_fee_cap_boundary() public {
        _buyFor(pass, ALICE, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE);
        ctx.maxFeePerGas = FEE_CAP + 1;
        _is(_reason(ctx), MeritSponsor.Reason.FEE_TOO_HIGH, "cap + 1");
        require(!_willPayAs(ALICE, ctx), "declined");
        ctx.maxFeePerGas = FEE_CAP;
        require(_willPayAs(ALICE, ctx), "cap is allowed");
    }

    function test_wrong_chain_multi_call_and_zero_reservation() public {
        _buyFor(pass, ALICE, ALICE);
        ISponsor.PaymentContext memory ctx = _useCtx(pass, ALICE);
        ctx.chainId = 1;
        _is(_reason(ctx), MeritSponsor.Reason.WRONG_CHAIN, "chain");
        require(!_willPayAs(ALICE, ctx), "chain declined");

        ctx = _useCtx(pass, ALICE);
        ctx.calls = new ISponsor.Call[](2);
        _is(_reason(ctx), MeritSponsor.Reason.NOT_SINGLE_CALL, "two calls");
        ctx.calls = new ISponsor.Call[](0);
        _is(_reason(ctx), MeritSponsor.Reason.NOT_SINGLE_CALL, "no call");
        require(!_willPayAs(ALICE, ctx), "no call declined");

        ctx = _useCtx(pass, ALICE);
        ctx.gasLimit = 0;
        _is(_reason(ctx), MeritSponsor.Reason.ZERO_RESERVATION, "zero gas");
        ctx = _useCtx(pass, ALICE);
        ctx.maxFeePerGas = 0;
        _is(_reason(ctx), MeritSponsor.Reason.ZERO_RESERVATION, "zero fee");
        require(!_willPayAs(ALICE, ctx), "zero declined");
    }

    function testFuzz_preview_matches_willPay(uint96 paid, uint64 gasLimit, uint64 fee, uint8 chainOff) public {
        address app = address(0xA99);
        if (paid != 0) {
            vm.deal(app, paid);
            vm.prank(app);
            sponsor.cashback{value: paid}(ALICE);
        }
        ISponsor.PaymentContext memory ctx = _ctx(app, ALICE, "", 0, gasLimit, fee);
        if (chainOff % 8 == 0) ctx.chainId = CHAIN_ID + 1;
        (bool ok,, uint256 reserved) = sponsor.checkPayment(ctx);
        require(ok == _willPayAs(ALICE, ctx), "same decision");
        _eq(sponsor.creditOf(app, ALICE), ok ? paid - reserved : paid, "credit");
    }

    function test_cashback_rejects_zero_user_and_zero_value() public {
        vm.deal(address(this), 1);
        vm.expectRevert(MeritSponsor.ZeroAddress.selector);
        sponsor.cashback{value: 1}(address(0));
        vm.expectRevert(MeritSponsor.ZeroValue.selector);
        sponsor.cashback(ALICE);
    }

    // ---------------------------------------------------------------- vault and exit

    function test_constructor_sets_the_registry_cap_and_validates() public {
        _eq(registry.maxGasPriceOf(address(sponsor)), FEE_CAP, "cap set");
        vm.expectRevert(MeritSponsor.ZeroAddress.selector);
        new MeritSponsor(address(0), FEE_CAP, TREASURY);
        vm.expectRevert(MeritSponsor.ZeroAddress.selector);
        new MeritSponsor(address(registry), FEE_CAP, address(0));
        vm.expectRevert(MeritSponsor.ZeroValue.selector);
        new MeritSponsor(address(registry), 0, TREASURY);
    }

    function test_anyone_can_lock_pending() public {
        _buyFor(pass, ALICE, ALICE);
        vm.prank(BOT);
        sponsor.lockPending();
        (uint256 locked,,,) = sponsor.vaultStatus();
        _eq(locked, COLLATERAL + HALF, "cashback reached the vault");
        vm.expectRevert(MeritSponsor.ZeroValue.selector);
        sponsor.lockPending();
    }

    function test_only_exit_admin_can_touch_the_exit() public {
        vm.startPrank(BOT);
        vm.expectRevert(MeritSponsor.NotExitAdmin.selector);
        sponsor.announceExit();
        vm.expectRevert(MeritSponsor.NotExitAdmin.selector);
        sponsor.cancelExit();
        vm.expectRevert(MeritSponsor.NotExitAdmin.selector);
        sponsor.requestVaultExit();
        vm.expectRevert(MeritSponsor.NotExitAdmin.selector);
        sponsor.claimVaultExit();
        vm.stopPrank();
    }

    function test_exit_waits_three_days_and_pays_only_the_recipient() public {
        _buyFor(pass, ALICE, ALICE);
        sponsor.lockPending();
        _buyFor(pass, ALICE, ALICE); // left unlocked on purpose

        vm.startPrank(ADMIN);
        vm.expectRevert(MeritSponsor.ExitNotAnnounced.selector);
        sponsor.requestVaultExit();
        vm.warp(1_000_000);
        sponsor.announceExit();
        vm.expectRevert(MeritSponsor.ExitPending.selector);
        sponsor.announceExit();
        vm.warp(1_000_000 + 3 days - 1);
        vm.expectRevert(MeritSponsor.ExitTimelocked.selector);
        sponsor.requestVaultExit();
        vm.warp(1_000_000 + 3 days);
        sponsor.requestVaultExit();
        vm.expectRevert(MeritSponsor.ExitPending.selector);
        sponsor.cancelExit();
        vm.roll(block.number + 256);
        sponsor.claimVaultExit();
        vm.stopPrank();

        _eq(TREASURY.balance, COLLATERAL + 2 * HALF, "recipient gets everything");
        _eq(ADMIN.balance, 0, "admin gets nothing");
        _eq(address(sponsor).balance, 0, "nothing left");
    }

    function test_recipient_can_run_the_exit_without_the_admin() public {
        vm.warp(1_000_000);
        vm.startPrank(TREASURY);
        sponsor.announceExit();
        vm.warp(1_000_000 + 3 days);
        sponsor.requestVaultExit();
        vm.roll(block.number + 256);
        sponsor.claimVaultExit();
        vm.stopPrank();
        _eq(TREASURY.balance, COLLATERAL, "recipient paid");
    }

    function test_announced_exit_stops_new_cashback_but_not_existing_credit() public {
        _buyFor(pass, ALICE, ALICE);
        vm.prank(ADMIN);
        sponsor.announceExit();

        vm.deal(BOB, PASS_FEE);
        vm.prank(BOB);
        vm.expectRevert(MeritSponsor.ExitPending.selector);
        pass.buy{value: PASS_FEE}();
        require(_willPayAs(ALICE, _useCtx(pass, ALICE)), "credit still works during the notice");

        vm.prank(ADMIN);
        sponsor.cancelExit();
        _buyFor(pass, BOB, BOB);
        _eq(sponsor.creditOf(address(pass), BOB), HALF, "cashback works again");
    }

    function test_finished_exit_never_takes_new_cashback() public {
        vm.warp(1_000_000);
        vm.startPrank(ADMIN);
        sponsor.announceExit();
        vm.warp(1_000_000 + 3 days);
        sponsor.requestVaultExit();
        vm.roll(block.number + 256);
        sponsor.claimVaultExit();
        vm.expectRevert(MeritSponsor.ExitPending.selector);
        sponsor.cancelExit();
        vm.stopPrank();
        vm.deal(address(this), 1);
        vm.expectRevert(MeritSponsor.ExitPending.selector);
        sponsor.cashback{value: 1}(ALICE);
    }

    // ---------------------------------------------------------------- demo app

    function test_pass_rules() public {
        vm.prank(ALICE);
        vm.expectRevert(MeritPass.NoPass.selector);
        pass.use(1);
        vm.deal(ALICE, PASS_FEE);
        vm.prank(ALICE);
        vm.expectRevert(MeritPass.WrongFee.selector);
        pass.buy{value: PASS_FEE - 1}();

        _buyFor(pass, BOB, ALICE);
        vm.prank(ALICE);
        _eq(pass.use(2), 2, "uses");
        _eq(pass.passes(ALICE), 1, "pass goes to the user");
        _eq(pass.passes(BOB), 0, "not to the payer");

        vm.prank(BOT);
        vm.expectRevert(MeritPass.NotOwner.selector);
        pass.withdraw(payable(BOT));
        pass.withdraw(payable(address(0xCAFE)));
        _eq(address(0xCAFE).balance, HALF, "app keeps half");
    }
}
