// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

interface ICashback {
    function cashback(address user) external payable;
}

/// @dev An unregistered contract that tries to mint credit.
contract Rogue {
    function attack(address sponsor, address user) external payable {
        ICashback(sponsor).cashback{value: msg.value}(user);
    }
}
