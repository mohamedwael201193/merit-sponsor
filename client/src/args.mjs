// SPDX-License-Identifier: Apache-2.0
/**
 * Argument parser. Kit trap: in the kit's `lab`, merely PRESENTING --broadcast authorises sending,
 * so `--broadcast false` still sends. Here `--broadcast`, `--force`, `--live`, `--local`, `--dry-run`,
 * `--json` are boolean-only: a following value (or `--broadcast=false`) is a usage error, never a
 * silent "false" and never a silent "true".
 */
const BOOLEAN_FLAGS = new Set(['broadcast', 'force', 'live', 'local', 'dry-run', 'json', 'help', 'strict']);

export class UsageError extends Error {}

export function parseArgs(argv) {
  const positional = []; const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { positional.push(a); continue; }
    const eq = a.indexOf('=');
    const key = a.slice(2, eq === -1 ? undefined : eq);
    if (BOOLEAN_FLAGS.has(key)) {
      if (eq !== -1) throw new UsageError(`--${key} takes no value (got "${a.slice(eq + 1)}"). Presence alone enables it; omit it to disable.`);
      const next = argv[i + 1];
      if (next !== undefined && /^(true|false|0|1|yes|no|on|off)$/i.test(next)) {
        throw new UsageError(`--${key} takes no value (got "${next}"). Presence alone enables it; omit it to disable.`);
      }
      flags[key] = true; continue;
    }
    const val = eq !== -1 ? a.slice(eq + 1) : argv[++i];
    if (val === undefined || (eq === -1 && String(val).startsWith('--'))) throw new UsageError(`--${key} requires a value`);
    flags[key] = val;
  }
  return { positional, flags };
}
