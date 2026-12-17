// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';

const CTX =
  '(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, ' +
  'uint256 effectivePriorityFeePerGas, (address to, uint256 value, bytes data)[] calls, bytes payerData)';

export const sponsorIface = new ethers.Interface([
  `function checkPayment(${CTX} ctx) view returns (bool ok, uint8 reason, uint256 reserved)`,
  `function willPay(${CTX} ctx) returns (bool)`,
  'function creditOf(address app, address user) view returns (uint256)',
  'function vaultStatus() view returns (uint256 lockedWei, uint256 maxGasPriceWei, uint256 pendingExitWei, uint256 exitReadyBlock)',
  'function maxFeeCap() view returns (uint256)',
  'function exitAnnouncedAt() view returns (uint256)',
  'function cashback(address user) payable',
  'function lockPending()',
  'event Cashback(address indexed app, address indexed user, uint256 amount, uint256 credit)',
  'event Sponsored(address indexed app, address indexed user, uint64 nonce, uint256 reserved, uint256 credit)',
]);

export const passIface = new ethers.Interface([
  'function buy() payable',
  'function buyFor(address user) payable',
  'function use(uint256 n) returns (uint256 total)',
  'function fee() view returns (uint256)',
  'function uses(address) view returns (uint256)',
  'function passes(address) view returns (uint256)',
]);

export const guestbookIface = new ethers.Interface([
  'function sign(string note) payable',
  'function edit(string note)',
  'function fee() view returns (uint256)',
]);

export const registryIface = new ethers.Interface([
  'function lockedBalanceOf(address) view returns (uint256)',
  'function maxGasPriceOf(address) view returns (uint256)',
]);
