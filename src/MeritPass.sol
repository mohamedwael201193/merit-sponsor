// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

interface IMeritSponsor {
    function cashback(address user) external payable;
}

/**
 * @title MeritPass
 * @notice A small real app for MeritSponsor. `buy` costs `fee`; half of it goes back to the buyer as
 *         sponsor credit through `cashback`. `use` is an ordinary action that credit can pay for.
 *
 * `msg.sender` is always the user: there is no router. The app owner can only withdraw the treasury
 * (the other half of each fee).
 */
contract MeritPass {
    error NotOwner();
    error WrongFee();
    error ZeroInput();
    error TransferFailed();

    IMeritSponsor public immutable sponsor;
    uint256 public immutable fee;
    address public owner;

    mapping(address => uint256) public passes;
    mapping(address => uint256) public uses;

    event Bought(address indexed user, uint256 fee, uint256 cashback);
    event Used(address indexed user, uint256 n);
    event Withdrawn(address indexed to, uint256 amount);

    constructor(address sponsor_, uint256 fee_) {
        require(sponsor_ != address(0) && fee_ >= 2, "bad config");
        sponsor = IMeritSponsor(sponsor_);
        fee = fee_;
        owner = msg.sender;
    }

    /// @notice Pays `fee`. Half is credited back to the caller as sponsor credit.
    function buy() external payable {
        if (msg.value != fee) revert WrongFee();
        passes[msg.sender] += 1;
        uint256 back = msg.value / 2;
        sponsor.cashback{value: back}(msg.sender);
        emit Bought(msg.sender, msg.value, back);
    }

    /// @notice A small action: one state write and an event. Reverts for `n == 0`.
    function use(uint256 n) external returns (uint256) {
        if (n == 0) revert ZeroInput();
        uint256 total = uses[msg.sender] + n;
        uses[msg.sender] = total;
        emit Used(msg.sender, n);
        return total;
    }

    /// @notice The app owner withdraws the treasury. Cashback has already left this contract.
    function withdraw(address payable to) external {
        if (msg.sender != owner) revert NotOwner();
        uint256 amount = address(this).balance;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(to, amount);
    }

    function transferOwnership(address newOwner) external {
        if (msg.sender != owner) revert NotOwner();
        require(newOwner != address(0), "zero");
        owner = newOwner;
    }
}
