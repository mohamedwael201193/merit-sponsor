// SPDX-License-Identifier: Apache-2.0
import { CHALLENGE_SPONSOR } from './constants.mjs';

const same = (a, b) => Boolean(a && b) && a.toLowerCase() === b.toLowerCase();

/**
 * One accurate sentence about who paid and what the receipt proves, for `merit inspect`.
 * A receipt from another sponsor proves fee attribution for that payer; it is not evidence about MeritSponsor.
 */
export function describePayer(i, sponsor) {
  if (!i.found) return 'No receipt was found, so nothing is proven.';
  const who = !i.payer ? 'no payer (self-paid)' : same(i.payer, CHALLENGE_SPONSOR) ? `payer ${i.payer} is the starter kit's ChallengeSponsor, not MeritSponsor` : same(i.payer, sponsor) ? `payer ${i.payer} is MeritSponsor` : `payer ${i.payer} is not MeritSponsor${sponsor ? ` (${sponsor})` : ''}`;
  if (i.evidence) return `${who}. The receipt, the fee (gasUsed x effectiveGasPrice) and the sender balance delta prove who paid for this transaction under MeritSponsor.`;
  if (i.classification === 'NOT_SPONSORED') return `${who}. A type ${i.type} transaction: the sender paid ${i.feeWei} wei itself. It proves a self-paid fee, nothing about any sponsor.`;
  if (i.classification === 'OTHER_PAYER') {
    const paid = i.senderDeltaWei === 0n ? `the sender paid nothing and the payer paid the ${i.feeWei} wei fee` : i.senderDeltaWei === -i.feeWei ? `the payer declined and the sender paid the ${i.feeWei} wei fee` : `the sender balance moved by ${i.senderDeltaWei}`;
    return `${who}. The receipt proves that sponsor's decision and who paid for this tx (${paid}), and is valid evidence for that sponsor only. It proves nothing about MeritSponsor, so it is not Merit evidence.`;
  }
  return `${who}. Not evidence: ${(i.reasons ?? []).join('; ') || i.classification}.`;
}
