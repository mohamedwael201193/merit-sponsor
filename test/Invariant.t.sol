// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

import {ISponsor} from "../src/ISponsor.sol";
import {MeritSponsor} from "../src/MeritSponsor.sol";
import {MeritPass} from "../src/MeritPass.sol";
import {Base} from "./Base.sol";

/// @dev Random walk over registration, purchases, sponsored calls and top-ups. Tracks every wei that
///      enters the sponsor so the invariant can compare it with credits plus pools.
contract Handler is Base {
    address[6] internal users = [address(0x101), address(0x102), address(0x103), address(0x104), address(0x105), address(0x106)];
    uint256 public ghostReceived;
    uint256 public declines;
    uint256 public approvals;

    constructor(MeritSponsor s, MeritPass a, MeritPass b, uint256 initial) {
        sponsor = s;
        pass = a;
        pass2 = b;
        ghostReceived = initial;
    }

    function _app(uint256 seed) internal view returns (MeritPass) {
        return seed % 2 == 0 ? pass : pass2;
    }

    function buy(uint256 userSeed, uint256 appSeed) external {
        MeritPass p = _app(appSeed);
        address u = users[userSeed % users.length];
        vm.deal(u, u.balance + PASS_FEE);
        vm.prank(u);
        p.buy{value: PASS_FEE}();
        ghostReceived += PASS_FEE / 2;
    }

    function sponsoredUse(uint256 userSeed, uint256 appSeed, uint256 n) external {
        MeritPass p = _app(appSeed);
        address u = users[userSeed % users.length];
        _tally(_willPayAs(u, _useCtx(p, u, n)));
    }

    function sponsoredBuy(uint256 userSeed, uint256 appSeed) external {
        MeritPass p = _app(appSeed);
        address u = users[userSeed % users.length];
        bool ok = _willPayAs(u, _buyCtx(p, u));
        _tally(ok);
        if (ok) {
            // The approved buy runs: the fee is paid and cashback arrives.
            vm.deal(u, u.balance + PASS_FEE);
            vm.prank(u);
            p.buy{value: PASS_FEE}();
            ghostReceived += PASS_FEE / 2;
        }
    }

    function fund(uint256 appSeed, uint256 amount) external {
        amount = 1 + (amount % 0.01 ether);
        MeritPass p = _app(appSeed);
        vm.deal(address(this), address(this).balance + amount);
        sponsor.fundApp{value: amount}(address(p));
        ghostReceived += amount;
    }

    function lock() external {
        if (address(sponsor).balance != 0) sponsor.lockPending();
    }

    function _tally(bool ok) internal {
        if (ok) ++approvals;
        else ++declines;
    }

    function sumCreditsAndPools() external view returns (uint256 total) {
        for (uint256 i = 0; i < users.length; ++i) {
            total += sponsor.creditOf(address(pass), users[i]);
            total += sponsor.creditOf(address(pass2), users[i]);
        }
        total += sponsor.firstTryPool(address(pass)) + sponsor.firstTryPool(address(pass2));
    }
}

contract MeritInvariantTest is Base {
    Handler internal handler;

    function setUp() public {
        _baseSetUp();
        handler = new Handler(sponsor, pass, pass2, 2 * MIN_PREPAID);
    }

    function targetContracts() public view returns (address[] memory t) {
        t = new address[](1);
        t[0] = address(handler);
    }

    /// @dev credits + pools can never exceed what was paid in (no minting out of thin air).
    function invariant_credits_plus_pools_never_exceed_funds_received() public view {
        require(handler.sumCreditsAndPools() <= handler.ghostReceived(), "accounting exceeds receipts");
    }

    /// @dev ...and the money is really there: idle balance plus the registry lock covers it.
    function invariant_accounting_is_backed_by_real_balance() public view {
        uint256 backing = address(sponsor).balance + registry.lockedBalanceOf(address(sponsor));
        require(handler.sumCreditsAndPools() <= backing, "accounting exceeds backing");
    }

    /// @dev Per-user credit never exceeds the tenant's perUserCap.
    function invariant_credit_never_exceeds_per_user_cap() public view {
        for (uint256 i = 0; i < 6; ++i) {
            address u = address(uint160(0x101 + i));
            require(sponsor.creditOf(address(pass), u) <= USER_CAP, "cap p1");
            require(sponsor.creditOf(address(pass2), u) <= USER_CAP, "cap p2");
        }
    }
}
