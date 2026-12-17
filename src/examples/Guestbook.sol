// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

interface ICashback {
    function cashback(address user) external payable;
}

/**
 * @title Guestbook
 * @notice Example of a second, unrelated app that uses the same MeritSponsor. Signing costs `fee`;
 *         half of it becomes gas credit, so the signer's later edits can be sponsored.
 *
 * The app was never registered with the sponsor. It wraps `cashback` in try/catch, so it keeps
 * selling if the sponsor stops taking cashback; the whole fee then stays in the app.
 */
contract Guestbook {
    error NotOwner();
    error WrongFee();
    error NotSigned();
    error TransferFailed();

    ICashback public immutable sponsor;
    uint256 public immutable fee;
    address public immutable owner;

    mapping(address => bool) public signed;
    mapping(address => string) public noteOf;

    event Signed(address indexed user, string note, uint256 cashback);
    event Edited(address indexed user, string note);

    constructor(address sponsor_, uint256 fee_) {
        require(sponsor_.code.length != 0 && fee_ >= 2, "bad config");
        sponsor = ICashback(sponsor_);
        fee = fee_;
        owner = msg.sender;
    }

    /// @notice Pays to sign. Half of the fee becomes the signer's gas credit for this app.
    function sign(string calldata note) external payable {
        if (msg.value != fee) revert WrongFee();
        signed[msg.sender] = true;
        noteOf[msg.sender] = note;
        uint256 back = msg.value / 2;
        try sponsor.cashback{value: back}(msg.sender) {}
        catch {
            back = 0;
        }
        emit Signed(msg.sender, note, back);
    }

    /// @notice Changes the caller's own note. An ordinary call that credit can pay for.
    function edit(string calldata note) external {
        if (!signed[msg.sender]) revert NotSigned();
        noteOf[msg.sender] = note;
        emit Edited(msg.sender, note);
    }

    function withdraw(address payable to) external {
        if (msg.sender != owner) revert NotOwner();
        (bool ok,) = to.call{value: address(this).balance}("");
        if (!ok) revert TransferFailed();
    }
}
