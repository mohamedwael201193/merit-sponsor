// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import { DEFAULT_RPC, CHAIN_ID } from './constants.mjs';

/**
 * An "rpc" in this package is any object with `send(method, params) -> Promise<result>`.
 * ethers JsonRpcProvider satisfies it; tests inject fakes.
 */
export function makeProvider(url = DEFAULT_RPC) {
  return new ethers.JsonRpcProvider(url, Number(CHAIN_ID), {
    staticNetwork: ethers.Network.from(Number(CHAIN_ID)),
    batchMaxCount: 1,
  });
}

export const q = (v) => ethers.toQuantity(v);

/** Node error text lives in err.error.message; ethers often replaces the top-level message. */
export function nodeMessage(err) {
  return String(err?.error?.message ?? err?.info?.error?.message ?? err?.shortMessage ?? err?.message ?? err).slice(0, 300);
}
