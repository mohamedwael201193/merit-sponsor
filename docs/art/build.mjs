// SPDX-License-Identifier: Apache-2.0
// Draws the README pictures from evidence/merit/*.json: `npm run art`. No network and no key.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Svg, C, HERE, records, short, pros } from './kit.mjs';

const recs = records();
const by = Object.fromEntries(recs.map((r) => [r.role, r]));
const sponsored = recs.filter((r) => r.classification.startsWith('SPONSORED') || r.classification === 'APPROVED_REVERTED_PAYER_PAID' || BigInt(r.sponsoredReserveWei ?? 0) > 0n);
const declined = recs.filter((r) => r.classification === 'DECLINED_SENDER_PAID');
const reserve = (r) => BigInt(r.gasLimit) * BigInt(r.maxFeePerGas);
const save = (name, svg) => { writeFileSync(path.join(HERE, name), svg.toString()); console.log(name, `${Math.round(svg.toString().length / 1024)} KB`); };

// ---------------------------------------------------------------- banner
{
  const r = by['c-sponsored'];
  const s = new Svg(1280, 460, 'Merit', 'Merit, a gas sponsor for Pharos. It only sponsors gas that has already been paid for. A receipt shows a real transaction paid by Merit.');
  s.css = '@keyframes feed{from{transform:translateY(-330px)}to{transform:none}}.feed{animation:feed 1.8s cubic-bezier(.16,1,.3,1) both}';
  s.rect(1, 1, 1278, 458, { r: 24, fill: C.ink, stroke: '#3a414c' });
  s.mark(64, 54, 52); s.text(132, 92, 'Merit', { size: 38, font: 'd8', fill: C.onDark });
  ['It only sponsors gas', 'that has already', 'been paid for.'].forEach((t, i) => s.text(62, 184 + i * 66, t, { size: 64, font: 'd8', fill: i === 2 ? C.accent : C.onDark, ls: -1.2, max: 700 }));
  s.para(64, 372, 'A gas sponsor for Pharos. When a user pays an app, part of the payment becomes that user’s gas credit.', { size: 23, fill: C.onDark2, max: 640 });
  // the till
  const X = 806; const W = 396;
  s.add('<defs><clipPath id="slot"><rect x="780" y="104" width="460" height="356"/></clipPath></defs><g clip-path="url(#slot)"><g class="feed">');
  s.slip(X, 96, W, 324);
  const L = X + 28; const R = X + W - 28;
  s.text(X + W / 2, 152, 'GAS RECEIPT', { size: 24, font: 'm6', anchor: 'middle', ls: 2 });
  const row = (y, a, b, o = {}) => { s.text(L, y, a, { size: 20, font: 'm4', fill: C.muted }); s.text(R, y, b, { size: 20, font: 'm6', anchor: 'end', ...o }); };
  s.path(`M${L} 172H${R}`, { stroke: C.line, sw: 2 });
  row(204, 'call', 'use(1)'); row(236, 'gas fee', `${pros(r.feeWei)}`); row(268, 'paid by', 'Merit'); row(300, 'user paid', '0');
  s.path(`M${L} 320H${R}`, { stroke: C.line, sw: 2 });
  s.text(L, 350, `block ${r.blockNumber}`, { size: 18, font: 'm4', fill: C.muted }); s.text(R, 350, short(r.hash), { size: 18, font: 'm4', fill: C.muted, anchor: 'end' });
  s.pill(X + W / 2, 366, 'PAID', { size: 18, fill: C.okBg, color: C.ok, anchor: 'middle', icon: 'tick', h: 32 });
  s.add('</g></g>');
  s.rect(770, 44, 468, 64, { r: 16, fill: C.ink2, stroke: '#3a414c', sw: 2 }); s.rect(794, 90, 420, 10, { r: 5, fill: '#000' });
  s.add(`<circle cx="800" cy="68" r="6" fill="${C.accent}"/>`); s.text(818, 75, 'Pharos Atlantic testnet', { size: 20, fill: C.onDark2 });
  save('banner.svg', s);
}

