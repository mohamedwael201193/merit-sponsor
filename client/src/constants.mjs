// SPDX-License-Identifier: Apache-2.0
import { ethers } from 'ethers';

export const CHAIN_ID = 688689n;
export const DEFAULT_RPC = 'https://atlantic.dplabs-internal.com';
export const SPONSOR_REGISTRY = '0x6971878d08a820dcd2ac83a879752788ade4f6c5';
/** The starter kit's ChallengeSponsor on Atlantic (payer of the five transactions in evidence/kit). Not Merit. */
export const CHALLENGE_SPONSOR = '0xfa219F1493D5ee63cEbC266327E40F0A299D431B';
export const EXPLORER = 'https://atlantic.pharosscan.xyz';

/** MeritSponsor immutable fee cap used by the demo deployment. Clients must sign maxFeePerGas <= cap. */
export const SPONSOR_FEE_CAP = ethers.parseUnits('2', 'gwei');

/** Kit defaults (work/kit/lib/gas_sizer.mjs + config.atlantic.json) used to report savings. */
export const KIT_DEFAULT_MAX_FEE = ethers.parseUnits('1', 'gwei'); // defaultMaxFeeGwei, floored by eth_gasPrice
export const KIT_BUFFER_BPS = 12000n;

/** Public RPC limits (kit config). */
export const RPC_MAX_REQ_PER_5MIN = 500;
export const RPC_MAX_PENDING = 64;

/** Registry water level = max txs per block x max gas per tx x payer gas-price cap (kit SKILL.md / README). */
export const WATER_TXS_PER_BLOCK = 1000n;
export const WATER_GAS_PER_TX = 20_000_000n;

/** MeritSponsor.Reason enum, in contract order. */
export const REASONS = [
  'OK', 'SENDER_MISMATCH', 'PAUSED', 'WRONG_CHAIN', 'NOT_SINGLE_CALL', 'NOT_REGISTERED', 'APP_INACTIVE',
  'SELECTOR_NOT_ALLOWED', 'VALUE_NOT_ZERO', 'GAS_LIMIT_TOO_HIGH', 'FEE_TOO_HIGH', 'NO_CREDIT',
  'FIRST_TRY_USED', 'POOL_EMPTY',
];
export const SOURCES = ['none', 'credit', 'firstTry'];

/** Outcome classes. Only the first three are policy evidence. */
export const EVIDENCE_CLASSES = ['SPONSORED_SUCCESS', 'SPONSORED_REVERT', 'DECLINED_SENDER_PAID'];
export const NON_EVIDENCE_CLASSES = [
  'PREVIEW_ONLY', 'REJECTED_BEFORE_INCLUSION', 'INCONCLUSIVE_TIMEOUT',
  'NOT_SPONSORED', 'OTHER_PAYER', 'UNRESOLVED_ATTRIBUTION', 'HISTORY_UNAVAILABLE',
];
