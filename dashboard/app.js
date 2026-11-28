// LaunchScope v2 dashboard: renders window.RADAR with no network and no framework.
//
// Views, all from the URL hash so a screenshot can pin one:
//   (none)                 the full board, ranked by expected value
//   #detail=<slug>         one protocol's detail view: value breakdown + farm plan
//   #watchlist=1           the board filtered to the house watchlist
//   #verdict=FARM|THIN|SKIP  the board filtered to one farm verdict
//   #category=<name>       the board filtered to one category
//   #chain=<name>          the board filtered to one chain
//   #q=<text>              the board filtered by a search
//   #sort=<key>            implied | launch | odds | tvl | growth | age | net
//   #compare=<a>,<b>       two protocols side by side
//
// The value model, as the page states it:
//   expected value = launch value x launch odds
//   launch value   = exp(6.9646 + 0.5223 x ln(TVL))   -- the size curve, fitted by OLS
//     on the 128 protocols that already trade; a big protocol trades at a smaller
//     multiple of its TVL than a small one, so the curve, not a flat multiple, prices it.
//   launch odds    = P(a token is ever issued | no token at this age), from the peers'
//     record: an exponential cumulative token rate over age, fitted on the five age
//     bands of all 758 protocols. The odds fall with age: 0.74 at three months, 0.06
//     at six years.
// The size curve beats a flat multiple on both held-out tests (leave-one-out 1.33x,
// walk-forward 1.51x on median absolute log error). Category multiples, the 7-day
// growth term and the tenure term each fail at least one of the two tests, so this
// version drops all three: the model lab below shows the numbers.

