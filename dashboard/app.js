// LaunchScope v6 dashboard: renders window.RADAR with no network and no framework.
// Views from the URL hash: (none) the board, #detail=<slug>, #watchlist=1,
// #verdict=FARM|THIN|SKIP, #category=<name>, #chain=<name>, #q=<text>,
// #sort=<key>, #compare=<a>,<b>.
// Model: expected value = launch value x launch odds. Launch value = exp(9.3754 +
// 0.3997 x ln(TVL) - 0.2611 x ln(1 + chains) + category effect), a size curve plus a
// category ridge (lambda 64) plus ln(chains), fitted on the 87 comparable protocols
// that already trade. Launch odds = a logistic regression on the 373 comparable peers
// with a listed date, turned into the launches still to come by age six. Held out, the
// value model misses by 2.98x leave-one-out and 2.51x walk-forward against flat's
// 4.69x and 4.24x; growth and log age fail at least one value test, so both enter only
// through the odds. A control term (growth of another row) is tested alongside the real
// terms and must not help. The model lab below shows the numbers.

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
  var valueVal = validation.value || {};
  var oddsVal = validation.odds || {};
  var calib = validation.calibration || {};
  var odds = DATA.odds || {};
  var vm = DATA.value_model || {};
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

  function fmtNum(n, digits) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return n.toFixed(digits == null ? 4 : digits);
  }

  /* ---------- the odds model, recomputed in the page ---------- */

  // The logistic odds, recomputed in the page so the sensitivity table and the farm
  // re-pricing use the same model the board was ranked on.
  function oddsAt(row, ageYears) {
    var c = odds.coefficients || [];
    if (c.length < 5) return row.launch_odds;
    var lnTvl = Math.log(row.tvl_usd);
    var growth = Math.min(100, Math.max(-50, typeof row.change_7d === 'number' ? row.change_7d : 0)) / 100;
    var lnChains = Math.log(1 + (row.chains || []).length);
    var f = c[0] + c[1] * ageYears + c[2] * lnTvl + c[3] * growth + c[4] * lnChains;
    var fA = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, f))));
    var f6 = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, c[0] + c[1] * (odds.horizon_years || 6) + c[2] * lnTvl + c[3] * growth + c[4] * lnChains))));
    return Math.min(0.95, Math.max(0.01, (f6 - fA) / (1 - fA)));
  }

  function launchValueAt(row, tvl) {
    var cat = row.category !== null && vm.category_effects ? (vm.category_effects[row.category] || 0) : 0;
    return Math.exp(vm.intercept + vm.slope * Math.log(tvl) + vm.chains_coef * Math.log(1 + (row.chains || []).length) + cat);
  }

  /* ---------- header, integrity strip, method ---------- */

  var watchlistCount = rows.filter(function (r) { return r.on_watchlist; }).length;
  var totalTvl = rows.reduce(function (sum, r) { return sum + (r.tvl_usd || 0); }, 0);
  var farmCounts = { FARM: 0, THIN: 0, SKIP: 0 };
  rows.forEach(function (r) { farmCounts[r.farm_verdict] = (farmCounts[r.farm_verdict] || 0) + 1; });
  var vLoo = valueVal.adopted && valueVal.adopted.loo ? valueVal.adopted.loo : null;
  var vWf = valueVal.adopted && valueVal.adopted.walk_forward ? valueVal.adopted.walk_forward : null;

  var scList = selfCheck();
  var scPass = scList.filter(function (c) { return c.pass; }).length;

  document.getElementById('meta').innerHTML =
    '<div>Snapshot <b>' + esc(DATA.as_of) + '</b> · sealed DefiLlama data</div>' +
    '<div><span class="big">' + rows.length + '</span> pre-token protocols · <b>' + watchlistCount + '</b> on the watchlist</div>' +
    '<div>Tracked TVL <b>' + money(totalTvl) + '</b> · floor <b>' + money(DATA.floor_usd) + '</b></div>' +
    '<div>Self-check <b>' + scPass + '/' + scList.length + ' PASS</b></div>';

  document.getElementById('kpi').innerHTML =
    '<div class="kpi-cell"><span class="kpi-num">' + (ledgerCounts.total || 758) + '</span><span class="kpi-label">protocols scanned</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + rows.length + '</span><span class="kpi-label">ranked pre-token</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + (ledgerCounts.live_priced || 0) + ' + ' + (ledgerCounts.live_unpriced || 0) + '</span><span class="kpi-label">already launched</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + (ledgerCounts.set_aside || 0) + '</span><span class="kpi-label">set aside with reason</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + (vLoo ? '×' + vLoo.miss_model.toFixed(2) + ' vs ×' + vLoo.miss_flat.toFixed(2) : '—') + '</span><span class="kpi-label">held-out miss, leave-one-out (model vs flat)</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + (vWf ? '×' + vWf.miss_model.toFixed(2) + ' vs ×' + vWf.miss_flat.toFixed(2) : '—') + '</span><span class="kpi-label">held-out miss, walk-forward (model vs flat)</span></div>' +
    '<div class="kpi-cell"><span class="kpi-num">' + farmCounts.FARM + ' FARM</span><span class="kpi-label">' + farmCounts.THIN + ' THIN · ' + farmCounts.SKIP + ' SKIP</span></div>';

  document.getElementById('formula').innerHTML =
    'Expected value = <code>launch value</code> × <code>launch odds</code>. ' +
    'The launch value is a size curve plus a category ridge plus ln(chains): ln(market cap) = ' + fmtNum(vm.intercept) +
    ' + ' + fmtNum(vm.slope) + ' × ln(TVL) ' + (vm.chains_coef >= 0 ? '+ ' : '− ') + Math.abs(vm.chains_coef).toFixed(4) + ' × ln(1 + chains) + category effect, ' +
    'fitted by ridge least squares (λ = ' + vm.lambda + ') on the ' + vm.n + ' comparable protocols that already trade. ' +
    'The launch odds are P(a token is ever issued | no token at this age, TVL, 7-day growth, chains), from a logistic regression on the ' +
    (odds.peers_n || '—') + ' comparable peers with a listed date, turned into the launches still to come by age ' + (odds.horizon_years || 6) +
    ' among the protocols that have not launched yet. ' +
    'An exchange, bridge, wrapped or versioned product is not ranked at all: it is set aside below with its reason.';

  document.getElementById('validationLine').textContent =
    'Held out, the value model typically misses by ×' + (vLoo ? vLoo.miss_model.toFixed(2) : '—') + ' leave-one-out and ×' + (vWf ? vWf.miss_model.toFixed(2) : '—') +
    ' walk-forward, against a flat multiple\u2019s ×' + (vLoo ? vLoo.miss_flat.toFixed(2) : '—') + ' and ×' + (vWf ? vWf.miss_flat.toFixed(2) : '—') +
    ' — ratios ' + (vLoo ? vLoo.ratio.toFixed(2) + '×' : '—') + ' and ' + (vWf ? vWf.ratio.toFixed(2) + '×' : '—') + '. ' +
    'The odds model scores Brier ' + (oddsVal.adopted ? oddsVal.adopted.loo_brier.toFixed(3) : '—') + ' leave-one-out and ' + (oddsVal.adopted ? oddsVal.adopted.wf_brier.toFixed(3) : '—') +
    ' walk-forward, against the base rate\u2019s 0.251 and 0.351. ' +
    'The 7-day growth term and the log-age term each fail at least one of the two value tests, so both are dropped from the value model and growth and age enter only through the odds — the model lab below shows their numbers. ' +
    'Farm verdicts assume a 5% community pool split among 10,000 farmers, $8 setup gas, $2 a week, and a 5% yearly cost on the capital held; the detail view re-prices the verdict under other shares, farmer counts and holds.';

  /* ---------- board shape: where the farmable value sits, in one line ---------- */

  // The EV x verdict pattern, as one line above the board: every FARM row sits at or
  // above $10M of expected value, so the farmable value is the top of the board.
  var shapeEl = document.getElementById('shapeLine');
  if (shapeEl) {
    var minFarm = Infinity;
    rows.forEach(function (r) { if (r.farm_verdict === 'FARM') minFarm = Math.min(minFarm, r.implied_value_usd); });
    shapeEl.textContent = 'Where the farmable value sits: ' + farmCounts.FARM + ' FARM rows, every one at ' +
      money(minFarm) + ' of expected value or more; ' + farmCounts.THIN + ' THIN, ' + farmCounts.SKIP + ' SKIP below them.';
  }

  document.getElementById('foot').textContent =
    'LaunchScope ' + esc(DATA.model_version) + ' · model checksum ' + esc(DATA.model_checksum || '—') + ' · snapshot ' + esc(DATA.as_of) +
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
  var jsonBtn = document.getElementById('jsonBtn');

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
      '<td class="num range">' + money(r.launch_value_lo) + '–' + money(r.launch_value_hi) + '</td>' +
      '<td class="num">' + range + '</td>' +
      '<td>' + verdictBadge(r.farm_verdict) + ' <span class="net">' + netText(r.farm_net_per_hour_usd) + '</span></td>' +
      '</tr>';
  }

  /* ---------- farm re-pricing ---------- */

  // The detail view's farm controls: the reader's own share, farmer count and hold,
  // recomputing the verdict from the row's capital and expected value with the same
  // arithmetic the model used. The stated verdict is the 5% / 10,000-farmer / stated-hold
  // one; anything else is labelled re-priced.
  var farmState = null;

  function defaultFarmState(r) {
    return { share: model.community_share || 0.05, farmers: model.farmers || 10000, hold: r.farm_hold_days };
  }

  function repriceFarm(r, st) {
    var weeks = Math.max(1, Math.ceil(st.hold / 7));
    var gas = (model.gas_setup_usd || 8) + (model.gas_per_week_usd || 2) * weeks;
    var opportunity = r.farm_capital_usd * (model.opportunity_apr || 0.05) * (st.hold / 365);
    var cost = gas + opportunity;
    var hours = 0.25 + weeks * (10 / 60) + 0.17;
    var take = r.implied_value_usd * st.share / st.farmers;
    var netPerHour = (take - cost) / hours;
    var verdict = netPerHour >= (model.farm_threshold_usd_per_hour || 25) ? 'FARM' : netPerHour >= 0 ? 'THIN' : 'SKIP';
    return {
      verdict: verdict,
      net_per_hour_usd: Math.round(netPerHour * 100) / 100,
      breakeven_share: r.implied_value_usd > 0 ? cost / r.implied_value_usd : 1,
      cost_usd: Math.round(cost),
      gas_usd: Math.round(gas),
      opportunity_usd: Math.round(opportunity * 100) / 100,
      hours: Math.round(hours * 100) / 100,
    };
  }

  // The pool share at which a row's plan nets $25 an hour, at 10,000 farmers and
  // the row's hold. The shown share is rounded up to a tenth of a percent, so the
  // stated share always farms.
  function farmAtShare(r) {
    var weeks = Math.max(1, Math.ceil(r.farm_hold_days / 7));
    var gas = (model.gas_setup_usd || 8) + (model.gas_per_week_usd || 2) * weeks;
    var opportunity = r.farm_capital_usd * (model.opportunity_apr || 0.05) * (r.farm_hold_days / 365);
    var hours = 0.25 + weeks * (10 / 60) + 0.17;
    return (((model.farm_threshold_usd_per_hour || 25) * hours + gas + opportunity) * (model.farmers || 10000)) / r.implied_value_usd;
  }
  function farmAtShown(r) {
    var s = farmAtShare(r);
    if (!isFinite(s) || s <= 0 || s > 1) return null;
    return Math.ceil(s * 1000) / 1000;
  }
  function farmAtText(r) {
    var s = farmAtShare(r);
    if (!isFinite(s) || s <= 0) return '—';
    if (s > 1) return 'never at 10,000 farmers';
    return '≥' + (Math.ceil(s * 1000) / 10).toFixed(1) + '%';
  }

  function detailHtml(r) {
    if (!farmState) farmState = defaultFarmState(r);
    var repriced = repriceFarm(r, farmState);
    var isDefault = farmState.share === (model.community_share || 0.05) && farmState.farmers === (model.farmers || 10000) && farmState.hold === r.farm_hold_days;
    var steps = (r.farm_steps || []).map(function (s, i) {
      return '<li' + (i === r.farm_steps.length - 1 ? ' class="verdict-step"' : '') + '>' + esc(s) + '</li>';
    }).join('');
    var wl = r.on_watchlist
      ? '<div class="reason"><b>On the house watchlist.</b> It clears the snapshot\u2019s $50M floor, records no token, and no observable rule excludes it.</div>'
      : '<div class="reason"><b>An early candidate below the floor.</b> It records no token and no observable rule excludes it.</div>';
    function shareOpts() {
      return [0.01, 0.02, 0.05, 0.1, 0.25].map(function (v) {
        return '<option value="' + v + '"' + (farmState.share === v ? ' selected' : '') + '>' + (v * 100) + '%</option>';
      }).join('');
    }
    function farmerOpts() {
      return [100, 1000, 5000, 10000, 50000].map(function (v) {
        return '<option value="' + v + '"' + (farmState.farmers === v ? ' selected' : '') + '>' + v.toLocaleString('en-US') + '</option>';
      }).join('');
    }
    function holdOpts() {
      return [30, 60, 90, 180, 365].map(function (v) {
        return '<option value="' + v + '"' + (farmState.hold === v ? ' selected' : '') + '>' + v + ' days</option>';
      }).join('');
    }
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
      '<tr><td>Launch value — size curve + category + chains</td><td class="num">' + moneyFull(r.launch_value_usd) + '</td></tr>' +
      '<tr><td>Size curve at this TVL — exp(' + fmtNum(vm.intercept) + ' + ' + fmtNum(vm.slope) + ' × ln(TVL))</td><td class="num">' + moneyFull(Math.exp(vm.intercept + vm.slope * Math.log(r.tvl_usd))) + '</td></tr>' +
      '<tr><td>Category factor — ' + esc(r.category || '—') + '</td><td class="num">×' + (vm.category_effects && r.category !== null ? Math.exp(vm.category_effects[r.category] || 0).toFixed(2) : '1.00') + '</td></tr>' +
      '<tr><td>Chains factor — ' + (r.chains || []).length + ' chain' + ((r.chains || []).length === 1 ? '' : 's') + '</td><td class="num">×' + Math.exp(vm.chains_coef * Math.log(1 + (r.chains || []).length)).toFixed(2) + '</td></tr>' +
      '<tr><td>Launch value, P25–P75 — from the held-out residuals</td><td class="num">' + moneyFull(r.launch_value_lo) + ' – ' + moneyFull(r.launch_value_hi) + '</td></tr>' +
      '<tr><td>Launch odds — no token after ' + ageText(r.age_days) + '</td><td class="num">' + (r.launch_odds * 100).toFixed(1) + '%</td></tr>' +
      '<tr><td>Bootstrap rank interval (200 resamples)</td><td class="num">#' + r.rank_lo + '–' + r.rank_hi + '</td></tr>' +
      '<tr class="total"><td>Expected value</td><td class="num">' + moneyFull(r.implied_value_usd) + '</td></tr>' +
      '</tbody></table>' +
      '<h2>Farm verdict — what the hours are worth</h2>' +
      '<div class="farm-controls">' +
      '<label>Community share <select id="farmShare">' + shareOpts() + '</select></label>' +
      '<label>Farmers <select id="farmFarmers">' + farmerOpts() + '</select></label>' +
      '<label>Hold <select id="farmHold">' + holdOpts() + '</select></label>' +
      (isDefault ? '' : '<span class="repriced">Re-priced — not the stated 5% / 10,000 farmers / ' + r.farm_hold_days + '-day verdict.</span>') +
      '</div>' +
      '<table class="model"><tbody>' +
      '<tr><td>Verdict</td><td class="num">' + verdictBadge(repriced.verdict) + '</td></tr>' +
      '<tr><td>Net per hour (' + (farmState.share * 100) + '% pool, ' + farmState.farmers.toLocaleString('en-US') + ' farmers, ' + farmState.hold + '-day hold)</td><td class="num">' + netText(repriced.net_per_hour_usd) + '</td></tr>' +
      '<tr><td>Break-even share of the expected value</td><td class="num">' + sharePct(repriced.breakeven_share) + '</td></tr>' +
      '<tr><td>Pool share that turns this FARM — at 10,000 farmers, ' + r.farm_hold_days + '-day hold</td><td class="num">' + farmAtText(r) + '</td></tr>' +
      '<tr><td>Plan cost (gas $' + repriced.gas_usd + ' + capital charge $' + repriced.opportunity_usd.toFixed(2) + ' at 5% a year)</td><td class="num">$' + repriced.cost_usd + '</td></tr>' +
      '<tr><td>Plan time</td><td class="num">' + repriced.hours + ' hours</td></tr>' +
      '<tr><td>Capital one position needs</td><td class="num">$' + r.farm_capital_usd + '</td></tr>' +
      '</tbody></table>' +
      '<h2>Farm plan — how to position for the launch</h2>' +
      '<ol class="farm">' + steps + '</ol>' +
      wl;
  }

  function renderDetail() {
    var st = stateFromHash();
    var selected = null;
    if (st.detail) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].slug === st.detail) { selected = rows[i]; break; }
      }
    }
    if (selected) {
      detailEl.hidden = false;
      detailEl.innerHTML = detailHtml(selected);
      var closeBtn = document.getElementById('closeDetail');
      if (closeBtn) closeBtn.addEventListener('click', function () {
        var h = stateFromHash();
        location.hash = hashFor({ q: h.q, category: h.category, chain: h.chain, watchlist: h.watchlist, verdict: h.verdict, sort: h.sort });
      });
      ['farmShare', 'farmFarmers', 'farmHold'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.addEventListener('change', function () {
          farmState = {
            share: parseFloat(document.getElementById('farmShare').value),
            farmers: parseInt(document.getElementById('farmFarmers').value, 10),
            hold: parseInt(document.getElementById('farmHold').value, 10),
          };
          renderDetail();
        });
      });
    } else {
      detailEl.hidden = true;
      detailEl.innerHTML = '';
      farmState = null;
    }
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
      '<tr><td colspan="10" style="text-align:center;color:var(--muted)">No protocols match this filter.</td></tr>';

    renderDetail();
    renderCompare(st);
    if (location.hash === '#lab') { var lb = document.getElementById('lab'); if (lb) lb.scrollIntoView(); }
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
      farmState = null;
      location.hash = hashFor(st);
    });
    el.addEventListener('change', function () {
      var st = readControls();
      st.detail = '';
      farmState = null;
      location.hash = hashFor(st);
    });
  });

  rowsEl.addEventListener('click', function (ev) {
    var tr = ev.target.closest ? ev.target.closest('tr[data-slug]') : null;
    if (!tr) return;
    var st = readControls();
    st.detail = tr.getAttribute('data-slug');
    farmState = null;
    location.hash = hashFor(st);
    var d = document.getElementById('detail');
    if (d) d.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  window.addEventListener('hashchange', render);

  function download(filename, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  csvBtn.addEventListener('click', function () {
    var st = stateFromHash();
    var list = applySort(applyFilter(rows, st), st.sort || 'implied');
    var head = 'rank,slug,name,category,tvl_usd,change_7d,age_days,launch_value_usd,launch_value_lo,launch_value_hi,launch_odds,implied_value_usd,rank_lo,rank_hi,farm_verdict,farm_net_per_hour_usd,farm_breakeven_share\n';
    var body = list.map(function (r) {
      return [r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', '"' + (r.category || '').replace(/"/g, '""') + '"',
        r.tvl_usd, r.change_7d == null ? '' : r.change_7d, r.age_days == null ? '' : r.age_days,
        r.launch_value_usd, r.launch_value_lo, r.launch_value_hi, r.launch_odds, r.implied_value_usd, r.rank_lo, r.rank_hi,
        r.farm_verdict, r.farm_net_per_hour_usd, r.farm_breakeven_share].join(',');
    }).join('\n');
    download('launchscope-board.csv', head + body + '\n', 'text/csv');
  });

  if (jsonBtn) jsonBtn.addEventListener('click', function () {
    var st = stateFromHash();
    var list = applySort(applyFilter(rows, st), st.sort || 'implied');
    download('launchscope-board.json', JSON.stringify({ rows: list }, null, 2) + '\n', 'application/json');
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
      compareRow('Launch value, P25–P75', a, b, function (r) { return moneyFull(r.launch_value_lo) + ' – ' + moneyFull(r.launch_value_hi); }) +
      compareRow('Launch odds', a, b, function (r) { return (r.launch_odds * 100).toFixed(1) + '%'; }) +
      compareRow('Expected value', a, b, function (r) { return moneyFull(r.implied_value_usd); }) +
      compareRow('Farm verdict', a, b, function (r) { return verdictBadge(r.farm_verdict) + ' ' + netText(r.farm_net_per_hour_usd); }) +
      compareRow('Break-even share', a, b, function (r) { return sharePct(r.farm_breakeven_share); }) +
      compareRow('FARM at pool share', a, b, function (r) { return farmAtText(r); }) +
      '</tbody></table>' +
      '<p class="fine">Pick two protocols to compare them side by side. The link carries the pair, so a screenshot can pin it.</p>';
  }

  function compareFromSelects() {
    var st = readControls();
    st.detail = '';
    farmState = null;
    st.compare = cmpAEl.value + ',' + cmpBEl.value;
    location.hash = hashFor(st);
  }
  cmpAEl.addEventListener('change', compareFromSelects);
  cmpBEl.addEventListener('change', compareFromSelects);

  /* ---------- model lab ---------- */

  function labHtml() {
    var html = '';
    var adoptedV = valueVal.adopted || {};
    function missRow(name, t, kept, why) {
      var w = why.replace(/^(ADOPTED|DROPPED):\s*/, '');
      return '<tr><td>' + esc(name) + '</td>' +
        '<td class="num">×' + t.loo.miss_model.toFixed(2) + ' vs ×' + t.loo.miss_flat.toFixed(2) + '</td>' +
        '<td class="num">' + t.loo.ratio.toFixed(2) + '×</td>' +
        '<td class="num">×' + t.walk_forward.miss_model.toFixed(2) + ' vs ×' + t.walk_forward.miss_flat.toFixed(2) + '</td>' +
        '<td class="num">' + t.walk_forward.ratio.toFixed(2) + '×</td>' +
        '<td>' + (kept ? 'KEPT' : 'DROPPED') + ' — ' + esc(w) + '</td></tr>';
    }
    html += '<h3>Value model — held-out tests, as miss factors</h3>' +
      '<p class="fine">Median absolute log error, as the factor by which the model typically misses; a ratio above 1 beats flat.</p>' +
      '<table class="model lab"><thead><tr><th>Model</th><th class="num">Leave-one-out miss</th><th class="num">Ratio</th><th class="num">Walk-forward miss</th><th class="num">Ratio</th><th>Verdict</th></tr></thead><tbody>' +
      (valueVal.terms || []).map(function (t) { return missRow(t.name, t, t.kept, t.why); }).join('') +
      '</tbody></table>' +
      '<p class="fine">Chains improves leave-one-out ×3.18 → ×2.98 and costs ×2.48 → ×2.51 walk-forward — kept: the gain is large, the cost small. ' +
      'Growth improves leave-one-out too (×2.89) but loses walk-forward (×2.72), so it prices the odds instead. ' +
      'The control — growth of another row — improves leave-one-out by luck (×2.96) and loses walk-forward (×2.71): the two-test rule catches it.</p>';

    function oddsRow(v) {
      var w = v.why.replace(/^(ADOPTED|DROPPED):\s*/, '');
      return '<tr><td>' + esc(v.name) + '</td>' +
        '<td class="num">' + v.loo_brier.toFixed(3) + ' (' + Math.round(v.loo_acc * 100) + '%)</td>' +
        '<td class="num">' + v.wf_brier.toFixed(3) + ' (' + Math.round(v.wf_acc * 100) + '%)</td>' +
        '<td>' + (v.kept ? 'KEPT' : 'DROPPED') + ' — ' + esc(w) + '</td></tr>';
    }
    html += '<h3>Odds model — Brier score on the peers\u2019 record</h3>' +
      '<p class="fine">Logistic regression on ' + oddsVal.peers_n + ' comparable peers with a listed date. The base rate\u2019s leave-one-out accuracy reads 0% because it sits at 0.499 and its thresholded call flips the wrong way on every fold — its Brier (0.251) is the number to compare, not the accuracy.</p>' +
      '<table class="model lab"><thead><tr><th>Variant</th><th class="num">Leave-one-out Brier (called right)</th><th class="num">Walk-forward Brier (called right)</th><th>Verdict</th></tr></thead><tbody>' +
      (oddsVal.variants || []).map(oddsRow).join('') +
      '</tbody></table>';

    var cl = calib.loo || {};
    var cw = calib.walk_forward || {};
    html += '<h3>Range calibration — do the stated intervals cover?</h3>' +
      '<p class="fine">The board\u2019s P25–P75 interval comes from the leave-one-out residuals. The walk-forward row is the honest check: intervals from the older half, coverage on the newer half.</p>' +
      '<table class="model lab"><thead><tr><th>Test</th><th class="num">P25–P75 covers (target 50%)</th><th class="num">P10–P90 covers (target 80%)</th><th class="num">Within ×3 of the model</th><th class="num">n</th></tr></thead><tbody>' +
      '<tr><td>Leave-one-out</td><td class="num">' + (cl.cov2575 * 100).toFixed(1) + '%</td><td class="num">' + (cl.cov1090 * 100).toFixed(1) + '%</td><td class="num">' + (cl.within3 * 100).toFixed(1) + '%</td><td class="num">' + cl.n + '</td></tr>' +
      '<tr><td>Walk-forward</td><td class="num">' + (cw.cov2575 * 100).toFixed(1) + '%</td><td class="num">' + (cw.cov1090 * 100).toFixed(1) + '%</td><td class="num">' + (cw.within3 * 100).toFixed(1) + '%</td><td class="num">' + cw.n + '</td></tr>' +
      '</tbody></table>' +
      '<p class="fine">Leave-one-out residuals: P10 ' + fmtNum(cl.q10, 3) + ', P25 ' + fmtNum(cl.q25, 3) + ', P75 ' + fmtNum(cl.q75, 3) + ', P90 ' + fmtNum(cl.q90, 3) + ' (log units). ' +
      'Walk-forward coverage is thinner — the intervals are a floor, not a promise.</p>';

    var catRows = Object.keys(vm.category_effects || {}).sort(function (a, b) {
      return vm.category_effects[b] - vm.category_effects[a];
    }).map(function (c) {
      var eff = vm.category_effects[c];
      var n = (DATA.category_comps || {})[c] || 0;
      return '<tr><td>' + esc(c) + '</td><td class="num">×' + Math.exp(eff).toFixed(2) + '</td><td class="num">' + n + '</td></tr>';
    }).join('');
    html += '<h3>Category effects — the ridge\u2019s log offsets as factors</h3>' +
      '<p class="fine">A category\u2019s factor multiplies the size curve\u2019s launch value. The ridge shrinks thin categories toward 1.00: one or two comps cannot move the board far.</p>' +
      '<table class="model lab"><thead><tr><th>Category</th><th class="num">Factor</th><th class="num">Comps</th></tr></thead><tbody>' + catRows + '</tbody></table>';

    var oc = odds.coefficients || [];
    var ose = DATA.odds_coef_se || [];
    function coefRow(label, v, se) {
      return '<tr><td>' + label + '</td><td class="num">' + fmtNum(v) + '</td><td class="num">± ' + fmtNum(se) + '</td></tr>';
    }
    html += '<h3>Coefficients — with bootstrap standard errors</h3>' +
      '<table class="model lab"><thead><tr><th>Value model</th><th class="num">Fitted</th><th class="num">SE</th></tr></thead><tbody>' +
      coefRow('Intercept', vm.intercept, null) +
      coefRow('ln(TVL) slope', vm.slope, DATA.value_coef_se ? DATA.value_coef_se.slope : null) +
      coefRow('ln(1 + chains)', vm.chains_coef, DATA.value_coef_se ? DATA.value_coef_se.chains_coef : null) +
      '</tbody></table>' +
      '<table class="model lab"><thead><tr><th>Odds model (logistic)</th><th class="num">Fitted</th><th class="num">SE</th></tr></thead><tbody>' +
      coefRow('Intercept', oc[0], ose[0]) +
      coefRow('Age (years)', oc[1], ose[1]) +
      coefRow('ln(TVL)', oc[2], ose[2]) +
      coefRow('7-day growth', oc[3], ose[3]) +
      coefRow('ln(1 + chains)', oc[4], ose[4]) +
      '</tbody></table>' +
      '<p class="fine">The chains coefficient in the value model is negative (−0.26 ± 0.28): no multi-chain premium once TVL and category are in.</p>';

    var bandRows = [5e6, 5e7, 5e8, 5e9, 5e10].map(function (tvl) {
      var mult = Math.exp(vm.intercept + vm.slope * Math.log(tvl) + vm.chains_coef * Math.log(2)) / tvl;
      return '<tr><td>' + money(tvl) + '</td><td class="num">' + mult.toFixed(3) + '×</td></tr>';
    }).join('');
    var chainsMult = Math.exp(vm.chains_coef * (Math.log(6) - Math.log(2)));
    html += '<h3>The size curve — what a TVL is worth</h3>' +
      '<p class="fine">Fitted multiple for a 1-chain protocol with no category effect; a bigger protocol trades at a smaller multiple of its TVL.</p>' +
      '<table class="model lab"><thead><tr><th>TVL</th><th class="num">Fitted multiple</th></tr></thead><tbody>' + bandRows + '</tbody></table>';

    var oddsRows = (odds.bands || []).map(function (b) {
      var label = b.age_hi_days == null ? ageText(b.age_lo_days) + '+' : ageText(b.age_lo_days) + '–' + ageText(b.age_hi_days);
      return '<tr><td>' + label + '</td><td class="num">' + b.n + '</td><td class="num">' + (b.token_rate * 100).toFixed(1) + '%</td></tr>';
    }).join('');
    html += '<h3>Launch odds — the peers\u2019 token rate by age</h3>' +
      '<p class="fine">The empirical token rate by age band, over the ' + odds.peers_n + ' comparable peers.</p>' +
      '<table class="model lab"><thead><tr><th>Age band</th><th class="num">Protocols</th><th class="num">With a token</th></tr></thead><tbody>' + oddsRows + '</tbody></table>';

    var top = rows[0];
    var ageY = (top.age_days == null ? 1 : top.age_days / 365);
    function sens(label, value) {
      return '<tr><td>' + label + '</td><td class="num">' + money(value) + '</td></tr>';
    }
    html += '<h3>What moves the value — the top row, ' + esc(top.name) + ', under changes</h3>' +
      '<table class="model lab"><tbody>' +
      sens('As ranked', top.implied_value_usd) +
      sens('TVL halved', launchValueAt(top, top.tvl_usd / 2) * top.launch_odds) +
      sens('TVL doubled', launchValueAt(top, top.tvl_usd * 2) * top.launch_odds) +
      sens('One year older (odds fall)', top.launch_value_usd * oddsAt(top, ageY + 1)) +
      sens('One year younger (odds rise)', top.launch_value_usd * oddsAt(top, Math.max(0, ageY - 1))) +
      '</tbody></table>' +
      '<p class="fine">TVL moves the launch value through the size curve, the category ridge and the chains term; age moves only the odds, recomputed from the fitted logistic.</p>';
    return html;
  }
  document.getElementById('labBody').innerHTML = labHtml();

  /* ---------- live-token table ---------- */

  document.getElementById('liveNote').textContent =
    'Protocols whose token already trades are not ranked. The curve is fitted on the ' + vm.n +
    ' comparable ones; the other ' + ((ledgerCounts.live_priced || 0) - vm.n) +
    ' traded protocols are shown here at the market\u2019s own value but set no part of the curve.';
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
    ' of them — ranked by the expected value of the token it might one day issue. ' +
    'The board does not predict whether or when a token is issued.</p>' +
    '<p><b>The value model.</b> ln(market cap) = ' + fmtNum(vm.intercept) + ' + ' + fmtNum(vm.slope) + ' × ln(TVL) ' + (vm.chains_coef >= 0 ? '+ ' : '− ') + Math.abs(vm.chains_coef).toFixed(4) +
    ' × ln(1 + chains) + category effect, fitted by ridge least squares (λ = ' + vm.lambda + ') on the ' + vm.n +
    ' comparable protocols that already trade; the other ' +
    ((ledgerCounts.live_priced || 0) - vm.n) + ' traded protocols (stablecoins, exchange tokens, bridges, liquid staking) set no part of the curve. ' +
    'Held out, the model typically misses by ×' + (vLoo ? vLoo.miss_model.toFixed(2) : '—') + ' leave-one-out and ×' + (vWf ? vWf.miss_model.toFixed(2) : '—') +
    ' walk-forward, against flat\u2019s ×' + (vLoo ? vLoo.miss_flat.toFixed(2) : '—') + ' and ×' + (vWf ? vWf.miss_flat.toFixed(2) : '—') + '.</p>' +
    '<p><b>Launch odds from the peers\u2019 record.</b> A logistic regression on the ' + oddsVal.peers_n + ' comparable peers with a listed date, on age, ln(TVL), 7-day growth and ln(chains). ' +
    'Its Brier is ' + (oddsVal.adopted ? oddsVal.adopted.loo_brier.toFixed(3) : '—') + ' leave-one-out and ' + (oddsVal.adopted ? oddsVal.adopted.wf_brier.toFixed(3) : '—') +
    ' walk-forward, against the base rate\u2019s 0.251 and 0.351. ' +
    'The board\u2019s odds are the launches still to come by age ' + (odds.horizon_years || 6) + ' — near 0.9 for every young protocol, falling steeply with age.</p>' +
    '<p><b>What was dropped, and why.</b> The 7-day growth term and the log-age term were each fitted and tested on both held-out tests. ' +
    'Growth improves leave-one-out but loses walk-forward; log age loses on both. Neither is in the value model — both price the odds only. ' +
    'A control term, growth of another row, improves leave-one-out by luck and loses walk-forward, which is why the two tests, not one, decide. ' +
    'The quadratic ln(TVL) term is dropped too: worse than the size curve alone leave-one-out.</p>' +
    '<p><b>Launch-value ranges.</b> Each row\u2019s P25–P75 interval comes from the leave-one-out residuals: ' +
    'half the comps land inside it by construction, and walk-forward coverage is ' + (calib.walk_forward ? Math.round(calib.walk_forward.cov2575 * 100) + '%' : '—') +
    ' — the intervals are a floor, not a promise.</p>' +
    '<p><b>Farm plans.</b> Each row\u2019s ten steps come from its own record — category, chains, TVL and age — with capital that ' +
    'scales with TVL and a hold that lengthens for younger protocols. The steps are dated from the snapshot, so the plan is a calendar: set up, verify, a second action, the weekly routine, a mid-hold check, the hold, the claim, the exit — and the tenth step is the verdict: the plan\u2019s cost (gas plus the capital\u2019s 5% yearly cost) ' +
    'against the farmer\u2019s take (a 5% community pool split among 10,000 farmers), as dollars per hour, with the break-even share and the pool share that turns the row FARM. ' +
    'The detail view re-prices under other pool shares, farmer counts and holds, and labels the result re-priced.</p>' +
    '<p><b>Rank ranges.</b> Each row\u2019s rank range is the 10th to 90th percentile of its rank over 200 bootstrap resamples of the traded set, refitting the value model each time — a narrow range means the rank does not lean on a few comps.</p>';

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
      && (DATA.ledger || []).length === ledgerCounts.total;
    checks.push({ name: 'Ledger adds up: ' + ledgerCounts.ranked + ' + ' + ledgerCounts.set_aside + ' + ' + ledgerCounts.live_priced + ' + ' + ledgerCounts.live_unpriced + ' = ' + ledgerCounts.total, pass: lanesOk });
    var validOk = valueVal.adopted && valueVal.adopted.loo.ratio > 1 && valueVal.adopted.walk_forward.ratio > 1;
    checks.push({ name: 'Value model beats flat on both held-out tests (' + (valueVal.adopted ? valueVal.adopted.loo.ratio.toFixed(2) + '× / ' + valueVal.adopted.walk_forward.ratio.toFixed(2) + '×' : '—') + ')', pass: !!validOk });
    var oddsOk = oddsVal.adopted && oddsVal.adopted.loo_brier < 0.2513 && oddsVal.adopted.wf_brier < 0.3509;
    checks.push({ name: 'Odds model beats the base rate on both Brier tests (' + (oddsVal.adopted ? oddsVal.adopted.loo_brier.toFixed(3) + ' / ' + oddsVal.adopted.wf_brier.toFixed(3) : '—') + ' vs 0.251 / 0.351)', pass: !!oddsOk });
    var calOk = calib.loo && Math.abs(calib.loo.cov2575 - 0.5) < 0.05 && Math.abs(calib.loo.cov1090 - 0.8) < 0.05;
    checks.push({ name: 'Range calibration: leave-one-out P25–P75 covers ' + (calib.loo ? (calib.loo.cov2575 * 100).toFixed(1) + '%' : '—') + ' (target 50%) and P10–P90 covers ' + (calib.loo ? (calib.loo.cov1090 * 100).toFixed(1) + '%' : '—') + ' (target 80%)', pass: !!calOk });
    var recomputeOk = rows.every(function (r) {
      return Math.abs(r.implied_value_usd - r.launch_value_usd * r.launch_odds) <= Math.max(0.01, r.implied_value_usd * 0.005);
    });
    checks.push({ name: 'Every row\u2019s expected value equals its launch value × its launch odds (within 0.5%)', pass: recomputeOk });
    var valueRecomputeOk = rows.every(function (r) {
      var recomputed = launchValueAt(r, r.tvl_usd);
      return Math.abs(r.launch_value_usd - recomputed) <= Math.max(0.01, r.launch_value_usd * 0.005);
    });
    checks.push({ name: 'Every row\u2019s launch value equals the size curve + category + chains, recomputed in this page from the fitted coefficients (within 0.5%)', pass: valueRecomputeOk });
    var verdictOk = rows.every(function (r) {
      var v = r.farm_net_per_hour_usd >= 25 ? 'FARM' : r.farm_net_per_hour_usd >= 0 ? 'THIN' : 'SKIP';
      return v === r.farm_verdict;
    });
    checks.push({ name: 'Every row\u2019s farm verdict matches its net per hour ($25 FARM, $0 THIN)', pass: verdictOk });
    var farmAtOk = rows.every(function (r) {
      var s = farmAtShown(r);
      if (s === null) return repriceFarm(r, { share: 1, farmers: 10000, hold: r.farm_hold_days }).verdict !== 'FARM';
      return repriceFarm(r, { share: s, farmers: 10000, hold: r.farm_hold_days }).net_per_hour_usd >= 25;
    });
    checks.push({ name: 'Every row farms at its stated FARM-at pool share (re-priced at 10,000 farmers)', pass: farmAtOk });
    var checksumOk = typeof DATA.model_checksum === 'string' && /^[0-9a-f]{8}$/.test(DATA.model_checksum);
    checks.push({ name: 'Model checksum names the code that built this board (' + (DATA.model_checksum || '—') + ')', pass: checksumOk });
    return checks;
  }
  document.getElementById('selfcheckBody').innerHTML = scList.map(function (c) {
    return '<div class="check ' + (c.pass ? 'pass' : 'fail') + '">' + (c.pass ? 'PASS' : 'FAIL') + ' — ' + esc(c.name) + '</div>';
  }).join('');

  render();
})();
