// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

/// @dev Behaves like the SponsorRegistry facts in the starter kit: `lockFor` is open to anyone and
///      tops up; `withdraw` must equal the whole locked balance; `claim` works after a block delay.
contract MockRegistry {
    mapping(address => uint256) public lockedBalanceOf;
    mapping(address => uint256) public maxGasPriceOf;
    mapping(address => uint256) internal pendingAmount;
    mapping(address => uint256) internal pendingReady;
    uint256 public constant DELAY = 256;

    function lock() external payable {
        lockedBalanceOf[msg.sender] += msg.value;
    }

    function lockFor(address sponsor) external payable {
        lockedBalanceOf[sponsor] += msg.value;
    }

    /// @dev Stands in for the node charging the vault at block settlement.
    function charge(address sponsor, uint256 amount) external {
        lockedBalanceOf[sponsor] -= amount;
    }

    function setMaxGasPrice(uint256 price) external {
        maxGasPriceOf[msg.sender] = price;
    }

    function withdraw(uint256 amount) external {
        require(amount == lockedBalanceOf[msg.sender] && amount != 0, "full exit only");
        pendingAmount[msg.sender] = amount;
        pendingReady[msg.sender] = block.number + DELAY;
    }

    function claim() external {
        uint256 amount = pendingAmount[msg.sender];
        require(amount != 0 && block.number >= pendingReady[msg.sender], "not ready");
        pendingAmount[msg.sender] = 0;
        lockedBalanceOf[msg.sender] -= amount;
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "send failed");
    }

    function withdrawalOf(address sponsor) external view returns (uint256, uint256) {
        return (pendingAmount[sponsor], pendingReady[sponsor]);
    }

    function getWithdrawDelayBlocks() external pure returns (uint256) {
        return DELAY;
    }
}
