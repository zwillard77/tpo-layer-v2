/* PII redaction for income documents and tax returns.
   Ported from Zach's Income Doc Redactor artifact: same detection rules (SSN/ITIN, borrower names, addresses,
   account/ID numbers, phone/email, dates of birth, employer EIN). W-2 Medicare wages (box 5) and box 12 are left visible.
   Runs entirely in the browser: pages are read from the PDF text layer, or with OCR (Tesseract) for scans and photos.
   Social Security numbers are caught even when the separators are odd (double dashes, spaces, dots) or the
   digits run together, and anything right after an SSN label is blacked out.
   Output: one flattened, redacted PDF (black boxes burned in) plus the redacted text of each page. */

const ST = 'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|PR|GU|VI';
const SFX = 'street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|circle|cir|way|place|pl|terrace|ter|parkway|pkwy|highway|hwy|trail|trl|loop|square|sq|run|pass|path|cove|cv|crossing|xing';
export const CATS = [
  { id: 'ssn', label: 'SSN / ITIN, full or partial', rx: [/(?:social\s*security|SSN|taxpayer\s*identification|ITIN|TIN)\s*(?:number|no\.?|#)?[^\d]{0,80}?(\d{3}[ ]*[-–—.]{0,2}[ ]*\d{2}[ ]*[-–—.]{0,2}[ ]*\d{4})(?![.,]?\d)/gid, /\b\d{3}[ ]*[-–—.]{1,2}[ ]*\d{2}[ ]*[-–—.]{1,2}[ ]*\d{4}\b/g, /(?:social\s*security|\bSSN\b|\bITIN\b)\s*(?:number|no\.?|#)?\s*[:#]?\s*([\dXx*•#][\dXx*•#\s.\-–—]{5,18}[\dXx*•#])/gid, /\b\d{9}\b/g, /(?:[X*•#]{3}|\d{3})[-\s]?[X*•#]{2}[-\s]?\d{4}\b/gi] },
  { id: 'names', label: 'Borrower names', rx: [] },
  { id: 'addr', label: 'Street addresses, city / state / ZIP', rx: [new RegExp(`\\b\\d{1,6}[A-Z]?[ \\t]+(?:[NSEW]\\.?[ \\t]+)?(?:(?:\\d+(?:st|nd|rd|th)|[A-Z][A-Z.'-]*)[ \\t]+){0,4}?(?:${SFX})\\b\\.?(?:[ \\t]*,?[ \\t]*(?:apt|unit|ste|suite|#)\\.?[ \\t]*[\\w-]+)?`, 'gi'), /\bP\.?[ \t]*O\.?[ \t]*Box[ \t]+\d+/gi, new RegExp(`(?:[A-Z][A-Za-z.'-]*[ ,]+){1,3}(?:${ST}),?[ \\t]+\\d{5}(?:-\\d{4})?\\b`, 'g')] },
  { id: 'acct', label: 'Account, routing, loan, control and ID numbers', rx: [/\b(?:account|acct|routing|aba|rtn|policy|member|customer|loan|control|license|lic|DL|employee\s*id|emp\s*id|badge|ID)\b\.?\s*(?:no\.?|number|num|#|id)?\s*[:#.]?\s*([X*•\d][\dX*•-]{2,20}\d)(?![.,]?\d)/gid, /\b\d{10,17}\b/g, /[X*•]{2,}[-\s]?\d{3,4}\b/gi] },
  { id: 'contact', label: 'Phone numbers and email', rx: [/(?:\+?1[-.\s]?)?\(?\b\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g, /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g] },
  { id: 'dob', label: 'Dates of birth', rx: [/(?:DOB|D\.O\.B\.?|date\s+of\s+birth|birth\s*date)\s*[:-]?\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|[A-Z][a-z]{2,8}\.?\s+\d{1,2},?\s+\d{4})/gid] },
  { id: 'tin', label: 'Employer / payer EIN', rx: [/\b\d{2}[ ]?[-–—.][ ]?\d{7}\b/g, /(?:identification\s*number|EIN|federal\s*id|payer'?s?\s*TIN)[^\d]{0,80}?(\d{2}[ ]?[-–—.]?[ ]?\d{7})(?![.,]?\d)/gid] },
];
export const CAT_LABEL = Object.fromEntries(CATS.map((c) => [c.id, c.label]));

/* ---------- names ---------- */
export function nameRx(list) {
  const rx = [], stop = new Set(['JR', 'SR', 'II', 'III', 'IV', 'MR', 'MRS', 'MS', 'DR', 'AND', 'THE']);
  const re = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const l of list) {
    rx.push(new RegExp(`(?<![\\w])${l.split(/\s+/).map(re).join('[\\s,.]+')}(?![\\w])`, 'gi'));
    for (const t of l.split(/[\s,]+/)) if (t.replace(/\W/g, '').length >= 3 && !stop.has(t.toUpperCase().replace(/\W/g, ''))) rx.push(new RegExp(`(?<![\\w])${re(t)}(?![\\w])`, 'gi'));
  }
  return rx;
}
const BIZ = /\b(LLC|L\.L\.C|INC|CORP|CORPORATION|CO|COMPANY|BANK|N\.?A|LP|LLP|PLLC|PC|TRUST|GROUP|SERVICES?|MORTGAGE|HOLDINGS|PARTNERS|ASSOCIATES|ASSOCIATION|UNIVERSITY|COLLEGE|SCHOOL|DISTRICT|COUNTY|CITY|STATE|DEPARTMENT|HOSPITAL|CENTER|FINANCIAL|INSURANCE|CREDIT|UNION|FUND|PLAN|LENDING|CAPITAL|SOLUTIONS|SYSTEMS|TECHNOLOGIES|ENTERPRISES|INTERNATIONAL|AMERICA|NATIONAL|FEDERAL)\b/i;
const NOTNAME = /\b(name|address|employee|employer|wages|tips|income|tax|social|security|number|statement|copy|form|filing|status|other|total|description|amount|summary|earnings|recipient|payer|box|code|zip|department|treasury|internal|revenue|service|omb|void|corrected|filed|return|exemptions|gross|deposit|account|period|pay|date|net|ytd|current|hours|rate|deductions|medicare|federal|local|plan|dependent|benefits|control|identification|street|city|state|apt|suite|statemp|party|sick|qualified|nonqualified|allocated|compensation|withheld|instructions|attach|spouse|your|first|last|middle|initial|joint|single|married|head|household|freefile|fast|safe|free|and)\b/i;
function looksName(t) {
  t = t.replace(/│.*/, '').replace(/[|:;]+/g, ' ').replace(/\s+/g, ' ').trim();
  const w = t.split(' ');
  if (w.length < 2 || w.length > 5 || t.length > 40 || NOTNAME.test(t) || BIZ.test(t)) return null;
  if (!w.every((x) => /^[A-Za-z][A-Za-z.'-]*,?$/.test(x))) return null;
  if (w.filter((x) => x.replace(/\W/g, '').length >= 2).length < 2) return null;
  if (!(t === t.toUpperCase() || w.every((x) => /^[A-Z]/.test(x)))) return null;
  return t.replace(/,$/, '');
}
const LABEL = /\b(employee|recipient|borrower|taxpayer|payee|insured|member|account\s*holder|customer|beneficiary)[’']?s?\s*(?:first\s+)?name\b|\byour\s+first\s+name\b|\bspouse[’']?s\s+first\s+name\b|\bpay\s+to\s+the\s+order\s+of\b/i;
const STREET = /^\s*(?:\d{1,6}[A-Z]?[ \t]+[A-Za-z]{2,}|P\.?[ \t]*O\.?[ \t]*Box)/i;
export function findNames(texts) {
  const cnt = new Map(), add = (n) => { if (!n) return; const k = n.toUpperCase().replace(/[^A-Z ]/g, '').replace(/\s+/g, ' ').trim(); if (k.length < 5) return; const c = cnt.get(k) || { n, c: 0 }; c.c++; cnt.set(k, c); };
  for (const tx of texts) {
    const L = tx.split('\n');
    for (let i = 0; i < L.length; i++) {
      const l = L[i], m = l.match(LABEL);
      if (m) {
        const cell = l.slice(m.index).split('│')[0], after = cell.replace(LABEL, '').replace(/^[^A-Za-z]*(?:and\s+(?:middle\s+)?initial|,?\s*address(?:,?\s*and\s+ZIP\s+code)?)?[\s:.,-]*/i, '');
        if (looksName(after)) add(looksName(after));
        for (let j = i + 1; j < Math.min(L.length, i + 3); j++) {
          const v = L[j].split('│').map(looksName).filter(Boolean), joined = looksName(L[j].replace(/│/g, ' '));
          if (joined) add(joined); else if (v.length) add(v[0]);
          if (v.length || joined) break;
        }
      }
      if (STREET.test(l) && i > 0) { add(looksName(L[i - 1])); add(looksName(L[i - 1].split('│').pop())); }
    }
  }
  return [...cnt.values()].sort((a, b) => b.c - a.c).map((x) => x.n);
}

/* ---------- detection ---------- */
const norm = (t) => t.replace(/\S+/g, (w) => ((w.match(/\d/g) || []).length >= 2 ? w.replace(/[Oo]/g, '0').replace(/[Il|!]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2') : w));
export function find(text, on, names) {
  const hits = []; text = norm(text);
  for (const c of CATS) {
    if (!on.has(c.id)) continue;
    for (const r of c.id === 'names' ? names : c.rx) {
      r.lastIndex = 0; let m;
      while ((m = r.exec(text))) { if (!m[0]) { r.lastIndex++; continue; } const [s, e] = (m.indices && m.indices[1]) || [m.index, m.index + m[0].length]; hits.push({ s, e, cat: c.id }); }
    }
  }
  if (on.has('addr')) for (const h of hits.filter((x) => x.cat === 'names')) { // mailing address: up to 3 lines right under a listed name
    let ls = text.indexOf('\n', h.e);
    for (let k = 0; k < 3 && ls >= 0; k++) {
      const le = text.indexOf('\n', ls + 1), line = text.slice(ls + 1, le < 0 ? text.length : le);
      if (/\b(employer|employee|wages|number|code|box|tips|withheld|federal|statement|plans?|ret|other|statutory|stat|benefits|allocated|dependent|nonqualified|local|locality|medicare|social|income|tax|compensation|party|sick)\b/i.test(line)) { ls = le; continue; }
      const cut = line.search(/│|\s\d{1,2}[a-z]?\s+[A-Z][a-z]|\s\$?\d[\d,]*\.\d{2}\b/), seg = cut > 0 ? line.slice(0, cut) : line, t = seg.trimEnd();
      if (/^\s*(?:\d{1,6}[A-Z]?[ \t]+[A-Za-z]{2,}|P\.?[ \t]*O\.?[ \t]*Box)/i.test(t) || new RegExp(`\\b(?:${ST}),?[ \\t]+\\d{5}`).test(t)) { const off = t.length - t.trimStart().length; hits.push({ s: ls + 1 + off, e: ls + 1 + t.length, cat: 'addr' }); }
      ls = le;
    }
  }
  return hits;
}
/** The page text with every hit blacked out. This is all the income reader ever sees. */
export function redactText(text, hits) {
  const a = [...text];
  for (const h of hits) for (let i = h.s; i < h.e && i < a.length; i++) if (a[i] !== '\n') a[i] = '█';
  return a.join('');
}

/* ---------- reading pages ---------- */
let pdfjsP = null;
async function pdfjs() {
  if (!pdfjsP) pdfjsP = import('pdfjs-dist').then((lib) => { lib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.js'; return lib; });
  return pdfjsP;
}
async function pdfSegs(p) {
  const vp = p.page.getViewport({ scale: 1 }), tc = await p.page.getTextContent();
  let text = '', prev = null; const segs = [];
  for (const it of tc.items) {
    if (it.str) {
      const [a, b, c, d, e, f] = it.transform, fh = Math.hypot(c, d) || Math.abs(it.height) || 8, ul = Math.hypot(a, b) || 1;
      const g = { kind: 'pdf', e, f, ux: a / ul, uy: b / ul, vx: c / fh, vy: d / fh, w: it.width, fh, vp };
      if (prev) {
        const px = prev.e + prev.ux * prev.w, py = prev.f + prev.uy * prev.w, dx = e - px, dy = f - py;
        const off = Math.abs(dx * prev.vx + dy * prev.vy), gap = dx * prev.ux + dy * prev.uy;
        text += off < prev.fh * 0.5 ? (gap < prev.fh * 0.25 && gap > -prev.fh ? '' : gap > prev.fh * 1.5 ? ' │ ' : ' ') : '\n';
      }
      g.s = text.length; text += it.str; g.e2 = text.length; segs.push(g); prev = g;
    }
    if (it.hasEOL && prev) { text += '\n'; prev = null; }
  }
  return { text, segs };
}
async function renderPage(p, scale) {
  const c = document.createElement('canvas'), ctx = c.getContext('2d');
  if (p.kind === 'pdf') { const vp = p.page.getViewport({ scale }); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); await p.page.render({ canvasContext: ctx, viewport: vp }).promise; }
  else { c.width = Math.round(p.W * scale); c.height = Math.round(p.H * scale); ctx.drawImage(p.bmp, 0, 0, c.width, c.height); }
  return c;
}
let ocrWorker = null;
async function getOcr(status) {
  if (ocrWorker) return ocrWorker;
  status('Loading the text reader for scanned pages (first time only)…');
  const { createWorker } = await import('tesseract.js');
  ocrWorker = await Promise.race([
    new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 90000)),
    createWorker('eng', 1, { workerPath: '/vendor/tesseract-worker.min.js', corePath: '/vendor', langPath: '/vendor', gzip: true, cacheMethod: 'none', workerBlobURL: false }),
  ]);
  await ocrWorker.setParameters({ user_defined_dpi: '300', tessedit_pageseg_mode: '3' });
  return ocrWorker;
}
function rotCanvas(c, r) { if (!r) return c; const o = document.createElement('canvas'), x = o.getContext('2d'), q = r % 180; o.width = q ? c.height : c.width; o.height = q ? c.width : c.height; x.translate(o.width / 2, o.height / 2); x.rotate((r * Math.PI) / 180); x.drawImage(c, -c.width / 2, -c.height / 2); return o; }
function unrot(px, py, r, W, H) { return r === 90 ? [py, H - px] : r === 180 ? [W - px, H - py] : r === 270 ? [W - py, px] : [px, py]; }
function clean(c) {
  const x = c.getContext('2d'), im = x.getImageData(0, 0, c.width, c.height), d = im.data, h = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) { const v = ((d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000) | 0; d[i] = v; h[v]++; }
  const n = d.length / 4; let lo = 0, hi = 255, a = 0; while (lo < 255 && (a += h[lo]) < n * 0.01) lo++; a = 0; while (hi > 0 && (a += h[hi]) < n * 0.01) hi--;
  const k = 255 / Math.max(30, hi - lo); for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, (d[i] - lo) * k)); d[i] = d[i + 1] = d[i + 2] = v; }
  x.putImageData(im, 0, 0); return c;
}
function ocrScore(data) { let n = 0, sum = 0, good = 0; for (const w of data.words || []) { const t = w.text.trim(); if (!t) continue; n++; sum += w.confidence; if (w.confidence > 60 && /[A-Za-z0-9]{2,}/.test(t)) good += t.length; } return { n, mean: n ? sum / n : 0, good }; }
function toSegs(data, r, W, H, fx, fy) {
  let text = ''; const segs = [];
  const lines = data.lines && data.lines.length ? data.lines.map((l) => l.words) : [data.words || []];
  for (const ws of lines) {
    let pb = null;
    for (const wd of ws) {
      if (!wd.text.trim()) continue; const b = wd.bbox;
      if (pb && b.x0 - pb.x1 > 1.5 * Math.max(b.y1 - b.y0, pb.y1 - pb.y0)) text += '│ ';
      pb = b; segs.push({ kind: 'box', r, W, H, fx, fy, s: text.length, e2: text.length + wd.text.length, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 }); text += wd.text + ' ';
    }
    text += '\n';
  }
  return { text, segs };
}
async function ocrSegs(p, status) {
  const w = await getOcr(status), L = p.kind === 'pdf' ? 3000 : Math.max(p.bmp.width, p.bmp.height), scale = (p.kind === 'pdf' ? 3000 : Math.min(Math.max(L, 2800), L * 4, 4200)) / Math.max(p.W, p.H);
  const c = clean(await renderPage(p, scale)); let best = null;
  for (const r of [0, 90, 270, 180]) {
    const rc = rotCanvas(c, r), { data } = await w.recognize(rc, {}, { blocks: true }), sc = ocrScore(flatWords(data));
    if (!best || sc.good > best.sc.good) best = { r, data, sc };
    if (r === 0 && sc.n >= 15 && sc.mean >= 72) break;
    if (r && best.r === r && sc.mean >= 72 && sc.n >= 15) break;
  }
  const { r } = best, W = c.width, H = c.height, fx = p.W / W, fy = p.H / H;
  return { sets: [toSegs(flatWords(best.data), r, W, H, fx, fy)], rot: r };
}
/** Tesseract 5+ returns blocks → paragraphs → lines → words; give the old flat shape. */
function flatWords(data) {
  if (data.words || data.lines) return data;
  const lines = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) lines.push({ words: l.words || [] });
  return { lines, words: lines.flatMap((l) => l.words) };
}
function rectFor(g, s, e) {
  const len = Math.max(1, g.e2 - g.s), a = (s - g.s) / len, b = (e - g.s) / len;
  if (g.kind === 'box') {
    const w = g.x1 - g.x0, h = g.y1 - g.y0, pad = h * 0.18, X0 = g.x0 + w * a - pad, X1 = g.x0 + w * b + pad, Y0 = g.y0 - pad, Y1 = g.y1 + pad;
    const P = [[X0, Y0], [X1, Y0], [X0, Y1], [X1, Y1]].map(([x, y]) => unrot(x, y, g.r, g.W, g.H)), xs = P.map((q) => q[0] * g.fx), ys = P.map((q) => q[1] * g.fy), x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  const pts = []; for (const al of [a, b]) for (const be of [-0.3, 1]) pts.push(g.vp.convertToViewportPoint(g.e + g.ux * g.w * al + g.vx * g.fh * be, g.f + g.uy * g.w * al + g.vy * g.fh * be));
  // a run's characters aren't all the same width, so pad sideways by about one character: better a little too much black than a digit left showing
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), x = Math.min(...xs), y = Math.min(...ys), pad = g.fh * 0.15, padX = g.fh * 0.6;
  return { x: x - padX, y: y - pad, w: Math.max(...xs) - x + padX * 2, h: Math.max(...ys) - y + pad * 2 };
}
function boxesFrom({ segs }, p, hits) {
  const out = [];
  for (const h of hits) for (const g of segs) {
    if (g.e2 <= h.s || g.s >= h.e) continue;
    const r = rectFor(g, Math.max(h.s, g.s), Math.min(h.e, g.e2));
    out.push({ x: r.x / p.W, y: r.y / p.H, w: r.w / p.W, h: r.h / p.H, cat: h.cat });
  }
  return out;
}
function dedupe(bs) { const keep = []; for (const b of bs) { if (!keep.some((k) => { const ix = Math.max(0, Math.min(k.x + k.w, b.x + b.w) - Math.max(k.x, b.x)), iy = Math.max(0, Math.min(k.y + k.h, b.y + b.h) - Math.max(k.y, b.y)); return ix * iy > 0.8 * b.w * b.h; })) keep.push(b); } return keep; }

/**
 * Redact a set of files. files: [{ name, blob }]; names: borrower names known from the loan (more are found automatically).
 * Returns { pdf: Blob, pages: [{ file, n, text, redacted, boxes }], counts: {cat: n}, names, ocrUsed, ocrFailed }.
 */
export async function redactFiles(files, { names = [], status = () => {} } = {}) {
  const lib = await pdfjs(), pages = [];
  for (const f of files) {
    const isPdf = f.blob.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    if (isPdf) {
      const pdf = await lib.getDocument({ data: new Uint8Array(await f.blob.arrayBuffer()), isEvalSupported: false }).promise;
      for (let i = 1; i <= pdf.numPages; i++) { const pg = await pdf.getPage(i), vp = pg.getViewport({ scale: 1 }); pages.push({ kind: 'pdf', page: pg, W: vp.width, H: vp.height, file: f.name, n: i }); }
    } else if (/^image\/(png|jpe?g)/.test(f.blob.type) || /\.(png|jpe?g)$/i.test(f.name)) {
      const bmp = await createImageBitmap(f.blob); pages.push({ kind: 'img', bmp, W: 612, H: (612 * bmp.height) / bmp.width, file: f.name, n: 1 });
    }
  }
  const ALL = new Set(CATS.map((c) => c.id).filter((c) => c !== 'names'));
  let ocrUsed = 0, ocrFailed = false;
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]; status(`Reading page ${i + 1} of ${pages.length}…`, i / pages.length / 2);
    p.sets = []; let chars = 0, hits = 0;
    if (p.kind === 'pdf') { const t = await pdfSegs(p); chars = t.text.replace(/\s/g, '').length; hits = find(t.text, ALL, []).length; p.sets.push(t); }
    if (p.kind === 'img' || chars < 40 || !hits) {
      if (!ocrFailed) {
        try { status(`Reading page ${i + 1} of ${pages.length} with OCR…`, i / pages.length / 2); const t = await ocrSegs(p, (s) => status(s)); p.sets = t.sets; ocrUsed++; }
        catch (err) { console.error(err); ocrFailed = true; }
      }
    }
  }
  const auto = findNames(pages.flatMap((p) => p.sets.map((s) => s.text)));
  const allNames = [...new Set([...names.filter(Boolean), ...auto])];
  const nrx = nameRx(allNames), on = new Set(CATS.map((c) => c.id)), counts = {};
  for (const p of pages) {
    const found = [];
    p.text = p.sets[0] ? p.sets[0].text : '';
    p.redacted = p.text;
    p.sets.forEach((st, k) => {
      const hits = find(st.text, on, nrx);
      found.push(...boxesFrom(st, p, hits));
      if (k === 0) p.redacted = redactText(st.text, hits);
    });
    p.boxes = dedupe(found);
    for (const b of p.boxes) counts[b.cat] = (counts[b.cat] || 0) + 1;
    if (!p.sets.length) { p.boxes = [{ x: 0, y: 0, w: 1, h: 1, cat: 'unreadable' }]; counts.unreadable = (counts.unreadable || 0) + 1; } // can't read it: black out the whole page
  }
  // flatten into one PDF with the boxes burned in
  const { jsPDF } = await import('jspdf');
  let pdf = null;
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]; status(`Building the redacted PDF: page ${i + 1} of ${pages.length}…`, 0.5 + i / pages.length / 2);
    const c = await renderPage(p, p.kind === 'pdf' ? 2 : Math.min(2.6, p.bmp.width / p.W)), x = c.getContext('2d'); x.fillStyle = '#000';
    for (const b of p.boxes) x.fillRect(Math.floor(b.x * c.width), Math.floor(b.y * c.height), Math.ceil(b.w * c.width) + 1, Math.ceil(b.h * c.height) + 1);
    const o = p.W > p.H ? 'l' : 'p';
    if (!pdf) pdf = new jsPDF({ orientation: o, unit: 'pt', format: [p.W, p.H], compress: true }); else pdf.addPage([p.W, p.H], o);
    pdf.addImage(c.toDataURL('image/jpeg', 0.86), 'JPEG', 0, 0, p.W, p.H, undefined, 'FAST'); c.width = c.height = 0;
  }
  pdf?.setProperties({ title: 'Redacted income documents', creator: 'TPO Layer income calculator' });
  return {
    pdf: pdf ? pdf.output('blob') : null,
    pages: pages.map((p) => ({ file: p.file, n: p.n, text: p.text, redacted: p.redacted, boxes: p.boxes.length })),
    counts, names: allNames, ocrUsed, ocrFailed,
  };
}
