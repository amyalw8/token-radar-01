// Token Radar's plain dashboard, radar-2. It reads window.RADAR (written beside dashboard/ by
// main.ts) and renders the ranked board, a filterable table, two charts, and a per-protocol detail
// drawer with the model's own inputs and the protocol's farm plan. No network: every byte it
// shows is in data.js. The page recomputes each row from the snapshot figures, so the code and
// board.json are visibly the same arithmetic.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return 'x' + n.toFixed(3); }

  // The model in one function, ported from lib/model.ts: the page recomputes a row from the
  // snapshot figures and checks the number board.json carries.
  function impliedOf(row, model) {
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    g = Math.min(model.growth_cap, Math.max(model.growth_floor, g));
    var growthMult = 1 + model.growth_amplitude * Math.tanh(g / model.growth_scale);
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity;
    if (age <= model.maturity_peak_days) maturity = model.maturity_floor + (1 - model.maturity_floor) * (age / model.maturity_peak_days);
    else maturity = 1 - (1 - model.maturity_late_floor) * ((Math.min(age, model.maturity_late_days) - model.maturity_peak_days) / (model.maturity_late_days - model.maturity_peak_days));
    return Math.max(1, Math.round(row.tvl_usd * row.category_multiple * growthMult * maturity));
  }
  function growthMultOf(row, model) {
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    g = Math.min(model.growth_cap, Math.max(model.growth_floor, g));
    return 1 + model.growth_amplitude * Math.tanh(g / model.growth_scale);
  }
  function maturityOf(row, model) {
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    if (age <= model.maturity_peak_days) return model.maturity_floor + (1 - model.maturity_floor) * (age / model.maturity_peak_days);
    return 1 - (1 - model.maturity_late_floor) * ((Math.min(age, model.maturity_late_days) - model.maturity_peak_days) / (model.maturity_late_days - model.maturity_peak_days));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }
  function svgEl(tag, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and
  // age decide the action, the capital, the hold and every cost and time. No name is special-cased.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('risk curator') >= 0 || c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' curated vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('basis trading') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' basis vault on ' + chain + ' and keep the position open.';
    if (c.indexOf('cdp manager') >= 0) return 'Open a ' + name + ' vault on ' + chain + ' with $' + capital + ' of collateral and manage the position.';
    if (c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Deposit $' + capital + ' of collateral into ' + name + ' on ' + chain + ' and mint against it.';
    if (c.indexOf('lending') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('yield aggregator') >= 0 || c.indexOf('yield') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' yield vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('chain') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through the chain\'s own bridge and use it in the chain\'s apps.';
    if (c.indexOf('staking pool') >= 0 || c.indexOf('restak') >= 0) return 'Stake $' + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('payments') >= 0) return 'Make $' + capital + ' of payments through ' + name + ' on ' + chain + ' and keep the receipts.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    if (c.indexOf('rwa') >= 0) return 'Mint $' + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('stablecoin wrapper') >= 0 || c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('governance') >= 0) return 'Lock $' + capital + ' in ' + name + "'s governance on " + chain + ' and vote once.';
    if (c.indexOf('index') >= 0) return 'Buy $' + capital + ' of the ' + name + ' index on ' + chain + ' and hold it.';
    if (c.indexOf('liquidity manager') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' managed liquidity position on ' + chain + '.';
    if (c.indexOf('otc') >= 0) return 'Complete one $' + capital + ' OTC trade through ' + name + ' on ' + chain + '.';
    if (c.indexOf('crypto card') >= 0) return 'Load $' + capital + ' onto a ' + name + ' card on ' + chain + ' and spend it through the card.';
    if (c.indexOf('decentralized btc') >= 0 || c.indexOf('anchor btc') >= 0) return 'Deposit $' + capital + ' of BTC through ' + name + ' on ' + chain + ' and keep the receipt.';
    if (c.indexOf('dual-token') >= 0) return 'Mint $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('interest rate') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' rate market on ' + chain + ' and hold the position.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var second = p.chains && p.chains.length > 1 ? p.chains[1] : null;
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var fifth = second !== null
      ? { text: 'Do the main action on ' + chain + ' first, then repeat a smaller $' + Math.floor(capital / 2) + ' position on ' + second + ' so both chains see the wallet.', cost: 'about $' + Math.floor(capital / 2) + ' of extra capital and $2 of gas', time: '10 minutes' }
      : { text: 'Check whether ' + p.name + ' runs a points program; if it does, confirm this wallet is enrolled before you deposit.', cost: 'no fee to check', time: '5 minutes' };
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      fifth,
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tab')) state.tab = params.get('tab');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'multiple') { av = a.category_multiple; bv = b.category_multiple; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function radarMark() {
    var svg = svgEl('svg', { width: 26, height: 26, viewBox: '0 0 26 26', 'aria-hidden': 'true' });
    svg.appendChild(svgEl('circle', { cx: 13, cy: 13, r: 11, fill: 'none', stroke: '#e8a33d', 'stroke-width': 1.4 }));
    svg.appendChild(svgEl('circle', { cx: 13, cy: 13, r: 6, fill: 'none', stroke: '#8a94a6', 'stroke-width': 1 }));
    svg.appendChild(svgEl('line', { x1: 13, y1: 2, x2: 13, y2: 24, stroke: '#8a94a6', 'stroke-width': 1 }));
    svg.appendChild(svgEl('line', { x1: 2, y1: 13, x2: 24, y2: 13, stroke: '#8a94a6', 'stroke-width': 1 }));
    svg.appendChild(svgEl('line', { x1: 13, y1: 13, x2: 21, y2: 6, stroke: '#e8a33d', 'stroke-width': 1.4 }));
    svg.appendChild(svgEl('circle', { cx: 18, cy: 9, r: 2.2, fill: '#e8a33d' }));
    return svg;
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, radarMark(), el('span', { class: 'brand-name', text: 'TOKEN RADAR' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', null,
          'The watchlist is the floor: every protocol with at least $', el('b', { text: Math.round(DATA.floor_usd / 1e6) + 'M' }),
          ' of TVL and no token on record. The early radar adds ', el('b', { text: String(DATA.early_size) }),
          ' genuine pre-token protocols below that floor — and nothing wrapped, staked or bridged. ',
          'Implied value is a model, not a promise.')
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Top implied value' }), el('b', { text: fmtUsd(DATA.rows[0].implied_value_usd) })),
        el('div', { class: 'fact' }, el('span', { text: 'Median 7-day TVL change' }), el('b', { text: fmtPct(DATA.median_change_7d) }))
      )
    );
  }

  function kpis() {
    var med = DATA.median_change_7d;
    return el('section', { class: 'kpis', 'aria-label': 'Board summary' },
      el('div', { class: 'kpi' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
      el('div', { class: 'kpi' }, el('span', { text: 'Rows on the board' }), el('b', { text: String(DATA.board_size) })),
      el('div', { class: 'kpi' }, el('span', { text: 'Top implied value' }), el('b', { text: fmtUsd(DATA.rows[0].implied_value_usd) })),
      el('div', { class: 'kpi' }, el('span', { text: 'Median 7-day change' }), el('b', { class: med !== null && med < 0 ? 'neg' : '', text: fmtPct(med) }))
    );
  }

  function median(values) {
    var s = values.slice().sort(function (a, b) { return a - b; });
    var n = s.length, mid = Math.floor(n / 2);
    return n % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function categoryBars() {
    var byCat = {};
    DATA.rows.forEach(function (r) {
      var c = r.category || 'Other';
      (byCat[c] = byCat[c] || []).push(r.implied_value_usd);
    });
    var cats = Object.keys(byCat).map(function (c) { return { c: c, med: median(byCat[c]), n: byCat[c].length }; })
      .sort(function (a, b) { return b.med - a.med; }).slice(0, 8);
    var W = 560, H = 252, left = 132, right = 118, top = 8, rowH = 28;
    var max = cats[0].med || 1;
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Median implied value by category' });
    cats.forEach(function (d, i) {
      var y = top + i * rowH;
      var w = Math.max(2, (d.med / max) * (W - left - right));
      var label = svgEl('text', { x: left - 8, y: y + 13, 'text-anchor': 'end', 'font-size': 11 });
      label.textContent = d.c.length > 20 ? d.c.slice(0, 19) + '…' : d.c;
      svg.appendChild(label);
      svg.appendChild(svgEl('rect', { x: left, y: y + 3, width: w, height: 12, fill: '#e8a33d' }));
      var val = svgEl('text', { x: left + w + 8, y: y + 13, 'font-size': 11, class: 'bar-value' });
      val.textContent = fmtUsd(d.med) + ' · n=' + d.n;
      svg.appendChild(val);
    });
    return el('div', { class: 'chart' },
      el('h3', { text: 'Median implied value by category' }),
      el('p', { class: 'sub', text: 'Where the model puts the value: curators and basis traders price highest per protocol.' }),
      svg);
  }

  function scatter() {
    var rows = DATA.rows;
    var W = 560, H = 252, left = 48, right = 12, top = 10, bottom = 26;
    var xs = rows.map(function (r) { return Math.log10(r.tvl_usd); });
    var ys = rows.map(function (r) { return Math.log10(r.implied_value_usd); });
    var x0 = Math.floor(Math.min.apply(null, xs)), x1 = Math.ceil(Math.max.apply(null, xs));
    var y0 = Math.floor(Math.min.apply(null, ys)), y1 = Math.ceil(Math.max.apply(null, ys));
    var X = function (v) { return left + ((v - x0) / (x1 - x0)) * (W - left - right); };
    var Y = function (v) { return top + (1 - (v - y0) / (y1 - y0)) * (H - top - bottom); };
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'TVL against implied value, log scale' });
    var moneyTick = function (exp) {
      if (exp >= 9) return '$' + Math.pow(10, exp - 9) + 'B';
      if (exp >= 6) return '$' + Math.pow(10, exp - 6) + 'M';
      return '$' + Math.pow(10, exp - 3) + 'K';
    };
    var gx, gy;
    for (gx = x0; gx <= x1; gx++) {
      svg.appendChild(svgEl('line', { x1: X(gx), y1: top, x2: X(gx), y2: H - bottom, class: 'grid' }));
      var xl = svgEl('text', { x: X(gx), y: H - 8, 'text-anchor': 'middle', 'font-size': 10 });
      xl.textContent = moneyTick(gx);
      svg.appendChild(xl);
    }
    for (gy = y0; gy <= y1; gy++) {
      svg.appendChild(svgEl('line', { x1: left, y1: Y(gy), x2: W - right, y2: Y(gy), class: 'grid' }));
      var yl = svgEl('text', { x: left - 6, y: Y(gy) + 3, 'text-anchor': 'end', 'font-size': 10 });
      yl.textContent = moneyTick(gy);
      svg.appendChild(yl);
    }
    svg.appendChild(svgEl('line', { x1: left, y1: H - bottom, x2: W - right, y2: H - bottom, class: 'axis' }));
    svg.appendChild(svgEl('line', { x1: left, y1: top, x2: left, y2: H - bottom, class: 'axis' }));
    rows.forEach(function (r) {
      var dot = svgEl('circle', {
        cx: X(Math.log10(r.tvl_usd)).toFixed(1), cy: Y(Math.log10(r.implied_value_usd)).toFixed(1), r: r.rank <= 3 ? 4 : 2.6,
        fill: r.rank <= 40 ? '#e8a33d' : '#7a8ba8', 'fill-opacity': r.rank <= 40 ? 0.95 : 0.7
      });
      var title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = r.name + ': TVL ' + fmtUsd(r.tvl_usd) + ', implied ' + fmtUsd(r.implied_value_usd);
      dot.appendChild(title);
      svg.appendChild(dot);
    });
    return el('div', { class: 'chart' },
      el('h3', { text: 'TVL against implied value' }),
      el('p', { class: 'sub', text: 'Log scale, both axes. Amber dots are the top 40 rows; the spread is the category multiple at work.' }),
      svg);
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var catSel = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c + ' (' + DATA.rows.filter(function (r) { return (r.category || 'Other') === c; }).length + ')', selected: c === state.category ? 'selected' : null }); })
    );
    catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); render(); });
    var chainSel = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' ▼' : ' ▲' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; writeHash(); render(); } })
      ));
    }
    var max = list[0].implied_value_usd || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'rank', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtMult(r.category_multiple) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('multiple', 'Multiple'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking — and their prices are what the category multiples are read from.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var inBoard = {};
    DATA.rows.forEach(function (r) { inBoard[r.category || 'Other'] = true; });
    var tableRows = DATA.category_multiples
      .filter(function (t) { return inBoard[t.category]; })
      .sort(function (a, b) { return b.applied - a.applied; });
    var tbody = el('tbody');
    tableRows.forEach(function (t) {
      tbody.appendChild(el('tr', null,
        el('td', { text: t.category }),
        el('td', { class: 'num', text: String(t.live_count) }),
        el('td', { class: 'num', text: t.median_ratio === null ? '—' : 'x' + t.median_ratio.toFixed(3) }),
        el('td', { class: 'num', text: 'x' + t.applied.toFixed(3) })
      ));
    });
    return el('section', { class: 'model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'One function scores every row. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x ', el('b', { text: 'category multiple' }), ' x (1 + 0.4 x tanh(clamp(change_7d, -80, 200) / 30)) x maturity(age) )'
      ),
      el('p', { class: 'note', text: 'The category multiple is the market’s own pricing, read out of this snapshot: the median market-cap-to-TVL ratio of the live-token protocols in the same category, shrunk toward the market-wide median of x' + DATA.global_multiple.toFixed(3) + ' with weight n/(n+3), and capped at x0.600. A category with no live-token protocol takes the market-wide median. Growth saturates on purpose — a week’s move is noisy, so a +30% week is worth nearly as much as a +120% week. Maturity peaks at two years (0.55 at listing, 1.00 at 730 days) and fades to 0.80 by five years: a protocol that has run five years with no token has had every chance to launch one. An unlisted age uses 365 days.' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'mult-table' },
          el('caption', { class: 'sub', text: 'Category multiples, as computed from this snapshot. Median is the raw median of the live-token protocols; applied is the shrunk, capped value the model uses.' }),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: 'Category' }),
            el('th', { scope: 'col', text: 'Live protocols' }),
            el('th', { scope: 'col', text: 'Median mcap/TVL' }),
            el('th', { scope: 'col', text: 'Applied multiple' })
          )),
          tbody
        )
      ),
      el('p', { class: 'note', text: 'The board leaves out wrapped, staked and bridged products of tokens that already trade, versioned pools and exchanges — the watchlist’s own rule, applied to the whole board. That is why no bridge and no wrapped token tops it.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    var recomputed = impliedOf(row, DATA.model);
    var multRow = DATA.category_multiples.filter(function (t) { return t.category === (row.category || 'Other'); })[0];
    var comps = DATA.live.filter(function (l) { return l.category === row.category; }).slice(0, 3);
    var compSection;
    if (comps.length > 0) {
      var compRows = comps.map(function (l) {
        var ratio = l.mcap_usd !== null && l.tvl_usd > 0 ? l.mcap_usd / l.tvl_usd : null;
        return el('div', null, el('span', { text: l.name }), el('b', { text: fmtUsd(l.mcap_usd) + ' mcap · x' + (ratio === null ? 'n/a' : ratio.toFixed(2)) + ' of TVL' }));
      });
      compSection = el('section', { class: 'detail-section' },
        el('h3', { text: 'What the market pays for this category' }),
        el('div', { class: 'comps' }, compRows),
        el('p', { class: 'sub', text: 'Live-token protocols in the same category, by market cap. Their median ratio is what the x' + row.category_multiple.toFixed(3) + ' multiple is read from.' })
      );
    } else if (multRow && multRow.live_count > 0) {
      // DATA.live is only the top 24 by market cap, so a category can have live-token protocols
      // without any of them being listed here. The multiples table still knows the count and the
      // median, so the section says so instead of claiming the category has no live token.
      compSection = el('section', { class: 'detail-section' },
        el('h3', { text: 'What the market pays for this category' }),
        el('p', { class: 'sub', text: multRow.live_count + ' live-token protocol' + (multRow.live_count > 1 ? 's' : '') + ' in this category trade' + (multRow.live_count > 1 ? '' : 's') + '; their median market-cap-to-TVL ratio is x' + (multRow.median_ratio === null ? 'n/a' : multRow.median_ratio.toFixed(3)) + '. None is in the top 24 by market cap, so none is listed here — the x' + row.category_multiple.toFixed(3) + ' multiple is read from that median, shrunk toward the market-wide median and capped at x0.600.' })
      );
    } else {
      compSection = el('section', { class: 'detail-section' },
        el('h3', { text: 'What the market pays for this category' }),
        el('p', { class: 'sub', text: 'No live-token protocol in this category trades yet, so the model uses the market-wide multiple of x' + DATA.global_multiple.toFixed(3) + '.' })
      );
    }
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Category multiple' + (multRow ? ' (' + multRow.live_count + ' live)' : '') }), el('b', { class: 'num', text: fmtMult(row.category_multiple) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    dialog.appendChild(compSection);
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(kpis());
    var charts = el('section', { class: 'charts' });
    charts.appendChild(categoryBars());
    charts.appendChild(scatter());
    shell.appendChild(charts);
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    shell.appendChild(el('footer', { class: 'foot' },
      el('span', { text: 'Source: ' + DATA.source + '. Snapshot ' + DATA.as_of + ', floor $' + Math.round(DATA.floor_usd / 1e6) + 'M. Model ' + DATA.model_version + '.' }),
      el('span', { text: 'Implied value is the entry’s own claim from the snapshot’s figures, never a price and never a prediction that a token is issued. “No token” means the snapshot records none.' })
    ));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
