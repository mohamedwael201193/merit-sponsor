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

export const DEFAULT_DEPLOYMENTS = path.join(MERIT_ROOT, 'deployments', 'atlantic.json');

/** Reads the committed deployments/atlantic.json shape: contracts.MeritSponsor.address, contracts.MeritPass.address, registry, params. */
export function readDeployments(file = DEFAULT_DEPLOYMENTS) {
  if (!existsSync(file)) return null;
  const d = JSON.parse(readFileSync(file, 'utf8'));
  return {
    file,
    chainId: d.chainId ?? null,
    registry: d.registry ?? null,
    sponsor: d.contracts?.MeritSponsor?.address ?? null,
    pass: d.contracts?.MeritPass?.address ?? null,
    guestbook: d.contracts?.Guestbook?.address ?? null,
    params: d.params ?? null,
  };
}

/** The kit's ReferenceApp, used as the 'different target' in the isolation kata. Read from the committed kit evidence. */
function kitTarget(env) {
  if (env.MERIT_OTHER_TARGET) return ethers.getAddress(env.MERIT_OTHER_TARGET);
  try { return ethers.getAddress(JSON.parse(readFileSync(path.join(env.MERIT_KIT_EVIDENCE_DIR || path.join(MERIT_ROOT, 'evidence', 'kit'), 'challenge-01-isolation.json'), 'utf8')).target); } catch { return null; }
}

/** Sponsor/app/RPC from env overrides, else the committed deployments/atlantic.json. No keys, no env vars required. */
export function loadConfig(env = process.env) {
  const depFile = env.MERIT_DEPLOYMENTS || DEFAULT_DEPLOYMENTS;
  const dep = readDeployments(depFile) ?? {};
  const pick = (a) => (a ? ethers.getAddress(a) : null);
  return {
    rpcUrl: env.MERIT_RPC_URL || DEFAULT_RPC,
    sponsor: pick(env.MERIT_SPONSOR || dep.sponsor),
    app: pick(env.MERIT_APP || dep.pass),
    registry: dep.registry ?? null,
    params: dep.params ?? null,
    deploymentsFile: dep.file ?? null,
    guestbook: pick(env.MERIT_GUESTBOOK || dep.guestbook),
    meritEvidenceDir: env.MERIT_EVIDENCE_DIR || path.join(MERIT_ROOT, 'evidence', 'merit'),
    kitEvidenceDir: env.MERIT_KIT_EVIDENCE_DIR || path.join(MERIT_ROOT, 'evidence', 'kit'),
    otherTarget: kitTarget(env),
    localOutDir: env.MERIT_LOCAL_OUT_DIR || path.join(CLIENT_ROOT, 'evidence-local'),
  };
}

/**
 * Loads PRIVATE_KEY_<slot> in-process (environment first, then the file named by MERIT_ENV_FILE, then .env in the repo root).
 * The key is never returned in any printable structure other than the Wallet itself.
 */
export function loadWallet(slot, provider, env = process.env) {
  const name = `PRIVATE_KEY_${String(slot).toUpperCase()}`;
  const file = env.MERIT_ENV_FILE || path.join(MERIT_ROOT, '.env');
  const key = env[name] || parseEnvFile(file)[name];
  if (!key || !/^(0x)?[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${name} is not set (put it in the environment or in ${path.basename(file)})`);
  return new ethers.Wallet(key.startsWith('0x') ? key : `0x${key}`, provider);
}

/** Every configured key value, used only to assert evidence files never contain one. */
export function knownSecrets(env = process.env) {
  const file = env.MERIT_ENV_FILE || path.join(MERIT_ROOT, '.env');
  const f = parseEnvFile(file);
  return ['A', 'B', 'C'].map((s) => env[`PRIVATE_KEY_${s}`] || f[`PRIVATE_KEY_${s}`]).filter(Boolean);
}

/**
 * Public addresses of the three kit wallets A/B/C, read from the committed evidence (addresses only, no keys).
 * Lets read-only commands (preview, balances, dry-run katas) work from a fresh clone.
 */
export function publicAccounts(cfg = loadConfig()) {
  try {
    const d = JSON.parse(readFileSync(path.join(cfg.kitEvidenceDir, 'challenge-01-isolation.json'), 'utf8'));
    return Object.fromEntries(['A', 'B', 'C'].filter((k) => d.accounts?.[k]).map((k) => [k, ethers.getAddress(d.accounts[k])]));
  } catch { return {}; }
}

/** Address for slot A/B/C: the key's address if a key is available, else the public address from the evidence. */
export function slotAddress(slot, env = process.env) {
  const s = String(slot).toUpperCase();
  try { return loadWallet(s, null, env).address; } catch { /* keyless */ }
  const a = publicAccounts(loadConfig(env))[s];
  if (!a) throw new Error(`no address known for ${s}: pass a 0x address or set PRIVATE_KEY_${s}`);
  return a;
}