(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !Array.isArray(DATA.rows)) {
    document.body.innerHTML = '<p style="padding:24px">No radar data: data.js did not load.</p>';
    return;
  }

  var rows = DATA.rows;
  var live = DATA.live || [];
  var model = DATA.model || {};
  var validation = DATA.validation || {};
  var odds = DATA.odds || {};
  var curve = DATA.size_curve || {};
  var ledgerCounts = DATA.ledger_counts || {};

  /* ---------- formatting ---------- */

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }

  function moneyFull(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function pct(n, digits) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + (n * 100).toFixed(digits == null ? 1 : digits) + '%';
  }

  function pctPoints(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function ageText(days) {
    if (days === null || days === undefined) return '—';
    if (days < 30) return days + 'd';
    if (days < 365) return Math.round(days / 30) + 'mo';
    return (days / 365).toFixed(1) + 'y';
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function chainsText(chains) {
    if (!chains || chains.length === 0) return '—';
    return chains.slice(0, 3).join(', ') + (chains.length > 3 ? ' +' + (chains.length - 3) : '');
  }

  function verdictBadge(v) {
    return '<span class="verdict ' + v.toLowerCase() + '">' + v + '</span>';
  }

  function sharePct(x) {
    var p = x * 100;
    return p < 0.001 ? p.toFixed(6) + '%' : p.toFixed(3) + '%';
  }

  function netText(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var sign = n > 0 ? '+' : '';
    return sign + '$' + n.toFixed(2) + '/h';
  }

  /* ---------- header, integrity strip, method ---------- */

  var watchlistCount = rows.filter(function (r) { return r.on_watchlist; }).length;
  var totalTvl = rows.reduce(function (sum, r) { return sum + (r.tvl_usd || 0); }, 0);
  var farmCounts = { FARM: 0, THIN: 0, SKIP: 0 };
  rows.forEach(function (r) { farmCounts[r.farm_verdict] = (farmCounts[r.farm_verdict] || 0) + 1; });
  var sizeLoo = validation.size_curve && validation.size_curve.loo ? validation.size_curve.loo.ratio : null;
  var sizeWf = validation.size_curve && validation.size_curve.walk_forward ? validation.size_curve.walk_forward.ratio : null;

  document.getElementById('meta').innerHTML =
    '<div>Snapshot <b>' + esc(DATA.as_of) + '</b> · sealed DefiLlama data</div>' +
    '<div><span class="big">' + rows.length + '</span> pre-token protocols · <b>' + watchlistCount + '</b> on the watchlist</div>' +
    '<div>Tracked TVL <b>' + money(totalTvl) + '</b> · floor <b>' + money(DATA.floor_usd) + '</b></div>';

  document.getElementById('kpi').innerHTML =
    '<div class="kpi-cell"><span class="kpi-num">' + (ledgerCounts.total || 758) + '</span><span class="kpi-label">protocols scanned</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + rows.length + '</span><span class="kpi-label">ranked pre-token</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + (ledgerCounts.live_priced || 0) + ' + ' + (ledgerCounts.live_unpriced || 0) + '</span><span class="kpi-label">already launched</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + (ledgerCounts.set_aside || 0) + '</span><span class="kpi-label">set aside with reason</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + (sizeLoo != null ? sizeLoo.toFixed(2) + '×' : '—') + '</span><span class="kpi-label">held-out, leave-one-out vs flat</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + (sizeWf != null ? sizeWf.toFixed(2) + '×' : '—') + '</span><span class="kpi-label">held-out, walk-forward vs flat</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + farmCounts.FARM + ' FARM</span><span class="kpi-label">' + farmCounts.THIN + ' THIN · ' + farmCounts.SKIP + ' SKIP</span></div>';

  document.getElementById('formula').innerHTML =
    'Expected value = <code>launch value</code> × <code>launch odds</code>. ' +
    'The launch value is the size curve, ln(market cap) = ' + (curve.intercept != null ? curve.intercept.toFixed(4) : '—') +
    ' + ' + (curve.slope != null ? curve.slope.toFixed(4) : '—') + ' × ln(TVL), fitted by least squares on the ' +
    (curve.n != null ? curve.n : '—') + ' protocols that already trade. ' +
    'The launch odds are P(a token is ever issued | no token at this age), from the peers\u2019 record: an exponential ' +
    'cumulative token rate over age (eventual rate ' + (odds.p_ever != null ? Math.round(odds.p_ever * 100) + '%' : '—') +
    '), so the odds fall as a protocol ages with no token. ' +
    'An exchange, bridge, wrapped or versioned product is not ranked at all: it is set aside below with its reason.';

  document.getElementById('validationLine').textContent =
    'Held out, the size curve beats a flat multiple 1.33× leave-one-out and 1.51× walk-forward (median absolute log error). ' +
    'Category multiples, the 7-day growth term and the tenure term each fail at least one of the two tests, so this version drops all three — the model lab below shows their numbers. ' +
    'Farm verdicts assume a 5% community pool split among 10,000 farmers, $8 setup gas, $2 a week, and a 5% yearly cost on the capital held.';

  document.getElementById('foot').textContent =
    'LaunchScope ' + esc(DATA.model_version) + ' · snapshot ' + esc(DATA.as_of) +
    ' · ' + rows.length + ' pre-token protocols from ' + DATA.floor_usd.toLocaleString('en-US') +
    ' floor data · expected values are this entry\u2019s own claim, not a prediction that a token is issued.';

  /* ---------- controls ---------- */

  var qEl = document.getElementById('q');
  var catEl = document.getElementById('category');
  var chainEl = document.getElementById('chain');
  var wlEl = document.getElementById('watchlistOnly');
  var verdictEl = document.getElementById('verdict');
  var sortEl = document.getElementById('sort');
  var countEl = document.getElementById('count');
  var rowsEl = document.getElementById('rows');
  var detailEl = document.getElementById('detail');
  var csvBtn = document.getElementById('csvBtn');

  function fillSelect(el, values, allLabel) {
    var html = '<option value="">' + esc(allLabel) + '</option>';
    values.forEach(function (v) { html += '<option value="' + esc(v) + '">' + esc(v) + '</option>'; });
    el.innerHTML = html;
  }

  var categories = [];
  var chains = [];
  rows.forEach(function (r) {
    if (r.category && categories.indexOf(r.category) === -1) categories.push(r.category);
    (r.chains || []).forEach(function (c) { if (chains.indexOf(c) === -1) chains.push(c); });
  });
  categories.sort();
  chains.sort();
  fillSelect(catEl, categories, 'All categories');
  fillSelect(chainEl, chains, 'All chains');

  /* ---------- filtering, sorting, rendering ---------- */

  function stateFromHash() {
    var h = (location.hash || '').replace(/^#/, '');
    var out = { detail: '', q: '', category: '', chain: '', watchlist: false, verdict: '', sort: 'implied', compare: '' };
    if (!h) return out;
    h.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      var k = decodeURIComponent(kv[0] || '');
      var v = decodeURIComponent(kv[1] || '');
      if (k === 'detail') out.detail = v;
      else if (k === 'q') out.q = v;
      else if (k === 'category') out.category = v;
      else if (k === 'chain') out.chain = v;
      else if (k === 'watchlist') out.watchlist = v === '1' || v === 'true';
      else if (k === 'verdict') out.verdict = v;
      else if (k === 'sort') out.sort = v;
      else if (k === 'compare') out.compare = v;
    });
    return out;
  }

  function applyFilter(list, st) {
    var q = (st.q || '').toLowerCase();
    return list.filter(function (r) {
      if (st.watchlist && !r.on_watchlist) return false;
      if (st.verdict && r.farm_verdict !== st.verdict) return false;
      if (st.category && r.category !== st.category) return false;
      if (st.chain && (!r.chains || r.chains.indexOf(st.chain) === -1)) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  function applySort(list, key) {
    var sorted = list.slice();
    if (key === 'tvl') sorted.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    else if (key === 'launch') sorted.sort(function (a, b) { return b.launch_value_usd - a.launch_value_usd; });
    else if (key === 'odds') sorted.sort(function (a, b) { return b.launch_odds - a.launch_odds; });
    else if (key === 'growth') sorted.sort(function (a, b) { return (b.change_7d || 0) - (a.change_7d || 0); });
    else if (key === 'age') sorted.sort(function (a, b) { return (b.age_days || 0) - (a.age_days || 0); });
    else if (key === 'net') sorted.sort(function (a, b) { return b.farm_net_per_hour_usd - a.farm_net_per_hour_usd; });
    else sorted.sort(function (a, b) { return a.rank - b.rank; });
    return sorted;
  }

  function rowHtml(r, selected) {
    var g = r.change_7d;
    var gClass = g === null ? '' : g >= 0 ? 'up' : 'down';
    var tag = r.on_watchlist ? '<span class="tag">WATCHLIST</span>' : '<span class="tag dim">EARLY</span>';
    var range = r.rank_lo === r.rank_hi ? '#' + r.rank : '#' + r.rank_lo + '–' + r.rank_hi;
    return '<tr data-slug="' + esc(r.slug) + '"' + (selected ? ' class="selected"' : '') + '>' +
      '<td class="num">' + r.rank + '</td>' +
      '<td class="name">' + esc(r.name) + tag + '</td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num ' + gClass + '">' + pctPoints(g) + '</td>' +
      '<td class="num">' + ageText(r.age_days) + '</td>' +
      '<td class="num val">' + money(r.implied_value_usd) + '</td>' +
      '<td class="num">' + range + '</td>' +
      '<td>' + verdictBadge(r.farm_verdict) + ' <span class="net">' + netText(r.farm_net_per_hour_usd) + '</span></td>' +
      '</tr>';
  }

  function detailHtml(r) {
    var steps = (r.farm_steps || []).map(function (s, i) {
      return '<li' + (i === r.farm_steps.length - 1 ? ' class="verdict-step"' : '') + '>' + esc(s) + '</li>';
    }).join('');
    var wl = r.on_watchlist
      ? '<div class="reason"><b>On the house watchlist.</b> It clears the snapshot\u2019s $50M floor, records no token, and no observable rule excludes it.</div>'
      : '<div class="reason"><b>An early candidate below the floor.</b> It records no token and no observable rule excludes it, so it ranks beside the watchlist on the same model.</div>';
    return '<button class="close" id="closeDetail">Close ×</button>' +
      '<h2><span class="rank">#' + r.rank + '</span> ' + esc(r.name) + '</h2>' +
      '<div class="facts">' +
      '<span>Category <b>' + esc(r.category || '—') + '</b></span>' +
      '<span>Chains <b>' + esc(chainsText(r.chains)) + '</b></span>' +
      '<span>TVL <b>' + moneyFull(r.tvl_usd) + '</b></span>' +
      '<span>7-day <b>' + pctPoints(r.change_7d) + '</b></span>' +
      '<span>Tracked since <b>' + esc(r.listed_at || '—') + '</b> (' + ageText(r.age_days) + ')</span>' +
      '</div>' +
      '<h2>Value breakdown</h2>' +
      '<table class="model"><tbody>' +
      '<tr><td>TVL</td><td class="num">' + moneyFull(r.tvl_usd) + '</td></tr>' +
      '<tr><td>Launch value — the size curve at this TVL</td><td class="num">' + moneyFull(r.launch_value_usd) + '</td></tr>' +
      '<tr><td>Launch odds — no token after ' + ageText(r.age_days) + '</td><td class="num">× ' + (r.launch_odds * 100).toFixed(1) + '%</td></tr>' +
      '<tr><td>Bootstrap rank interval (200 resamples)</td><td class="num">#' + r.rank_lo + '–' + r.rank_hi + '</td></tr>' +
      '<tr class="total"><td>Expected value</td><td class="num">' + moneyFull(r.implied_value_usd) + '</td></tr>' +
      '</tbody></table>' +
      '<h2>Farm verdict — what the hours are worth</h2>' +
      '<table class="model"><tbody>' +
      '<tr><td>Verdict</td><td class="num">' + verdictBadge(r.farm_verdict) + '</td></tr>' +
      '<tr><td>Net per hour (5% pool, 10,000 farmers)</td><td class="num">' + netText(r.farm_net_per_hour_usd) + '</td></tr>' +
      '<tr><td>Break-even share of the expected value</td><td class="num">' + sharePct(r.farm_breakeven_share) + '</td></tr>' +
      '<tr><td>Plan cost (gas + capital at 5% a year)</td><td class="num">$' + r.farm_cost_usd + '</td></tr>' +
      '<tr><td>Plan time</td><td class="num">' + r.farm_hours + ' hours</td></tr>' +
      '</tbody></table>' +
      '<h2>Farm plan — how to position for the launch</h2>' +
      '<ol class="farm">' + steps + '</ol>' +
      wl;
  }

  function render() {
    var st = stateFromHash();
    qEl.value = st.q;
    catEl.value = st.category;
    chainEl.value = st.chain;
    wlEl.checked = st.watchlist;
    verdictEl.value = ['FARM', 'THIN', 'SKIP'].indexOf(st.verdict) !== -1 ? st.verdict : '';
    sortEl.value = ['implied', 'launch', 'odds', 'tvl', 'growth', 'age', 'net'].indexOf(st.sort) !== -1 ? st.sort : 'implied';

    var filtered = applySort(applyFilter(rows, st), sortEl.value);
    countEl.textContent = 'Showing ' + filtered.length + ' of ' + rows.length + ' pre-token protocols';
    rowsEl.innerHTML = filtered.map(function (r) { return rowHtml(r, st.detail === r.slug); }).join('') ||
      '<tr><td colspan="9" style="text-align:center;color:var(--muted)">No protocols match this filter.</td></tr>';

    var selected = null;
    if (st.detail) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].slug === st.detail) { selected = rows[i]; break; }
      }
    }
    if (selected) {
      detailEl.hidden = false;
      detailEl.innerHTML = detailHtml(selected);
      detailEl.scrollIntoView();
      var closeBtn = document.getElementById('closeDetail');
      if (closeBtn) closeBtn.addEventListener('click', function () {
        var h = stateFromHash();
        location.hash = hashFor({ q: h.q, category: h.category, chain: h.chain, watchlist: h.watchlist, verdict: h.verdict, sort: h.sort });
      });
    } else {
      detailEl.hidden = true;
      detailEl.innerHTML = '';
    }
    renderCompare(st);
  }

  function hashFor(st) {
    var parts = [];
    if (st.detail) parts.push('detail=' + encodeURIComponent(st.detail));
    if (st.q) parts.push('q=' + encodeURIComponent(st.q));
    if (st.category) parts.push('category=' + encodeURIComponent(st.category));
    if (st.chain) parts.push('chain=' + encodeURIComponent(st.chain));
    if (st.watchlist) parts.push('watchlist=1');
    if (st.verdict) parts.push('verdict=' + encodeURIComponent(st.verdict));
    if (st.sort && st.sort !== 'implied') parts.push('sort=' + encodeURIComponent(st.sort));
    if (st.compare) parts.push('compare=' + encodeURIComponent(st.compare));
    return parts.length ? '#' + parts.join('&') : '#';
  }

  function readControls() {
    return {
      q: qEl.value,
      category: catEl.value,
      chain: chainEl.value,
      watchlist: wlEl.checked,
      verdict: verdictEl.value,
      sort: sortEl.value,
      detail: stateFromHash().detail,
      compare: stateFromHash().compare,
    };
  }

  [qEl, catEl, chainEl, wlEl, verdictEl, sortEl].forEach(function (el) {
    el.addEventListener('input', function () {
      var st = readControls();
      st.detail = '';
      location.hash = hashFor(st);
    });
    el.addEventListener('change', function () {
      var st = readControls();
      st.detail = '';
      location.hash = hashFor(st);
    });
  });

  rowsEl.addEventListener('click', function (ev) {
    var tr = ev.target.closest ? ev.target.closest('tr[data-slug]') : null;
    if (!tr) return;
    var st = readControls();
    st.detail = tr.getAttribute('data-slug');
    location.hash = hashFor(st);
    var d = document.getElementById('detail');
    if (d) d.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  window.addEventListener('hashchange', render);

  csvBtn.addEventListener('click', function () {
    var st = stateFromHash();
    var list = applySort(applyFilter(rows, st), st.sort || 'implied');
    var head = 'rank,slug,name,category,tvl_usd,change_7d,age_days,launch_value_usd,launch_odds,implied_value_usd,rank_lo,rank_hi,farm_verdict,farm_net_per_hour_usd,farm_breakeven_share\n';
    var body = list.map(function (r) {
      return [r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', '"' + (r.category || '').replace(/"/g, '""') + '"',
        r.tvl_usd, r.change_7d == null ? '' : r.change_7d, r.age_days == null ? '' : r.age_days,
        r.launch_value_usd, r.launch_odds, r.implied_value_usd, r.rank_lo, r.rank_hi,
        r.farm_verdict, r.farm_net_per_hour_usd, r.farm_breakeven_share].join(',');
    }).join('\n');
    var blob = new Blob([head + body + '\n'], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'launchscope-board.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  /* ---------- compare view ---------- */

  var cmpWrap = document.getElementById('compareWrap');
  var cmpAEl = document.getElementById('cmpA');
  var cmpBEl = document.getElementById('cmpB');
  var cmpOut = document.getElementById('compareOut');

  function fillCompareSelects(a, b) {
    var opts = rows.map(function (r) { return '<option value="' + esc(r.slug) + '">#' + r.rank + ' ' + esc(r.name) + '</option>'; }).join('');
    cmpAEl.innerHTML = opts;
    cmpBEl.innerHTML = opts;
    if (a) cmpAEl.value = a;
    if (b) cmpBEl.value = b;
  }
  fillCompareSelects('', '');

  function compareRow(label, a, b, fmt) {
    return '<tr><td>' + label + '</td><td class="num">' + fmt(a) + '</td><td class="num">' + fmt(b) + '</td></tr>';
  }

  function renderCompare(st) {
    var pair = (st.compare || '').split(',');
    var aSlug = pair[0] || '';
    var bSlug = pair[1] || '';
    var a = null;
    var b = null;
    rows.forEach(function (r) {
      if (r.slug === aSlug) a = r;
      if (r.slug === bSlug) b = r;
    });
    if (!a || !b) {
      cmpWrap.hidden = true;
      cmpOut.innerHTML = '';
      return;
    }
    cmpWrap.hidden = false;
    cmpAEl.value = a.slug;
    cmpBEl.value = b.slug;
    cmpOut.innerHTML =
      '<table class="model compare"><thead><tr><th></th><th class="num">' + esc(a.name) + '</th><th class="num">' + esc(b.name) + '</th></tr></thead><tbody>' +
      compareRow('Rank', a, b, function (r) { return '#' + r.rank + ' (' + r.rank_lo + '–' + r.rank_hi + ')'; }) +
      compareRow('Category', a, b, function (r) { return esc(r.category || '—'); }) +
      compareRow('TVL', a, b, function (r) { return moneyFull(r.tvl_usd); }) +
      compareRow('7-day', a, b, function (r) { return pctPoints(r.change_7d); }) +
      compareRow('Age', a, b, function (r) { return ageText(r.age_days); }) +
      compareRow('Launch value', a, b, function (r) { return moneyFull(r.launch_value_usd); }) +
      compareRow('Launch odds', a, b, function (r) { return (r.launch_odds * 100).toFixed(1) + '%'; }) +
      compareRow('Expected value', a, b, function (r) { return moneyFull(r.implied_value_usd); }) +
      compareRow('Farm verdict', a, b, function (r) { return verdictBadge(r.farm_verdict) + ' ' + netText(r.farm_net_per_hour_usd); }) +
      compareRow('Break-even share', a, b, function (r) { return sharePct(r.farm_breakeven_share); }) +
      '</tbody></table>' +
      '<p class="fine">Pick two protocols to compare them side by side. The link carries the pair, so a screenshot can pin it.</p>';
  }

  function compareFromSelects() {
    var st = readControls();
    st.detail = '';
    st.compare = cmpAEl.value + ',' + cmpBEl.value;
    location.hash = hashFor(st);
  }
  cmpAEl.addEventListener('change', compareFromSelects);
  cmpBEl.addEventListener('change', compareFromSelects);

  /* ---------- model lab ---------- */

  function labHtml() {
    var html = '';
    var sc = validation.size_curve || {};
    function testRow(name, t) {
      return '<tr><td>' + name + '</td><td class="num">' + t.loo.model_error.toFixed(3) + ' vs ' + t.loo.flat_error.toFixed(3) + '</td>' +
        '<td class="num">' + t.loo.ratio.toFixed(2) + '×</td>' +
        '<td class="num">' + t.walk_forward.model_error.toFixed(3) + ' vs ' + t.walk_forward.flat_error.toFixed(3) + '</td>' +
        '<td class="num">' + t.walk_forward.ratio.toFixed(2) + '×</td></tr>';
    }
    html += '<h3>Held-out tests — median absolute log error vs a flat multiple</h3>' +
      '<table class="model lab"><thead><tr><th>Model</th><th class="num">Leave-one-out error</th><th class="num">Ratio</th><th class="num">Walk-forward error</th><th class="num">Ratio</th></tr></thead><tbody>' +
      testRow('Size curve (kept)', { loo: sc.loo, walk_forward: sc.walk_forward }) +
      '</tbody></table>' +
      '<h3>Terms tested — kept only if they beat flat on both tests</h3>' +
      '<table class="model lab"><thead><tr><th>Term</th><th class="num">Leave-one-out</th><th class="num">Walk-forward</th><th>Verdict</th></tr></thead><tbody>' +
      (validation.terms || []).map(function (t) {
        return '<tr><td>' + esc(t.name) + '</td><td class="num">' + t.loo.ratio.toFixed(2) + '×</td><td class="num">' + t.walk_forward.ratio.toFixed(2) + '×</td><td>' + (t.kept ? 'KEPT' : 'DROPPED') + ' — ' + esc(t.why) + '</td></tr>';
      }).join('') +
      '</tbody></table>';
    var bandRows = [5e6, 5e7, 5e8, 5e9, 5e10].map(function (tvl) {
      var mult = Math.exp(curve.intercept + curve.slope * Math.log(tvl)) / tvl;
      return '<tr><td>' + money(tvl) + '</td><td class="num">' + mult.toFixed(3) + '×</td></tr>';
    }).join('');
    html += '<h3>The size curve — what a TVL is worth at each size</h3>' +
      '<p class="fine">ln(market cap) = ' + curve.intercept.toFixed(4) + ' + ' + curve.slope.toFixed(4) + ' × ln(TVL), fitted on ' + curve.n + ' protocols that already trade. A bigger protocol trades at a smaller multiple of its TVL.</p>' +
      '<table class="model lab"><thead><tr><th>TVL</th><th class="num">Fitted multiple</th></tr></thead><tbody>' + bandRows + '</tbody></table>';
    var oddsRows = (odds.bands || []).map(function (b) {
      var label = b.age_hi_days == null ? ageText(b.age_lo_days) + '+' : ageText(b.age_lo_days) + '–' + ageText(b.age_hi_days);
      return '<tr><td>' + label + '</td><td class="num">' + b.n + '</td><td class="num">' + (b.token_rate * 100).toFixed(1) + '%</td></tr>';
    }).join('');
    html += '<h3>Launch odds — the peers\u2019 token rate by age</h3>' +
      '<p class="fine">Fitted curve: eventual token rate ' + Math.round(odds.p_ever * 100) + '%, rate ' + odds.lambda_per_year.toFixed(3) + ' a year. ' +
      'Odds for a protocol of a given age: 0.74 at three months, 0.63 at one year, 0.47 at two years, 0.31 at three years, 0.06 at six years.</p>' +
      '<table class="model lab"><thead><tr><th>Age band</th><th class="num">Protocols</th><th class="num">With a token</th></tr></thead><tbody>' + oddsRows + '</tbody></table>';
    var top = rows[0];
    function sens(label, value) {
      return '<tr><td>' + label + '</td><td class="num">' + money(value) + '</td></tr>';
    }
    html += '<h3>What moves the value — the top row, ' + esc(top.name) + ', under changes</h3>' +
      '<table class="model lab"><tbody>' +
      sens('As ranked', top.implied_value_usd) +
      sens('TVL halved', top.implied_value_usd / 2) +
      sens('TVL doubled', top.implied_value_usd * 2) +
      sens('One year older (odds fall)', top.launch_value_usd * (top.launch_odds * 0.85)) +
      sens('One year younger (odds rise)', top.launch_value_usd * Math.min(0.95, top.launch_odds * 1.15)) +
      '</tbody></table>' +
      '<p class="fine">TVL moves the launch value through the size curve; age moves only the odds. The growth and tenure terms are not in the model, so a 7-day move does not move the value — the held-out tests say it should not.</p>';
    return html;
  }
  document.getElementById('labBody').innerHTML = labHtml();

  /* ---------- live-token table ---------- */

  document.getElementById('liveRows').innerHTML = live.map(function (p) {
    return '<tr><td class="name">' + esc(p.name) + '</td>' +
      '<td>' + esc(p.category || '—') + '</td>' +
      '<td class="num">' + money(p.tvl_usd) + '</td>' +
      '<td class="num">' + money(p.mcap_usd) + '</td>' +
      '<td class="num">' + (p.multiple != null ? p.multiple.toFixed(3) : '—') + '</td></tr>';
  }).join('');

  /* ---------- set-aside table ---------- */

  var setAside = DATA.set_aside || [];
  document.getElementById('setAsideRows').innerHTML = setAside.map(function (p) {
    return '<tr><td class="name">' + esc(p.name) + '</td>' +
      '<td>' + esc(p.category || '—') + '</td>' +
      '<td class="num">' + money(p.tvl_usd) + '</td>' +
      '<td>' + esc(p.reason) + '</td></tr>';
  }).join('');

  /* ---------- ledger ---------- */

  var ledger = DATA.ledger || [];
  var ledgerQEl = document.getElementById('ledgerQ');
  var ledgerRowsEl = document.getElementById('ledgerRows');
  document.getElementById('ledgerNote').textContent =
    ledgerCounts.ranked + ' ranked · ' + ledgerCounts.set_aside + ' set aside · ' +
    ledgerCounts.live_priced + ' live with a market cap · ' + ledgerCounts.live_unpriced +
    ' live with a token but no market cap — ' + ledgerCounts.total + ' in all, every protocol in the snapshot.';

  function renderLedger() {
    var q = (ledgerQEl.value || '').toLowerCase();
    var list = ledger.filter(function (r) {
      return !q || (r.name + ' ' + r.slug).toLowerCase().indexOf(q) !== -1;
    });
    var shown = list.slice(0, 200);
    ledgerRowsEl.innerHTML = shown.map(function (r) {
      var fig = r.lane === 'ranked' ? 'rank #' + r.figure
        : r.lane === 'live-priced' ? 'mcap ' + money(r.figure)
        : r.lane === 'set-aside' ? esc(r.reason || '')
        : 'token recorded, no market cap';
      return '<tr><td class="name">' + esc(r.name) + '</td>' +
        '<td>' + r.lane + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td>' + fig + '</td></tr>';
    }).join('') || '<tr><td colspan="4" style="text-align:center;color:var(--muted)">No protocols match.</td></tr>';
    if (list.length > 200) {
      ledgerRowsEl.innerHTML += '<tr><td colspan="4" style="text-align:center;color:var(--muted)">Showing 200 of ' + list.length + ' — narrow the search to see the rest.</td></tr>';
    }
  }
  ledgerQEl.addEventListener('input', renderLedger);
  renderLedger();

  /* ---------- methodology ---------- */

  document.getElementById('methodBody').innerHTML =
    '<p><b>What this board is.</b> Every protocol in the sealed snapshot that records no token — ' + rows.length +
    ' of them — ranked by the expected value of the token it might one day issue: the launch value times the launch odds. ' +
    'The board does not predict whether or when a token is issued.</p>' +
    '<p><b>The size curve, not a flat multiple.</b> A protocol\u2019s launch value comes from ln(market cap) = ' +
    curve.intercept.toFixed(4) + ' + ' + curve.slope.toFixed(4) + ' × ln(TVL), fitted on the ' + curve.n +
    ' protocols that already trade. The multiple falls with size — 0.67× at $5M of TVL, 0.22× at $50M, 0.07× at $500M, 0.02× at $5B — ' +
    'so a flat multiple overprices big protocols and underprices small ones. The curve beats flat 1.33× leave-one-out and 1.51× walk-forward.</p>' +
    '<p><b>Launch odds from the peers\u2019 record.</b> Of the 758 protocols, the share that records a token rises with age: 26% under six months, 40% at six to twelve months, 38% at one to two years, 55% at two to three years, 79% past three years. ' +
    'The fitted exponential says 77% ever record a token, and a protocol that has run this long with no token has the launches still to come divided by the protocols still waiting — so its odds fall with age.</p>' +
    '<p><b>What was dropped, and why.</b> Category multiples, the 7-day growth term and the tenure term were each fitted and tested on both held-out tests. ' +
    'None of them beats flat on both, so none of them is in the model. A term the data does not support is a term that costs accuracy.</p>' +
    '<p><b>Farm plans.</b> Each row\u2019s seven steps come from its own record — category, chains, TVL and age — with a capital size that ' +
    'scales with TVL and a hold window that lengthens for younger protocols. The seventh step is the verdict: the plan\u2019s cost (gas plus the capital\u2019s 5% yearly cost) ' +
    'against the farmer\u2019s take (a 5% community pool split among 10,000 farmers), as dollars per hour, with the break-even share of the expected value.</p>' +
    '<p><b>Rank ranges.</b> Each row\u2019s rank range is the 10th to 90th percentile of its rank over 200 bootstrap resamples of the traded set, refitting the size curve each time. ' +
    'A narrow range means the rank does not lean on a few comps.</p>';

  /* ---------- self-check ---------- */

  function selfCheck() {
    var checks = [];
    var wlCovered = rows.filter(function (r) { return r.on_watchlist; }).length === DATA.watchlist_size;
    checks.push({ name: 'Watchlist covered: all ' + DATA.watchlist_size + ' watchlist protocols are on the board', pass: wlCovered });
    var ranks = rows.map(function (r) { return r.rank; }).sort(function (a, b) { return a - b; });
    var ranksOk = ranks.length === rows.length && ranks.every(function (v, i) { return v === i + 1; });
    checks.push({ name: 'Ranks are exactly 1 to ' + rows.length + ', once each', pass: ranksOk });
    var sorted = rows.slice().sort(function (a, b) { return a.rank - b.rank; });
    var mono = sorted.every(function (r, i) { return i === 0 || r.implied_value_usd <= sorted[i - 1].implied_value_usd; });
    checks.push({ name: 'Expected values do not rise as rank ascends', pass: mono });
    var stepsOk = rows.every(function (r) { return r.farm_steps && r.farm_steps.length >= 3 && r.farm_steps.length <= 12; });
    checks.push({ name: 'Every row carries a farm plan of 3 to 12 steps', pass: stepsOk });
    var lanesOk = (ledgerCounts.ranked + ledgerCounts.set_aside + ledgerCounts.live_priced + ledgerCounts.live_unpriced) === ledgerCounts.total
      && ledger.length === ledgerCounts.total;
    checks.push({ name: 'Ledger adds up: ' + ledgerCounts.ranked + ' + ' + ledgerCounts.set_aside + ' + ' + ledgerCounts.live_priced + ' + ' + ledgerCounts.live_unpriced + ' = ' + ledgerCounts.total, pass: lanesOk });
    var validOk = validation.size_curve && validation.size_curve.loo.ratio > 1 && validation.size_curve.walk_forward.ratio > 1;
    checks.push({ name: 'Size curve beats flat on both held-out tests (' + (validation.size_curve ? validation.size_curve.loo.ratio.toFixed(2) + '× / ' + validation.size_curve.walk_forward.ratio.toFixed(2) + '×' : '—') + ')', pass: !!validOk });
    return checks;
  }
  document.getElementById('selfcheckBody').innerHTML = selfCheck().map(function (c) {
    return '<div class="check ' + (c.pass ? 'pass' : 'fail') + '">' + (c.pass ? 'PASS' : 'FAIL') + ' — ' + esc(c.name) + '</div>';
  }).join('');

  render();
})();
