/** The six checkPayment reasons of MeritSponsor, in contract order, with a plain-words reading of each. */
export const REASONS: Record<number, { name: string; plain: string }> = {
  0: { name: 'OK', plain: 'Approved. The sponsor would pay for this call, and the credit would shrink by the reservation.' },
  1: { name: 'WRONG_CHAIN', plain: 'Declined. The transaction is for another chain.' },
  2: { name: 'NOT_SINGLE_CALL', plain: 'Declined. A sponsored transaction must hold exactly one call.' },
  3: { name: 'FEE_TOO_HIGH', plain: 'Declined. The fee limit is above the sponsor cap of 2 gwei.' },
  4: { name: 'ZERO_RESERVATION', plain: 'Declined. The gas limit or the fee limit is zero.' },
  5: { name: 'NOT_ENOUGH_CREDIT', plain: 'Declined. This address has no credit, or too little, for this app. It would pay its own gas.' },
};
