// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';

const CTX =
  '(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, ' +
  'uint256 effectivePriorityFeePerGas, (address to, uint256 value, bytes data)[] calls, bytes payerData)';

export const sponsorIface = new ethers.Interface([
  `function checkPayment(${CTX} ctx) view returns (bool ok, uint8 reason, uint256 reserve, uint8 source)`,
  `function willPay(${CTX} ctx) returns (bool)`,
  'function creditOf(address app, address user) view returns (uint256)',
  'function userInfo(address app, address user) view returns (uint256 credit, uint256 owed, bool usedFirstTry)',
  'function appInfo(address app) view returns (tuple(address admin, uint64 perTxGasCap, bool registered, bool active, uint128 perUserCap, bytes4 paidSelector) cfg, uint256 pool)',
  'function firstTryPool(address app) view returns (uint256)',
  'function selectorKind(address app, bytes4 selector) view returns (uint8)',
  'function vaultStatus() view returns (uint256 lockedWei, uint256 maxGasPriceWei, uint256 pendingExitWei, uint256 exitReadyBlock)',
  'function paused() view returns (bool)',
  'function maxFeeCap() view returns (uint256)',
  'function minPrepaid() view returns (uint256)',
  'function cashback(address user) payable',
  'function registerApp(address app, bytes4 paidSelector, bytes4[] spendSelectors, uint64 perTxGasCap, uint128 perUserCap) payable',
  'function setPaused(bool paused_)',
  'function setVaultMaxGasPrice()',
  'function lockPending()',
  'event Sponsored(address indexed app, address indexed user, uint8 source, uint256 reserve)',
  'event Cashback(address indexed app, address indexed user, uint256 repaid, uint256 credited, uint256 toPool)',
  'event AppRegistered(address indexed app, address indexed admin, bytes4 paidSelector, uint64 perTxGasCap, uint128 perUserCap, uint256 prepaid)',
  'error NotRegisteredApp()',
]);

export const passIface = new ethers.Interface([
  'function buy() payable',
  'function use(uint256 n) returns (uint256)',
  'function withdraw(address to)',
  'function fee() view returns (uint256)',
  'function uses(address) view returns (uint256)',
  'function passes(address) view returns (uint256)',
]);

export const registryIface = new ethers.Interface([
  'function lockedBalanceOf(address) view returns (uint256)',
  'function maxGasPriceOf(address) view returns (uint256)',
]);