// ---------------------------------------------------------------- how it works
{
  const s = new Svg(1280, 740, 'How Merit works', 'A user pays an app 0.002 PROS. The app keeps half and sends half to Merit as gas credit for that user. On the next call, willPay compares the credit with gasLimit times maxFeePerGas. If the credit covers it, the app runs and Merit pays the gas. If not, the app never runs and the caller pays.');
  s.rect(0, 0, 1280, 740, { r: 24, fill: C.ground });
  const step = (x, y, n, t) => { s.add(`<circle cx="${x + 17}" cy="${y - 9}" r="17" fill="${C.accent}"/>`); s.text(x + 17, y - 2, n, { size: 20, font: 'd8', anchor: 'middle' }); s.text(x + 46, y, t, { size: 28, font: 'd8' }); };
  step(56, 74, '1', 'Pay the app once');
  const card = (x, y, w, h, t, sub, o = {}) => { s.rect(x, y, w, h, { r: 16, fill: o.fill ?? C.paper, stroke: o.stroke ?? C.line, sw: 2 }); s.text(x + 24, y + 42, t, { size: 25, font: 'd8', fill: o.color ?? C.ink, max: w - 40 }); s.para(x + 24, y + 74, sub, { size: 20, fill: o.sub ?? C.muted, max: w - 44, lh: 1.35 }); };
  card(56, 104, 290, 136, 'User', 'Sends a normal payment of 0.002 PROS.');
  s.arrow(358, 172, 426, 172);
  card(440, 104, 330, 136, 'App', 'Delivers what was bought and splits the payment.');
  s.path('M782 172H812V128H852', { stroke: C.ink, sw: 3 }).arrow(812, 128, 866, 128).path('M812 172V214H852', { stroke: C.ink, sw: 3 }).arrow(812, 214, 866, 214);
  s.rect(880, 92, 344, 72, { r: 14, fill: C.paper, stroke: C.line }); s.text(904, 137, 'App keeps', { size: 22 }); s.text(1200, 137, '0.001', { size: 24, font: 'm6', anchor: 'end' });
  s.rect(880, 178, 344, 72, { r: 14, fill: C.accent }); s.text(904, 223, 'User’s gas credit', { size: 22, font: 'd6' }); s.text(1200, 223, '+0.001', { size: 24, font: 'm6', anchor: 'end' });
  s.path('M56 296H1224', { stroke: C.line, sw: 2 });
  step(56, 356, '2', 'Use the app');
  card(56, 442, 290, 136, 'User', 'Calls the app and names Merit as the gas payer.');
  s.arrow(358, 510, 426, 510);
  s.rect(440, 414, 330, 192, { r: 18, fill: C.ink });
  s.text(466, 458, 'Merit decides', { size: 25, font: 'd8', fill: C.onDark }); s.text(466, 490, 'before the app runs', { size: 20, fill: C.onDark2 });
  s.rect(466, 512, 278, 70, { r: 10, fill: C.ink2 }); s.text(484, 541, 'credit ≥ gasLimit', { size: 20, font: 'm6', fill: C.accent }); s.text(484, 568, '× maxFeePerGas', { size: 20, font: 'm6', fill: C.accent });
  s.path('M782 510H812V422H852', { stroke: C.ok, sw: 3 }).arrow(812, 422, 866, 422, { stroke: C.ok }).path('M812 510V594H852', { stroke: C.bad, sw: 3 }).arrow(812, 594, 866, 594, { stroke: C.bad });
  const end = (y, ok, t, sub) => { s.rect(880, y, 344, 132, { r: 16, fill: ok ? C.okBg : C.badBg }); s.text(904, y + 43, t, { size: 25, font: 'd8', fill: ok ? C.ok : C.bad }); s.para(904, y + 74, sub, { size: 20, max: 304, lh: 1.35 }); };
  end(356, true, 'Covered', 'The app runs. Merit pays the gas. The user pays none.');
  end(528, false, 'Not covered', 'The app never runs. The caller pays for the attempt.');
  s.text(56, 706, 'Amounts are the ones MeritPass uses. Each app chooses its own price and its own share.', { size: 20, fill: C.muted });
  save('how.svg', s);
}

