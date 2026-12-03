// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board, the live-token set and the set-aside set, with filters, sorting, and a detail
// view per protocol. The page recomputes each row's implied value with the same formula
// lib/model.ts runs, and says so in the detail view. No network: every byte shown is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var M = DATA.model;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', watch: false, tab: 'board', sort: 'implied', dir: -1, selected: null, all: false, at: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) { return n === null || n === undefined || !isFinite(n) ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(2) + '%'; }
  function fmtBe(n) { return n < 0.001 ? '<0.001%' : n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + '%'; }
  var usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function fmtMoney(n) { return n === null || n === undefined || !isFinite(n) ? 'n/a' : usd2.format(n); }
  function fmtSigned(n) { return (n > 0 ? '+' : '') + n.toFixed(2); }
  function fmtAge(d) { return d === null || d === undefined ? 'unknown' : d >= 365 ? (d / 365).toFixed(1) + 'y' : Math.max(0, Math.round(d)) + 'd'; }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function round4(n) { return Math.round(n * 1e4) / 1e4; }

  // The shipped model, recomputed in the page from the row's own figures, exactly as
  // lib/model.ts scores it: priced parts re-summed to log10 FDV, odds re-summed from the
  // row's printed contributions — the page rebuilds the numbers it displays.
  function impliedOf(r) {
    var prob;
    if (DATA.odds_model.kind === 'fitted' && r.odds_contributions) {
      var z = round4(r.odds_contributions.reduce(function (s, c) { return s + c.contrib; }, 0));
      prob = round4(clamp(1 / (1 + Math.exp(-z)), M.prob_floor, M.prob_cap));
    } else {
      var scale = M.score_scale * clamp(Math.log10(Math.max(r.tvl_usd, 1) / 5000000) / Math.log10(2000), 0, 1);
      var age = r.age_days === null ? M.score_age_unknown : M.score_age * clamp(r.age_days / 1095, 0, 1);
      var momentum = M.score_momentum * (clamp(r.change_7d === null ? 0 : r.change_7d, -20, 30) + 20) / 50;
      var spread = M.score_spread * clamp(r.chains.length, 0, 8) / 8;
      var score = round4(clamp(M.score_base + round4(scale) + round4(age) + round4(momentum) + round4(spread), 0, 100));
      prob = clamp(score / 100, M.prob_floor, M.prob_cap);
    }
    var fdvRaw;
    if (r.value_contributions) {
      var z = round4(r.value_contributions.reduce(function (s, c) { return s + c.contrib; }, 0));
      fdvRaw = Math.pow(10, z);
    } else {
      fdvRaw = r.tvl_usd * r.multiple;
    }
    return { fdv: Math.max(1, Math.round(fdvRaw)), implied: Math.max(1, Math.round(fdvRaw * prob)), prob: prob };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function readHash() {
    var params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (params.get('q')) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('watch')) state.watch = params.get('watch') === '1';
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('at')) state.at = params.get('at');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.watch) params.set('watch', '1');
    if (state.tab !== 'board') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  function matches(r, withTab) {
    if (withTab && state.tab === 'board' && state.watch && !r.watchlist) return false;
    if (state.category !== 'all' && (r.category || 'Uncategorized') !== state.category) return false;
    if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
    var q = state.q.trim().toLowerCase();
    if (!q) return true;
    return [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
  }
  function boardRows() { return DATA.rows.filter(function (r) { return matches(r, true); }); }
  function sorted(list) {
    var key = state.sort, dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'launch') { av = a.odds_probability; bv = b.odds_probability; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.slug < b.slug ? -1 : 1;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', null, 'Source ', el('b', { text: 'DefiLlama protocol index' })),
        el('span', null, 'Model ', el('b', { text: DATA.model_version }))));
  }

  function lede() {
    var c = DATA.counts;
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', null, 'Every pre-token protocol in the snapshot, ', el('span', { class: 'hl', text: 'ranked by implied value' })),
        el('p', { text: 'The radar scans all ' + c.scanned + ' protocols DefiLlama tracks above $5M of TVL. It ranks the ' + c.ranked + ' that record no token and are not a wrapped, staked or bridged product of one that trades, and sets the rest aside in the open: ' + c.live + ' already trade, ' + c.set_aside + ' are products of traded tokens. The house watchlist of ' + c.watchlist + ' is the floor, and every one of its slugs is on the board. This version does not ask to be believed: the model was tested out-of-sample on the snapshot’s own peers before it ranked anything, and the evidence is printed below.' })),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Protocols scanned' }), el('b', { text: String(c.scanned) })),
        el('div', { class: 'fact' }, el('span', { text: 'Ranked pre-token' }), el('b', { text: String(c.ranked) })),
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: c.watchlist + ' / ' + c.watchlist })),
        el('div', { class: 'fact' }, el('span', { text: 'Set aside, with reasons' }), el('b', { text: String(c.live + c.set_aside) }))));
  }

  function evidenceCards() {
    var v = DATA.validation, o = DATA.odds_model.validation, fv = DATA.farm_verdicts;
    function card(label, big, sub) {
      return el('div', { class: 'fact' }, el('span', { text: label }), el('b', { text: big }), el('span', { class: 'cardsub', text: sub }));
    }
    var beaten = v.permutation.loo_beaten + v.permutation.wf_beaten + o.permutation.beaten;
    var checks = v.permutation.reps * 2 + o.permutation.reps;
    return el('section', { class: 'cards', 'aria-label': 'Held-out validation summary' },
      card('Held-out error, leave-one-out', 'x' + v.shipped.loo.toFixed(2), v.peers + ' live peers, each priced by the other 127'),
      card('Held-out error, walk-forward', 'x' + v.shipped.wf.toFixed(2), v.wf_predictions + ' predictions, oldest peers calibrate, newer are priced'),
      card('Launch odds, held-out Brier', o.fitted_brier.toFixed(3), 'fitted ' + o.fitted_brier.toFixed(3) + ' vs hand score ' + o.hand_brier.toFixed(3) + ' vs base rate ' + o.base_brier.toFixed(3)),
      card('Model terms kept', v.terms_kept + ' of ' + v.terms_tested, 'each term had to pass both tests; the placebo control failed too'),
      card('Permutation controls', beaten + ' of ' + checks, 'shuffled refits beating the real model: ' + v.permutation.reps + ' market-cap shuffles (value), ' + o.permutation.reps + ' label shuffles (odds)'),
      card('Farm verdicts', fv.farm + ' / ' + fv.thin + ' / ' + fv.skip, 'farm / thin / skip across the ' + DATA.counts.ranked + ' ranked rows'));
  }

  function accountingStrip() {
    var c = DATA.counts;
    var u = DATA.universe;
    var aside = DATA.accounting.aside_by_reason.map(function (g) { return g.count + ' ' + g.label; }).join(' · ');
    return el('section', { class: 'acct', 'aria-label': 'Protocol accounting' },
      el('b', { text: c.scanned + ' accounted for' }),
      el('span', { text: ' = ' + c.ranked + ' ranked + ' + c.live + ' already trade a token + ' + c.set_aside + ' set aside (' + aside + '). The ' + c.ranked + ' ranked rows price to ' + fmtUsd(u.implied_total) + ' of implied value in total — median row ' + fmtUsd(u.implied_median) + ', ' + fmtUsd(u.fdv_total) + ' of implied FDV before launch odds.' }));
  }

  function boardTr(r, max) {
    var tr = el('tr', null,
      el('td', { class: 'num', text: String(r.rank) }),
      nameCell(r, r.watchlist),
      el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
      growthCell(r),
      el('td', { class: 'num', text: fmtAge(r.age_days) }),
      el('td', { class: 'num', text: r.multiple.toFixed(2) + 'x' }),
      el('td', null, el('span', { class: 'bar scorebar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round(r.odds_probability * 100)) + '%' })), el('span', { class: 'num', text: (r.odds_probability * 100).toFixed(0) + '%' })),
      el('td', { class: 'num', text: fmtUsd(r.implied_fdv_usd) }),
      el('td', null, el('span', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })), el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })),
      el('td', null, el('span', { class: 'verdict ' + r.farm_verdict, text: r.farm_verdict.toUpperCase() }), el('span', { class: 'sub block', text: 'be ' + fmtBe(r.farm_breakeven_pct) })));
    return openOn(tr, 'board', r.slug);
  }

  function topBoard() {
    var rows = DATA.rows.slice(0, 10);
    var max = rows.length ? rows[0].implied_value_usd : 1;
    var tbody = el('tbody');
    rows.forEach(function (r) { tbody.appendChild(boardTr(r, max)); });
    return el('section', { class: 'panel model topboard' },
      el('h2', { text: 'The board, top 10' }),
      el('div', { class: 'table-wrap' }, el('table', null,
        el('caption', { text: 'The ten highest implied values on the board, exactly as the full board below ranks them. Select any row for its full model, odds and farm plan.' }),
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Rank' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }),
          el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Age' }), el('th', { scope: 'col', text: 'Mult' }),
          el('th', { scope: 'col', text: 'Odds' }), el('th', { scope: 'col', text: 'Implied FDV' }), el('th', { scope: 'col', text: 'Implied value' }),
          el('th', { scope: 'col', text: 'Verdict' }))),
        tbody)));
  }

  function curveChart() {
    var vm = DATA.value_model;
    var peers = DATA.live.filter(function (r) { return r.mcap_usd && r.mcap_usd > 0 && r.tvl_usd > 0; });
    if (!peers.length || vm.intercept === null || vm.slope === null) return null;
    var W = 1160, H = 300, L = 62, R = 14, T = 12, B = 32;
    var xs = peers.map(function (r) { return Math.log10(r.tvl_usd); });
    var ys = peers.map(function (r) { return Math.log10(r.mcap_usd); });
    var x0 = Math.floor(Math.min.apply(null, xs) * 2) / 2, x1 = Math.ceil(Math.max.apply(null, xs) * 2) / 2;
    var y0 = Math.floor(Math.min.apply(null, ys)), y1 = Math.ceil(Math.max.apply(null, ys));
    function px(x) { return (L + (x - x0) / (x1 - x0) * (W - L - R)).toFixed(1); }
    function py(y) { return (T + (y1 - y) / (y1 - y0) * (H - T - B)).toFixed(1); }
    function tick(k) { return k >= 9 ? '$' + Math.pow(10, k - 9) + 'B' : k >= 6 ? '$' + Math.pow(10, k - 6) + 'M' : '$' + Math.pow(10, k - 3) + 'K'; }
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scatter of the live peers, log TVL against log market cap, with the fitted size curve">';
    var mono = '" fill="#5d6f81" font-size="11" font-family="ui-monospace, Menlo, monospace"';
    for (var gx = Math.ceil(x0); gx <= Math.floor(x1); gx++) {
      s += '<line x1="' + px(gx) + '" y1="' + T + '" x2="' + px(gx) + '" y2="' + (H - B) + '" stroke="#1e2a37" stroke-width="1"/>';
      s += '<text x="' + px(gx) + '" y="' + (H - B + 18) + mono + '" text-anchor="middle">' + tick(gx) + '</text>';
    }
    for (var gy = Math.ceil(y0); gy <= Math.floor(y1); gy++) {
      s += '<line x1="' + L + '" y1="' + py(gy) + '" x2="' + (W - R) + '" y2="' + py(gy) + '" stroke="#1e2a37" stroke-width="1"/>';
      s += '<text x="' + (L - 6) + '" y="' + (Number(py(gy)) + 4) + mono + '" text-anchor="end">' + tick(gy) + '</text>';
    }
    peers.forEach(function (r) {
      s += '<circle cx="' + px(Math.log10(r.tvl_usd)) + '" cy="' + py(Math.log10(r.mcap_usd)) + '" r="2.6" fill="#8d9dab" opacity="0.55"/>';
    });
    s += '<line x1="' + px(x0) + '" y1="' + py(vm.intercept + vm.slope * x0) + '" x2="' + px(x1) + '" y2="' + py(vm.intercept + vm.slope * x1) + '" stroke="#f0b429" stroke-width="2.5"/>';
    s += '<text x="' + (W - R) + '" y="' + (T + 12) + '" fill="#f0b429" font-size="12" font-family="ui-monospace, Menlo, monospace" text-anchor="end">fitted curve: log10 FDV = ' + vm.intercept.toFixed(2) + ' + ' + vm.slope.toFixed(2) + ' x log10 TVL</text>';
    s += '</svg>';
    var wrap = el('div', { class: 'chart' });
    wrap.innerHTML = s;
    return el('div', null, wrap,
      el('p', { class: 'sub', text: 'Each dot is one of the ' + peers.length + ' live-token peers: its TVL against the market cap its token actually trades at, both on log scales. The line is the shipped curve, fitted to those dots by least absolute deviation. The board’s rows are priced off the line, not off any dot.' }));
  }

  function survivalChart() {
    var sv = DATA.survival;
    if (!sv) return null;
    var totals = {};
    Object.keys(sv.by_category).forEach(function (cat) { totals[cat] = sv.by_category[cat].reduce(function (s, c) { return s + c.n; }, 0); });
    var cats = Object.keys(sv.by_category).filter(function (cat) { return totals[cat] >= 40; }).sort(function (a, b) { return totals[b] - totals[a]; });
    var colors = ['#f0b429', '#3fb68b', '#e5534b', '#7aa2f7', '#c792ea'];
    var series = [{ name: 'All categories', cells: sv.global, color: '#e7eef5', width: 2.4 }].concat(cats.map(function (cat, i) { return { name: cat, cells: sv.by_category[cat], color: colors[i % colors.length], width: 1.6 }; }));
    var labels = ['0–6m', '6–12m', '1–2y', '2–3y', '3–6y'];
    var W = 1160, H = 240, L = 46, R = 14, T = 12, B = 30;
    var mono = '" fill="#5d6f81" font-size="11" font-family="ui-monospace, Menlo, monospace"';
    function px(i) { return (L + i * (W - L - R) / (labels.length - 1)).toFixed(1); }
    function py(v) { return (T + (1 - v) * (H - T - B)).toFixed(1); }
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Descriptive chart: the share of protocols that already record a token, by tokenless age">';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (g) {
      s += '<line x1="' + L + '" y1="' + py(g) + '" x2="' + (W - R) + '" y2="' + py(g) + '" stroke="#1e2a37" stroke-width="1"/><text x="' + (L - 6) + '" y="' + (Number(py(g)) + 4) + mono + '" text-anchor="end">' + Math.round(g * 100) + '%</text>';
    });
    labels.forEach(function (lab, i) { s += '<text x="' + px(i) + '" y="' + (H - B + 18) + mono + '" text-anchor="middle">' + lab + '</text>'; });
    series.forEach(function (ser, si) {
      var pts = [];
      ser.cells.forEach(function (c, i) { if (c.share !== null && c.n >= 5) pts.push([px(i), py(c.share)]); });
      if (pts.length > 1) s += '<polyline points="' + pts.map(function (p) { return p[0] + ',' + p[1]; }).join(' ') + '" fill="none" stroke="' + ser.color + '" stroke-width="' + ser.width + '"/>';
      if (si === 0) pts.forEach(function (p) { s += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="2.6" fill="' + ser.color + '"/>'; });
      var ly = T + 6 + si * 15;
      s += '<line x1="' + (W - R - 262) + '" y1="' + ly + '" x2="' + (W - R - 246) + '" y2="' + ly + '" stroke="' + ser.color + '" stroke-width="' + ser.width + '"/><text x="' + (W - R - 240) + '" y="' + (ly + 4) + '" fill="#8d9dab" font-size="11" font-family="ui-monospace, Menlo, monospace">' + ser.name + '</text>';
    });
    s += '</svg>';
    var wrap = el('div', { class: 'chart' });
    wrap.innerHTML = s;
    var dated = sv.global.reduce(function (sum, c) { return sum + c.n; }, 0);
    return el('div', null, wrap,
      el('p', { class: 'sub', text: 'Descriptive, not a model: of the protocols in each tokenless-age band, the share that already record a token — every category with at least 40 protocols, and all ' + dated + ' dated protocols together. A cross-section of the snapshot, not a forecast: nothing here feeds any row’s probability. ' + sv.excluded_no_date + ' protocols record no listing date and are left out; a band point needs at least 5 protocols.' }));
  }

  function modelPanel() {
    var vm = DATA.value_model;
    var b = DATA.odds_model.betas;
    var betaLine = b ? 'log-odds = ' + b.intercept.toFixed(2) + ' + ' + b.age_years.toFixed(2) + ' x age in years + ' + b.age_missing.toFixed(2) + ' x no listing date + ' + b.cat_logit.toFixed(2) + ' x category launch-rate logit + ' + b.log_tvl.toFixed(2) + ' x log10 TVL + ' + b.chains.toFixed(2) + ' x chains + (' + b.change_7d.toFixed(2) + ') x 7d change + (' + b.tvl_x_age.toFixed(2) + ') x log10 TVL x age in years' : 'the v1 hand score ships, because it validated better';
    var multLine = vm.mult_at.map(function (m) { return 'x' + m.multiple.toFixed(2) + ' at $' + (m.tvl_usd / 1000000) + 'M'; }).join(', ');
    var ivl = DATA.validation.intervals.levels;
    var ivLine = ' Its held-out range ships with it: 50% and 80% prediction intervals from the leave-one-out residuals, which covered ' + ivl.map(function (Lv) { return (Lv.cov_loo * 100).toFixed(1) + '% leave-one-out and ' + (Lv.cov_wf * 100).toFixed(1) + '% walk-forward at the ' + Math.round(Lv.nominal * 100) + '% level'; }).join(', ') + '; every row’s detail view prints its range.';
    var valueHead = vm.kind === 'curve'
      ? el('b', { text: 'Fitted size curve: log10 FDV = ' + vm.intercept.toFixed(2) + ' + ' + vm.slope.toFixed(2) + ' x log10 TVL' })
      : el('b', { text: 'Global peer multiple x' + (vm.multiple || 0).toFixed(4) });
    var valueText = vm.kind === 'curve'
      ? 'Fitted on the snapshot’s ' + vm.fit_peers + ' live-token peers by least absolute deviation: market cap grows slower than TVL, so the multiple the curve implies falls as TVL rises — ' + multLine + ' of TVL. It beat the flat global median multiple head-to-head on both held-out tests (evidence table below). Category offsets, comps cleaning, and age, 7-day change and chain-count terms were each tested on top of it and each failed at least one test, and the challengers two rounds brought against it — hinges at $100M and at $50M of TVL, a quadratic size term, a least-squares refit, local TVL-neighbour multiples and a TVL-quintile step curve — failed the same way, so the plain curve prices every row; each row’s detail view sums its priced parts in the open. The chart under this panel plots the fit against the peers it was fitted on.' + ivLine
      : 'The median market-cap / TVL of the snapshot’s ' + vm.fit_peers + ' live-token peers with a positive market cap. The fitted size curve was tested against it head-to-head and failed, so the flat median prices every row. TVL x multiple is the implied FDV.';
    return el('section', { class: 'panel model' },
      el('h2', { text: 'The shipped model, stated in full' }),
      el('div', { class: 'formula', text: 'implied value = size-curve FDV x fitted launch odds' }),
      el('div', { class: 'cols' },
        el('div', null, valueHead, el('span', { text: valueText })),
        el('div', null, el('b', { text: 'Launch odds, fitted' }),
          el('span', { text: 'A logistic fit over all ' + DATA.odds_model.validation.labeled + ' labeled protocols in the snapshot: ' + betaLine + '. The scale x age interaction is the previous version’s addition, and each category’s launch rate is smoothed with a prior of ' + M.odds_cat_prior_k + ' in ' + M.odds_cat_prior_n + '. It beat the hand score out-of-sample (Brier ' + DATA.odds_model.validation.fitted_brier.toFixed(3) + ' vs ' + DATA.odds_model.validation.hand_brier.toFixed(3) + ', both split halves better), so the fit ships. A survival family fitted against it in the previous version — proportional hazards, per-category baselines, the categories’ own curves — won no both-halves verdict either (the baselines came closest, a split decision); those challengers are printed in the evidence table. Its out-of-sample calibration is printed there too (mean decile error ' + DATA.odds_model.validation.calibration.ece.toFixed(3) + '), and two rescalings fitted against it — Platt and isotonic — were rejected on the both-halves rule. Every row’s detail view sums its parts in the open.' })),
        el('div', null, el('b', { text: 'Farm verdict' }),
          el('span', { text: 'Each plan is costed from its own figures: chain gas for its transactions, its capital tier idle at ' + (M.farm_opportunity_rate * 100).toFixed(0) + '% a year over its hold. Breakeven capture = plan cost / implied value. Farm if the wallet need capture at most ' + M.farm_max_breakeven_pct + '% of the launch to pay for the plan, thin to ' + M.thin_max_breakeven_pct + '%, skip beyond that.' }))),
      vm.kind === 'curve' ? curveChart() : null,
      survivalChart(),
      el('p', { text: 'No protocol name is special-cased anywhere in the model: one function scores every row from the snapshot’s own figures. Both models were also refitted on twenty shuffled copies of the record and rescored in full: no shuffle beat the real fit on any test, so the fits read the record, not its noise (evidence table). A protocol is said to record no token, never to have none: the radar reads DefiLlama’s record as it stands on ' + DATA.as_of + '.' }));
  }

  function evidencePanel() {
    var v = DATA.validation, o = DATA.odds_model.validation;
    function x(n) { return 'x' + n.toFixed(3); }
    function row(label, note, c1, c2, c3, c4, verdict, cls) {
      // Two stacked rows per term, returned as one fragment: the figures on a single
      // line, the note full-width beneath them. Same words and numbers as the one-row
      // layout; the stack is what lets all 21 rows fit a single 1440px frame.
      var frag = document.createDocumentFragment();
      frag.appendChild(el('tr', { class: 'evrow' },
        el('td', null, el('b', { text: label })),
        el('td', { class: 'num', text: c1 }), el('td', { class: 'num', text: c2 }),
        el('td', { class: 'num', text: c3 }), el('td', { class: 'num', text: c4 }),
        el('td', null, el('span', { class: 'verdict ' + cls, text: verdict }))));
      frag.appendChild(el('tr', { class: 'evnote' },
        el('td', { colspan: '6' }, el('span', { class: 'sub block', text: note }))));
      return frag;
    }
    var body = el('tbody');
    v.terms.forEach(function (t) {
      body.appendChild(row(t.label, t.note, x(t.loo_with), x(t.loo_without), x(t.wf_with), x(t.wf_without), t.kept ? 'KEPT' : 'DROPPED', t.kept ? 'farm' : 'skip'));
    });
    var vp = v.permutation;
    body.appendChild(row('Permutation control: the shipped curve refitted on shuffled market caps',
      'Twenty deterministic shuffles of the peers’ market caps, the full two-test protocol each time, so TVL carries no information about value. The columns print the shuffled median against the real model’s errors; the best shuffle of the twenty reached x' + vp.loo_best.toFixed(2) + ' and x' + vp.wf_best.toFixed(2) + ', and ' + (vp.loo_beaten + vp.wf_beaten) + ' of the forty shuffled tests beat the real model. A fit reading noise would pass this control.',
      x(vp.loo_median), x(v.shipped.loo), x(vp.wf_median), x(v.shipped.wf), 'CONTROL', 'farm'));
    function pct(n) { return (n * 100).toFixed(1) + '%'; }
    var Lv0 = v.intervals.levels[0], Lv1 = v.intervals.levels[1];
    body.appendChild(row('Prediction intervals, 50% and 80%: the shipped curve’s held-out ranges',
      'Each interval is the point estimate times the residual quantiles of the leave-one-out test itself — x' + Math.pow(10, Lv0.q_lo).toFixed(2) + ' to x' + Math.pow(10, Lv0.q_hi).toFixed(2) + ' at the 50% level, x' + Math.pow(10, Lv1.q_lo).toFixed(2) + ' to x' + Math.pow(10, Lv1.q_hi).toFixed(2) + ' at the 80% level' + (v.intervals.scale !== 1 ? ', scaled by a fitted factor of ' + v.intervals.scale.toFixed(2) : ', unscaled: no widening or narrowing was needed') + '. Coverage is measured, not assumed: leave-one-out with each peer’s interval built from the other peers’ residuals, walk-forward with intervals carried over from those residuals; every board row prints its ranges in its detail view.',
      pct(Lv0.cov_loo) + ' / ' + pct(Lv1.cov_loo), '50% / 80%', pct(Lv0.cov_wf) + ' / ' + pct(Lv1.cov_wf), '50% / 80%', 'KEPT', 'farm'));
    var svv = v.sensitivity;
    body.appendChild(row('Peer-set sensitivity: both tests on ' + svv.variants + ' rebuilt peer sets',
      'The shipped curve refitted on ' + svv.variants + ' rebuilt peer sets — TVL floors raised to $10M, $25M and $50M, and each of the 34 peer categories left out in turn — and rescored both ways. The extremes: ' + svv.loo_worst + ' costs the most leave-one-out accuracy, and ' + svv.wf_worst + ' the most walk-forward accuracy. The shipped set is already the loosest the sealed snapshot allows; no single category carries the headline numbers.',
      'x' + svv.loo_min.toFixed(2) + '–' + svv.loo_max.toFixed(2), x(v.shipped.loo), 'x' + svv.wf_min.toFixed(2) + '–' + svv.wf_max.toFixed(2), x(v.shipped.wf), 'CONTROL', 'farm'));
    body.appendChild(row('Launch odds: fitted logistic vs the v1 hand score',
      'Split-half Brier score over all ' + o.labeled + ' labeled protocols, first two columns. The fitted score is ' + o.fitted_brier_ab.toFixed(3) + ' fit on the first half and scored on the second, ' + o.fitted_brier_ba.toFixed(3) + ' the other way; both halves improved on the previous version’s fit. Lower is better; the base rate scores ' + o.base_brier.toFixed(3) + '. The fitted model won, so it ships.',
      o.fitted_brier.toFixed(3), o.hand_brier.toFixed(3), '—', '—', 'FITTED SHIPS', 'farm'));
    o.candidates.forEach(function (c) {
      body.appendChild(row(c.label,
        c.note + ' Split-half Brier: ' + c.brier_ab.toFixed(3) + ' against the logistic’s ' + o.fitted_brier_ab.toFixed(3) + ' on the first half-pair, ' + c.brier_ba.toFixed(3) + ' against ' + o.fitted_brier_ba.toFixed(3) + ' on the second.',
        c.brier_ab.toFixed(3), o.fitted_brier_ab.toFixed(3), c.brier_ba.toFixed(3), o.fitted_brier_ba.toFixed(3), c.adopted ? 'KEPT' : 'DROPPED', c.adopted ? 'farm' : 'skip'));
    });
    var op = o.permutation;
    body.appendChild(row('Permutation control: the shipped odds refitted on shuffled labels',
      'Twenty deterministic shuffles of the labels over the same ' + o.labeled + ' protocols, the full split-half protocol each time. The shuffled Briers sit at the base rate — median ' + op.brier_median.toFixed(3) + ', the best of the twenty ' + op.brier_best.toFixed(3) + ' — and ' + op.beaten + ' of the twenty beat the real fit’s ' + o.fitted_brier.toFixed(3) + '.',
      op.brier_median.toFixed(3), o.fitted_brier.toFixed(3), '—', '—', 'CONTROL', 'farm'));
    var calib = o.calibration;
    var worstBin = null;
    calib.bins.forEach(function (bn) {
      if (bn.n > 0 && bn.pred !== null && bn.actual !== null && (worstBin === null || Math.abs(bn.pred - bn.actual) > Math.abs(worstBin.pred - worstBin.actual))) worstBin = bn;
    });
    function crow(bn) {
      return '<tr><td class="num">' + bn.lo.toFixed(1) + '–' + bn.hi.toFixed(1) + '</td><td class="num">' + bn.n + '</td><td class="num">' + (bn.pred === null ? '—' : bn.pred.toFixed(3)) + '</td><td class="num">' + (bn.actual === null ? '—' : bn.actual.toFixed(3)) + '</td></tr>';
    }
    var chead = '<table><thead><tr><th scope="col">Given odds</th><th scope="col">Protocols</th><th scope="col">Mean given</th><th scope="col">Launched</th></tr></thead><tbody>';
    var calibBlock = el('div', { class: 'calib' },
      el('p', { text: 'Launch-odds calibration, out-of-sample: all ' + o.labeled + ' labeled protocols, read by the half of the record that did not fit it, grouped by given probability. Mean decile error ' + calib.ece.toFixed(3) + (worstBin ? '; the widest gap is the ' + worstBin.lo.toFixed(1) + '–' + worstBin.hi.toFixed(1) + ' decile, given ' + worstBin.pred.toFixed(3) + ' on average against ' + worstBin.actual.toFixed(3) + ' launched' : '') + '. The two rescalings above were fitted against this read and rejected; the table itself is the evidence.' }));
    var ccols = el('div', { class: 'calib-cols' });
    [calib.bins.slice(0, 5), calib.bins.slice(5)].forEach(function (half) {
      var w = el('div', { class: 'table-wrap' });
      w.innerHTML = chead + half.map(crow).join('') + '</tbody></table>';
      ccols.appendChild(w);
    });
    calibBlock.appendChild(ccols);
    return el('section', { class: 'panel model evidence' },
      el('h2', { text: 'Out-of-sample evidence: every term had to pass twice' }),
      el('p', { text: 'How this table was made: every add-on the candidate value model carried was removed in turn, and kept only if removing it made both held-out tests worse; then the surviving curve had to beat the previous shipped model — the flat global median multiple — head-to-head on both tests (the first row). Challengers fitted on top of the shipped curve follow the placebo row; none passed. Two reads of the shipped curve itself — prediction intervals with measured coverage, and a peer-set sensitivity — close the value section. For the odds, three survival models and two recalibrations were fitted against the shipped logistic and are printed under its row, above its calibration table. Each model’s section closes with a permutation control (twenty shuffled refits, rescored in full). For value rows the tests are leave-one-out and the age-ordered walk-forward (geometric-mean fold errors); for odds rows, the split halves (Brier scores, lower better). Peer tokens here trade from x' + v.ratio_min + ' to x' + v.ratio_max.toFixed(1) + ' of TVL, which is why no TVL model pins them down; the claim is the ranking, and the tests are its price.' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'evtable' },
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Term' }),
          el('th', { scope: 'col', text: 'Test 1 with' }), el('th', { scope: 'col', text: 'Test 1 without' }),
          el('th', { scope: 'col', text: 'Test 2 with' }), el('th', { scope: 'col', text: 'Test 2 without' }),
          el('th', { scope: 'col', text: 'Verdict' }))),
        body)),
      calibBlock);
  }

  function controls() {
    var cats = Array.from(new Set(DATA.rows.concat(DATA.live, DATA.aside).map(function (r) { return r.category || 'Uncategorized'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.flatMap(function (r) { return r.chains; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search' });
    search.addEventListener('input', function () { state.q = search.value; state.all = false; writeHash(); renderTable(); });
    var catSel = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      cats.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); }));
    catSel.addEventListener('change', function () { state.category = catSel.value; state.all = false; writeHash(); render(); });
    var chainSel = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); }));
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; state.all = false; writeHash(); render(); });
    function tabBtn(id, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === id ? 'true' : 'false', text: label, onclick: function () { state.tab = id; state.all = false; writeHash(); render(); } });
    }
    var watchBox = el('input', { type: 'checkbox', id: 'watch', checked: state.watch ? 'checked' : null });
    watchBox.addEventListener('change', function () { state.watch = watchBox.checked; state.all = false; writeHash(); renderTable(); });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'Set' }),
        el('div', { class: 'tabs' }, tabBtn('board', 'Ranked board'), tabBtn('live', 'Live tokens'), tabBtn('aside', 'Set aside'))),
      el('label', { class: 'check' }, watchBox, el('span', { text: 'Watchlist only' })),
      el('span', { class: 'count', id: 'count' }));
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' }, el('button', { type: 'button', onclick: function () {
      if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
      renderTable();
    } }, label + (state.sort === key ? (state.dir < 0 ? ' ↓' : ' ↑') : '')));
  }

  function nameCell(r, badge) {
    return el('td', null, el('div', { class: 'name' },
      el('b', { text: r.name }), badge ? el('span', { class: 'badge', text: 'WATCHLIST' }) : null,
      el('span', { class: 'sub', text: (r.category || 'Uncategorized') + ' · ' + (r.chains.length ? r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') : 'no chain named') })));
  }
  function growthCell(r) { return el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }); }
  function openOn(tr, kind, slug) {
    tr.setAttribute('tabindex', '0');
    tr.addEventListener('click', function () { openDetail(kind, slug); });
    tr.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(kind, slug); } });
    if (state.selected === slug) tr.setAttribute('data-selected', 'true');
    return tr;
  }

  var tableHost = el('div');
  var countHost = null;
  function renderTable() {
    var host = tableHost;
    host.textContent = '';
    var panel = el('div', { class: 'panel' });
    var list, total;
    if (state.tab === 'board') {
      list = sorted(boardRows()); total = list.length;
      var shown = state.all ? list : list.slice(0, 120);
      var max = list.length ? list.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 0) : 1;
      var tbody = el('tbody');
      shown.forEach(function (r) { tbody.appendChild(boardTr(r, max)); });
      panel.appendChild(el('div', { class: 'table-wrap' }, el('table', null,
        el('caption', { text: 'Pre-token protocols ranked by implied value: the fitted size curve on TVL, times fitted launch odds. The verdict costs each row’s farm plan against its implied value (be = breakeven capture). Select any row for its full model, odds and farm plan.' }),
        el('thead', null, el('tr', null, sortHeader('implied', 'Rank'), sortHeader('name', 'Protocol'), sortHeader('tvl', 'TVL'), sortHeader('growth', '7d'), sortHeader('age', 'Age'), el('th', { scope: 'col', text: 'Mult' }), sortHeader('launch', 'Odds'), el('th', { scope: 'col', text: 'Implied FDV' }), sortHeader('implied', 'Implied value'), el('th', { scope: 'col', text: 'Verdict' }))),
        tbody)));
      if (!state.all && total > shown.length) panel.appendChild(el('button', { class: 'button more', type: 'button', text: 'Show all ' + total + ' rows', onclick: function () { state.all = true; renderTable(); } }));
    } else if (state.tab === 'live') {
      list = DATA.live.filter(function (r) { return matches(r, false); }); total = list.length;
      var lshown = state.all ? list : list.slice(0, 120);
      var lbody = el('tbody');
      lshown.forEach(function (r) {
        var tr = el('tr', null,
          el('td', null, el('span', { class: 'status', text: r.symbol || 'live' })),
          nameCell(r, false),
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          growthCell(r),
          el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
          el('td', { class: 'num', text: r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + 'x' : 'n/a' }));
        lbody.appendChild(openOn(tr, 'live', r.slug));
      });
      panel.appendChild(el('div', { class: 'table-wrap' }, el('table', null,
        el('caption', { text: 'Live tokens: these protocols already trade, so their market cap is a fact, not a model. They are the peers the board’s size curve is fitted on, and are never ranked as launches.' }),
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Token' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }))),
        lbody)));
      if (!state.all && total > lshown.length) panel.appendChild(el('button', { class: 'button more', type: 'button', text: 'Show all ' + total + ' rows', onclick: function () { state.all = true; renderTable(); } }));
    } else {
      list = DATA.aside.filter(function (r) { return matches(r, false); }); total = list.length;
      var ashown = state.all ? list : list.slice(0, 120);
      var abody = el('tbody');
      ashown.forEach(function (r) {
        var tr = el('tr', null, nameCell(r, false), el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }), el('td', { text: r.reason }));
        abody.appendChild(openOn(tr, 'aside', r.slug));
      });
      panel.appendChild(el('div', { class: 'table-wrap' }, el('table', null,
        el('caption', { text: 'Set aside: pre-token by the record, but a product of a token that already trades. The radar names each one and says why, instead of quietly dropping it.' }),
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: 'Why it is not ranked' }))),
        abody)));
      if (!state.all && total > ashown.length) panel.appendChild(el('button', { class: 'button more', type: 'button', text: 'Show all ' + total + ' rows', onclick: function () { state.all = true; renderTable(); } }));
    }
    if (total === 0) {
      panel.textContent = '';
      panel.appendChild(el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { class: 'sub', text: 'Clear the search or pick another category or chain to see the set again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watch = false; writeHash(); render(); } })));
    }
    host.appendChild(panel);
    var count = document.getElementById('count');
    if (count) count.textContent = total + ' shown';
  }

  function survLine(r) {
    var sv = DATA.survival;
    if (!sv || r.age_days === null || r.age_days === undefined) return '';
    var yrs = r.age_days / 365;
    var bi = 0;
    for (var i = 0; i < sv.edges.length - 1; i++) if (yrs >= sv.edges[i + 1]) bi = i + 1;
    if (bi > sv.edges.length - 2) bi = sv.edges.length - 2;
    var cat = r.category || 'Uncategorized';
    var cell = (sv.by_category[cat] || [])[bi];
    var g = sv.global[bi];
    if (!cell || cell.share === null || !g || g.share === null) return '';
    return ' Read plainly: of ' + cat + ' protocols tokenless this long, ' + Math.round(cell.share * 100) + '% already record a token (' + cell.n + ' in that band), against ' + Math.round(g.share * 100) + '% across all categories — descriptive only; the model panel charts the whole record.';
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); renderTable(); });

  function findRow(kind, slug) {
    var list = kind === 'board' ? DATA.rows : kind === 'live' ? DATA.live : DATA.aside;
    return list.filter(function (r) { return r.slug === slug; })[0] || null;
  }
  function eqRow(label, value, total) {
    return el('div', total ? { class: 'total' } : null, el('span', { text: label }), el('b', { text: value }));
  }
  function openDetail(kind, slug) {
    var r = findRow(kind, slug);
    if (!r) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'sub', text: kind === 'board' ? 'Rank ' + r.rank + ' of ' + DATA.counts.ranked : kind === 'live' ? 'Live token · not ranked' : 'Set aside · not ranked' }),
        el('h2', { id: 'detail-title', text: r.name }),
        el('p', { class: 'sub', text: (r.category || 'Uncategorized') + ' · ' + (r.chains.length ? r.chains.join(', ') : 'no chain named') })),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })));
    if (kind === 'board') {
      var chk = impliedOf(r);
      var f = r.farm;
      var eq = [eqRow('TVL', fmtUsd(r.tvl_usd))];
      if (r.value_contributions) {
        var vlabels = { intercept: 'Intercept', size: 'Size: log10 of TVL', age: 'Age, years', change: '7-day change', chains: 'Chains, log', category: 'Category offset' };
        var vfmt = function (key, v) {
          if (key === 'intercept') return '—';
          if (key === 'category') return v.toFixed(4);
          return v.toFixed(2);
        };
        r.value_contributions.forEach(function (c) {
          eq.push(eqRow((vlabels[c.key] || c.key) + '  ' + vfmt(c.key, c.value) + ' x ' + c.beta.toFixed(2), c.contrib.toFixed(4)));
        });
        var vz = round4(r.value_contributions.reduce(function (s, c) { return s + c.contrib; }, 0));
        eq.push(eqRow('log10 of implied FDV (the parts above, summed)', vz.toFixed(4)));
        eq.push(eqRow('Implied multiple at this TVL', r.multiple.toFixed(4) + 'x'));
        eq.push(eqRow('Implied FDV', fmtUsd(r.implied_fdv_usd)));
      } else {
        eq.push(eqRow('Global peer multiple (' + r.multiple_peers + ' live peers)', r.multiple.toFixed(4) + 'x'));
        eq.push(eqRow('Implied FDV', fmtUsd(r.implied_fdv_usd)));
      }
      if (r.growth_factor !== 1) eq.push(eqRow('Growth factor (7d ' + fmtPct(r.change_7d) + ')', r.growth_factor.toFixed(4) + 'x'));
      eq.push(eqRow('Launch odds (fitted)', r.odds_probability.toFixed(2)));
      eq.push(eqRow('Implied value', fmtUsd(r.implied_value_usd), true));
      eq.push(eqRow('80% held-out prediction ranges: FDV / value', fmtUsd(r.fdv_i80[0]) + '–' + fmtUsd(r.fdv_i80[1]) + ' / ' + fmtUsd(r.value_i80[0]) + '–' + fmtUsd(r.value_i80[1])));
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: 'Implied value, rebuilt in front of you' }),
        el('div', { class: 'equation' }, eq),
        el('p', { class: 'sub', text: 'Tokenless age ' + fmtAge(r.age_days) + ' (first tracked ' + (r.listed_at || 'on an unrecorded date') + ')' +
          (r.watchlist ? '; on the house watchlist.' : r.tvl_usd >= DATA.floor_usd ? '; above the $50M watchlist floor but not on the house list, whose rule also reads a parent-protocol record the snapshot does not carry.' : '; below the $50M watchlist floor: an early row the radar exists to find.') +
          ' This page recomputes the row as ' + fmtUsd(chk.implied) + (chk.implied === r.implied_value_usd ? ', the same number board.json carries.' : ', which differs from board.json: the data would be stale.') + ' An estimate from the record, not a price and not a promise.' })));
      if (DATA.odds_model.kind === 'fitted' && r.odds_contributions) {
        var labels = { intercept: 'Intercept', log_tvl: 'Scale: log10 of TVL', age_years: 'Tokenless age, years', chains: 'Chains live on', change_7d: '7-day TVL change, %', age_missing: 'No listing date recorded', cat_logit: 'Category launch-rate logit', tvl_x_age: 'Scale x tokenless age' };
        var fmtVal = function (key, v) {
          if (key === 'intercept') return '—';
          if (key === 'chains' || key === 'age_missing') return String(v);
          if (key === 'change_7d') return v.toFixed(1);
          return v.toFixed(2);
        };
        var orows = r.odds_contributions.map(function (c) {
          return eqRow((labels[c.key] || c.key) + '  ' + fmtVal(c.key, c.value) + ' x ' + c.beta.toFixed(2), fmtSigned(c.contrib));
        });
        var z = r.odds_contributions.reduce(function (s, c) { return s + c.contrib; }, 0);
        orows.push(eqRow('Log-odds z', z.toFixed(2)));
        orows.push(eqRow('Probability = 1 / (1 + e^-z), clamped', r.odds_probability.toFixed(4), true));
        dialog.appendChild(el('section', { class: 'detail-section' },
          el('h3', { text: 'Launch odds, summed in the open' }),
          el('div', { class: 'equation' }, orows),
          el('p', { class: 'sub', text: 'The category term reads the snapshot’s own record: ' + r.odds_features.cat_k + ' of ' + r.odds_features.cat_n + ' protocols in ' + (r.category || 'Uncategorized') + ' record a token, a smoothed rate of ' + r.odds_features.cat_rate.toFixed(2) + '. The fit was validated out-of-sample before it shipped (Brier ' + DATA.odds_model.validation.fitted_brier.toFixed(3) + ' against the hand score’s ' + DATA.odds_model.validation.hand_brier.toFixed(3) + '); the age term uses ' + DATA.odds_model.age_impute_days + ' days where no listing date is recorded.' + survLine(r) })));
      } else {
        var parts = [
          ['Tracked & tokenless', r.launch_parts.base], ['Scale (log TVL)', r.launch_parts.scale],
          ['Tokenless age', r.launch_parts.age], ['7-day momentum', r.launch_parts.momentum], ['Chain spread', r.launch_parts.spread]];
        dialog.appendChild(el('section', { class: 'detail-section' },
          el('h3', { text: 'Launch score, part by part' }),
          el('div', { class: 'parts' }, parts.map(function (p) {
            return el('div', { class: 'prow' }, el('span', { text: p[0] }),
              el('span', { class: 'bar scorebar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.min(100, p[1] * 4) + '%' })),
              el('b', { text: p[1].toFixed(1) }));
          }))));
      }
      var oneIn = Math.max(1, Math.round(r.implied_value_usd / f.cost_usd));
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', null, 'Farm verdict: ', el('span', { class: 'verdict ' + f.verdict, text: f.verdict.toUpperCase() })),
        el('div', { class: 'equation' },
          eqRow('Gas: ' + f.gas_units + ' transactions on ' + f.chain + ' at ' + fmtMoney(f.gas_per_tx_usd), fmtMoney(f.gas_usd)),
          eqRow('Capital idle: ' + fmtUsd(f.capital_usd) + ' at ' + (M.farm_opportunity_rate * 100).toFixed(0) + '% for ' + f.hold_days + ' days', fmtMoney(f.opportunity_usd)),
          eqRow('Plan cost', fmtMoney(f.cost_usd)),
          eqRow('Plan time', f.hours.toFixed(1) + ' hours over ' + f.weeks + ' weeks'),
          eqRow('Breakeven capture = cost / implied value', fmtBe(f.breakeven_pct) + ' (1 in ' + oneIn.toLocaleString('en-US') + ')'),
          eqRow('Net if this wallet captures ' + (M.farm_reference_capture * 100) + '% of the launch', fmtMoney(f.net_at_reference_usd) + ' (' + fmtMoney(f.net_per_hour_usd) + '/h)', true)),
        el('p', { class: 'sub', text: f.verdict === 'farm'
          ? 'The plan pays for itself if this wallet captures at most ' + M.farm_max_breakeven_pct + '% of the launch it plays for — a small wallet’s plausible share. The arithmetic is above; the plan is below.'
          : f.verdict === 'thin'
            ? 'The plan only pays if this wallet captures more than ' + M.farm_max_breakeven_pct + '% of the launch (up to the ' + M.thin_max_breakeven_pct + '% thin limit) — possible, not plausible enough to call a farm. The usual cause is mainnet gas or floor-level odds.'
            : 'The plan needs this wallet to capture over ' + M.thin_max_breakeven_pct + '% of the launch just to break even. Skip it: the same hours earn more on a cheaper chain or a stronger row.' })));
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: 'Farm plan' }),
        el('ol', { class: 'steps' }, r.farm_steps.map(function (s) {
          var at = s.indexOf(' Cost: ');
          var action = at >= 0 ? s.slice(0, at) : s;
          var tail = at >= 0 ? s.slice(at + 1) : '';
          return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
        }))));
    } else if (kind === 'live') {
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: 'Already trading' }),
        el('div', { class: 'equation' },
          eqRow('TVL', fmtUsd(r.tvl_usd)), eqRow('Market cap', fmtUsd(r.mcap_usd)),
          eqRow('Mcap / TVL', r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(3) + 'x' : 'n/a'),
          eqRow('7-day TVL change', fmtPct(r.change_7d))),
        el('p', { class: 'sub', text: (r.symbol ? 'Its token trades as ' + r.symbol + '. ' : '') + 'The radar does not rank it: a launch already happened here. Its market-cap / TVL is one of the readings the board’s size curve is fitted on, and one of the held-out tests’ ground truths.' })));
    } else {
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: 'Why it is not ranked' }),
        el('div', { class: 'equation' }, eqRow('TVL', fmtUsd(r.tvl_usd)), eqRow('Category', r.category || 'Uncategorized')),
        el('p', { class: 'sub', text: r.name + ' records no token of its own, but it is ' + r.reason + '. Farming it is farming the parent token’s product, so the radar sets it aside and says so, rather than ranking it as a launch to come.' })));
    }
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(evidenceCards());
    shell.appendChild(accountingStrip());
    shell.appendChild(topBoard());
    shell.appendChild(modelPanel());
    shell.appendChild(evidencePanel());
    shell.appendChild(controls());
    tableHost = el('div');
    shell.appendChild(tableHost);
    shell.appendChild(el('footer', { class: 'foot' },
      el('p', { text: 'Data: ' + DATA.source + '. The snapshot is sealed, and this page renders with no network from the data file beside it.' }),
      el('p', { text: 'Implied value is this entry’s model, stated in full above, never a quote of what a token will trade at. Farm plans are starting points: check the protocol’s own page first.' })));
    app.appendChild(shell);
    if (!dialog.isConnected) app.appendChild(dialog);
    renderTable();
    app.setAttribute('aria-busy', 'false');
    if (state.at === 'board') {
      var tbl = app.querySelector('table');
      if (tbl) tbl.scrollIntoView();
    }
    if (state.selected) {
      var kind = findRow('board', state.selected) ? 'board' : findRow('live', state.selected) ? 'live' : 'aside';
      openDetail(kind, state.selected);
    }
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog.open) dialog.close(); });
})();
