// LaunchScope dashboard: renders window.RADAR with no network and no framework.
//
// Views, all from the URL hash so a screenshot can pin one:
//   (none)                 the full board, ranked by implied value
//   #detail=<slug>         one protocol's detail view: value breakdown + farm plan
//   #watchlist=1           the board filtered to the house watchlist
//   #category=<name>       the board filtered to one category
//   #chain=<name>          the board filtered to one chain
//   #q=<text>              the board filtered by a search
//   #sort=<key>            implied | tvl | growth | age
//
// The value model, as the page states it:
//   implied = TVL x category multiple x growth x tenure x plausibility
// The category multiple is the median market-cap / TVL of the protocols that already
// trade in the same category, read from the snapshot at build time; a category with
// fewer than three trading protocols uses the snapshot-wide median instead.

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

  function pct(n) {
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

  /* ---------- header, method, footer ---------- */

  var watchlistCount = rows.filter(function (r) { return r.on_watchlist; }).length;
  var totalTvl = rows.reduce(function (sum, r) { return sum + (r.tvl_usd || 0); }, 0);

  document.getElementById('meta').innerHTML =
    '<div>Snapshot <b>' + esc(DATA.as_of) + '</b> · sealed DefiLlama data</div>' +
    '<div><span class="big">' + rows.length + '</span> pre-token protocols · <b>' + watchlistCount + '</b> on the watchlist</div>' +
    '<div>Tracked TVL <b>' + money(totalTvl) + '</b> · floor <b>' + money(DATA.floor_usd) + '</b></div>';

  document.getElementById('formula').innerHTML =
    'Implied value = TVL × <code>category multiple</code> × <code>growth</code> × <code>tenure</code> × <code>plausibility</code>. ' +
    'The category multiple is the median market-cap / TVL of the protocols that already trade in the same category ' +
    '(snapshot-wide median <code>' + (DATA.global_multiple != null ? DATA.global_multiple.toFixed(3) : '—') + '</code> where a category has fewer than three). ' +
    'Growth is the 7-day TVL change, clamped to −50%…+100% and weighted 0.6. Tenure runs 0.70–1.00 over three years with no token. ' +
    'Plausibility is 1.00 on the watchlist and 0.60 for an early candidate below the floor. ' +
    'An exchange, bridge, wrapped or versioned product is not ranked at all: it is set aside below with its reason.';

  var multEntries = Object.keys(DATA.category_multiples || {}).sort();
  document.getElementById('multiples').textContent =
    'Category multiples in this snapshot: ' +
    multEntries.map(function (c) { return c + ' ' + DATA.category_multiples[c].toFixed(3); }).join(' · ') +
    '. Global median ' + (DATA.global_multiple != null ? DATA.global_multiple.toFixed(3) : '—') + '.';

  document.getElementById('foot').textContent =
    'LaunchScope ' + esc(DATA.model_version) + ' · snapshot ' + esc(DATA.as_of) +
    ' · ' + rows.length + ' pre-token protocols from ' + DATA.floor_usd.toLocaleString('en-US') +
    ' floor data · implied values are this entry\u2019s own claim, not a prediction that a token is issued.';

  /* ---------- controls ---------- */

  var qEl = document.getElementById('q');
  var catEl = document.getElementById('category');
  var chainEl = document.getElementById('chain');
  var wlEl = document.getElementById('watchlistOnly');
  var sortEl = document.getElementById('sort');
  var countEl = document.getElementById('count');
  var rowsEl = document.getElementById('rows');
  var detailEl = document.getElementById('detail');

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
    var out = { detail: '', q: '', category: '', chain: '', watchlist: false, sort: 'implied' };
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
      else if (k === 'sort') out.sort = v;
    });
    return out;
  }

  function applyFilter(list, st) {
    var q = (st.q || '').toLowerCase();
    return list.filter(function (r) {
      if (st.watchlist && !r.on_watchlist) return false;
      if (st.category && r.category !== st.category) return false;
      if (st.chain && (!r.chains || r.chains.indexOf(st.chain) === -1)) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  function applySort(list, key) {
    var sorted = list.slice();
    if (key === 'tvl') sorted.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    else if (key === 'growth') sorted.sort(function (a, b) { return (b.change_7d || 0) - (a.change_7d || 0); });
    else if (key === 'age') sorted.sort(function (a, b) { return (b.age_days || 0) - (a.age_days || 0); });
    else sorted.sort(function (a, b) { return a.rank - b.rank; });
    return sorted;
  }

  function rowHtml(r, selected) {
    var g = r.change_7d;
    var gClass = g === null ? '' : g >= 0 ? 'up' : 'down';
    var tag = r.on_watchlist ? '<span class="tag">WATCHLIST</span>' : '<span class="tag dim">EARLY</span>';
    return '<tr data-slug="' + esc(r.slug) + '"' + (selected ? ' class="selected"' : '') + '>' +
      '<td class="num">' + r.rank + '</td>' +
      '<td class="name">' + esc(r.name) + tag + '</td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td class="chains">' + esc(chainsText(r.chains)) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num ' + gClass + '">' + pct(g) + '</td>' +
      '<td class="num">' + ageText(r.age_days) + '</td>' +
      '<td class="num val">' + money(r.implied_value_usd) + '</td>' +
      '</tr>';
  }

  function detailHtml(r) {
    var m = r;
    var mult = m.category_multiple;
    var comps = {};
    rows.forEach(function (x) {
      if (x.category === r.category) comps[x.category] = Math.max(comps[x.category] || 0, x.category_multiple);
    });
    var compNote = r.category && DATA.category_multiples[r.category] != null
      ? 'median of the trading protocols in ' + r.category
      : 'snapshot-wide median: ' + r.category + ' has too few trading protocols';
    var steps = (r.farm_steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    var reason = r.exclusion_reason
      ? '<div class="reason"><b>Why it is not on the watchlist:</b> ' + esc(r.exclusion_reason) + ' Its plausibility weight is ' + r.plausibility.toFixed(2) + '.</div>'
      : '<div class="reason"><b>On the house watchlist.</b> Plausibility weight 1.00: the snapshot\u2019s own floor for a standalone launch candidate.</div>';
    return '<button class="close" id="closeDetail">Close ×</button>' +
      '<h2><span class="rank">#' + r.rank + '</span> ' + esc(r.name) + '</h2>' +
      '<div class="facts">' +
      '<span>Category <b>' + esc(r.category || '—') + '</b></span>' +
      '<span>Chains <b>' + esc(chainsText(r.chains)) + '</b></span>' +
      '<span>TVL <b>' + moneyFull(r.tvl_usd) + '</b></span>' +
      '<span>7-day <b>' + pct(r.change_7d) + '</b></span>' +
      '<span>Tracked since <b>' + esc(r.listed_at || '—') + '</b> (' + ageText(r.age_days) + ')</span>' +
      '</div>' +
      '<h2>Value breakdown</h2>' +
      '<table class="model"><tbody>' +
      '<tr><td>TVL</td><td class="num">' + moneyFull(r.tvl_usd) + '</td></tr>' +
      '<tr><td>Category multiple (' + esc(compNote) + ')</td><td class="num">× ' + mult.toFixed(3) + '</td></tr>' +
      '<tr><td>Growth multiplier (7-day ' + pct(r.change_7d) + ', weight 0.6)</td><td class="num">× ' + r.growth_multiplier.toFixed(3) + '</td></tr>' +
      '<tr><td>Tenure multiplier (' + ageText(r.age_days) + ' with no token)</td><td class="num">× ' + r.tenure_multiplier.toFixed(3) + '</td></tr>' +
      '<tr><td>Plausibility weight</td><td class="num">× ' + r.plausibility.toFixed(2) + '</td></tr>' +
      '<tr class="total"><td>Implied value</td><td class="num">' + moneyFull(r.implied_value_usd) + '</td></tr>' +
      '</tbody></table>' +
      '<h2>Farm plan — how to position for the launch</h2>' +
      '<ol class="farm">' + steps + '</ol>' +
      reason;
  }

  function render() {
    var st = stateFromHash();
    qEl.value = st.q;
    catEl.value = st.category;
    chainEl.value = st.chain;
    wlEl.checked = st.watchlist;
    sortEl.value = ['implied', 'tvl', 'growth', 'age'].indexOf(st.sort) !== -1 ? st.sort : 'implied';

    var filtered = applySort(applyFilter(rows, st), sortEl.value);
    countEl.textContent = 'Showing ' + filtered.length + ' of ' + rows.length + ' pre-token protocols';
    rowsEl.innerHTML = filtered.map(function (r) { return rowHtml(r, st.detail === r.slug); }).join('') ||
      '<tr><td colspan="8" style="text-align:center;color:var(--muted)">No protocols match this filter.</td></tr>';

    var selected = null;
    if (st.detail) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].slug === st.detail) { selected = rows[i]; break; }
      }
    }
    if (selected) {
      detailEl.hidden = false;
      detailEl.innerHTML = detailHtml(selected);
      // A detail view opened from the hash (a shared link, a screenshot) starts in view.
      detailEl.scrollIntoView();
      var closeBtn = document.getElementById('closeDetail');
      if (closeBtn) closeBtn.addEventListener('click', function () {
        var h = stateFromHash();
        location.hash = hashFor({ q: h.q, category: h.category, chain: h.chain, watchlist: h.watchlist, sort: h.sort });
      });
    } else {
      detailEl.hidden = true;
      detailEl.innerHTML = '';
    }
  }

  function hashFor(st) {
    var parts = [];
    if (st.detail) parts.push('detail=' + encodeURIComponent(st.detail));
    if (st.q) parts.push('q=' + encodeURIComponent(st.q));
    if (st.category) parts.push('category=' + encodeURIComponent(st.category));
    if (st.chain) parts.push('chain=' + encodeURIComponent(st.chain));
    if (st.watchlist) parts.push('watchlist=1');
    if (st.sort && st.sort !== 'implied') parts.push('sort=' + st.sort);
    return parts.length ? '#' + parts.join('&') : '#';
  }

  function readControls() {
    return {
      q: qEl.value,
      category: catEl.value,
      chain: chainEl.value,
      watchlist: wlEl.checked,
      sort: sortEl.value,
      detail: stateFromHash().detail,
    };
  }

  [qEl, catEl, chainEl, wlEl, sortEl].forEach(function (el) {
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

  /* ---------- live-token table ---------- */

  var liveHtml = live.map(function (p) {
    return '<tr><td class="name">' + esc(p.name) + '</td>' +
      '<td>' + esc(p.category || '—') + '</td>' +
      '<td class="num">' + money(p.tvl_usd) + '</td>' +
      '<td class="num">' + money(p.mcap_usd) + '</td>' +
      '<td class="num">' + (p.multiple != null ? p.multiple.toFixed(3) : '—') + '</td></tr>';
  }).join('');
  document.getElementById('liveRows').innerHTML = liveHtml;

  /* ---------- set-aside table ---------- */

  var setAside = DATA.set_aside || [];
  document.getElementById('setAsideRows').innerHTML = setAside.map(function (p) {
    return '<tr><td class="name">' + esc(p.name) + '</td>' +
      '<td>' + esc(p.category || '—') + '</td>' +
      '<td class="num">' + money(p.tvl_usd) + '</td>' +
      '<td>' + esc(p.reason) + '</td></tr>';
  }).join('');

  /* ---------- methodology ---------- */

  var compCounts = {};
  rows.forEach(function (r) {
    if (r.category) compCounts[r.category] = Math.max(compCounts[r.category] || 0, 1);
  });
  var compRows = Object.keys(DATA.category_multiples || {}).sort().map(function (c) {
    return '<tr><td>' + esc(c) + '</td><td class="num">' + DATA.category_multiples[c].toFixed(3) + '</td></tr>';
  }).join('');
  document.getElementById('methodBody').innerHTML =
    '<p><b>What this board is.</b> Every protocol in the sealed snapshot that records no token — ' + rows.length +
    ' of them — ranked by what its token would be worth if the protocol\u2019s record stayed as it is. ' +
    'The board does not predict whether or when a token is issued.</p>' +
    '<p><b>Comps, not vibes.</b> Each category\u2019s multiple is the median market-cap / TVL of the protocols in that category ' +
    'that already trade, computed from this snapshot at build time. A category with fewer than three trading protocols uses the ' +
    'snapshot-wide median of ' + (DATA.global_multiple != null ? DATA.global_multiple.toFixed(3) : '—') + '. No protocol name is special-cased.</p>' +
    '<p><b>What the weights mean.</b> Growth rewards momentum and punishes shrinkage; tenure rewards a long record with no token; ' +
    'plausibility keeps the board honest about what can actually launch — an exchange, a bridge or a wrapped product is set aside ' +
    'with its reason instead of being ranked as the next launch.</p>' +
    '<table class="comps"><thead><tr><th>Category</th><th>Multiple</th></tr></thead><tbody>' + compRows + '</tbody></table>' +
    '<p><b>Farm plans.</b> Each row\u2019s six steps come from its own record — category, chains, TVL and age — with a capital size that ' +
    'scales with TVL and a hold window that lengthens for younger protocols. Costs are gas and capital; times are minutes to set up and days to hold.</p>';

  render();
})();
