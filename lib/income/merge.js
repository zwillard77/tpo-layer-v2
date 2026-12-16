/* Ported from Zach's Income Calculator artifact (import.js): merges figures read from income documents into the calculator state.
   Only the merge step is ported; reading the documents is done by lib/income/reader.ts. */
const DocMerge = (function () {
  'use strict';
  /* ---------- merging ---------- */
  function n(v) { var x = parseFloat(v); return isFinite(x) ? x : null; }
  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\b(inc|llc|corp|co|corporation|company|the|ltd)\b/g, ' ').replace(/\s+/g, ' ').trim(); }
  function same(a, b) { a = norm(a); b = norm(b); if (!a || !b) return false; return a === b || a.indexOf(b) === 0 || b.indexOf(a) === 0; }
  function sameName(a, b) {
    a = norm(a).split(' '); b = norm(b).split(' ');
    if (!a[0] || !b[0]) return true;  // a redacted or unread name does not block a match
    // Same last name and same first initial: "Pat Smith" = "Patricia A Smith" = "P Smith".
    return a[a.length - 1] === b[b.length - 1] && a[0].charAt(0) === b[0].charAt(0);
  }
  var FREQ = { weekly: 'Weekly (52)', biweekly: 'Bi-Weekly (26)', semimonthly: 'Semi-Monthly (24)', monthly: 'Monthly (12)', annual: 'Annually (1)' };
  var PER = { weekly: 1, biweekly: 2, semimonthly: 52 / 24, monthly: 52 / 12 };
  function title(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

  // Normalise the many shapes a VOE's year breakdown can come back in.
  function pickNum(o, keys) { for (var i = 0; i < keys.length; i++) { var v = o[keys[i]]; if (v != null && v !== '') { var x = n(String(v).replace(/[$,\s]/g, '')); if (x != null) return x; } } return null; }
  function voeRows(x) {
    var raw = x.voe_years || x.years || x.voe || x.earnings_by_year || [];
    if (!Array.isArray(raw) && raw && typeof raw === 'object') raw = Object.keys(raw).map(function (k) { var o = raw[k] || {}; if (o.year == null) o.year = k; return o; });
    var cur = x.ytd_through ? +x.ytd_through.slice(0, 4) : null;
    return (Array.isArray(raw) ? raw : []).map(function (vy) {
      if (!vy || typeof vy !== 'object') return null;
      var label = String(vy.year != null ? vy.year : (vy.period || vy.label || '')), m = /(19|20)\d{2}/.exec(label);
      var isYtd = vy.ytd === true || /ytd|year to date|current/i.test(label) || /ytd|year to date|current/i.test(String(vy.period || vy.label || ''));
      var year = m ? +m[0] : (isYtd ? cur : null);
      return { year: year, isYtd: isYtd,
        base: pickNum(vy, ['base', 'base_pay', 'regular', 'salary', 'base_salary']),
        overtime: pickNum(vy, ['overtime', 'ot', 'overtime_pay', 'over_time']),
        bonus: pickNum(vy, ['bonus', 'bonuses']),
        commission: pickNum(vy, ['commission', 'commissions']),
        other: pickNum(vy, ['other', 'other_income']) };
    }).filter(function (r) { return r && (r.year || r.isYtd); });
  }

  // docs: [{name, data}] ; returns {log:[...], warnings:[...]}
  function merge(S, docs, blankJob) {
    var log = [], warn = [], aliasNote = [];
    function findJob(b, e, x) {
      for (var i = 0; i < S.jobs.length; i++) { var j = S.jobs[i]; if (sameName(j.borrower, b) && (!j.employer || !e || same(j.employer, e))) return j; }
      // Employer names differ (parent vs. subsidiary, payroll name vs. legal name): match on the same pay rate or hire date.
      var rate = x && n(x.rate), hire = x && x.hire_date;
      for (var k = 0; k < S.jobs.length; k++) {
        var jj = S.jobs[k], rates = (jj._rates || []).concat([n(jj.base.rate)]).filter(Boolean);
        var rateHit = rate && rates.some(function (r) { return Math.abs(rate - r) < 0.011; }), jr = rateHit ? rate : null;
        if (!sameName(jj.borrower, b)) continue;
        if ((rate && jr && Math.abs(rate - jr) < 0.011) || (hire && jj.hireDate && hire === jj.hireDate)) {
          aliasNote.push((e || 'Employer') + ' matched to ' + (jj.employer || 'Employment ' + (k + 1)) + (rate && jr && Math.abs(rate - jr) < 0.011 ? ' (same pay rate ' + rate + ')' : ' (same hire date)') + '. If this is a different job, split it back out by typing the figures into a new employment.');
          return jj;
        }
      }
      if (S.jobs.length === 1 && !S.jobs[0].borrower && !S.jobs[0].employer) return S.jobs[0];
      if (S.jobs.length >= 4) return null;
      var nj = blankJob(); S.jobs.push(nj); return nj;
    }
    function setIf(o, k, v) { if (v !== null && v !== undefined && v !== '') o[k] = String(v); }
    function yearOf(job) { return parseInt((job.ytdThrough || '').slice(0, 4), 10) || new Date().getFullYear(); }

    // Paystubs first (latest last so it wins), then VOEs, then W-2s fill gaps.
    var order = { paystub: 0, voe: 1, w2: 2, ss_award: 3, benefit: 3, other: 4 };
    var list = docs.filter(function (d) { return d.data; }).slice().sort(function (a, b) {
      var oa = order[a.data.doc_type] == null ? 4 : order[a.data.doc_type], ob = order[b.data.doc_type] == null ? 4 : order[b.data.doc_type];
      if (oa !== ob) return oa - ob;
      return String(a.data.ytd_through || '').localeCompare(String(b.data.ytd_through || ''));
    });
    var w2used = {}, latest = {};
    function jk(x) { return norm(x.employer).split(' ').slice(0, 2).join(' '); }
    function ytdYear(x) {
      var y = n(x.ytd_year) || (x.ytd_through ? +x.ytd_through.slice(0, 4) : null);
      // A year-end stub dated in early January still carries the prior year's totals.
      if (x.year_end === true && x.ytd_through && x.ytd_through.slice(5, 7) === '01' && (!n(x.ytd_year) || n(x.ytd_year) === +x.ytd_through.slice(0, 4))) y = +x.ytd_through.slice(0, 4) - 1;
      return y;
    }
    list.forEach(function (d) { var x = d.data; if ((x.doc_type === 'paystub' || x.doc_type === 'voe') && x.ytd_through) { var y = ytdYear(x), k = jk(x); if (!latest[k] || y > latest[k]) latest[k] = y; } });
    // Process older stubs first, newest last, so the most recent paystub sets the current figures.
    list.sort(function (a, b) { var oa = order[a.data.doc_type] == null ? 4 : order[a.data.doc_type], ob = order[b.data.doc_type] == null ? 4 : order[b.data.doc_type]; return oa !== ob ? oa - ob : (ytdYear(a.data) || 0) - (ytdYear(b.data) || 0) || String(a.data.ytd_through || '').localeCompare(String(b.data.ytd_through || '')); });

    list.forEach(function (d) {
      var x = d.data, t = x.doc_type, who = title(x.borrower), emp = title(x.employer);
      if (t === 'paystub' || t === 'voe' || t === 'w2') {
        var job = findJob(who, emp, x);
        if (!job) { warn.push(d.name + ': only 4 employments fit; not applied.'); return; }
        if (n(x.rate)) { job._rates = job._rates || []; if (job._rates.indexOf(n(x.rate)) < 0) job._rates.push(n(x.rate)); }
        if (t === 'paystub' && x.ytd) job._stub = true;
        if (x.hire_date && /^\d{4}-\d{2}-\d{2}$/.test(x.hire_date) && (!job.hireDate || x.hire_date < job.hireDate)) job.hireDate = x.hire_date;
        if (who && !job.borrower) job.borrower = who;
        if (emp && !job.employer) job.employer = emp;
        var b = job.base;
        var pyear = x.ytd_through ? ytdYear(x) : null, top = latest[jk(x)];
        if (t === 'paystub' && pyear && top && pyear < top) {
          var key0 = pyear === top - 1 ? 'py1' : pyear === top - 2 ? 'py2' : null, yt0 = x.ytd || {};
          var isYE = x.year_end === true || x.ytd_through.slice(5, 7) === '12' || pyear < +x.ytd_through.slice(0, 4);
          if (key0 && isYE) {
            setIf(b, key0, n(yt0.base)); setIf(job.ot, key0, n(yt0.overtime)); setIf(job.bonus, key0, n(yt0.bonus)); setIf(job.comm, key0, n(yt0.commission));
            if (n(yt0.other)) { setIf(job.other, key0, n(yt0.other)); if (!job.other.label) job.other.label = 'Other earnings'; }
            w2used[job.employer + key0] = 'voe';
            log.push('Year-end paystub ' + pyear + ': ' + (job.borrower || '?') + ' at ' + (job.employer || '?') + ', ' + pyear + ' earnings split by pay type.');
          } else warn.push(d.name + ': ' + pyear + ' paystub is not a year-end (December) stub, so it was not used for ' + pyear + ' totals.');
          return;
        }
        if (t === 'paystub' || t === 'voe') {
          var voeOlder = t === 'voe' && job.ytdThrough && (job._stub || !x.ytd_through || x.ytd_through < job.ytdThrough);
          if (x.ytd_through && !voeOlder) {
            job.ytdThrough = x.ytd_through;
            var y = x.ytd_through.slice(0, 4);
            job.ytdFrom = (x.hire_date && x.hire_date.slice(0, 4) === y && x.hire_date > y + '-01-01') ? x.hire_date : y + '-01-01';
          }
          var freq = x.pay_frequency, ph = n(x.period_hours), pa = n(x.period_amount), rt = n(x.rate);
          if (!FREQ[freq] && ph) { // infer pay frequency from standard full-time hours
            freq = Math.abs(ph - 40) < 0.6 ? 'weekly' : Math.abs(ph - 80) < 0.6 ? 'biweekly' : Math.abs(ph - 86.67) < 0.6 ? 'semimonthly' : Math.abs(ph - 173.33) < 1 ? 'monthly' : freq;
          }
          var stdHours = { weekly: 40, biweekly: 80, semimonthly: 86.67, monthly: 173.33 }[freq];
          // Salary signs: the stub says salary, or standard full-time hours with a fractional hours figure or a
          // rate carried past 2 decimals (115.3846 = salary / hours). An hourly worker at 80.00 hours stays hourly.
          var fracHours = ph && Math.abs(ph - Math.round(ph)) > 0.01, longRate = rt && Math.abs(rt * 100 - Math.round(rt * 100)) > 0.001;
          var salaried = x.rate_type === 'salary' || (x.rate_type !== 'hourly' || fracHours || longRate) && (stdHours && ph && Math.abs(ph - stdHours) < 0.6 && pa) && (x.rate_type !== 'hourly' || fracHours || longRate);
          if (t === 'paystub' && salaried && pa && FREQ[freq]) {
            // Salaried: qualify on the fixed amount per pay period, not the hourly equivalent.
            b.type = 'salary'; b.rate = String(pa); b.freq = FREQ[freq];
            if (rt && ph && Math.abs(rt * ph - pa) > Math.max(1, pa * 0.01)) warn.push(d.name + ': rate x hours (' + (rt * ph).toFixed(2) + ') does not equal the period amount (' + pa.toFixed(2) + '). Check the pay rate.');
          } else if (t === 'paystub' && salaried && pa && !FREQ[freq]) {
            warn.push(d.name + ': salaried at ' + pa.toFixed(2) + ' per period, but the pay frequency could not be read. Enter the salary and frequency.');
          } else if (n(x.rate) && !(t === 'voe' && job._stub && b.rate)) {
            b.rate = String(n(x.rate));
            if (x.rate_type === 'hourly') {
              if (b.type === 'salary') b.type = 'hourly';
              b.freq = 'Hourly (H)';
              var per = PER[freq];
              if (t === 'paystub' && n(x.period_hours) && per) b.hours = String(Math.round(n(x.period_hours) / per * 100) / 100);
              else if (t === 'voe' && n(x.avg_hours) && !b.hours) {
                // VOE average hours include overtime; base uses regular hours only (capped at 40 a week).
                var wk = n(x.avg_hours) > 60 && per ? n(x.avg_hours) / per : n(x.avg_hours);
                b.hours = String(Math.min(40, Math.round(wk * 100) / 100));
                if (wk > 40) warn.push(d.name + ': VOE average hours (' + Math.round(wk * 10) / 10 + ' a week) include overtime. Base uses 40 regular hours; overtime is calculated from the overtime earnings.');
              }
            } else if (x.rate_type === 'salary') {
              b.type = 'salary';
              if (FREQ[freq]) b.freq = FREQ[freq];
              if (t === 'voe' && freq !== 'annual') warn.push(d.name + ': confirm the VOE rate is the pay per period for ' + (FREQ[freq] || 'the stated frequency') + '.');
            }
          }
        }
        if (t === 'paystub' && x.ytd) {
          var yt = x.ytd;
          setIf(b, 'ytd', n(yt.base)); setIf(job.ot, 'ytd', n(yt.overtime)); setIf(job.bonus, 'ytd', n(yt.bonus)); setIf(job.comm, 'ytd', n(yt.commission));
          if (n(yt.other)) { setIf(job.other, 'ytd', n(yt.other)); if (!job.other.label) job.other.label = 'Other earnings'; }
          log.push('Paystub: ' + (job.borrower || '?') + ' at ' + (job.employer || '?') + ', YTD through ' + (x.ytd_through || '?') + '.');
        }
        if (t === 'voe') {
          var Y = yearOf(job), rows = voeRows(x), used = [], skipped = [], newer = false;
          rows.forEach(function (vy) {
            var k = vy.isYtd || vy.year === Y ? 'ytd' : vy.year === Y - 1 ? 'py1' : vy.year === Y - 2 ? 'py2' : null;
            if (k === 'ytd' && vy.isYtd && vy.year && vy.year < Y) k = vy.year === Y - 1 ? 'py1' : vy.year === Y - 2 ? 'py2' : null; // VOE YTD from an earlier year
            if (!k) { skipped.push(vy.year || '?'); return; }
            if (k === 'ytd' && voeOlder) { newer = true; return; }
            setIf(b, k, vy.base); setIf(job.ot, k, vy.overtime); setIf(job.bonus, k, vy.bonus); setIf(job.comm, k, vy.commission);
            if (vy.other) { setIf(job.other, k, vy.other); if (!job.other.label) job.other.label = 'Other earnings'; }
            if (k !== 'ytd') w2used[job.employer + k] = 'voe';
            var parts = [['base', vy.base], ['overtime', vy.overtime], ['bonus', vy.bonus], ['commission', vy.commission], ['other', vy.other]]
              .filter(function (p) { return p[1]; }).map(function (p) { return p[0] + ' ' + Math.round(p[1]).toLocaleString('en-US'); });
            used.push((k === 'ytd' ? vy.year + ' YTD' : String(vy.year)) + ': ' + (parts.join(', ') || 'none'));
          });
          log.push('VOE: ' + (job.borrower || '?') + ' at ' + (job.employer || '?') + (used.length ? ' (' + used.join('; ') + ').' : ': no year columns could be read.'));
          if (!used.length) warn.push(d.name + ': the VOE earnings by year could not be read. Enter them by hand.');
          if (skipped.length) warn.push(d.name + ': VOE column(s) not used: ' + skipped.join(', ') + '. Only the current year and two prior years are used.');
          if (newer) log.push('VOE year-to-date column not used: the paystub YTD figures are kept (the VOE supplied the prior years).');
        }
        if (t === 'w2' && x.w2) {
          var Y2 = yearOf(job), yr = n(x.w2.year), key = yr === Y2 - 1 ? 'py1' : yr === Y2 - 2 ? 'py2' : null;
          var amt = n(x.w2.box5) || n(x.w2.box1);
          if (!key) { warn.push(d.name + ': W-2 for ' + yr + ' is outside the two prior years; not applied.'); return; }
          if (w2used[job.employer + key] === 'voe') { log.push('W-2 ' + yr + ' for ' + job.borrower + ': already split by pay type from a VOE or year-end paystub, so the W-2 total was not used.'); return; }
          if (amt) {
            var variable = ['ot', 'bonus', 'comm', 'other'].some(function (s) { return n(job[s].ytd); });
            b[key] = String(amt);
            log.push('W-2 ' + yr + ': ' + (job.borrower || '?') + ' at ' + (job.employer || '?') + ', Box 5 ' + amt.toLocaleString('en-US') + ' entered as ' + yr + ' base.');
            if (variable) warn.push('W-2 ' + yr + ' for ' + (job.borrower || '?') + ' is total pay. Overtime, bonus or commission is on the paystub, so split ' + yr + ' by pay type (prior-year December paystub or a VOE) and move those amounts out of base.');
          }
        }
        if (x.notes) warn.push(d.name + ': ' + x.notes);
        return;
      }
      if (t === 'ss_award') {
        var ex = S.ss.filter(function (q) { return sameName(q.borrower, who); })[0];
        if (ex) { ex.monthly = String(n(x.benefit && x.benefit.monthly) || ex.monthly); log.push('Social Security: ' + who + ' updated.'); return; }
        if (S.ss.length >= 2) { warn.push(d.name + ': only 2 Social Security entries fit.'); return; }
        S.ss.push({ borrower: who, monthly: String(n(x.benefit && x.benefit.monthly) || ''), method: 'shortcut', nontaxPct: '', taxRate: '' });
        log.push('Social Security: ' + who + ', ' + ((x.benefit && x.benefit.monthly) || '?') + '/mo.');
        return;
      }
      if (t === 'benefit') {
        var be = x.benefit || {};
        if (be.nontaxable === false) { warn.push(d.name + ': ' + (be.source || 'benefit') + ' is taxable. Enter it as Other income under an employment, or add it manually.'); return; }
        var ex2 = S.nti.filter(function (q) { return sameName(q.borrower, who) && same(q.source, be.source || 'Benefit'); })[0];
        if (ex2) { ex2.monthly = String(n(be.monthly) || ex2.monthly); log.push('Non-taxable: ' + (be.source || 'benefit') + ' for ' + who + ' updated.'); return; }
        if (S.nti.length >= 2) { warn.push(d.name + ': only 2 non-taxable entries fit.'); return; }
        S.nti.push({ borrower: who, source: be.source || 'Benefit', monthly: String(n(be.monthly) || ''), nontaxPct: '100', taxRate: '' });
        log.push('Non-taxable: ' + (be.source || 'benefit') + ' for ' + who + (be.nontaxable == null ? ' (taxability unclear: confirm before grossing up)' : '') + '.');
        return;
      }
      warn.push(d.name + ': not recognized as an income document; nothing applied.');
    });
    aliasNote.forEach(function (t) { warn.push(t); });
    var named = S.jobs.filter(function (j) { return j.employer; });
    if (named.length > 1) warn.push('Documents were split into ' + named.length + ' employments (' + named.map(function (j) { return j.employer; }).join('; ') + '). If any are the same job under a different company name, use "Combine with" on that employment.');
    return { log: log, warnings: warn };
  }

  return { merge: merge };
})();
export default DocMerge;
