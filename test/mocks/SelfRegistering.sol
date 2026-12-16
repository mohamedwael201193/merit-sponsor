// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

interface IRegister {
    function registerApp(address app, bytes4 paidSelector, bytes4[] calldata spend, uint64 gasCap, uint128 userCap)
        external
        payable;
}

/// @dev An app with no `owner()` that registers itself (caller == app is accepted).
contract SelfRegistering {
    function ping() external pure returns (bool) {
        return true;
    }

    function register(address sponsor, bytes4 paid) external payable {
        bytes4[] memory none = new bytes4[](0);
        IRegister(sponsor).registerApp{value: msg.value}(address(this), paid, none, 200_000, 1 ether);
    }
}
