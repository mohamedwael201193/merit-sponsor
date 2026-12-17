// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

import {Base} from "./Base.sol";
import {ISponsor} from "../src/ISponsor.sol";
import {MeritSponsor} from "../src/MeritSponsor.sol";
import {Guestbook} from "../src/examples/Guestbook.sol";

/// @dev A second app, deployed by someone else and never registered with the sponsor.
contract GuestbookTest is Base {
    Guestbook internal book;

    function setUp() public {
        _baseSetUp();
        vm.prank(BOB);
        book = new Guestbook(address(sponsor), PASS_FEE);
    }

    function _editCtx(address user) internal view returns (ISponsor.PaymentContext memory) {
        return _ctx(address(book), user, abi.encodeCall(Guestbook.edit, ("hi")), 0, GAS, FEE_CAP);
    }

    function _sign(address user) internal {
        vm.deal(user, PASS_FEE);
        vm.prank(user);
        book.sign{value: PASS_FEE}("hello");
    }

    function test_unregistered_app_gives_its_own_users_credit() public {
        require(!_willPayAs(ALICE, _editCtx(ALICE)), "declined before paying");
        _sign(ALICE);
        _eq(sponsor.creditOf(address(book), ALICE), PASS_FEE / 2, "credit");
        require(_willPayAs(ALICE, _editCtx(ALICE)), "approved after paying");
        vm.prank(ALICE);
        book.edit("hi");
        require(keccak256(bytes(book.noteOf(ALICE))) == keccak256("hi"), "edited");
    }

    function test_credit_does_not_move_between_apps() public {
        _sign(ALICE);
        _buyFor(pass, BOB, BOB);
        require(!_willPayAs(ALICE, _useCtx(pass, ALICE)), "guestbook credit is not MeritPass credit");
        require(!_willPayAs(BOB, _editCtx(BOB)), "MeritPass credit is not guestbook credit");
    }

    function test_app_keeps_selling_while_an_exit_is_announced() public {
        vm.prank(ADMIN);
        sponsor.announceExit();
        _sign(ALICE);
        require(book.signed(ALICE), "signed");
        _eq(sponsor.creditOf(address(book), ALICE), 0, "no credit");
        _eq(address(book).balance, PASS_FEE, "whole fee stays in the app");
    }

    function test_direct_app_cannot_sell_while_an_exit_is_announced() public {
        vm.prank(ADMIN);
        sponsor.announceExit();
        vm.deal(ALICE, PASS_FEE);
        vm.prank(ALICE);
        vm.expectRevert(MeritSponsor.ExitPending.selector);
        pass.buy{value: PASS_FEE}();
    }

    function test_existing_credit_still_works_while_an_exit_is_announced() public {
        _sign(ALICE);
        vm.prank(ADMIN);
        sponsor.announceExit();
        require(_willPayAs(ALICE, _editCtx(ALICE)), "credit still honoured");
    }

    function test_only_signers_edit_and_only_owner_withdraws() public {
        vm.prank(ALICE);
        vm.expectRevert(Guestbook.NotSigned.selector);
        book.edit("x");
        _sign(ALICE);
        vm.prank(ALICE);
        vm.expectRevert(Guestbook.NotOwner.selector);
        book.withdraw(payable(ALICE));
        vm.prank(BOB);
        book.withdraw(payable(BOB));
        _eq(BOB.balance, PASS_FEE / 2, "owner paid");
    }
}
