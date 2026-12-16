/* eslint-disable react-hooks/rules-of-hooks, @typescript-eslint/no-unused-vars -- ported code: `use` here is a local helper, not a React hook */
/* Ported from Zach's Income Calculator artifact (engine.js), unchanged except for the module wrapper.
   Income calculation rules (FNMA, FHLMC, FHA, VA, USDA) and the MGIC Income Worksheet filler. Pure: no network, no DOM. */
/* Income calculation engine + MGIC Income Worksheet filler.
   Runs in the browser (window.IncomeEngine) and in Node (module.exports). */
const IncomeEngine = (function () {
  'use strict';

  var LOANS = {
    FNMA: { name: 'Fannie Mae', short: 'FNMA', guide: 'Fannie Mae Selling Guide' },
    FHLMC: { name: 'Freddie Mac', short: 'FHLMC', guide: 'Freddie Mac Seller/Servicer Guide' },
    FHA: { name: 'FHA', short: 'FHA', guide: 'HUD Handbook 4000.1' },
    VA: { name: 'VA', short: 'VA', guide: 'VA Pamphlet 26-7, Ch. 4' },
    USDA: { name: 'USDA', short: 'USDA', guide: 'HB-1-3555, Ch. 9' }
  };

  var CITE = {
    base: { FNMA: 'FNMA B3-3.3-01', FHLMC: 'FHLMC 5303.1', FHA: 'HUD 4000.1 II.A.4.c', VA: 'VA M26-7 Ch.4', USDA: 'HB-1-3555 Ch.9' },
    variable: { FNMA: 'FNMA B3-3.3-02', FHLMC: 'FHLMC 5303.2', FHA: 'HUD 4000.1 II.A.4.c', VA: 'VA M26-7 Ch.4', USDA: 'HB-1-3555 Ch.9' },
    nti: { FNMA: 'FNMA B3-3.1-01', FHLMC: 'FHLMC 5305.2', FHA: 'HUD 4000.1 II.A.4.c', VA: 'VA M26-7 Ch.4', USDA: 'HB-1-3555 Ch.9' },
    ss: { FNMA: 'FNMA B3-3.4-15', FHLMC: 'FHLMC 5305.2', FHA: 'HUD 4000.1 II.A.4.c', VA: 'VA M26-7 Ch.4', USDA: 'HB-1-3555 Ch.9' }
  };

  // Plain-language summary of the rules applied, per loan type (shown on screen and on the PDF).
  var RULES = {
    FNMA: [
      ['Variable income history', '24 months recommended; 12 months minimum with positive offsetting factors.'],
      ['Stable or increasing', 'Average YTD and prior-year earnings (at least 12 months).'],
      ['Declining', 'Eligible only once stabilized: YTD earnings / months elapsed since it stabilized.'],
      ['Variable base (hourly)', '12-month minimum history; averaged the same way.'],
      ['Non-taxable gross-up', '25% (or the actual tax rate if higher). Social Security: 15% may be treated as non-taxable without documentation.']
    ],
    FHLMC: [
      ['Variable income history', '12 months minimum; 24 months typical for fluctuating earnings.'],
      ['Stable or increasing', 'Average YTD and prior-year earnings (at least 12 months).'],
      ['Declining', 'Must be stabilized; current (lower) level used.'],
      ['Variable base (hourly)', 'Averaged the same way as other fluctuating earnings.'],
      ['Non-taxable gross-up', '25% (or the actual tax rate). Social Security: 15% may be grossed up without documentation.']
    ],
    FHA: [
      ['Variable income history', '2 years; 1 to 2 years acceptable if consistently earned and likely to continue (documented).'],
      ['Overtime, bonus, tip, commission', 'Lesser of the 2-year average (or period received) and the most recent year average.'],
      ['Variable hourly base', 'Average of the previous two years.'],
      ['Commission > 25% of earnings', 'Two years of signed tax returns; use net of unreimbursed expenses.'],
      ['Non-taxable gross-up', '15% (or the applicable tax rate if higher).']
    ],
    VA: [
      ['Variable income history', 'Overtime, bonus, part-time and second-job income generally must have continued and be verified for 2 years.'],
      ['12 to 24 months', 'Generally not counted as income; may offset debts of 6 to 24 months duration.'],
      ['Calculation', 'Two-year average; declining income uses the current (lower) level with explanation.'],
      ['Commission', 'Averaged over 2 years with signed tax returns.'],
      ['Non-taxable gross-up', '25%. Gross-up applies to the DTI ratio only, not residual income.']
    ],
    USDA: [
      ['Variable income history', 'One year in the same or similar line of work (HB-1-3555 rev. 08-05-25).'],
      ['Calculation', 'Average of the documented history; continuance presumed unless evidence it will cease.'],
      ['20% variance', 'A change of 20% or more from the prior 12 months must be analyzed and documented.'],
      ['Declining 20%+', 'Confirm the decrease has stabilized; repayment income must not be overstated (current level used).'],
      ['Non-taxable gross-up', '25%. No other adjustments are authorized.']
    ]
  };

  var FREQS = [
    ['Hourly (H)', 'H'], ['Weekly (52)', 52], ['Bi-Weekly (26)', 26], ['Semi-Monthly (24)', 24],
    ['Monthly (12)', 12], ['Quarterly (4)', 4], ['Semi-Annually (2)', 2], ['Annually (1)', 1]
  ];

  function num(v) { var n = parseFloat(String(v == null ? '' : v).replace(/[$,\s]/g, '')); return isFinite(n) ? n : 0; }
  function r2(n) { return Math.round((n + (n >= 0 ? 1e-9 : -1e-9)) * 100) / 100; }
  function parseDate(s) {
    if (!s) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    return { y: +m[1], m: +m[2], d: +m[3] };
  }
  function dim(y, m) { return new Date(y, m, 0).getDate(); }
  // Same month count the MGIC worksheet uses for a Date From / Date Paid Through pair.
  function monthsBetween(from, thru) {
    var a = parseDate(from), b = parseDate(thru);
    if (!a || !b) return 0;
    var k = ((b.y - a.y) * 12) - 12 + (12 - a.m) + b.m - 1 + (dim(a.y, a.m) - a.d + 1) / dim(a.y, a.m) + b.d / dim(b.y, b.m);
    return k > 0 ? r2(k) : 0;
  }
  function serial(s) { // Excel date serial
    var a = parseDate(s); if (!a) return null;
    return Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(1899, 11, 30)) / 86400000);
  }
  function ytdYear(job) { var b = parseDate(job.ytdThrough) || parseDate(job.ytdFrom); return b ? b.y : new Date().getFullYear(); }

  // Start of a prior year's earnings: Jan 1, or the hire date if hired during that year.
  function pyStart(job, yr) {
    var h = parseDate(job.hireDate);
    if (h && h.y === yr) return job.hireDate;
    if (h && h.y > yr) return null; // not employed that year
    return yr + '-01-01';
  }
  function periodsFor(sec, job) {
    var ym = monthsBetween(job.ytdFrom, job.ytdThrough), y = ytdYear(job);
    var s1 = pyStart(job, y - 1), s2 = pyStart(job, y - 2);
    return [
      { key: 'YTD', label: 'YTD ' + y, amt: num(sec.ytd), months: ym },
      { key: 'PY1', label: String(y - 1), amt: num(sec.py1), months: s1 ? monthsBetween(s1, (y - 1) + '-12-31') : 0, from: s1 },
      { key: 'PY2', label: String(y - 2), amt: num(sec.py2), months: s2 ? monthsBetween(s2, (y - 2) + '-12-31') : 0, from: s2 }
    ];
  }
  function avg(ps) {
    var a = 0, m = 0;
    ps.forEach(function (p) { a += p.amt; m += p.months; });
    return m > 0 ? r2(a / m) : 0;
  }
  function pick(ps, keys) { return ps.filter(function (p) { return keys.indexOf(p.key) >= 0; }); }
  function fmt(n) { return '$' + (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function pct(n) { return (n > 0 ? '+' : '') + (n * 100).toFixed(1) + '%'; }

  // Core rule engine for one variable-income line.
  function calcVariable(kind, sec, job, loan, settings) {
    var ps = periodsFor(sec, job), Y = ps[0], P1 = ps[1], P2 = ps[2];
    var flags = [], res = { kind: kind, periods: ps, monthly: 0, used: [], method: '', flags: flags };
    var cite = CITE.variable[loan];
    if (kind === 'base') cite = CITE.base[loan];
    res.cite = cite;
    var any = Y.amt || P1.amt || P2.amt;
    if (!any) { res.empty = true; return res; }
    if (Y.amt > 0 && !(Y.months > 0)) flags.push({ lv: 'stop', t: 'Enter the YTD Date From and Date Paid Through so YTD months can be counted.' });

    var hist = (Y.amt > 0 || P1.amt > 0 ? Y.months : 0) + (P1.amt > 0 ? P1.months : 0) + (P1.amt > 0 && P2.amt > 0 ? P2.months : 0);
    res.history = r2(hist);
    [P1, P2].forEach(function (p) { if (p.amt > 0 && p.months > 0 && p.months < 11.99) p.label += ' (' + p.months.toFixed(1) + ' mo)'; });
    if (hist < 12 && !P1.amt) flags.push({ lv: 'info', t: 'No ' + P1.label + ' amount is entered, so only YTD counts toward history. Add ' + P1.label + ' from a year-end paystub, VOE or W-2 if it was received.' });
    var thr = (settings && num(settings.declinePct)) / 100 || 0;
    var chg = null, basis = '';
    if (Y.amt > 0 && P1.amt > 0 && Y.months > 0 && P1.months > 0) { chg = (Y.amt / Y.months) / (P1.amt / P1.months) - 1; basis = 'YTD vs ' + P1.label; }
    else if (P1.amt > 0 && P2.amt > 0 && P1.months > 0 && P2.months > 0) { chg = (P1.amt / P1.months) / (P2.amt / P2.months) - 1; basis = P1.label + ' vs ' + P2.label; }
    var prior = (P1.amt > 0 && P2.amt > 0 && P1.months > 0 && P2.months > 0) ? (P1.amt / P1.months) / (P2.amt / P2.months) - 1 : null;
    res.change = chg; res.changeBasis = basis; res.priorChange = prior;
    var declining = chg !== null && chg < -thr;
    if (!declining && prior !== null && prior < -thr && Y.amt === 0) declining = true;
    res.declining = declining;

    var isBonusLike = kind === 'bonus';
    if (Y.amt === 0 && P1.amt > 0 && !isBonusLike) flags.push({ lv: 'warn', t: 'No YTD receipt. Confirm with the employer that this income is continuing.' });
    if (Y.amt === 0 && P1.amt > 0 && isBonusLike) flags.push({ lv: 'info', t: 'No bonus paid YTD; prior-year bonus averaged over 12 months. Confirm the bonus schedule and that it is likely to continue.' });

    var recentKeys = Y.amt > 0 ? (P1.amt > 0 ? ['YTD', 'PY1'] : ['YTD']) : (P2.amt > 0 ? ['PY1', 'PY2'] : ['PY1']);
    var allKeys = ps.filter(function (p) { return p.amt > 0 || (p.key === 'YTD' && P1.amt > 0 && !isBonusLike && Y.months > 0); }).map(function (p) { return p.key; });
    if (isBonusLike && Y.amt === 0) allKeys = allKeys.filter(function (k) { return k !== 'YTD'; });
    var currentKeys = Y.amt > 0 ? ['YTD'] : ['PY1'];

    function use(keys, method) { res.used = keys; res.monthly = avg(pick(ps, keys)); res.method = method; }
    function zero(method) { res.used = []; res.monthly = 0; res.method = method; }

    if (loan === 'FNMA' || loan === 'FHLMC') {
      if (hist < 12) { zero('Not eligible: less than 12 months history'); flags.push({ lv: 'stop', t: 'Less than 12 months of receipt. Not eligible as qualifying income (' + cite + ').' }); return res; }
      if (declining) {
        if (sec.stabilized) {
          use(currentKeys, 'Declining; current level since stabilization');
          flags.push({ lv: 'warn', t: 'Declining (' + pct(chg !== null ? chg : prior) + ', ' + (basis || 'prior years') + '). Using current earnings only. Document why it declined and that it has stabilized; if it stabilized after Jan 1, divide by months since stabilization instead.' });
        } else {
          zero('Declining; not used until stabilization is documented');
          flags.push({ lv: 'stop', t: 'Declining (' + pct(chg !== null ? chg : prior) + ', ' + (basis || 'prior years') + '). Ineligible unless it has stabilized. Tick "Decline has stabilized" once documented.' });
        }
      } else {
        use(recentKeys, 'Average of ' + pick(ps, recentKeys).map(function (p) { return p.label; }).join(' + '));
      }
      if (hist >= 12 && hist < 24) flags.push({ lv: 'warn', t: 'History is ' + hist.toFixed(1) + ' months (12 to 24). Document positive offsetting factors.' });
      if (loan === 'FHLMC' && chg !== null && chg > 0.3) flags.push({ lv: 'warn', t: 'Increase over 30% (' + pct(chg) + '). Additional analysis of stability is expected.' });
    } else if (loan === 'FHA') {
      if (hist < 12) { zero('Not eligible: less than 12 months history'); flags.push({ lv: 'stop', t: 'Less than 12 months of receipt. Not eligible (' + cite + ').' }); return res; }
      if (kind === 'base') {
        use(allKeys, 'Average of previous two years (' + pick(ps, allKeys).map(function (p) { return p.label; }).join(' + ') + ')');
      } else {
        var A = avg(pick(ps, allKeys)), shortKeys = Y.amt > 0 ? recentKeys : ['PY1'], B = avg(pick(ps, shortKeys));
        res.alt = { twoYear: A, recent: B };
        if (B < A) use(shortKeys, 'Lesser of: most recent year ' + fmt(B) + ' vs. 2-year ' + fmt(A));
        else use(allKeys, 'Lesser of: 2-year ' + fmt(A) + ' vs. most recent year ' + fmt(B));
      }
      if (hist < 24) {
        if (!sec.justified) flags.push({ lv: 'warn', t: 'Less than 2 years (' + hist.toFixed(1) + ' months). Document that it was consistently earned for at least 1 year and is likely to continue, then tick "Exception documented".' });
      }
      if (declining) flags.push({ lv: 'warn', t: 'Declining (' + pct(chg !== null ? chg : prior) + '). Lesser average applied; obtain an explanation for the decline.' });
      if (kind === 'comm') flags.push({ lv: 'info', t: 'If commission is over 25% of total earnings: two years of signed tax returns, and deduct unreimbursed business expenses.' });
    } else if (loan === 'VA') {
      if (hist < 24 && !sec.justified) {
        zero('Not counted: less than 2 years verified');
        flags.push({ lv: 'stop', t: 'Less than 2 years (' + hist.toFixed(1) + ' months). Generally not stable income for VA. ' + (hist >= 12 ? 'With 12+ months it may be used to offset debts of 6 to 24 months duration. ' : '') + 'Tick "Exception documented" only with underwriter justification.' });
        return res;
      }
      if (declining) {
        use(currentKeys, 'Declining; current level used');
        flags.push({ lv: 'warn', t: 'Declining (' + pct(chg !== null ? chg : prior) + '). Income must be consistent; current level used. Explain the decline on the VA Loan Analysis.' });
      } else {
        use(allKeys, 'Two-year average (' + pick(ps, allKeys).map(function (p) { return p.label; }).join(' + ') + ')');
      }
      if (hist < 24) flags.push({ lv: 'warn', t: 'Used with less than 2 years under a documented exception.' });
      if (kind === 'comm') flags.push({ lv: 'info', t: 'Commission: signed tax returns for 2 years; deduct unreimbursed business expenses.' });
    } else if (loan === 'USDA') {
      if (hist < 12) { zero('Not eligible: less than 1 year history'); flags.push({ lv: 'stop', t: 'Less than 1 year in the same or similar line of work. Not eligible for repayment income (' + cite + ').' }); return res; }
      if (chg !== null && Math.abs(chg) >= 0.2) flags.push({ lv: 'warn', t: 'Variance of ' + pct(chg) + ' (' + basis + ') is 20% or more. Analyze and document the reason.' });
      if (chg !== null && chg <= -0.2) {
        use(currentKeys, 'Declining 20%+; current level used');
        flags.push({ lv: 'warn', t: 'Confirm the decrease has stabilized. Repayment income must not be overstated.' });
      } else {
        use(allKeys, 'Average of documented history (' + pick(ps, allKeys).map(function (p) { return p.label; }).join(' + ') + ')');
      }
    }
    return res;
  }

  function calcBase(job, loan, settings) {
    var b = job.base || {}, flags = [], cite = CITE.base[loan];
    var type = b.type || 'salary';
    if (type === 'variable') {
      var r = calcVariable('base', b, job, loan, settings);
      r.label = 'Base pay (variable hours)'; r.baseType = type;
      if (loan === 'FNMA' && r.history < 12 && !r.empty) r.method = 'Not eligible: variable base needs 12 months';
      return r;
    }
    var rate = num(b.rate), hours = num(b.hours), f = type === 'hourly' ? 'Hourly (H)' : (b.freq || '');
    var fv = null; FREQS.forEach(function (x) { if (x[0] === f) fv = x[1]; });
    var annual = fv === 'H' ? rate * hours * 52 : rate * (fv || 0);
    var monthly = r2(annual / 12);
    var res = { kind: 'base', baseType: type, label: 'Base pay', monthly: monthly, periods: periodsFor(b, job), used: ['RATE'], cite: cite, flags: flags };
    res.empty = !rate && !num(b.ytd) && !num(b.py1);
    res.method = fv === 'H' ? fmt(rate) + '/hr x ' + hours + ' hrs x 52 / 12' : fmt(rate) + ' x ' + (fv || 0) + ' / 12';
    if (!res.empty && !rate) flags.push({ lv: 'stop', t: 'Enter the current rate of pay.' });
    if (!res.empty && rate && fv === null) flags.push({ lv: 'stop', t: 'Choose the pay frequency.' });
    if (fv === 'H' && !hours) flags.push({ lv: 'stop', t: 'Enter guaranteed weekly hours, or choose "Hourly, hours vary".' });
    var Y = res.periods[0];
    if (rate && Y.amt > 0 && Y.months > 0) {
      var ytdM = Y.amt / Y.months, d = ytdM / monthly - 1;
      res.change = d; res.changeBasis = 'YTD vs. rate of pay';
      if (d < -0.05) flags.push({ lv: 'warn', t: 'YTD earnings average ' + fmt(r2(ytdM)) + '/mo, ' + pct(d) + ' below the rate of pay. Check for unpaid leave, a recent raise, or reduced hours.' });
      if (Y.months < 1) flags.push({ lv: 'info', t: 'YTD covers under 30 days. Confirm the income is consistent with the prior year.' });
    }
    return res;
  }

  function grossRate(loan, taxRate) {
    var t = num(taxRate) / 100;
    if (loan === 'FHA') return Math.max(0.15, t);
    if (loan === 'FNMA' || loan === 'FHLMC') return Math.max(0.25, t);
    return 0.25;
  }

  // Mirrors the MGIC Non-Taxable section math (annual figures, rounded the same way).
  function calcNTI(n, loan) {
    var monthly = num(n.monthly), p = Math.min(100, Math.max(0, n.nontaxPct === '' || n.nontaxPct == null ? 100 : num(n.nontaxPct))) / 100;
    var annual = r2(monthly * 12), taxable = r2(annual * (1 - p)), elig = r2(annual - taxable);
    var g = grossRate(loan, n.taxRate);
    var q = r2(r2(taxable / 12) + r2(elig * (1 + g) / 12));
    var flags = [];
    if (loan === 'VA') flags.push({ lv: 'info', t: 'VA: show the actual (not grossed-up) amount for residual income; grossed-up ratio goes in Remarks.' });
    if (loan === 'USDA') flags.push({ lv: 'info', t: 'USDA: 25% gross-up only; no other adjustments are authorized.' });
    if (num(n.taxRate) / 100 > g - 1e-9 && num(n.taxRate) > 0 && loan !== 'VA' && loan !== 'USDA') flags.push({ lv: 'info', t: 'Actual tax rate used for gross-up; keep the support in the file.' });
    return { label: (n.source || 'Non-taxable income'), monthly: q, gross: monthly, annual: annual, taxable: taxable, eligible: elig, rate: g, cite: CITE.nti[loan], flags: flags,
      method: fmt(monthly) + ' with ' + Math.round(p * 100) + '% non-taxable, grossed up ' + Math.round(g * 1000) / 10 + '%' };
  }

  function calcSS(s, loan) {
    var monthly = num(s.monthly), flags = [];
    if (s.method === 'documented') {
      var r = calcNTI({ source: 'Social Security', monthly: monthly, nontaxPct: s.nontaxPct, taxRate: s.taxRate }, loan);
      r.label = 'Social Security'; r.cite = CITE.ss[loan] + ' / ' + CITE.nti[loan]; r.ssMethod = 'documented';
      return r;
    }
    var annual = r2(monthly * 12), part = r2(annual * 0.15);
    var conv = loan === 'FNMA' || loan === 'FHLMC';
    var total = conv ? r2(annual + r2(part * 0.25)) : annual;
    if (!conv) flags.push({ lv: 'warn', t: 'The 15% no-documentation shortcut is a Fannie Mae / Freddie Mac allowance. For ' + LOANS[loan].name + ', document the non-taxable portion to gross up. Shown without gross-up.' });
    return { label: 'Social Security', ssMethod: 'shortcut', monthly: r2(total / 12), gross: monthly, annual: annual, cite: CITE.ss[loan], flags: flags,
      method: conv ? fmt(monthly) + ' + 25% of the 15% non-taxable portion' : fmt(monthly) + ' (no gross-up)' };
  }

  function compute(state, loanOverride) {
    var loan = loanOverride || state.loanType || 'FNMA', settings = state.settings || {};
    var out = { loan: loan, jobs: [], nti: [], ss: [], total: 0, byBorrower: {}, flags: 0, stops: 0 };
    function add(name, amt) { name = (name || 'Borrower').trim() || 'Borrower'; out.byBorrower[name] = r2((out.byBorrower[name] || 0) + amt); out.total = r2(out.total + amt); }
    function count(fl) { fl.forEach(function (f) { if (f.lv === 'stop') out.stops++; else if (f.lv === 'warn') out.flags++; }); }
    (state.jobs || []).forEach(function (job) {
      var lines = [], base = calcBase(job, loan, settings);
      lines.push(base);
      [['ot', 'Overtime'], ['bonus', 'Bonus'], ['comm', 'Commission'], ['other', 'Other']].forEach(function (k) {
        var sec = job[k[0]] || {};
        var r = calcVariable(k[0], sec, job, loan, settings);
        r.label = k[0] === 'other' ? (sec.label ? 'Other: ' + sec.label : 'Other income') : k[1];
        lines.push(r);
      });
      var jt = 0;
      lines.forEach(function (l) { if (!l.empty) { jt = r2(jt + l.monthly); count(l.flags); } });
      out.jobs.push({ job: job, lines: lines, total: jt });
      add(job.borrower, jt);
    });
    (state.nti || []).forEach(function (n) { if (!num(n.monthly)) return; var r = calcNTI(n, loan); out.nti.push({ src: n, res: r }); count(r.flags); add(n.borrower, r.monthly); });
    (state.ss || []).forEach(function (s) { if (!num(s.monthly)) return; var r = calcSS(s, loan); out.ss.push({ src: s, res: r }); count(r.flags); add(s.borrower, r.monthly); });
    return out;
  }

  /* ---------------- MGIC Income Worksheet filler ---------------- */
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function colNum(c) { var n = 0; for (var i = 0; i < c.length; i++) n = n * 26 + c.charCodeAt(i) - 64; return n; }

  function Sheet(xml) { this.x = xml; }
  Sheet.prototype.set = function (ref, val, kind) {
    var m = /^([A-Z]+)(\d+)$/.exec(ref), row = m[2];
    var re = new RegExp('<c r="' + ref + '"((?: [^>]*?)?)(?:/>|>([\\s\\S]*?)</c>)');
    var cell = re.exec(this.x), attrs = '';
    if (cell) attrs = cell[1].replace(/ t="[^"]*"/, '');
    var body;
    if (val === null || val === undefined || val === '') body = null;
    else if (kind === 'b') { attrs += ' t="b"'; body = '<v>' + (val ? 1 : 0) + '</v>'; }
    else if (typeof val === 'number') body = '<v>' + val + '</v>';
    else { attrs += ' t="inlineStr"'; body = '<is><t xml:space="preserve">' + esc(val) + '</t></is>'; }
    var nc = '<c r="' + ref + '"' + attrs + (body ? '>' + body + '</c>' : '/>');
    if (cell) { this.x = this.x.slice(0, cell.index) + nc + this.x.slice(cell.index + cell[0].length); return; }
    // insert into existing row in column order
    var rre = new RegExp('<row r="' + row + '"[^>]*?(?:/>|>([\\s\\S]*?)</row>)'), rm = rre.exec(this.x);
    if (!rm) throw new Error('Row ' + row + ' not found');
    var full = rm[0];
    if (/\/>$/.test(full) && full.indexOf('</row>') < 0) { var opened = full.replace(/\/>$/, '>') + nc + '</row>'; this.x = this.x.replace(full, opened); return; }
    var cells = full.match(/<c r="[A-Z]+\d+"[\s\S]*?(?:\/>|<\/c>)/g) || [], target = colNum(m[1]), ins = null;
    for (var i = 0; i < cells.length; i++) { var cr = /<c r="([A-Z]+)/.exec(cells[i])[1]; if (colNum(cr) > target) { ins = cells[i]; break; } }
    var nf = ins ? full.replace(ins, nc + ins) : full.replace('</row>', nc + '</row>');
    this.x = this.x.replace(full, nf);
  };
  Sheet.prototype.showRows = function (a, b) {
    for (var r = a; r <= b; r++) {
      this.x = this.x.replace(new RegExp('(<row r="' + r + '"[^>]*?) hidden="1"'), '$1');
    }
  };

  function Drawing(xml) { this.x = xml; }
  Drawing.prototype.shape = function (key, text, fill) {
    var i = this.x.indexOf(key);
    if (i < 0) return false;
    var s = this.x.lastIndexOf('<xdr:twoCellAnchor', i), e = this.x.indexOf('</xdr:twoCellAnchor>', i) + 20;
    var a = this.x.slice(s, e);
    a = a.replace(/(<xdr:spPr>[\s\S]*?<a:solidFill><a:srgbClr val=")[0-9A-Fa-f]{6}("\/>)/, '$1' + fill + '$2');
    if (/<a:t>[^<]*<\/a:t>/.test(a)) a = a.replace(/<a:t>[^<]*<\/a:t>/, '<a:t>' + text + '</a:t>');
    else if (text.trim()) a = a.replace('<a:endParaRPr', '<a:r><a:rPr lang="en-US" sz="1600"><a:solidFill><a:sysClr val="windowText" lastClr="000000"/></a:solidFill></a:rPr><a:t>' + text + '</a:t></a:r><a:endParaRPr');
    this.x = this.x.slice(0, s) + a + this.x.slice(e);
    return true;
  };
  var CHECK = '√';
  function check(dr, descr) { return dr.shape('descr="' + descr + '"', CHECK, 'FFFFFF'); }
  function openSection(dr, sh, section, shapeRow, rows) {
    dr.shape('descr="Show Hide | Income Calculator | ' + section + '"', 'X', 'D9D9D9');
    sh.showRows(shapeRow + 1, shapeRow + rows);
  }

  // MGIC block layout: 4 employment blocks, 53 rows apart.
  var SECT = { ot: ['Overtime', 21, 24], bonus: ['Bonus', 30, 33], comm: ['Commission', 39, 42], other: ['Other Income', 48, 53] };
  var ROWKEY = { YTD: 0, PY1: 1, PY2: 2 }, ROWNAME = { YTD: 'YTD', PY1: 'Year1', PY2: 'Year2' };

  function fillMGIC(zipIn, state, JSZipLib) {
    var calc = compute(state);
    return Promise.all([zipIn.file('xl/worksheets/sheet1.xml').async('string'), zipIn.file('xl/drawings/drawing1.xml').async('string'), zipIn.file('xl/workbook.xml').async('string')])
      .then(function (parts) {
        var sh = new Sheet(parts[0]), dr = new Drawing(parts[1]), wb = parts[2], warnings = [];
        sh.set('D5', state.fileName || '');
        sh.set('H5', state.preparedBy || '');
        if (state.date) sh.set('N5', serial(state.date));

        calc.jobs.slice(0, 4).forEach(function (jc, i) {
          var job = jc.job, o = 53 * i, n = i + 1, y = ytdYear(job);
          sh.set('D' + (9 + o), job.borrower || '');
          sh.set('I' + (9 + o), job.employer || '');
          function writePeriods(firstRow, sec) {
            sh.set('E' + firstRow, y); sh.set('E' + (firstRow + 1), y - 1); sh.set('E' + (firstRow + 2), y - 2);
            if (job.ytdFrom) sh.set('F' + firstRow, serial(job.ytdFrom));
            if (job.ytdThrough) sh.set('G' + firstRow, serial(job.ytdThrough));
            sh.set('F' + (firstRow + 1), serial(pyStart(job, y - 1) || ((y - 1) + '-12-31'))); sh.set('G' + (firstRow + 1), serial((y - 1) + '-12-31'));
            sh.set('F' + (firstRow + 2), serial(pyStart(job, y - 2) || ((y - 2) + '-12-31'))); sh.set('G' + (firstRow + 2), serial((y - 2) + '-12-31'));
            ['ytd', 'py1', 'py2'].forEach(function (k, j) { var v = num(sec[k]); sh.set('H' + (firstRow + j), v ? v : null); });
          }
          // Base pay
          var bl = jc.lines[0], b = job.base || {};
          if (!bl.empty) {
            openSection(dr, sh, 'Base Pay^' + n, 10 + o, 10);
            var fixed = bl.baseType !== 'variable';
            sh.set('G' + (13 + o), num(b.rate) || null);
            sh.set('H' + (13 + o), fixed ? (bl.baseType === 'hourly' ? 'Hourly (H)' : (b.freq || '')) : 'Varies');
            sh.set('I' + (13 + o), fixed && bl.baseType === 'hourly' ? num(b.hours) : 0);
            writePeriods(15 + o, b);
            if (fixed && bl.monthly > 0) { sh.set('C' + (13 + o), 'X'); check(dr, 'Ck Unck | Income Calculator | Base Pay^' + n + ' | Rate of Pay | A'); }
            if (!fixed) bl.used.forEach(function (k) { sh.set('C' + (15 + o + ROWKEY[k]), 'X'); check(dr, 'Ck Unck | Income Calculator | Base Pay^' + n + ' | ' + ROWNAME[k] + ' | A'); });
          }
          ['ot', 'bonus', 'comm', 'other'].forEach(function (k, j) {
            var l = jc.lines[j + 1], sec = job[k] || {}, S = SECT[k];
            if (l.empty) return;
            openSection(dr, sh, S[0] + '^' + n, S[1] + o, k === 'other' ? 10 : 8);
            if (k === 'other') sh.set('D' + (50 + o), sec.label || 'Other');
            writePeriods(S[2] + o, sec);
            l.used.forEach(function (key) { sh.set('C' + (S[2] + o + ROWKEY[key]), 'X'); check(dr, 'Ck Unck | Income Calculator | ' + S[0] + '^' + n + ' | ' + ROWNAME[key] + ' | C'); });
          });
          if (jc.total) sh.showRows(60 + o, 61 + o);
        });
        if (calc.jobs.length > 4) warnings.push('Only 4 employment blocks fit on the MGIC worksheet; jobs after the 4th were left off.');

        // Non-taxable: documented NTI entries and documented Social Security share the two NTI blocks.
        var ntiItems = calc.nti.map(function (x) { return { b: x.src.borrower, src: x.src.source || 'Non-taxable income', r: x.res }; })
          .concat(calc.ss.filter(function (x) { return x.res.ssMethod === 'documented'; }).map(function (x) { return { b: x.src.borrower, src: 'Social Security', r: x.res }; }));
        ntiItems.slice(0, 2).forEach(function (it, i) {
          var o = 17 * i, nn = '0' + (i + 1);
          sh.set('D' + (221 + o), it.b || ''); sh.set('I' + (221 + o), it.src);
          sh.set('H' + (225 + o), it.r.annual); sh.set('H' + (226 + o), it.r.taxable); sh.set('G' + (227 + o), Math.round(it.r.rate * 10000) / 10000);
          sh.set('Q' + (228 + o), true, 'b'); sh.set('C' + (228 + o), 'X');
          dr.shape('name="shpNTI_NTI_TAI_A' + nn + '"', CHECK, 'FFFFFF');
          dr.shape('name="shpNTI_NTI_Sect' + nn + '"', 'X', 'D9D9D9');
          sh.showRows(223 + o, 236 + o);
        });
        if (ntiItems.length > 2) warnings.push('Only 2 non-taxable blocks fit on the MGIC worksheet; extra items were left off.');
        var ssItems = calc.ss.filter(function (x) { return x.res.ssMethod !== 'documented'; });
        ssItems.slice(0, 2).forEach(function (x, i) {
          var o = 11 * i, nn = '0' + (i + 1);
          sh.set('D' + (255 + o), x.src.borrower || ''); sh.set('I' + (255 + o), 'Social Security');
          sh.set('H' + (259 + o), x.res.annual);
          var conv = calc.loan === 'FNMA' || calc.loan === 'FHLMC', q = conv ? 261 : 259;
          sh.set('Q' + (q + o), true, 'b'); sh.set('C' + (q + o), 'X');
          dr.shape('name="' + (conv ? 'shpNTI_SS_TAI' : 'shpNTI_SS_GAR') + nn + '"', CHECK, 'FFFFFF');
          dr.shape('name="shpNTI_SS_Sect' + nn + '"', 'X', 'D9D9D9');
          sh.showRows(257 + o, 264 + o);
        });
        if (ssItems.length > 2) warnings.push('Only 2 Social Security blocks fit on the MGIC worksheet.');

        // Notes: loan type + method summary + user notes (12 lines, C278:C289)
        var notes = ['Loan type: ' + LOANS[calc.loan].name + ' (' + LOANS[calc.loan].guide + '). Total qualifying income: ' + fmt(calc.total) + '/mo.'];
        calc.jobs.forEach(function (jc) { jc.lines.forEach(function (l) { if (!l.empty) notes.push((jc.job.borrower || 'Borrower') + ' - ' + l.label + ': ' + fmt(l.monthly) + ' (' + l.method + '; ' + l.cite + ')'); }); });
        String(state.notes || '').split(/\n/).forEach(function (t) { if (t.trim()) notes.push(t.trim()); });
        notes.slice(0, 12).forEach(function (t, i) { sh.set('C' + (278 + i), t); });

        if (/<calcPr[^>]*fullCalcOnLoad/.test(wb) === false) wb = wb.replace(/<calcPr([^>]*?)\/>/, '<calcPr$1 fullCalcOnLoad="1"/>');
        zipIn.file('xl/worksheets/sheet1.xml', sh.x);
        zipIn.file('xl/drawings/drawing1.xml', dr.x);
        zipIn.file('xl/workbook.xml', wb);
        return zipIn.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: 'application/vnd.ms-excel.sheet.macroEnabled.12' })
          .then(function (bytes) { return { bytes: bytes, warnings: warnings, calc: calc }; });
      });
  }

  var api = { LOANS: LOANS, RULES: RULES, CITE: CITE, FREQS: FREQS, compute: compute, fillMGIC: fillMGIC, monthsBetween: monthsBetween, fmt: fmt, pct: pct, num: num };
  return api;
})();
export default IncomeEngine;
