import { describe, expect, it } from 'vitest';
import { feeWei, formatWei, toBig, verifyTx, RawTx, RawReceipt, valueMoved } from './verify';
import { extractEvidenceRefs, parseMeritEvidence } from './evidence';
import { requiredLocked } from './chain';
import { parseDeployment } from './deployments';

const H = '0x' + 'ab'.repeat(32);
const S = '0x' + '11'.repeat(20);
const P = '0x' + '22'.repeat(20);
const tx = RawTx.parse({ hash: H, from: S, type: '0x53', value: '0x0', payer: P });
const rc = (status: string, gasUsed: string, price: string, type = '0x53') =>
  RawReceipt.parse({ transactionHash: H, status, type, blockNumber: '0x10', gasUsed, effectiveGasPrice: price, payer: P });

describe('wei math', () => {
  it('parses hex to bigint exactly and rejects junk', () => {
    expect(toBig('0xde0b6b3a7640000')).toBe(10n ** 18n);
    expect(toBig('nope')).toBeNull();
    expect(toBig(undefined)).toBeNull();
  });
  it('fee = gasUsed x effectiveGasPrice with no float rounding', () => {
    expect(feeWei(21000n, 2_000_000_000n)).toBe(42_000_000_000_000n);
    expect(feeWei(123456789n, 1_999_999_999n)).toBe(123456789n * 1_999_999_999n);
    expect(feeWei(null, 1n)).toBeNull();
  });
  it('formats wei exactly', () => {
    expect(formatWei(1n)).toBe('0.000000000000000001');
    expect(formatWei(10n ** 18n)).toBe('1');
    expect(formatWei(-1500000000000000000n)).toBe('-1.5');
  });
  it('sums call values, else tx value', () => {
    expect(valueMoved(RawTx.parse({ hash: H, from: S, calls: [{ value: '0x5' }, { value: '0x7' }] }))).toBe(12n);
    expect(valueMoved(RawTx.parse({ hash: H, from: S, value: '0x9' }))).toBe(9n);
  });
});

describe('verifyTx', () => {
  const fee = 100000n * 2_000_000_000n;
  it('PASS when payer paid: delta 0, type 0x53, expected payer', () => {
    const r = verifyTx({ tx, receipt: rc('0x1', '0x186a0', '0x77359400'), balBefore: 1000n, balAfter: 1000n, expectPayer: P });
    expect(r.badge).toBe('PASS');
    expect(r.outcome).toBe('PAYER_PAID');
    expect(r.feeWei).toBe(fee);
  });
  it('PASS for a declined tx where the sender paid exactly the fee', () => {
    const r = verifyTx({ tx, receipt: rc('0x0', '0x186a0', '0x77359400'), balBefore: 10n ** 18n, balAfter: 10n ** 18n - fee, expectPayer: P, expect: 'declined' });
    expect(r.outcome).toBe('SENDER_PAID');
    expect(r.badge).toBe('PASS');
  });
  it('FAIL when the delta is neither explanation', () => {
    const r = verifyTx({ tx, receipt: rc('0x1', '0x186a0', '0x77359400'), balBefore: 1000n, balAfter: 990n });
    expect(r.outcome).toBe('UNEXPLAINED');
    expect(r.badge).toBe('FAIL');
  });
  it('FAIL when not type 0x53', () => {
    const r = verifyTx({ tx, receipt: rc('0x1', '0x1', '0x1', '0x2'), balBefore: 5n, balAfter: 5n });
    expect(r.badge).toBe('FAIL');
  });
  it('FAIL when evidence claims sponsored but sender paid', () => {
    const r = verifyTx({ tx, receipt: rc('0x1', '0x186a0', '0x77359400'), balBefore: 10n ** 18n, balAfter: 10n ** 18n - fee, expect: 'sponsored' });
    expect(r.badge).toBe('FAIL');
  });
  it('UNVERIFIED, never PASS, when balances are missing', () => {
    const r = verifyTx({ tx, receipt: rc('0x1', '0x1', '0x1'), balBefore: null, balAfter: null });
    expect(r.badge).toBe('UNVERIFIED');
  });
  it('UNVERIFIED when the receipt is missing', () => {
    expect(verifyTx({ tx: null, receipt: null, balBefore: null, balAfter: null }).badge).toBe('UNVERIFIED');
  });
  it('UNVERIFIED when effectiveGasPrice is missing', () => {
    const r = RawReceipt.parse({ transactionHash: H, status: '0x1', type: '0x53', blockNumber: '0x1', gasUsed: '0x1' });
    expect(verifyTx({ tx, receipt: r, balBefore: 1n, balAfter: 1n }).badge).toBe('UNVERIFIED');
  });
  it('FAIL when payer differs from the expected sponsor', () => {
    const r = verifyTx({ tx, receipt: rc('0x1', '0x1', '0x1'), balBefore: 1n, balAfter: 1n, expectPayer: '0x' + '33'.repeat(20) });
    expect(r.badge).toBe('FAIL');
  });
});

describe('evidence parsing', () => {
  it('extracts hashes under hash-like keys, dedups, reads labels', () => {
    const doc = { runs: [{ label: 'control', txHash: H, expect: 'sponsored' }, { name: 'dup', hash: H.toUpperCase().replace('0X', '0x') }], other: 'x' };
    const refs = extractEvidenceRefs(doc, 'a.json');
    expect(refs).toHaveLength(1);
    expect(refs[0].label).toBe('control');
    expect(refs[0].expect).toBe('sponsored');
  });
  it('ignores non-32-byte values and unrelated keys', () => {
    expect(extractEvidenceRefs({ txHash: '0x1234', foo: H }, 'a.json')).toHaveLength(0);
  });
  it('reads string arrays under txs', () => {
    expect(extractEvidenceRefs({ txs: [H] }, 'a.json')).toHaveLength(1);
  });
});

