export const REASONS: Record<number, { name: string; meaning: string }> = {
  0: { name: 'OK', meaning: 'Approved' },
  1: { name: 'SENDER_MISMATCH', meaning: 'ctx.sender is not msg.sender' },
  2: { name: 'PAUSED', meaning: 'The owner paused the sponsor' },
  3: { name: 'WRONG_CHAIN', meaning: 'Wrong chain id' },
  4: { name: 'NOT_SINGLE_CALL', meaning: 'Not exactly one call' },
  5: { name: 'NOT_REGISTERED', meaning: 'Target is not a registered app' },
  6: { name: 'APP_INACTIVE', meaning: 'The tenant switched the app off' },
  7: { name: 'SELECTOR_NOT_ALLOWED', meaning: 'Selector is neither paid nor spend' },
  8: { name: 'VALUE_NOT_ZERO', meaning: 'A spend selector carries value' },
  9: { name: 'GAS_LIMIT_TOO_HIGH', meaning: 'gasLimit is 0 or above the tenant cap' },
  10: { name: 'FEE_TOO_HIGH', meaning: 'maxFeePerGas above the sponsor cap' },
  11: { name: 'NO_CREDIT', meaning: 'Credit is below the reservation (never paid)' },
  12: { name: 'FIRST_TRY_USED', meaning: 'This address already used its first try' },
  13: { name: 'POOL_EMPTY', meaning: 'First try available, pool below the reservation' },
};
export const SOURCES = ['none', 'credit', 'first try'];
