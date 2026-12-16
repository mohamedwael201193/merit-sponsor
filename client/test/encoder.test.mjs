import test from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { signSponsoredTransaction, decodeSponsoredTransaction, rlpUint } from '../src/encoder.mjs';
import { testWallet, SPONSOR, APP, GWEI } from './helpers/fake-rpc.mjs';

const tx = (n = 0n) => ({ chainId: 688689n, nonce: n, maxPriorityFeePerGas: 0n, maxFeePerGas: 2n * GWEI, gasLimit: 60000n, to: APP, value: 0n, data: '0xdeadbeef', accessList: [], payer: SPONSOR, payerData: '0x' });

test('encoder: 0x53 envelope round trip recovers the sender and payer', () => {
  const w = testWallet(1);
  const s = signSponsoredTransaction(w, tx(3n));
  assert.equal(s.raw.slice(0, 4), '0x53');
  const d = decodeSponsoredTransaction(s.raw);
  assert.equal(d.sender, w.address);
  assert.equal(d.payer, SPONSOR);
  assert.equal(d.maxFeePerGas, 2n * GWEI);
  assert.equal(d.nonce, 3n);
  assert.equal(d.hash, s.hash);
});

test('encoder: zero is the empty RLP integer and zero payer is refused', () => {
  assert.equal(rlpUint(0n), '0x');
  assert.throws(() => signSponsoredTransaction(testWallet(1), { ...tx(), payer: ethers.ZeroAddress }), /zero address/);
});

test('encoder: r/s with leading zero bytes are stripped (no TX_DECODE_FAILED)', () => {
  let found = 0;
  for (let i = 0; i < 4000 && found < 2; i++) {
    const w = testWallet(1000 + i);
    const s = signSponsoredTransaction(w, tx(BigInt(i)));
    const fields = ethers.decodeRlp(ethers.hexlify(ethers.getBytes(s.raw).slice(1)));
    for (const f of [fields[12], fields[13]]) {
      if (f !== '0x') assert.notEqual(f.slice(2, 4), '00', 'scalar must not start with a zero byte');
    }
    if (ethers.getBytes(fields[12]).length < 32 || ethers.getBytes(fields[13]).length < 32) found++;
  }
  assert.ok(found >= 1, 'expected to hit a short scalar within 4000 keys');
});
