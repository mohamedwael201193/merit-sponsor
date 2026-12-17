// SPDX-License-Identifier: Apache-2.0
// `merit try`: the whole idea with your own wallet. One declined call, one purchase, the same call sponsored.
import { ethers } from 'ethers';
import { KataContext, calls, FIXED_GAS, FIXED_FEE } from '../katas/lib.mjs';
import { fundingStatus } from '../katas/funding.mjs';
import { passIface } from './abi.mjs';
import { CHAIN_ID } from './constants.mjs';

const TX = 'https://atlantic.pharosscan.xyz/tx/';
const pros = (w) => `${ethers.formatEther(w)} PROS`;

/** Returns 0 when every step gave the expected result. Sends nothing unless broadcast === true. */
export async function runTry({ rpc, cfg, wallet, broadcast = false, log = console.log }) {
  const f = await fundingStatus(rpc, cfg.sponsor);
  if (!f.sponsoring) { log(`Merit cannot sponsor right now: ${f.why}. Nothing was sent.`); return 5; }
  const fee = BigInt(passIface.decodeFunctionResult('fee', await rpc.send('eth_call', [{ to: cfg.app, data: passIface.encodeFunctionData('fee') }, 'latest']))[0]);
  const k = new KataContext({ mode: 'live', rpc, rpcUrl: cfg.rpcUrl, sponsor: cfg.sponsor, chainId: CHAIN_ID, fee, wallets: { YOU: wallet }, apps: { pass: cfg.app }, log: () => {} });
  const you = wallet.address;
  const call = calls.use(cfg.app, 1n);
  const fields = { gasLimit: FIXED_GAS, maxFee: FIXED_FEE };
  const reserve = FIXED_GAS * FIXED_FEE;
  const balance = await k.balance(you);
  let credit = await k.credit(cfg.app, you);
  const need = fee + 1_000_000_000_000_000n; // the purchase plus a generous allowance for gas
  log(`wallet  ${you}\nbalance ${pros(balance)}\ncredit  ${pros(credit)} in MeritPass; one call reserves ${pros(reserve)}\n`);
  const fresh = credit < reserve;
  log(fresh
    ? `Plan:\n  1. use(1) with Merit as payer. You do not have enough credit, so it should be declined and you pay its gas.\n  2. Buy a pass for ${pros(fee)} and pay the gas yourself. Half becomes your gas credit.\n  3. use(1) again, with a tighter gas reservation. Merit should pay and your balance should not change.`
    : 'Plan: you already have credit, so one use(1). Merit should pay and your balance should not change.');
  if (broadcast !== true) { log('\nDry run. Nothing was sent. Add --broadcast to run it.'); return 0; }
  if (fresh && balance < need) { log(`\nThis wallet needs about ${pros(need)}. Nothing was sent.`); return 5; }

  const show = (n, title, i, ok) => {
    log(`\n${n}. ${title}: ${ok ? 'as expected' : 'NOT AS EXPECTED'}\n   result          ${i.classification}\n   gas fee         ${pros(i.feeWei)}\n   balance change  ${pros(i.senderDeltaWei)}\n   ${TX}${i.hash}`);
    return ok;
  };
  let ok = true; let n = 1;
  if (fresh) {
    const d = await k.spend('YOU', call, { role: 'before-paying', ...fields, expectDecline: true });
    ok = show(n++, 'use(1) before paying', d.insp, d.insp.classification === 'DECLINED_SENDER_PAID') && ok;
    const b = await k.selfPaid('YOU', calls.buy(cfg.app, fee), { role: 'purchase' });
    const now = await k.credit(cfg.app, you);
    ok = show(n++, `buy a pass (credit ${pros(credit)} -> ${pros(now)})`, b.insp, b.insp.status === 1 && now - credit === fee / 2n) && ok;
    credit = now;
  }
  const s = await k.spend('YOU', call, { role: 'after-paying' }); // sized by the client, not the fixed fields above
  ok = show(n, 'use(1) paid by Merit', s.insp, s.insp.classification === 'SPONSORED_SUCCESS' && s.insp.senderDeltaWei === 0n) && ok;
  const left = await k.credit(cfg.app, you);
  log(`\n${ok ? 'Done. Merit paid for your call.' : 'At least one step was not as expected.'} Credit left: ${pros(left)}, enough for ${left / s.pv.reserve} more call(s) like this.`);
  return ok ? 0 : 1;
}
