// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

import {ISponsor} from "../src/ISponsor.sol";
import {MeritSponsor} from "../src/MeritSponsor.sol";
import {MeritPass} from "../src/MeritPass.sol";
import {MockRegistry} from "./mocks/MockRegistry.sol";
import {Vm} from "./mocks/Vm.sol";

/// @dev Shared setup: build a PaymentContext, prank the sender, call willPay, as the kit harness does.
abstract contract Base {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 internal constant CHAIN_ID = 688689;
    uint256 internal constant FEE_CAP = 2 gwei;
    uint256 internal constant PASS_FEE = 0.002 ether; // half becomes credit
    uint256 internal constant COLLATERAL = 45 ether;
    uint64 internal constant GAS = 80_000;
    uint256 internal constant RESERVE = uint256(GAS) * FEE_CAP;

    address internal constant ADMIN = address(0xAD31);
    address internal constant TREASURY = address(0x7EA5);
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
        vm.prank(ADMIN);
        sponsor = new MeritSponsor(address(registry), FEE_CAP, TREASURY);
        pass = new MeritPass(address(sponsor), PASS_FEE);
        pass2 = new MeritPass(address(sponsor), PASS_FEE);
        vm.deal(address(this), COLLATERAL);
        registry.lockFor{value: COLLATERAL}(address(sponsor));
    }

    function _ctx(address app, address sender, bytes memory data, uint256 value, uint64 gasLimit, uint256 fee)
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

    function _useCtx(MeritPass p, address sender) internal pure returns (ISponsor.PaymentContext memory) {
        return _ctx(address(p), sender, abi.encodeCall(MeritPass.use, (1)), 0, GAS, FEE_CAP);
    }

    function _willPayAs(address caller, ISponsor.PaymentContext memory ctx) internal returns (bool ok) {
        vm.prank(caller);
        ok = sponsor.willPay(ctx);
    }

    function _reason(ISponsor.PaymentContext memory ctx) internal view returns (MeritSponsor.Reason r) {
        (, r,) = sponsor.checkPayment(ctx);
    }

    function _buyFor(MeritPass p, address payer, address user) internal {
        vm.deal(payer, payer.balance + PASS_FEE);
        vm.prank(payer);
        p.buyFor{value: PASS_FEE}(user);
    }

    function _eq(uint256 a, uint256 b, string memory what) internal pure {
        require(a == b, what);
    }

    function _is(MeritSponsor.Reason a, MeritSponsor.Reason b, string memory what) internal pure {
        require(a == b, what);
    }
}
