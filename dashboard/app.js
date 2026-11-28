// Launch Radar dashboard. Renders window.RADAR (written beside this
// folder by main.ts) with no network: every number on the page comes
// from that one file. State lives in the URL hash so a view can be
// linked: #q=..&cat=..&chain=..&sort=..&tab=live& p=<slug> opens a
// protocol's detail drawer.
(function () {
  'use strict';
  var D = window.RADAR;
  if (!D) return;
  var state = { q: '', cat: 'all', chain: 'all', sort: 'implied', tab: 'pre', sel: null };

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + Number(n).toFixed(2) + '%';
  }
  function age(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return Math.round(d) + 'd';
  }
  function prob(p) { return (p * 100).toFixed(1) + '%'; }

  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var ps = new URLSearchParams(h);
    if (ps.get('q')) state.q = ps.get('q');
    if (ps.get('cat')) state.cat = ps.get('cat');
    if (ps.get('chain')) state.chain = ps.get('chain');
    if (ps.get('sort')) state.sort = ps.get('sort');
    if (ps.get('tab')) state.tab = ps.get('tab');
    if (ps.get('p')) state.sel = ps.get('p');
  }
  function writeHash() {
    var ps = new URLSearchParams();
    if (state.q) ps.set('q', state.q);
    if (state.cat !== 'all') ps.set('cat', state.cat);
    if (state.chain !== 'all') ps.set('chain', state.chain);
    if (state.sort !== 'implied') ps.set('sort', state.sort);
    if (state.tab !== 'pre') ps.set('tab', state.tab);
    if (state.sel) ps.set('p', state.sel);
    var next = ps.toString();
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (state.cat !== 'all' && (r.category || 'Other') !== state.cat) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  function sorted(list) {
    var dir = state.sort === 'name' ? 1 : -1;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (state.sort === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (state.sort === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (state.sort === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (state.sort === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else if (state.sort === 'fitted') { av = a.fitted_value_usd; bv = b.fitted_value_usd; }
      else if (state.sort === 'prob') { av = a.issue_probability; bv = b.issue_probability; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.slug < b.slug ? -1 : 1;
    });
  }

  function kpis() {
    var top = D.rows[0];
    document.getElementById('kpis').innerHTML =
      '<div><dt>Watchlist covered</dt><dd>' + D.watchlist_size + ' / ' + D.watchlist_size + '</dd></div>' +
      '<div><dt>Pre-token rows</dt><dd>' + D.board_size + ' <small>(' + D.early_size + ' below floor)</small></dd></div>' +
      '<div><dt>Top implied value</dt><dd>' + money(top ? top.implied_value_usd : 0) + '</dd></div>' +
      '<div><dt>Validation median error</dt><dd>' + D.validation.median_ape_pct + '% <small>held-out</small></dd></div>';
  }

  function fillSelects() {
    var cats = [], chains = [];
    D.rows.forEach(function (r) {
      var c = r.category || 'Other';
      if (cats.indexOf(c) < 0) cats.push(c);
      (r.chains || []).forEach(function (ch) { if (chains.indexOf(ch) < 0) chains.push(ch); });
    });
    cats.sort(); chains.sort();
    document.getElementById('cat').innerHTML = '<option value="all">All categories</option>' +
      cats.map(function (c) { return '<option value="' + esc(c) + '"' + (c === state.cat ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('');
    document.getElementById('chain').innerHTML = '<option value="all">All chains</option>' +
      chains.map(function (c) { return '<option value="' + esc(c) + '"' + (c === state.chain ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('');
    document.getElementById('q').value = state.q;
    document.getElementById('sort').value = state.sort;
  }

  function boardHtml() {
    var el = document.getElementById('board');
    if (state.tab === 'live') {
      var liveRows = D.live.map(function (r) {
        return '<tr><td><span class="tag live">live</span></td>' +
          '<td class="pname"><b>' + esc(r.name) + '</b><span>' + esc(r.category || 'Other') + ' · ' + esc((r.chains || []).slice(0, 2).join(', ') || '—') + '</span></td>' +
          '<td class="num">' + money(r.tvl_usd) + '</td>' +
          '<td class="num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'up' : 'down') + '">' + pct(r.change_7d) + '</td>' +
          '<td class="num">' + money(r.mcap_usd) + '</td></tr>';
      }).join('');
      el.innerHTML = '<div class="panel"><table><caption>Live tokens — these protocols already trade, so the market cap is a fact, not a model. They are set aside from the pre-token ranking.</caption>' +
        '<thead><tr><th>Status</th><th>Protocol</th><th>TVL</th><th>7d</th><th>Market cap</th></tr></thead><tbody>' + liveRows + '</tbody></table></div>';
      document.getElementById('count').textContent = D.live.length + ' live-token protocols';
      return;
    }
    var list = sorted(filtered());
    document.getElementById('count').textContent = list.length + ' of ' + D.board_size + ' rows shown';
    if (!list.length) {
      el.innerHTML = '<div class="panel"><div class="empty"><h2>No protocol matches that filter</h2><p>Clear the search or pick another category or chain.</p><button type="button" id="clear">Clear filters</button></div></div>';
      document.getElementById('clear').addEventListener('click', function () {
        state.q = ''; state.cat = 'all'; state.chain = 'all'; writeHash(); render();
      });
      return;
    }
    var max = 0;
    list.forEach(function (r) { if (r.implied_value_usd > max) max = r.implied_value_usd; });
    var rows = list.map(function (r) {
      var g = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'up' : 'down');
      return '<tr data-slug="' + esc(r.slug) + '" class="' + (state.sel === r.slug ? 'sel' : '') + '" tabindex="0">' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td class="pname"><b>' + esc(r.name) + '</b><span>' + esc(r.category || 'Other') + ' · ' + esc((r.chains || []).slice(0, 2).join(', ') || '—') + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num ' + g + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + age(r.age_days) + '</td>' +
        '<td class="num">' + money(r.fitted_value_usd) + '</td>' +
        '<td class="num">' + prob(r.issue_probability) + '</td>' +
        '<td><span class="bar"><i style="width:' + Math.max(3, Math.round(r.implied_value_usd / max * 100)) + '%"></i><span class="num">' + money(r.implied_value_usd) + '</span></span></td></tr>';
    }).join('');
    el.innerHTML = '<div class="panel"><table><caption>Pre-token protocols, strongest implied value first. Select a row for its model breakdown and farm plan.</caption>' +
      '<thead><tr><th>Rank</th><th>Protocol</th><th>TVL</th><th>7d</th><th>Age</th><th>Fitted value</th><th>Issue prob.</th><th>Implied value</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    el.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      tr.addEventListener('click', function () { openDetail(tr.getAttribute('data-slug')); });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(tr.getAttribute('data-slug')); }
      });
    });
  }

  function modelHtml() {
    var v = D.validation, m = D.model;
    document.getElementById('model').innerHTML =
      '<h2>How implied value is computed — model ' + esc(D.model_version) + '</h2>' +
      '<p>Stage 1, comparables fit: on the traded protocols, log(market cap) is regressed on log(TVL), with a per-category intercept shift shrunk by n / (n + 3). That fitted value is the market cap a traded protocol of this size and kind typically carries. Stage 2, issuance probability: the category token base rate (smoothed toward the overall rate) times bounded size, growth and age multipliers, clamped to 2–90%. Implied value = fitted value × issue probability. One function scores every row; no protocol name is special-cased.</p>' +
      '<div class="formula">log(mcap) = ' + v.intercept + ' + ' + v.slope + ' · log(TVL) + shift[category]<br>' +
      'implied = round(exp(log-fit) × clamp(base_rate × size × growth × age, 0.02, 0.90))</div>' +
      '<div class="grid">' +
      '<div><span>Validation — median error</span><b>' + v.median_ape_pct + '%</b></div>' +
      '<div><span>Validation — mean error</span><b>' + v.mean_ape_pct + '%</b></div>' +
      '<div><span>Held-out traded protocols</span><b>' + v.test_n + ' of ' + (v.train_n + v.test_n) + '</b></div>' +
      '<div><span>Fit R² (training)</span><b>' + v.r2_train + '</b></div>' +
      '<div><span>Slope (log TVL)</span><b>' + v.slope + '</b></div>' +
      '<div><span>Snapshot</span><b>' + esc(D.as_of) + '</b></div></div>' +
      '<p>' + esc(v.method) + '. The fit is honest about its limits: TVL alone explains only part of market cap, so the median held-out error is ' + v.median_ape_pct + '% — treat implied values as a ranking signal, not a price.</p>';
    document.getElementById('notes').innerHTML =
      '<h2>Data, scope and caveats</h2>' +
      '<p>Source: DefiLlama protocol index, snapshot ' + esc(D.as_of) + ' (' + esc(D.source) + '). Floor for the watchlist: $50M TVL. The board covers all ' + D.watchlist_size + ' watchlist protocols plus ' + D.early_size + ' pre-token protocols below the floor, chosen by TVL.</p>' +
      '<p><span class="warn">“No token on record” is not “no token”.</span> A protocol is listed as pre-token only because the snapshot records no market cap, CoinGecko id or symbol for it. DefiLlama records are not proof a token does not exist. Check the protocol itself before acting on any row.</p>' +
      '<p>This page works fully offline: all data is in the data file beside it, and it makes no network requests. Nothing here is investment advice.</p>';
  }

  function openDetail(slug) {
    var row = null;
    D.rows.forEach(function (r) { if (r.slug === slug) row = r; });
    var drawer = document.getElementById('drawer');
    if (!row) { drawer.hidden = true; return; }
    state.sel = slug;
    writeHash();
    var chain = (row.chains || []).join(', ') || 'an unnamed chain';
    drawer.innerHTML =
      '<button type="button" class="close" id="dclose">Close ✕</button>' +
      '<p class="eyebrow">Rank ' + row.rank + ' of ' + D.board_size + '</p>' +
      '<h2>' + esc(row.name) + '</h2>' +
      '<p class="sub">' + esc(row.category || 'Other') + ' · ' + esc(chain) + ' · ' + esc(row.slug) + '</p>' +
      '<section><h3>Implied value — the model, step by step</h3><div class="kv">' +
      '<div><span>TVL</span><b>' + money(row.tvl_usd) + '</b></div>' +
      '<div><span>7-day TVL change</span><b>' + pct(row.change_7d) + '</b></div>' +
      '<div><span>Age with no token on record</span><b>' + age(row.age_days) + '</b></div>' +
      '<div><span>Fitted value (comparables)</span><b>' + money(row.fitted_value_usd) + '</b></div>' +
      '<div><span>Category base rate</span><b>' + prob(row.base_rate) + '</b></div>' +
      '<div><span>Size multiplier</span><b>' + row.size_multiplier + '</b></div>' +
      '<div><span>Growth multiplier</span><b>' + row.growth_multiplier + '</b></div>' +
      '<div><span>Age multiplier</span><b>' + row.age_multiplier + '</b></div>' +
      '<div><span>Issue probability</span><b>' + prob(row.issue_probability) + '</b></div>' +
      '<div><span>Implied value</span><b>' + money(row.implied_value_usd) + '</b></div></div>' +
      '<p class="sub" style="margin-top:10px">Implied = fitted × probability. An estimate for ranking, not a price — see the validation error in the model section.</p></section>' +
      '<section><h3>Farm plan — 7 steps, with cost and time</h3><ol class="steps">' +
      row.farm_steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return '<li><b>' + esc(action) + '</b><span class="cost">' + esc(tail) + '</span></li>';
      }).join('') + '</ol></section>';
    drawer.hidden = false;
    document.getElementById('dclose').addEventListener('click', closeDetail);
    var sel = document.querySelector('tr.sel');
    if (sel) sel.classList.add('sel');
    boardHtml();
  }
  function closeDetail() {
    state.sel = null;
    document.getElementById('drawer').hidden = true;
    writeHash();
    boardHtml();
  }

  function render() {
    kpis();
    fillSelects();
    document.getElementById('tab-pre').setAttribute('aria-selected', state.tab === 'pre' ? 'true' : 'false');
    document.getElementById('tab-live').setAttribute('aria-selected', state.tab === 'live' ? 'true' : 'false');
    boardHtml();
    modelHtml();
    if (state.sel) openDetail(state.sel);
  }

  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; writeHash(); boardHtml(); });
  document.getElementById('cat').addEventListener('change', function (e) { state.cat = e.target.value; writeHash(); boardHtml(); });
  document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; writeHash(); boardHtml(); });
  document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; writeHash(); boardHtml(); });
  document.getElementById('tab-pre').addEventListener('click', function () { state.tab = 'pre'; writeHash(); render(); });
  document.getElementById('tab-live').addEventListener('click', function () { state.tab = 'live'; writeHash(); render(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.sel) closeDetail();
  });

  readHash();
  render();
})();