// ---------------------------------------------------------------- one transaction, step by step
{
  const s = new Svg(1280, 780, 'One sponsored transaction, step by step', 'The user sends a type 0x53 call naming MeritSponsor as payer. The node asks willPay. If the credit covers the reservation, Merit subtracts it and returns true, the node runs the app and charges Merit for the gas used. If not, Merit returns false, the app never runs and the caller pays for the attempt.');
  s.rect(0, 0, 1280, 780, { r: 24, fill: C.ground });
  const X = { user: 150, node: 470, merit: 800, app: 1130 };
  s.rect(40, 330, 1200, 230, { r: 16, fill: C.okBg }); s.rect(40, 580, 1200, 160, { r: 16, fill: C.badBg });
  for (const [k, t] of [['user', 'User'], ['node', 'Pharos node'], ['merit', 'MeritSponsor'], ['app', 'App']]) {
    s.path(`M${X[k]} 96V744`, { stroke: C.line, sw: 2 });
    s.rect(X[k] - 105, 40, 210, 58, { r: 12, fill: k === 'merit' ? C.accent : C.paper, stroke: k === 'merit' ? C.ink : C.line });
    s.text(X[k], 77, t, { size: 23, font: 'd8', anchor: 'middle' });
  }
  const msg = (a, b, y, t, o = {}) => { const d = X[b] > X[a] ? 8 : -8; s.arrow(X[a] + d, y, X[b] - d, y, { stroke: o.c ?? C.ink, sw: 2.5 }); s.text((X[a] + X[b]) / 2, y - 14, t, { size: 20, font: o.font ?? 'd5', anchor: 'middle', max: Math.abs(X[b] - X[a]) - 24 }); };
  msg('user', 'node', 150, 'type 0x53, payer = Merit'); msg('node', 'merit', 206, 'willPay(context)', { font: 'm6' });
  s.rect(566, 236, 468, 64, { r: 12, fill: C.ink }); s.text(800, 275, 'credit ≥ gasLimit × maxFeePerGas ?', { size: 20, font: 'm6', fill: C.accent, anchor: 'middle' });
  s.rect(60, 342, 150, 34, { fill: C.okBg }); s.rect(60, 592, 160, 34, { fill: C.badBg }); s.rect(1070, 644, 120, 32, { fill: C.badBg });
  s.text(64, 366, 'Covered', { size: 24, font: 'd8', fill: C.ok }); s.text(64, 616, 'Not covered', { size: 24, font: 'd8', fill: C.bad });
  s.text(820, 384, 'subtract the reservation', { size: 20, fill: C.ink });
  msg('merit', 'node', 420, 'true', { font: 'm6', c: C.ok }); msg('node', 'app', 476, '', { c: C.ok }); s.text(635, 462, 'run the call', { size: 20, anchor: 'middle' });
  msg('node', 'merit', 532, 'charge the gas used', { c: C.ok });
  msg('merit', 'node', 650, 'false', { font: 'm6', c: C.bad }); msg('node', 'user', 706, 'caller pays this attempt', { c: C.bad });
  s.text(1130, 666, 'never runs', { size: 20, font: 'd6', fill: C.bad, anchor: 'middle' });
  save('sequence.svg', s);
}

// ---------------------------------------------------------------- six refusals
{
  const items = [
    ['c-declined', 'Never paid', 'C calls the app before anyone has paid for C.'],
    ['c-credit-plus-one-gas', 'One gas unit too many', 'C reserves one unit more than C’s credit covers.'],
    ['c-other-target', 'A different app', 'C has credit in one app and calls another one.'],
    ['a-names-c', 'Someone else’s credit', 'A has no credit and names C in payerData.'],
    ['a-call-7', 'Credit used up', 'A’s one purchase covered six calls. This is call seven.'],
    ['c-guestbook-before-paying', 'A new app, not paid yet', 'C’s credit in the first app does not count here.'],
  ];
  if (items.length !== declined.length) throw new Error(`${declined.length} declined calls recorded, ${items.length} drawn`);
  const s = new Svg(1280, 770, 'Six declined calls on Pharos Atlantic', items.map((i) => `${i[1]}: ${i[2]}`).join(' '));
  s.rect(0, 0, 1280, 770, { r: 24, fill: C.ground });
  s.text(56, 76, 'Six calls Merit refused to pay for', { size: 36, font: 'd8', ls: -0.5 });
  s.text(56, 112, 'Each one is a real transaction. The app did not run, and the caller paid the gas.', { size: 22, fill: C.muted });
  items.forEach(([role, t, sub], i) => {
    const r = by[role]; const x = 56 + (i % 3) * 396; const y = 146 + Math.floor(i / 3) * 300; const w = 376;
    s.slip(x, y, w, 280, { stroke: C.line });
    s.text(x + 24, y + 46, t, { size: 26, font: 'd8', max: w - 48 });
    s.para(x + 24, y + 78, sub, { size: 20, fill: C.muted, max: w - 48, lh: 1.35 });
    s.path(`M${x + 24} ${y + 128}H${x + w - 24}`, { stroke: C.line });
    const row = (yy, a, b, c = C.ink) => { s.text(x + 24, yy, a, { size: 20, font: 'm4', fill: C.muted }); s.text(x + w - 24, yy, b, { size: 20, font: 'm6', fill: c, anchor: 'end' }); };
    row(y + 158, 'credit', pros(r.creditBefore)); row(y + 188, 'needed', pros(reserve(r)));
    s.pill(x + 24, y + 212, 'DECLINED', { size: 18, fill: C.badBg, color: C.bad, icon: 'cross', h: 34 });
    s.text(x + w - 24, y + 235, short(r.hash), { size: 19, font: 'm4', fill: C.muted, anchor: 'end' });
  });
  save('declines.svg', s);
}