describe('deployment parsing', () => {
  it('finds addresses regardless of nesting; returns null without a sponsor', () => {
    const d = parseDeployment({ chainId: 688689, contracts: { MeritSponsor: S, MeritPass: P }, deployBlock: 12 });
    expect(d?.sponsor).toBe(S);
    expect(d?.pass).toBe(P);
    expect(d?.fromBlock).toBe(12n);
    expect(parseDeployment({ foo: 1 })).toBeNull();
  });
  it('reads the contracts.Name.address shape of atlantic.json', () => {
    const d = parseDeployment({ deployer: S, contracts: { MeritSponsor: { address: S, block: 7 }, MeritPass: { address: P } } });
    expect(d?.sponsor).toBe(S);
    expect(d?.pass).toBe(P);
    expect(d?.deployer).toBe(S);
  });
});

describe('real kit evidence shape', () => {
  const doc = {
    aRevertStep: { label: 'a-approved-then-reverts', broadcastHash: H, forensics: { txHash: H, type: '0x53', payer: P, sender: S, classification: 'SPONSORED_EXECUTION_REVERTED', blockNumber: '34763213' } },
    direct: { label: 'a-direct-willpay', forensics: { txHash: '0x' + 'cd'.repeat(32), type: '0x2', payer: null, classification: 'SELF_PAID_STANDARD_TX' } },
    declined: { forensics: { txHash: '0x' + 'ef'.repeat(32), type: '0x53', payer: P, classification: 'SPONSOR_DECLINED_AT_EXECUTION' } },
  };
  const refs = extractEvidenceRefs(doc, 'kit/x.json');
  it('merges repeats and reads type, payer, class, label', () => {
    expect(refs).toHaveLength(3);
    const a = refs[0];
    expect(a.label).toBe('a-approved-then-reverts');
    expect(a.expectType).toBe('0x53');
    expect(a.payer).toBe(P);
    expect(a.expect).toBe('sponsored');
    expect(a.block).toBe('34763213');
  });
  it('maps self-paid and declined classes', () => {
    expect(refs[1].expect).toBe('self');
    expect(refs[1].expectType).toBe('0x2');
    expect(refs[1].payer).toBeNull();
    expect(refs[2].expect).toBe('declined');
  });
  it('a type 0x2 self-paid tx passes when the evidence says 0x2', () => {
    const t2 = RawTx.parse({ hash: H, from: S, type: '0x2', value: '0x0' });
    const fee2 = 1000n * 1_000_000_000n;
    const r = verifyTx({ tx: t2, receipt: RawReceipt.parse({ transactionHash: H, status: '0x1', type: '0x2', blockNumber: '0x1', gasUsed: '0x3e8', effectiveGasPrice: '0x3b9aca00' }), balBefore: 5n * 10n ** 18n, balAfter: 5n * 10n ** 18n - fee2, expect: 'self', expectType: '0x2' });
    expect(r.badge).toBe('PASS');
  });
});

describe('merit evidence parsing', () => {
  const sponsor = '0x' + '44'.repeat(20);
  it('treats a non-live file as not run live, with no transactions', () => {
    const f = parseMeritEvidence({ schema: 'merit-evidence/1', live: false, mode: 'local', txs: [{ hash: H }] }, 'merit/a.json');
    expect(f.live).toBe(false);
    expect(f.refs).toHaveLength(0);
    expect(f.why).toMatch(/not run live/);
  });
  it('a self-paid purchase is expected to be self-paid and never names the sponsor as payer', () => {
    const f = parseMeritEvidence({ live: true, mode: 'live', sponsor: '0x' + 'a1'.repeat(20), txs: [{ role: 'a-buys', hash: H, claims: { type: '0x2', payer: null, classification: 'NOT_SPONSORED' } }] }, 'merit/c.json');
    expect(f.refs[0].expect).toBe('self');
    expect(f.refs[0].payer).toBeNull();
  });
  it('reads txs[] entries with claims, and falls back to the file sponsor for the payer', () => {
    const f = parseMeritEvidence({ live: true, mode: 'live', sponsor, txs: [{ role: 'sponsored-use', hash: H, claims: { type: '0x53', sender: S, classification: 'SPONSORED_SUCCESS' } }] }, 'merit/b.json');
    expect(f.live).toBe(true);
    expect(f.refs[0].payer).toBe(sponsor);
    expect(f.refs[0].expect).toBe('sponsored');
    expect(f.refs[0].expectType).toBe('0x53');
    expect(f.refs[0].label).toBe('sponsored-use');
  });
  it('maps a declined class and tolerates bare hash strings and junk', () => {
    const f = parseMeritEvidence({ live: true, sponsor, txs: [{ txHash: H, classification: 'DECLINED_SENDER_PAID' }, '0x' + 'cd'.repeat(32), 5, null] }, 'merit/c.json');
    expect(f.refs).toHaveLength(2);
    expect(f.refs[0].expect).toBe('declined');
    expect(parseMeritEvidence(null, 'x').live).toBe(false);
    expect(parseMeritEvidence({ live: true, txs: [] }, 'x').live).toBe(false);
  });
});

describe('registry minimum', () => {
  it('is 40 PROS at a 2 gwei cap', () => {
    expect(requiredLocked(2_000_000_000n)).toBe(40n * 10n ** 18n);
  });
});
