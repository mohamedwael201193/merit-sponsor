// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

import {ISponsor} from "../src/ISponsor.sol";
import {MeritSponsor} from "../src/MeritSponsor.sol";
import {MeritPass} from "../src/MeritPass.sol";
import {MockRegistry} from "./mocks/MockRegistry.sol";
import {Vm} from "./mocks/Vm.sol";

/// @dev Shared setup. Mirrors the kit harness: build a PaymentContext, prank the sender, call willPay.
abstract contract Base {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 internal constant CHAIN_ID = 688689;
    uint256 internal constant FEE_CAP = 2 gwei;
    uint256 internal constant MIN_PREPAID = 0.005 ether;
    uint256 internal constant PASS_FEE = 0.001 ether; // cashback = 0.0005
    uint64 internal constant GAS_CAP = 200_000;
    uint64 internal constant GAS = 150_000;
    uint128 internal constant USER_CAP = 0.002 ether;
    uint256 internal constant RESERVE = uint256(GAS) * FEE_CAP; // 3e14

    address internal constant TENANT = address(0x7E4A47);
    address internal constant TENANT2 = address(0x7E4A48);
    address internal constant OWNER_ = address(0x0E0E);
    address internal constant ALICE = address(0xA11CE);
    address internal constant BOB = address(0xB0B);
    address internal constant BOT = address(0xBAD);

    MockRegistry internal registry;
    MeritSponsor internal sponsor;
    MeritPass internal pass;
    MeritPass internal pass2;

    receive() external payable {}

    function _baseSetUp() internal {
        vm.chainId(CHAIN_ID);
        registry = new MockRegistry();
        vm.prank(OWNER_);
        sponsor = new MeritSponsor(address(registry), FEE_CAP, MIN_PREPAID);
        vm.prank(OWNER_);
        sponsor.setVaultMaxGasPrice();

        pass = _newApp(TENANT, MIN_PREPAID);
        pass2 = _newApp(TENANT2, MIN_PREPAID);

        sponsor.lockPending();
        vm.prank(OWNER_);
        sponsor.setPaused(false);
    }

    function _newApp(address tenant, uint256 prepaid) internal returns (MeritPass p) {
        vm.deal(tenant, prepaid + 1 ether);
        vm.startPrank(tenant);
        p = new MeritPass(address(sponsor), PASS_FEE);
        bytes4[] memory spend = new bytes4[](1);
        spend[0] = MeritPass.use.selector;
        sponsor.registerApp{value: prepaid}(address(p), MeritPass.buy.selector, spend, GAS_CAP, USER_CAP);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ helpers

    function _ctxRaw(address app, address sender, bytes memory data, uint256 value, uint64 gasLimit, uint256 fee)
        internal
        pure
        returns (ISponsor.PaymentContext memory ctx)
    {
        ISponsor.Call[] memory calls = new ISponsor.Call[](1);
        calls[0] = ISponsor.Call({to: app, value: value, data: data});
        ctx = ISponsor.PaymentContext({
            chainId: CHAIN_ID,
            sender: sender,
            nonce: 1,
            gasLimit: gasLimit,
            maxFeePerGas: fee,
            effectivePriorityFeePerGas: 0,
            calls: calls,
            payerData: ""
        });
    }

    function _useCtx(MeritPass p, address sender, uint256 n) internal pure returns (ISponsor.PaymentContext memory) {
        return _ctxRaw(address(p), sender, abi.encodeCall(MeritPass.use, (n)), 0, GAS, FEE_CAP);
    }

    function _buyCtx(MeritPass p, address sender) internal pure returns (ISponsor.PaymentContext memory) {
        return _ctxRaw(address(p), sender, abi.encodeCall(MeritPass.buy, ()), PASS_FEE, GAS, FEE_CAP);
    }

    function _willPayAs(address caller, ISponsor.PaymentContext memory ctx) internal returns (bool ok) {
        vm.prank(caller);
        ok = sponsor.willPay(ctx);
    }

    function _check(ISponsor.PaymentContext memory ctx)
        internal
        view
        returns (bool ok, MeritSponsor.Reason reason, uint256 reserve, MeritSponsor.Source source)
    {
        (bool o, uint8 r, uint256 res, uint8 s) = sponsor.checkPayment(ctx);
        return (o, MeritSponsor.Reason(r), res, MeritSponsor.Source(s));
    }

    function _reason(ISponsor.PaymentContext memory ctx) internal view returns (MeritSponsor.Reason r) {
        (, r,,) = _check(ctx);
    }

    /// @dev A customer buys once from their own wallet (the paid action) and earns cashback.
    function _buy(MeritPass p, address user) internal {
        vm.deal(user, user.balance + PASS_FEE);
        vm.prank(user);
        p.buy{value: PASS_FEE}();
    }

    function _eq(uint256 a, uint256 b, string memory what) internal pure {
        require(a == b, what);
    }
}