// ---------------------------------------------------------------- the bound, from the recorded runs
{
  let paid = 0n; let used = 0n; const pts = [[0n, 0n]];
  for (const r of recs) {
    for (const e of r.events ?? []) if (e.name === 'Cashback') paid += BigInt(e.args.amount);
    used += BigInt(r.sponsoredReserveWei ?? 0);
    if (used > paid) throw new Error(`bound broken at ${r.hash}`);
    pts.push([paid, used]);
  }
  const s = new Svg(1280, 560, 'Credit paid in against gas approved', `Across ${recs.length} recorded transactions, credit paid in reached ${pros(paid)} PROS and approved gas reached ${pros(used)} PROS. Approved gas never passed the credit paid in.`);
  s.rect(0, 0, 1280, 560, { r: 24, fill: C.paper, stroke: C.line });
  s.text(56, 74, 'Approved gas never passes the money paid in', { size: 34, font: 'd8', ls: -0.5 });
  s.text(56, 110, `Running totals in PROS over the ${recs.length} recorded transactions, in block order`, { size: 22, fill: C.muted });
  const X0 = 130; const X1 = 1010; const Y0 = 490; const Y1 = 150; const top = 0.006;
  const px = (i) => X0 + ((X1 - X0) * i) / (pts.length - 1); const py = (w) => Y0 - ((Y0 - Y1) * Number(w)) / 1e18 / top;
  for (const v of [0, 0.002, 0.004, 0.006]) { const y = py(BigInt(Math.round(v * 1e18))); s.path(`M${X0} ${y}H${X1}`, { stroke: v ? '#e6e1d2' : C.line, sw: 1 }); s.text(X0 - 14, y + 7, String(v), { size: 20, fill: C.muted, anchor: 'end' }); }
  const line = (k) => pts.map((p, i) => (i ? `H${px(i).toFixed(1)}V${py(p[k]).toFixed(1)}` : `M${px(0)} ${py(p[k])}`)).join('');
  s.path(`${line(0)}V${Y0}H${X0}z`, { fill: C.paid, extra: 'opacity=".1"' });
  s.path(line(0), { stroke: C.paid, sw: 3 }).path(line(1), { stroke: C.used, sw: 3 });
  [[paid, C.paid, 'Paid in by apps'], [used, C.used, 'Gas approved']].forEach(([v, col, t]) => {
    s.add(`<circle cx="${X1}" cy="${py(v)}" r="7" fill="${col}" stroke="${C.paper}" stroke-width="3"/>`);
    s.text(X1 + 22, py(v) - 4, t, { size: 22, font: 'd6' }); s.text(X1 + 22, py(v) + 25, pros(v), { size: 20, font: 'm4', fill: C.muted });
  });
  s.text(X0, 530, 'first transaction', { size: 20, fill: C.muted }); s.text(X1, 530, 'latest', { size: 20, fill: C.muted, anchor: 'end' });
  save('bound.svg', s);
  console.log({ paid: pros(paid), used: pros(used), sponsored: sponsored.length, declined: declined.length });
}

// ---------------------------------------------------------------- reservation size
{
  const credit = 10n ** 15n; const small = by['a-sized-call']; const big = by['a-call-2'];
  const s = new Svg(1280, 440, 'How far one purchase goes', 'The same 0.001 PROS of credit covers 6 calls when each reserves 80,000 gas at 2 gwei, and 16 calls at the size Merit’s client picks.');
  s.rect(0, 0, 1280, 440, { r: 24, fill: C.ground });
  s.text(56, 74, 'A tighter reservation makes one purchase last longer', { size: 34, font: 'd8', ls: -0.5 });
  s.text(56, 110, 'Each block is one call. Both bars are the same 0.001 PROS of credit.', { size: 22, fill: C.muted });
  const bar = (y, r, label, sub, fill) => {
    const n = credit / reserve(r); const W = 800; const each = (W * Number(reserve(r))) / Number(credit);
    s.text(56, y + 22, label, { size: 24, font: 'd8' }); s.text(56, y + 52, sub, { size: 20, fill: C.muted });
    s.rect(380, y, W, 56, { r: 8, fill: C.sunken });
    for (let i = 0; i < Number(n); i++) s.rect((380 + i * each + 1.5).toFixed(1), y, (each - 3).toFixed(1), 56, { r: 5, fill });
    s.text(1200, y + 40, String(n), { size: 36, font: 'd8' });
  };
  bar(160, big, 'Fixed size', `${Number(big.gasLimit).toLocaleString('en-US')} gas at 2 gwei`, C.muted);
  bar(262, small, 'Merit’s client', `${Number(small.gasLimit).toLocaleString('en-US')} gas at 1.1 gwei`, C.ink);
  s.text(56, 366, `Sizes taken from ${short(big.hash)} and ${short(small.hash)}. A new user’s first call needs more gas, so expect about 15.`, { size: 20, fill: C.muted, max: 1170 });
  s.text(56, 396, 'The pale end of each bar is credit too small for another call.', { size: 20, fill: C.muted });
  save('sizing.svg', s);
}

