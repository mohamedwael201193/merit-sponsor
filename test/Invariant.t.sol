// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

import {ISponsor} from "../src/ISponsor.sol";
import {MeritSponsor} from "../src/MeritSponsor.sol";
import {MockRegistry} from "./mocks/MockRegistry.sol";
import {Vm} from "./mocks/Vm.sol";

/// @dev Random users and hostile apps. Each approval is settled against the registry at the worst
///      case (the whole reservation), even if cashback has not been locked yet.
contract Handler {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    MeritSponsor internal immutable sponsor;
    MockRegistry internal immutable registry;
    uint256 public paidIn;
    uint256 public approved;
    uint256 public approvals;
    uint256 public declines;

    constructor(MeritSponsor s, MockRegistry r) {
        sponsor = s;
        registry = r;
    }

    function _who(uint8 i) internal pure returns (address) {
        return address(uint160(0x1000 + (i % 4)));
    }

    function pay(uint8 app, uint8 user, uint64 amount) external {
        address a = _who(app);
        vm.deal(a, amount);
        vm.prank(a);
        sponsor.cashback{value: amount}(_who(user));
        paidIn += amount;
    }

    function call0x53(uint8 app, uint8 user, uint8 claimed, uint32 gasLimit, uint32 fee) external {
        ISponsor.Call[] memory calls = new ISponsor.Call[](1);
        calls[0] = ISponsor.Call({to: _who(app), value: 0, data: ""});
        ISponsor.PaymentContext memory ctx = ISponsor.PaymentContext({
            chainId: block.chainid,
            sender: claimed % 5 == 0 ? _who(claimed) : _who(user),
            nonce: 0,
            gasLimit: gasLimit,
            maxFeePerGas: fee,
            effectivePriorityFeePerGas: 0,
            calls: calls,
            payerData: ""
        });
        vm.prank(_who(user));
        if (sponsor.willPay(ctx)) {
            uint256 reserved = uint256(gasLimit) * fee;
            approved += reserved;
            approvals++;
            registry.charge(address(sponsor), reserved);
        } else {
            declines++;
        }
    }

    function lock() external {
        sponsor.lockPending();
    }
}

contract InvariantTest {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 internal constant COLLATERAL = 45 ether;
    MockRegistry internal registry;
    MeritSponsor internal sponsor;
    Handler internal handler;

    function setUp() public {
        vm.chainId(688689);
        registry = new MockRegistry();
        sponsor = new MeritSponsor(address(registry), 2 gwei, address(0x7EA5));
        vm.deal(address(this), COLLATERAL);
        registry.lockFor{value: COLLATERAL}(address(sponsor));
        handler = new Handler(sponsor, registry);
    }

    function targetContracts() public view returns (address[] memory t) {
        t = new address[](1);
        t[0] = address(handler);
    }

    /// @notice Approved gas never exceeds what was paid in.
    function invariant_approved_never_exceeds_paid_in() public view {
        require(handler.approved() <= handler.paidIn(), "approved > paid in");
    }

    /// @notice Even at worst-case charges, locked + not-yet-locked funds never fall below the collateral.
    function invariant_collateral_is_never_spent() public view {
        require(registry.lockedBalanceOf(address(sponsor)) + address(sponsor).balance >= COLLATERAL, "collateral spent");
    }

    /// @notice Credits outstanding plus approvals equal payments, to the wei.
    function invariant_books_balance_exactly() public view {
        uint256 sum;
        for (uint160 a = 0; a < 4; ++a) {
            for (uint160 u = 0; u < 4; ++u) {
                sum += sponsor.creditOf(address(0x1000 + a), address(0x1000 + u));
            }
        }
        require(sum + handler.approved() == handler.paidIn(), "books");
    }
}
