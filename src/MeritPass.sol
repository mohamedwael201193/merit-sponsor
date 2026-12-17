// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

interface IMeritSponsor {
    function cashback(address user) external payable;
}

/**
 * @title MeritPass
 * @notice A minimal paid app that uses MeritSponsor. Buying a pass costs `fee`, and half of the fee
 *         becomes gas credit for the pass holder. Using the app is an ordinary call from the user.
 */
contract MeritPass {
    error NotOwner();
    error WrongFee();
    error NoPass();
    error TransferFailed();

    IMeritSponsor public immutable sponsor;
    uint256 public immutable fee;
    address public immutable owner;

    mapping(address => uint256) public passes;
    mapping(address => uint256) public uses;

    event Bought(address indexed payer, address indexed user, uint256 fee, uint256 cashback);
    event Used(address indexed user, uint256 n, uint256 total);
    event Withdrawn(address indexed to, uint256 amount);

    constructor(address sponsor_, uint256 fee_) {
        require(sponsor_ != address(0) && fee_ >= 2, "bad config");
        sponsor = IMeritSponsor(sponsor_);
        fee = fee_;
        owner = msg.sender;
    }

    /// @notice Buys a pass for the caller.
    function buy() external payable {
        _buy(msg.sender);
    }

    /// @notice Buys a pass for someone else, who then also gets the gas credit.
    function buyFor(address user) external payable {
        _buy(user);
    }

    function _buy(address user) internal {
        if (msg.value != fee) revert WrongFee();
        passes[user] += 1;
        uint256 back = msg.value / 2;
        sponsor.cashback{value: back}(user);
        emit Bought(msg.sender, user, msg.value, back);
    }

    /// @notice The app's everyday action. Only pass holders can use it.
    function use(uint256 n) external returns (uint256 total) {
        if (passes[msg.sender] == 0) revert NoPass();
        total = uses[msg.sender] + n;
        uses[msg.sender] = total;
        emit Used(msg.sender, n, total);
    }

    function withdraw(address payable to) external {
        if (msg.sender != owner) revert NotOwner();
        uint256 amount = address(this).balance;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(to, amount);
    }
}