// ---------------------------------------------------------------- terminal: output saved from a live run
{
  const lines = readFileSync(path.join(HERE, 'try-output.txt'), 'utf8').trimEnd().split(/\r?\n/);
  const lh = 29; const H = 150 + lines.length * lh;
  const s = new Svg(1280, H, 'npm run try on Pharos Atlantic', lines.join(' '));
  s.rect(1, 1, 1278, H - 2, { r: 20, fill: C.ink, stroke: '#3a414c' });
  s.path('M1 58H1279', { stroke: '#3a414c', sw: 1.5 });
  s.text(40, 38, 'Saved output of a live run, 17 December 2026', { size: 20, fill: C.onDark2 });
  s.text(40, 102, '$', { size: 20, font: 'm6', fill: C.accent }); s.text(66, 102, 'npm run try -- --broadcast', { size: 20, font: 'm6', fill: C.onDark });
  lines.forEach((l, i) => {
    const head = /^\d\./.test(l); const key = l.match(/^( {3}\S.*? {2,})(\S.*)$/); const y = 146 + i * lh;
    if (head) s.text(40, y, l, { size: 20, font: 'm6', fill: C.accent });
    else if (key) { const x = s.text(40, y, key[1], { size: 20, font: 'm4', fill: C.onDark2 }); s.text(x, y, key[2], { size: 20, font: 'm6', fill: /SPONSORED_SUCCESS/.test(l) ? '#7bd89a' : /DECLINED/.test(l) ? '#ff9a8f' : C.onDark }); }
    else if (l) s.text(40, y, l, { size: 18, font: 'm4', fill: '#9fa4ad' });
  });
  save('try.svg', s);
}

// ---------------------------------------------------------------- video cover
{
  const d = by['c-declined']; const r = by['c-sponsored'];
  const s = new Svg(1280, 720, 'Watch the Merit film', 'Cover of the two-minute Merit film: the same function, declined before paying and paid by Merit after one payment.');
  s.rect(0, 0, 1280, 720, { fill: C.ink }); s.mark(64, 56, 60); s.text(142, 100, 'Merit', { size: 44, font: 'd8', fill: C.onDark });
  s.text(60, 262, 'Pay the app once.', { size: 84, font: 'd8', fill: C.onDark, ls: -2 }); s.text(60, 356, 'Next calls: no gas.', { size: 84, font: 'd8', fill: C.accent, ls: -2 });
  s.add(`<circle cx="124" cy="520" r="62" fill="${C.accent}"/>`); s.path('M106 488L152 520L106 552z', { fill: C.ink, stroke: C.ink, sw: 6 });
  s.text(212, 512, 'Watch the film', { size: 38, font: 'd8', fill: C.onDark }); s.text(212, 552, '2 minutes, Pharos Atlantic testnet', { size: 26, fill: C.onDark2 });
  const card = (x, y, t, tx, ok) => { s.slip(x, y, 360, 250); s.text(x + 28, y + 54, t, { size: 30, font: 'd8' }); s.path(`M${x + 28} ${y + 78}H${x + 332}`, { stroke: C.line }); s.text(x + 28, y + 116, 'use(1)', { size: 24, font: 'm6' }); s.text(x + 332, y + 116, short(tx.hash), { size: 22, font: 'm4', fill: C.muted, anchor: 'end' }); s.pill(x + 28, y + 148, ok ? 'PAID BY MERIT' : 'DECLINED', { size: 26, fill: ok ? C.okBg : C.badBg, color: ok ? C.ok : C.bad, icon: ok ? 'tick' : 'cross' }); };
  card(856, 90, 'Before paying', d, false); card(856, 392, 'After paying', r, true);
  save('film.svg', s);
}
