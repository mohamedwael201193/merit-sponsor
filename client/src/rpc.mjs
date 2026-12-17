// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';
import { DEFAULT_RPC, CHAIN_ID } from './constants.mjs';

/**
 * An "rpc" in this package is any object with `send(method, params) -> Promise<result>`.
 * ethers JsonRpcProvider satisfies it; tests inject fakes.
 */
export const RPC_TIMEOUT_MS = 20_000;

export function makeProvider(url = DEFAULT_RPC, { timeoutMs = RPC_TIMEOUT_MS } = {}) {
  // ethers' default request timeout is 5 minutes; a stalled public RPC must fail fast instead of hanging a command or a test run.
  const req = typeof url === 'string' ? new ethers.FetchRequest(url) : url;
  req.timeout = timeoutMs;
  return new ethers.JsonRpcProvider(req, Number(CHAIN_ID), {
    staticNetwork: ethers.Network.from(Number(CHAIN_ID)),
    batchMaxCount: 1,
  });
}

export const q = (v) => ethers.toQuantity(v);

/** Node error text lives in err.error.message; ethers often replaces the top-level message. */
export function nodeMessage(err) {
  return String(err?.error?.message ?? err?.info?.error?.message ?? err?.shortMessage ?? err?.message ?? err).slice(0, 300);
}
