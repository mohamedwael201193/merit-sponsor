// Writes SUBMISSION_PROOF.md from evidence/merit/*.json. Reads files only; no key and no network.
// Check the same files against the chain with `npm run verify`.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatEther } from 'ethers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'evidence', 'merit');
const TX = 'https://atlantic.pharosscan.xyz/tx/';
const WHAT = {
  'c-declined': 'C has never paid and calls `use(1)`',
  'a-buys-for-c': 'A buys a pass for C (self-paid)',
  'c-sponsored': 'C calls `use(1)` again',
  'c-credit-plus-one-gas': 'C reserves one unit of gas more than its credit covers',
  'c-largest-fit': 'C reserves the most gas its credit covers',
  'a-buys-for-c-again': 'A buys a second pass for C (self-paid)',
  'c-approved-reverts': "C's approved call reverts",
  'c-other-target': 'C calls an app where it has no credit',
  'a-names-c': 'A, with no credit, names C in `payerData`',
  'a-buys-for-self': 'A buys a pass (self-paid)',
  'c-parallel': 'C, sent in the same batch as A',
  'a-parallel': "A, sent in the same batch as C (A's call 1 from one purchase)",
  'c-guestbook-before-paying': 'C calls `edit` on the guestbook before paying there; its MeritPass credit does not count',
  'c-signs-guestbook': 'C pays to sign the guestbook (self-paid)',
  'c-edits-guestbook': 'C edits its note in the guestbook',
  'a-sized-call': "A calls `use(1)` with the client's default sizing (55,911 gas at 1.1 gwei)",
  'b-buys': 'B buys a pass (self-paid)',
  'b-control': '**Control:** B makes one clean call',
};
const DECISION = { SPONSORED_SUCCESS: 'Approved, ran', SPONSORED_REVERT: 'Approved, reverted', DECLINED_SENDER_PAID: 'Declined', NOT_SPONSORED: 'Not sponsored' };
const pros = (w) => formatEther(w);

const rows = [];
let paidIn = 0n, approved = 0n, gasPaid = 0n, sponsored = 0, declined = 0;
for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
  const doc = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
  for (const t of doc.txs) {
    const c = t.claims;
    const by = c.classification.startsWith('SPONSORED') ? 'Merit' : 'Sender';
    if (by === 'Merit') { sponsored++; gasPaid += BigInt(c.feeWei); }
    if (c.classification === 'DECLINED_SENDER_PAID') declined++;
    for (const e of c.events) {
      if (e.name === 'Cashback') paidIn += BigInt(e.args.amount);
      if (e.name === 'Sponsored') approved += BigInt(e.args.reserved);
    }
    const n = /^a-call-(\d)$/.exec(t.role)?.[1];
    const b = BigInt(c.blockNumber);
    const credit = c.creditBefore == null || c.type !== '0x53' ? '-' : `${pros(c.creditBefore)} → ${pros(c.creditAfter)}`;
    rows.push(`| ${f.slice(1, 2)} | ${WHAT[t.role] ?? `A's call ${n} from one purchase`} | ${c.type} | ${c.status ? '0x1' : '0x0'} | ${DECISION[c.classification]} | ${by} | ${pros(c.feeWei)} | ${pros(c.senderDeltaWei)} | ${credit} | ${b - 1n} → ${b} | [${t.hash.slice(0, 8)}…${t.hash.slice(-4)}](${TX}${t.hash}) |`);
  }
}
const d = JSON.parse(readFileSync(path.join(root, 'deployments', 'atlantic.json'), 'utf8'));
writeFileSync(path.join(root, 'SUBMISSION_PROOF.md'), `# Submission proof

Merit, Track 1: Custom willPay Policy Contract. Pharos Atlantic testnet, chain 688689.

- MeritSponsor: \`${d.contracts.MeritSponsor.address}\`
- MeritPass (demo app): \`${d.contracts.MeritPass.address}\`
- Guestbook (second app, deployed by C, never registered): \`${d.contracts.Guestbook.address}\`
- Wallets: A \`0xaD0BDb1B2bf010593eFd064b3530Ff09571a5cD9\`, B \`0x64BEB7681375973d67914B7c157Ff52DA37e4da4\` (control only), C \`0xA4A5a089cC9992694C6f635762fCa79243F7F29F\`

## Boundaries and control

Amounts are in PROS. "Credit" is the sender's credit for the app being called, read at the two blocks shown. "Sender change" is the sender's balance change between the same two blocks; for purchases it includes the 0.002 PROS fee.

| Run | What happened | Type | Status | Decision | Gas paid by | Gas fee | Sender change | Credit before → after | Blocks | Transaction |
|---|---|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}

**Totals:** ${sponsored} sponsored, ${declined} declined. Apps forwarded ${pros(paidIn)} PROS as credit; approved reservations ${pros(approved)} PROS; gas the sponsor paid ${pros(gasPaid)} PROS.

## Check it without a key

\`\`\`bash
npm ci
npm run verify
\`\`\`

This fetches every transaction again and recomputes the payer, the fee, the sender's balance change and the credit at both blocks. It exits with an error if any recorded transaction value (the \`claims\` in each file) differs from the chain.

Policy tests: \`forge test\`.

## Starter-kit baseline

The kit's own exercises, run against the challenge's ChallengeSponsor (kit \`main\` at \`1f17005\`), are in [\`evidence/kit/\`](evidence/kit/). \`npm run verify\` checks those too. They are not evidence about Merit.
`);
console.log(`SUBMISSION_PROOF.md: ${rows.length} transactions, ${sponsored} sponsored, ${declined} declined`);
