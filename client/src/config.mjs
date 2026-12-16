// SPDX-License-Identifier: Apache-2.0
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';
import { DEFAULT_RPC } from './constants.mjs';

export const CLIENT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MERIT_ROOT = path.resolve(CLIENT_ROOT, '..');

function parseEnvFile(file) {
  const out = {};
  if (!existsSync(file)) return out;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

/** Sponsor/app/RPC from env, else merit/deployments/atlantic-688689.json (written by scripts/deploy.mjs). */
export function loadConfig(env = process.env) {
  let dep = {};
  const depFile = env.MERIT_DEPLOYMENTS || path.join(MERIT_ROOT, 'deployments', 'atlantic-688689.json');
  if (existsSync(depFile)) dep = JSON.parse(readFileSync(depFile, 'utf8'));
  const pick = (a) => (a ? ethers.getAddress(a) : null);
  return {
    rpcUrl: env.MERIT_RPC_URL || DEFAULT_RPC,
    sponsor: pick(env.MERIT_SPONSOR || dep.sponsor),
    app: pick(env.MERIT_APP || dep.pass),
    tenantApp2: pick(env.MERIT_APP2),
    evidenceDir: env.MERIT_EVIDENCE_DIR || path.join(CLIENT_ROOT, 'evidence'),
  };
}

/**
 * Loads PRIVATE_KEY_<slot> in-process (env first, then MERIT_ENV_FILE, then ../../cohort_102.env).
 * The key is never returned in any printable structure other than the Wallet itself.
 */
export function loadWallet(slot, provider, env = process.env) {
  const name = `PRIVATE_KEY_${String(slot).toUpperCase()}`;
  const file = env.MERIT_ENV_FILE || path.join(MERIT_ROOT, '..', 'cohort_102.env');
  const key = env[name] || parseEnvFile(file)[name];
  if (!key || !/^(0x)?[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${name} is not available (set it in the environment or ${path.basename(file)}); not printing anything`);
  return new ethers.Wallet(key.startsWith('0x') ? key : `0x${key}`, provider);
}

/** Every configured key value, used only to assert evidence files never contain one. */
export function knownSecrets(env = process.env) {
  const file = env.MERIT_ENV_FILE || path.join(MERIT_ROOT, '..', 'cohort_102.env');
  const f = parseEnvFile(file);
  return ['A', 'B', 'C'].map((s) => env[`PRIVATE_KEY_${s}`] || f[`PRIVATE_KEY_${s}`]).filter(Boolean);
}
