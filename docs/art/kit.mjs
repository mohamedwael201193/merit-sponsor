// SPDX-License-Identifier: Apache-2.0
// Small SVG drawing kit. Text is drawn as outlines, so the pictures look the same on every machine.
// glyphs.json holds outlines of Schibsted Grotesk and IBM Plex Mono (both SIL Open Font License 1.1).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..');
const FONTS = JSON.parse(readFileSync(path.join(HERE, 'glyphs.json'), 'utf8'));

export const C = {
  ground: '#f1efe7', sunken: '#e9e6da', paper: '#fffdf6', ink: '#12151a', ink2: '#20252d', muted: '#484b53', line: '#d3cebd',
  accent: '#ffd43b', onDark: '#f6f4ec', onDark2: '#c9c6b9', ok: '#14753a', okBg: '#dff3e5', bad: '#b42318', badBg: '#fbe3e0',
  paid: '#1d5fbf', used: '#c2560a', // chart series, checked for colour-blind separation on paper
};

const pairs = (s, font) => { const f = FONTS[font]; const a = [...s]; return a.map((c, i) => {
  if (!f.g[c]) throw new Error(`no glyph "${c}" in ${font}`);
  return [c, f.g[c][0] + (i + 1 < a.length ? f.kern[c + a[i + 1]] ?? 0 : 0)];
}); };
export const width = (s, size, font = 'd5', ls = 0) => pairs(s, font).reduce((n, [, w]) => n + w, 0) * size / 1000 + ls * [...s].length;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export class Svg {
  constructor(w, h, title, desc) { Object.assign(this, { w, h, title, desc, body: [], used: new Map(), css: '' }); }
  add(...s) { this.body.push(...s); return this; }
  /** One line of text. anchor: start | middle | end. Returns the end x of the line. */
  text(x, y, s, { size = 22, font = 'd5', fill = C.ink, anchor = 'start', ls = 0, max } = {}) {
    const w = width(s, size, font, ls);
    if (max && w > max) throw new Error(`text too wide (${Math.round(w)} > ${max}): ${s}`);
    const x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
    let at = 0; let uses = '';
    for (const [c, adv] of pairs(s, font)) {
      const d = FONTS[font].g[c][1];
      if (d) { const key = font + c; if (!this.used.has(key)) this.used.set(key, [`g${this.used.size}`, d]); uses += `<use href="#${this.used.get(key)[0]}" x="${Math.round(at)}"/>`; }
      at += adv + (ls * 1000) / size;
    }
    this.add(`<g transform="translate(${x0.toFixed(1)} ${y}) scale(${size / 1000})" fill="${fill}">${uses}</g>`);
    return x0 + w;
  }
  /** Word-wrapped text. Returns the y of the line after the last one. */
  para(x, y, s, { lh = 1.4, max, ...o }) {
    const size = o.size ?? 22; let line = ''; const lines = [];
    for (const word of s.split(' ')) { const t = line ? `${line} ${word}` : word; if (width(t, size, o.font ?? 'd5') > max && line) { lines.push(line); line = word; } else line = t; }
    lines.push(line);
    lines.forEach((l, i) => this.text(x, y + i * size * lh, l, o));
    return y + lines.length * size * lh;
  }
  rect(x, y, w, h, { r = 0, fill = 'none', stroke, sw = 2 } = {}) { return this.add(`<rect x="${x}" y="${y}" width="${w}" height="${h}"${r ? ` rx="${r}"` : ''} fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${sw}"` : ''}/>`); }
  path(d, { fill = 'none', stroke, sw = 2, extra = '' } = {}) { return this.add(`<path d="${d}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"` : ''} ${extra}/>`); }
  /** A till receipt: straight top, torn bottom. */
  slip(x, y, w, h, { fill = C.paper, stroke, tooth = 14 } = {}) {
    const n = Math.round(w / (tooth * 2)); const t = w / n; let d = `M${x} ${y}H${x + w}V${y + h}`;
    for (let i = 0; i < n; i++) d += `l${(-t / 2).toFixed(2)} -${tooth * 0.75}l${(-t / 2).toFixed(2)} ${tooth * 0.75}`;
    return this.path(`${d}V${y}z`, { fill, stroke, sw: 1.5 });
  }
  arrow(x1, y1, x2, y2, { stroke = C.ink, sw = 3 } = {}) {
    const a = Math.atan2(y2 - y1, x2 - x1); const p = (b) => `${(x2 - 13 * Math.cos(a + b)).toFixed(1)} ${(y2 - 13 * Math.sin(a + b)).toFixed(1)}`;
    return this.path(`M${x1} ${y1}L${x2} ${y2}M${p(0.6)}L${x2} ${y2}L${p(-0.6)}`, { stroke, sw });
  }
  tick(x, y, s, stroke) { return this.path(`M${x} ${y}l${s * 0.32} ${s * 0.32}l${s * 0.62} -${s * 0.7}`, { stroke, sw: s * 0.17 }); }
  cross(x, y, s, stroke) { return this.path(`M${x} ${y}l${s} ${s}M${x + s} ${y}l-${s} ${s}`, { stroke, sw: s * 0.2 }); }
  pill(x, y, s, { size = 18, font = 'd6', fill, color, h = size * 1.8, pad = size * 0.8, anchor = 'start', icon } = {}) {
    const ic = icon ? size * 1.1 : 0; const w = width(s, size, font) + pad * 2 + ic; const x0 = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x;
    this.rect(x0, y, w, h, { r: h / 2, fill });
    if (icon === 'tick') this.tick(x0 + pad * 0.8, y + h / 2, size * 0.75, color);
    if (icon === 'cross') this.cross(x0 + pad * 0.85, y + h / 2 - size * 0.27, size * 0.54, color);
    this.text(x0 + pad + ic, y + h / 2 + size * 0.35, s, { size, font, fill: color });
    return x0 + w;
  }
  mark(x, y, s) {
    return this.add(`<g transform="translate(${x} ${y}) scale(${s / 32})"><rect x="1" y="1" width="30" height="30" rx="8" fill="${C.accent}"/><path d="M8 6h16v17l-2.67 2.5L18.67 23 16 25.5 13.33 23 10.67 25.5 8 23z" fill="${C.paper}"/><path d="M11.5 14.5l3 3 6-6.5" fill="none" stroke="${C.ink}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></g>`);
  }
  toString() {
    const defs = [...this.used.values()].map(([id, d]) => `<path id="${id}" d="${d}"/>`).join('');
    const css = this.css ? `<style>${this.css}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.w} ${this.h}" width="${this.w}" height="${this.h}" role="img" aria-labelledby="t d"><title id="t">${esc(this.title)}</title><desc id="d">${esc(this.desc)}</desc>${css}<defs>${defs}</defs>${this.body.join('')}</svg>\n`;
  }
}

/** Every recorded transaction against Merit, in chain order. */
export function records() {
  const dir = path.join(ROOT, 'evidence', 'merit');
  return readdirSync(dir).filter((f) => /^\d\d-.*\.json$/.test(f)).sort()
    .flatMap((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')).txs.map((t) => ({ role: t.role, hash: t.hash, ...t.claims })))
    .sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber));
}
export const short = (h) => `${h.slice(0, 6)}…${h.slice(-4)}`;
export const pros = (wei) => { const s = (Number(BigInt(wei)) / 1e18).toFixed(18).slice(0, 14); return s.replace(/0+$/, '').replace(/\.$/, ''); };
