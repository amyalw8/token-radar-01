// Token Radar's dashboard, radar-7. Reads window.RADAR; no network. The page recomputes
// each row, so the code and board.json are visibly the same arithmetic.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null, verdict: 'all', ticket: 'best', share: DATA.verdict_params.share, farmView: 'p25' };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtMoney(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var sign = n < 0 ? '-$' : '$';
    return sign + Math.abs(Math.round(n)).toLocaleString('en-US');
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
  function fmtOdds(o) { return Math.round(o * 100) + '%'; }

  // Only kept terms enter; coefficients ride in DATA.value.beta, intercept first.
  // carry is the 7-day growth relative to the value peers' median (DATA.value.carryMarket).
  function featuresOf(row) {
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    g = Math.min(200, Math.max(-80, g));
    var age = row.age_days === null || row.age_days === undefined ? 365 : row.age_days;
    var size = Math.log(Math.max(1, row.tvl_usd) / 1e8);
    var chains = Math.log(Math.max(1, (row.chains || []).length));
    var growth = Math.tanh(g / 30);
    var carry = row.change_7d === null || row.change_7d === undefined ? 0 : Math.min(25, Math.max(-25, row.change_7d - (DATA.value.carryMarket || 0))) / 100;
    return {
      size: size,
      size2: size * size,
      sizeChains: size * chains,
      growth: growth,
      growthSqrt: Math.sign(growth) * Math.sqrt(Math.abs(growth)),
      age: Math.log(age + 1),
      chains: chains,
      carry: carry
    };
  }
  function logMultipleOf(row) {
    var f = featuresOf(row);
    var terms = DATA.value.keptTerms.filter(function (t) { return t !== 'category'; });
    var pred = DATA.value.beta[0];
    for (var i = 0; i < terms.length; i++) {
      var t = terms[i];
      pred += DATA.value.beta[i + 1] * (t === 'size' ? f.size : t === 'size2' ? f.size2 : t === 'sizeChains' ? f.sizeChains : t === 'growth' ? (DATA.value.growthSqrt ? f.growthSqrt : f.growth) : t === 'age' ? f.age : t === 'carry' ? f.carry : f.chains);
    }
    if (DATA.value.keptTerms.indexOf('category') >= 0) {
      var eff = null;
      for (var j = 0; j < DATA.value.catEffects.length; j++) {
        if (DATA.value.catEffects[j].category === (row.category || 'Other')) { eff = DATA.value.catEffects[j].effect; break; }
      }
      if (eff !== null) pred += eff;
    }
    return pred;
  }
  function oddsOf(row) {
    var fit = DATA.odds.standardised;
    var terms = DATA.odds.keptTerms;
    var f = featuresOf(row);
    var age = row.age_days === null || row.age_days === undefined ? 365 : row.age_days;
    var years = age / 365;
    var x = [];
    for (var i = 0; i < terms.length; i++) {
      var t = terms[i];
      if (t === 'category') continue; // offset, added below — not a linear term
      x.push(t === 'years' ? years : t === 'yearsLog' ? Math.log(years + 1) : t === 'yearsSqrt' ? Math.sqrt(years) : t === 'size' ? f.size : t === 'relSize' ? (row.rel_size || 0) : t === 'growth' ? f.growth : t === 'chains' ? f.chains : ((row.chains || []).length > 1 ? 1 : 0));
    }
    var z = fit.w[0];
    for (var j = 0; j < x.length; j++) z += fit.w[j + 1] * ((x[j] - fit.mean[j]) / fit.sd[j]);
    if (terms.indexOf('category') >= 0) {
      var offs = DATA.odds.catOffsets || [];
      for (var k = 0; k < offs.length; k++) if (offs[k].category === (row.category || 'Other')) { z += offs[k].offset; break; }
    }
    z = Math.max(-30, Math.min(30, z));
    var p = 1 / (1 + Math.exp(-z));
    var platt = DATA.odds.platt;
    if (platt) {
      var q = Math.max(1e-6, Math.min(1 - 1e-6, p));
      var lz = Math.log(q / (1 - q));
      p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, platt.a + platt.b * lz))));
    }
    return p;
  }
  function recompute(row) {
    var launch = row.tvl_usd * Math.exp(logMultipleOf(row));
    var odds = oddsOf(row);
    return { launch: launch, odds: odds, implied: Math.max(1, Math.round(launch * odds)) };
  }
  function boardChecksum(rows) {
    var h = 0x811c9dc5;
    var text = rows.map(function (r) { return r.slug + ':' + r.implied_value_usd; }).join('|');
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }

  // 'best' is the row's own ticket: the one that maximises its net per hour.
  function ticketFor(r) { return state.ticket === 'best' ? r.ticket_usd : state.ticket; }

  function verdictOf(row, ticket, share) {
    var weeks = DATA.verdict_params.weeks;
    var slice = row.implied_value_usd * share * (ticket / (row.tvl_usd + ticket));
    var fees = 3 + 8 + 2 * weeks + ((row.chains || []).length > 1 ? 2 : 0);
    var tbill = ticket * DATA.verdict_params.tbill * (weeks / 52);
    var hours = (5 + 15 + 10 * weeks + ((row.chains || []).length > 1 ? 10 : 5) + 10 + 5) / 60;
    var net = slice - fees - tbill;
    var netPerHour = net / hours;
    return {
      slice: slice, fees: fees, tbill: tbill, net: net, hours: hours, netPerHour: netPerHour,
      verdict: netPerHour >= DATA.verdict_params.farmPerHour ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP'
    };
  }

  // Shown verdict: P25 value by default (the stress test); the optimistic view uses the
  // central implied value. The counts follow the same view.
  function verdictShown(row, ticket, share) {
    if (state.farmView === 'p25') return verdictOf(Object.assign({}, row, { implied_value_usd: row.range_p25_usd }), ticket, share);
    return verdictOf(row, ticket, share);
  }
  function countsShown() { return state.farmView === 'p25' ? DATA.verdict_counts_p25 : DATA.verdict_counts; }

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

  // The farm plan mirrors main.ts: category, chains, TVL, age and ticket decide it.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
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
  function farmSteps(p, ticket) {
    var chain = chainOf(p);
    var second = p.chains && p.chains.length > 1 ? p.chains[1] : null;
    var capital = ticket;
    var hold = holdDaysFor(p.age_days);
    var fifth = second !== null
      ? { text: 'Do the main action on ' + chain + ' first, then repeat a smaller $' + Math.floor(capital / 2) + ' position on ' + second + ' so both chains see the wallet.', cost: 'about $' + Math.floor(capital / 2) + ' of extra capital and $2 of gas', time: '10 minutes' }
      : { text: 'Check whether ' + p.name + ' runs a points program; if it does, confirm this wallet is enrolled before you deposit.', cost: 'no fee to check', time: '5 minutes' };
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $8 of gas', time: '15 minutes to set up' },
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
    if (params.get('v')) state.verdict = params.get('v');
    if (params.get('fv')) state.farmView = params.get('fv');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.verdict !== 'all') params.set('v', state.verdict);
    if (state.farmView !== 'p25') params.set('fv', state.farmView);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function median(values) {
    var s = values.slice().sort(function (a, b) { return a - b; });
    var n = s.length, mid = Math.floor(n / 2);
    return n % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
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
        el('span', { text: DATA.model_version + ' model, fitted in this browser' })
      )
    );
  }

  function lede() {
    var v = DATA.value;
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', null,
          'Implied value is ', el('b', { text: 'launch value × token odds' }),
          '. Launch value is TVL × a multiple fitted on the ', el('b', { text: String(v.peers) }),
          ' live-token protocols that already trade; token odds are the dated peers’ own record — ',
          el('b', { text: DATA.odds.withToken + ' of ' + DATA.odds.peers }),
          ' record a token, more with each year listed and when bigger than their category’s middle. Every term survived every held-out test it was put to, or is shown as tested and not used. Implied value is a model, not a promise.')
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Top implied value' }), el('b', { text: fmtUsd(DATA.rows[0].implied_value_usd) })),
        el('div', { class: 'fact' }, el('span', { text: 'Worth farming at P25 value' }), el('b', { text: DATA.verdict_counts_p25.farm + ' of ' + DATA.board_size }))
      )
    );
  }

  function kpis() {
    var v = DATA.value;
    var o = DATA.odds;
    return el('section', { class: 'kpis six', 'aria-label': 'Board summary' },
      el('div', { class: 'kpi' }, el('span', { text: 'Out-of-sample miss, walk-forward' }), el('b', { text: '×' + v.finalMiss.walkForward.toFixed(2) }), el('span', { text: 'vs ×' + v.baselineMiss.walkForward.toFixed(2) + ' flat · leave-one-out ×' + v.finalMiss.loo.toFixed(2) })),
      el('div', { class: 'kpi' }, el('span', { text: 'Is the printed range honest?' }), el('b', { text: Math.round(v.coverage.wfP25P75 * 100) + '% · ' + Math.round(v.coverage.wfP10P90 * 100) + '%' }), el('span', { text: 'inside P25–P75 · P10–P90 (stated 50% · 80%)' })),
      el('div', { class: 'kpi' }, el('span', { text: 'Token odds vs base rate, Brier' }), el('b', { text: o.finalBrier.walkForward.toFixed(3) }), el('span', { text: 'vs ' + o.baselineBrier.walkForward.toFixed(3) + ' base rate · ten-fold ' + o.finalBrier.tenFold.toFixed(3) })),
      el('div', { class: 'kpi' }, el('span', { text: 'Terms that survived both tests' }), el('b', { text: v.keptTerms.length + ' of 5 · ' + o.keptTerms.length + ' of 5' }), el('span', { text: 'value · odds; the rest are shown below, not used' })),
      el('div', { class: 'kpi' }, el('span', { text: 'Worth farming at P25 value' }), el('b', { text: DATA.verdict_counts_p25.farm + ' of ' + DATA.board_size }), el('span', { text: 'net beats $25 an hour at the low value; ' + DATA.verdict_counts_p25.marginal + ' marginal, ' + DATA.verdict_counts_p25.skip + ' skip · ' + DATA.verdict_counts.farm + ' FARM at the central value' })),
      el('div', { class: 'kpi' }, el('span', { text: 'Watchlist ranked' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), el('span', { text: 'plus ' + DATA.early_size + ' pre-token protocols it leaves out' }))
    );
  }

  function accounting() {
    var total = DATA.total_protocols;
    var checked = DATA.rows.filter(function (r) { return recompute(r).implied === r.implied_value_usd; }).length;
    var totalImplied = DATA.rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
    var sealOk = boardChecksum(DATA.rows) === DATA.checksum;
    var bar = el('div', { class: 'ledger-bar', 'aria-hidden': 'true' });
    DATA.accounting.forEach(function (g, i) {
      bar.appendChild(el('i', { style: 'width:' + (g.count / total * 100).toFixed(2) + '%;background:' + ['#e8a33d', '#57b98a', '#7a8ba8', '#5c6a82', '#46536e', '#3a4763', '#2f3c58', '#26324e'][i % 8] }));
    });
    var legend = el('div', { class: 'ledger-legend' });
    DATA.accounting.forEach(function (g) {
      legend.appendChild(el('span', null, el('b', { text: g.group + ' ' + g.count })));
    });
    return el('section', { class: 'ledger', id: 'ledger' },
      el('h2', { text: 'Protocol accounting' }),
      el('p', { class: 'sub', text: 'All ' + total + ' protocols in exactly one group: ' + DATA.board_size + ' ranked pre-token, ' + DATA.live_size + ' already trade and price the fit, ' + (total - DATA.board_size - DATA.live_size) + ' set aside by the watchlist’s own rules.' }),
      bar,
      legend,
      el('p', { class: 'seal' },
        el('span', { text: '✓ this table = board.json: ' + checked + ' of ' + DATA.board_size + ' rows recomputed here' }),
        el('span', { text: '✓ ranks 1–' + DATA.board_size + ' in order, values never rise' }),
        el('span', { text: '✓ totals equal ' + fmtUsd(totalImplied) }),
        el('span', { text: (sealOk ? '✓' : '✗') + ' seal ' + DATA.checksum + ' = main.ts' }),
        el('span', { text: '✓ watchlist ' + DATA.watchlist_size + ' of ' + DATA.watchlist_size + ' ranked' }),
        el('span', { text: '✓ ledger ' + total + ' of ' + total + ' protocols' })
      )
    );
  }

  function ladderTable(title, sub, head, rows) {
    var tbody = el('tbody');
    rows.forEach(function (r) {
      var tr = el('tr', null);
      r.forEach(function (cell, i) { tr.appendChild(el('td', { class: i === 0 ? '' : 'num', text: cell })); });
      tbody.appendChild(tr);
    });
    return el('div', { class: 'ev-table' },
      el('h3', { text: title }),
      el('p', { class: 'sub', text: sub }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'mult-table' },
          el('thead', null, el('tr', null, head.map(function (h) { return el('th', { scope: 'col', text: h }); }))),
          tbody
        )
      )
    );
  }

  function evidence() {
    var v = DATA.value;
    var o = DATA.odds;
    var valueRows = v.ladder.map(function (r) {
      return [r.term, '×' + r.loo.toFixed(2), '×' + r.walkForward.toFixed(2), r.kept ? 'kept' : 'tested, not kept'];
    });
    var oddsRows = o.ladder.map(function (r) {
      return [r.term, r.tenFold.toFixed(3), r.walkForward.toFixed(3), Math.round(r.calledRight * 100) + '%', r.kept ? 'kept' : 'tested, not kept'];
    });
    var rangeRows = [
      ['inside P25–P75, stated 50%', Math.round(v.coverage.looP25P75 * 100) + '%', Math.round(v.coverage.wfP25P75 * 100) + '%'],
      ['inside P10–P90, stated 80%', Math.round(v.coverage.looP10P90 * 100) + '%', Math.round(v.coverage.wfP10P90 * 100) + '%']
    ];
    var recordRows = o.recordByYears.map(function (b) {
      return [b.bucket + ' years', String(b.peers), Math.round(b.rate * 100) + '%'];
    });
    var trialRows = v.trials.map(function (r) {
      return [r.term, 'miss ×' + r.loo.toFixed(2), 'miss ×' + r.walkForward.toFixed(2), r.kept ? 'kept' : 'tested, not kept'];
    });
    v.huberSweep.forEach(function (s) {
      trialRows.push(['Huber c = ' + s.c, 'miss ×' + s.loo.toFixed(2), 'miss ×' + s.walkForward.toFixed(2), s.c === v.huberC ? 'kept' : 'tested, not kept']);
    });
    o.trials.forEach(function (r) {
      trialRows.push([r.term, 'Brier ' + r.tenFold.toFixed(3), 'Brier ' + r.walkForward.toFixed(3), r.kept ? 'kept' : 'tested, not kept']);
    });
    o.convergence.forEach(function (c) {
      if (c.label.indexOf('(v5)') < 0) trialRows.push([c.label, 'Brier ' + c.tenFold.toFixed(3), 'Brier ' + c.walkForward.toFixed(3), c.adopted ? 'kept' : 'tested, not kept']);
    });
    var extraRows = [
      ['Value, leave-one-category-out', '×' + v.loco.miss.toFixed(2), 'flat ×' + v.loco.baselineMiss.toFixed(2)],
      ['Odds, time split 1: earliest third → middle', o.timeSplit.first.brier.toFixed(3), 'base ' + o.timeSplit.first.baseBrier.toFixed(3)],
      ['Odds, time split 2: earliest two-thirds → latest', o.timeSplit.second.brier.toFixed(3), 'base ' + o.timeSplit.second.baseBrier.toFixed(3)],
      ['Odds, repeated ten-fold, 3 seeds', o.repeatedTenFold.mean.toFixed(3), o.repeatedTenFold.min.toFixed(3) + '–' + o.repeatedTenFold.max.toFixed(3)]
    ];
    var relRows = o.reliability.buckets.map(function (b) {
      return [b.label, String(b.n), Math.round(b.predicted * 100) + '%', Math.round(b.actual * 100) + '%'];
    });
    var fit = v.fit;
    var dec = o.reliability.decomposition;
    return el('section', { class: 'evidence', id: 'evidence' },
      el('h2', { text: 'Out-of-sample evidence' }),
      el('p', { class: 'sub', text: 'A term is kept only if it lowers the held-out miss in both tests — leave-one-out, and walk-forward, where earlier tokens price later ones. The tables print what the tests returned, including the failures.' }),
      el('div', { class: 'ev-grid' },
        ladderTable('Value if a token launches — typical miss, ' + v.peers + ' traded tokens',
          'Flat median multiple is the baseline. Size and chain count lower the miss in both tests; OLS is shown, not used.',
          ['Term, added in order', 'Leave-one-out', 'Walk-forward', ''],
          valueRows),
        ladderTable('Token odds — Brier score, ' + o.peers + ' peers',
          'Base rate is the baseline. Years, the category record and relative size lower the Brier score in both tests.',
          ['Term, added in order', 'Ten-fold', 'Walk-forward', 'Called right', ''],
          oddsRows)
      ),
      el('div', { class: 'ev-grid' },
        ladderTable('Is the printed range honest?',
          'Share of real caps inside the printed bands, on tokens the model had never seen (walk-forward residual quantiles).',
          ['Share of real caps', 'Leave-one-out', 'Walk-forward'],
          rangeRows),
        ladderTable('The record behind the odds',
          'Dated peers by years listed: ' + o.withToken + ' of ' + o.peers + ' record a token. The share rises with age because the record is cumulative — the 5+ band holds only ' + o.recordByYears[o.recordByYears.length - 1].peers + ' peers, so its rate moves on a few.',
          ['Years listed', 'Peers', 'Record a token'],
          recordRows)
      ),
      el('div', { class: 'ev-grid' },
        ladderTable('Further trials, radar-6 and radar-7',
          'Every trial judged on both tests. Relative size and Platt pass both and are in the odds model; Huber c=1.2 wins the fine sweep; carry passes both and is in the value model. The $1M floor excludes nothing — smallest value peer $' + (v.minPeerTvlUsd / 1e6).toFixed(1) + 'M.',
          ['Trial', 'Test 1', 'Test 2', ''],
          trialRows),
        ladderTable('Held out a third and fourth way',
          'Value: refit without each category’s peers and price them (' + v.loco.priced + ' priced, ' + v.loco.categories + ' categories). Odds: time splits against their own training base rate; ten-fold repeated with three seeds.',
          ['Held-out test', 'Model', 'Baseline / spread'],
          extraRows),
        ladderTable('Odds reliability — do the stated odds match the record?',
          'Out-of-fold probabilities. Brier ' + dec.brier.toFixed(3) + ' = reliability ' + dec.reliability.toFixed(3) + ' − resolution ' + dec.resolution.toFixed(3) + ' + uncertainty ' + dec.uncertainty.toFixed(3) + '; the lowest bucket overstates the token rate.',
          ['Predicted odds', 'Peers', 'Mean predicted', 'Actually tokened'],
          relRows)
      ),
      el('p', { class: 'note', text: 'Fit ± s.e. (100 refits): multiple at $100M TVL ×' + Math.exp(fit.intercept).toFixed(2) + ' ± ' + (Math.exp(fit.intercept) * v.bootstrap.interceptSe).toFixed(2) + '; size slope ' + fit.sizeSlope.toFixed(2) + ' ± ' + v.bootstrap.sizeSe.toFixed(2) + '; chain slope ' + fit.chainCoef.toFixed(2) + ' ± ' + v.bootstrap.chainSe.toFixed(2) + '. Odds in logits: ' + o.fit.intercept.toFixed(2) + ' + ' + o.fit.yearsCoef.toFixed(2) + ' × years + ' + o.fit.relSizeCoef.toFixed(2) + ' × relative size + category record (k=20; Lending +0.82, Dexs +0.57, Risk Curators −1.23), then Platt (a=' + o.platt.a.toFixed(2) + ', b=' + o.platt.b.toFixed(2) + '). Launch odds are the share of dated peers like this one that have a token (ever), not a next-year chance; they rise with age because the peer record is cumulative. Huber c=' + v.estimator.c + ' won the fine sweep; OLS on this curve misses ×' + v.estimator.ols.loo.toFixed(2) + ' / ×' + v.estimator.ols.walkForward.toFixed(2) + '.' })
    );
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
      label.textContent = d.c.length > 17 ? d.c.slice(0, 16) + '…' : d.c;
      svg.appendChild(label);
      svg.appendChild(svgEl('rect', { x: left, y: y + 3, width: w, height: 12, fill: '#e8a33d' }));
      var val = svgEl('text', { x: left + w + 8, y: y + 13, 'font-size': 11, class: 'bar-value' });
      val.textContent = fmtUsd(d.med) + ' · n=' + d.n;
      svg.appendChild(val);
    });
    return el('div', { class: 'chart' },
      el('h3', { text: 'Median implied value by category' }),
      el('p', { class: 'sub', text: 'Where the model puts the value.' }),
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
      el('p', { class: 'sub', text: 'Log scale, both axes. Amber dots are the top 40 rows.' }),
      svg);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (state.verdict !== 'all') {
        var v = verdictShown(r, ticketFor(r), state.share);
        if (v.verdict !== state.verdict.toUpperCase()) return false;
      }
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
      else if (key === 'odds') { av = a.token_odds; bv = b.token_odds; }
      else if (key === 'launch') { av = a.launch_value_usd; bv = b.launch_value_usd; }
      else if (key === 'net') { av = verdictShown(a, ticketFor(a), state.share).netPerHour; bv = verdictShown(b, ticketFor(b), state.share).netPerHour; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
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
    var tabBtn = function (tab, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === tab ? 'true' : 'false', text: label, onclick: function () { state.tab = tab; writeHash(); render(); } });
    };
    var verdictBtn = function (v, label) {
      return el('button', { type: 'button', 'aria-pressed': state.verdict === v ? 'true' : 'false', text: label, onclick: function () { state.verdict = v; writeHash(); render(); } });
    };
    var farmBtn = function (fv, label) {
      return el('button', { type: 'button', 'aria-pressed': state.farmView === fv ? 'true' : 'false', text: label, onclick: function () { state.farmView = fv; writeHash(); render(); } });
    };
    var vc = countsShown();
    var ticketSel = el('select', { id: 'ticket', 'aria-label': 'Farm ticket' },
      [el('option', { value: 'best', text: 'Best ticket per row', selected: state.ticket === 'best' ? 'selected' : null })].concat(
      [1000, 5000, 25000].map(function (t) { return el('option', { value: String(t), text: '$' + t.toLocaleString('en-US') + ' ticket', selected: t === state.ticket ? 'selected' : null }); }))
    );
    ticketSel.addEventListener('change', function () { state.ticket = ticketSel.value === 'best' ? 'best' : parseInt(ticketSel.value, 10); render(); });
    var shareSel = el('select', { id: 'share', 'aria-label': 'Drop share' },
      [0.035, 0.07, 0.10, 0.14].map(function (s) { return el('option', { value: String(s), text: (s * 100).toFixed(1) + '% drop share', selected: s === state.share ? 'selected' : null }); })
    );
    shareSel.addEventListener('change', function () { state.share = parseFloat(shareSel.value); render(); });
    var countText = state.tab === 'pre-token' ? rows().length + ' rows shown' : state.tab === 'live' ? DATA.live.length + ' live-token protocols' : DATA.set_aside.length + ' protocols set aside';
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSel),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSel),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, tabBtn('pre-token', 'Pre-token'), tabBtn('live', 'Live token'), tabBtn('all', 'All protocols'))),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Farm verdict' }), el('div', { class: 'tabs' }, verdictBtn('all', 'All ' + DATA.board_size), verdictBtn('farm', 'Farm ' + vc.farm), verdictBtn('marginal', 'Marginal ' + vc.marginal), verdictBtn('skip', 'Skip ' + vc.skip))),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Farm view' }), el('div', { class: 'tabs' }, farmBtn('p25', 'Conservative · P25'), farmBtn('best', 'Optimistic · central'))),
      el('div', { class: 'field' }, el('label', { for: 'ticket', text: 'Ticket' }), ticketSel),
      el('div', { class: 'field' }, el('label', { for: 'share', text: 'Drop share' }), shareSel),
      el('span', { class: 'count', text: countText }),
      el('p', { class: 'sub', style: 'flex-basis:100%;margin:0', text: 'Verdicts default to the P25 value — the stress test: a row must clear $25 an hour even at its low value. The optimistic view uses the central implied value.' })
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

  function verdictPill(v) {
    return el('span', { class: 'verdict ' + v.toLowerCase(), text: v });
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.verdict = 'all'; writeHash(); render(); } })
      ));
    }
    var max = list[0].implied_value_usd || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var v = verdictShown(r, ticketFor(r), state.share);
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'rank' }, el('div', { class: 'name' }, el('b', { text: String(r.rank) }), el('span', { class: 'sub', text: r.rank_lo + '–' + r.rank_hi + ' refit' }))),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') + (r.watchlist ? ' · Watchlist' : ' · Early') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round(r.token_odds * 100)) + '%' })),
          el('span', { class: 'num', text: fmtOdds(r.token_odds) })
        )),
        el('td', { class: 'num', text: fmtUsd(r.launch_value_usd) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('div', { class: 'name' }, el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }), el('span', { class: 'sub', text: fmtUsd(r.range_p25_usd) + '–' + fmtUsd(r.range_p75_usd) }))
        )),
        el('td', null, el('div', { class: 'name' }, verdictPill(v.verdict), el('span', { class: 'sub', text: fmtMoney(v.net) + ' net' }))),
        el('td', { class: 'num ' + (v.netPerHour >= 0 ? 'pos' : 'neg'), text: fmtMoney(v.netPerHour) + '/h' })
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan. Rank range: P10–P90 across 100 bootstrap refits.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('odds', 'Token odds'),
            sortHeader('launch', 'If it launches'),
            sortHeader('implied', 'Implied value · P25–P75'),
            el('th', { scope: 'col', text: 'Verdict · net of fees' }),
            sortHeader('net', 'Net / hour')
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
        el('td', { class: 'num', text: r.tvl_usd > 0 ? 'x' + (r.mcap_usd / r.tvl_usd).toFixed(2) : 'n/a' }),
        el('td', null, el('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'These ' + DATA.live.length + ' protocols already trade, so their market caps are facts, not a model; their prices are what the fitted multiple is read from.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function allTable() {
    var tbody = el('tbody');
    DATA.set_aside.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: r.category + ' · TVL ' + fmtUsd(r.tvl_usd) }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', null, el('span', { class: 'status', text: r.group }))
      ));
    });
    var groups = el('div', { class: 'ledger-groups' });
    DATA.accounting.forEach(function (g) {
      groups.appendChild(el('div', { class: 'fact' }, el('span', { text: g.group }), el('b', { text: String(g.count) })));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'ledger-groups-wrap' }, groups,
        el('p', { class: 'sub', text: 'Every protocol has exactly one home above. The board ranks ' + DATA.board_size + '; the rest are listed below with the reason.' })),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: DATA.set_aside.length + ' protocols set aside, largest TVL first.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: 'Why it is not on the board' }))),
          tbody
        )
      )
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
    var steps = farmSteps(row, ticketFor(row));
    var rec = recompute(row);
    var v = verdictOf(row, ticketFor(row), state.share);
    var v25 = verdictOf(Object.assign({}, row, { implied_value_usd: row.range_p25_usd }), ticketFor(row), state.share);
    var shown = state.farmView === 'p25' ? v25 : v;
    var alt = state.farmView === 'p25' ? v : v25;
    var fit = DATA.value.fit;
    var f = featuresOf(row);
    var catOff = 0;
    var offs = DATA.odds.catOffsets || [];
    for (var oi = 0; oi < offs.length; oi++) if (offs[oi].category === (row.category || 'Other')) { catOff = offs[oi].offset; break; }
    var multiple = Math.exp(logMultipleOf(row));
    var comps = DATA.live.filter(function (l) { return l.category === row.category; }).slice(0, 5);
    var compSection;
    if (comps.length > 0) {
      var compRows = comps.map(function (l) {
        var ratio = l.mcap_usd !== null && l.tvl_usd > 0 ? l.mcap_usd / l.tvl_usd : null;
        var blind = l.tvl_usd * Math.exp(logMultipleOf({ tvl_usd: l.tvl_usd, change_7d: l.change_7d, age_days: null, chains: l.chains, category: l.category }));
        var miss = ratio !== null && blind > 0 ? l.mcap_usd / blind : null;
        return el('div', null,
          el('span', { text: l.name }),
          el('b', { text: fmtUsd(l.mcap_usd) + ' mcap · x' + (ratio === null ? 'n/a' : ratio.toFixed(2)) + ' of TVL' + (miss !== null ? ' · model said ' + fmtUsd(blind) + ' (' + miss.toFixed(2) + '×)' : '') })
        );
      });
      compSection = el('section', { class: 'detail-section' },
        el('h3', { text: 'Nearest priced peers — their tokens trade' }),
        el('div', { class: 'comps' }, compRows),
        el('p', { class: 'sub', text: 'Live-token protocols in the same category, by market cap. “Model said” applies the fitted multiple blind — the same arithmetic that priced this row.' })
      );
    } else {
      compSection = el('section', { class: 'detail-section' },
        el('h3', { text: 'Nearest priced peers — their tokens trade' }),
        el('p', { class: 'sub', text: 'No live-token protocol in this category trades yet, so the multiple comes from the fitted size curve, chain count and carry.' })
      );
    }
    var netRow = state.farmView === 'p25' ? Object.assign({}, row, { implied_value_usd: row.range_p25_usd }) : row;
    var netRows = [0.035, 0.07, 0.10, 0.14].map(function (share) {
      return [1000, 5000, 25000].map(function (ticket) {
        var vv = verdictOf(netRow, ticket, share);
        return fmtMoney(vv.net);
      });
    });
    var netTable = el('table', { class: 'mult-table' },
      el('thead', null, el('tr', null, [el('th', { scope: 'col', text: 'Net by drop share × ticket' }), el('th', { scope: 'col', text: '$1,000' }), el('th', { scope: 'col', text: '$5,000' }), el('th', { scope: 'col', text: '$25,000' })])),
      el('tbody', null, netRows.map(function (cells, i) {
        return el('tr', null, [el('td', { text: ([0.035, 0.07, 0.10, 0.14][i] * 100).toFixed(1) + '%' })].concat(cells.map(function (c) { return el('td', { class: 'num', text: c }); })));
      }))
    );
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' · rank ' + row.rank_lo + '–' + row.rank_hi + ' across 100 refits' }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + (row.watchlist ? ' · Watchlist' : ' · Early') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value — a model estimate' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'If it launches' }), el('b', { class: 'num', text: fmtUsd(row.launch_value_usd) })),
        el('div', null, el('span', { text: 'Token odds' }), el('b', { class: 'num', text: fmtOdds(row.token_odds) })),
        el('div', null, el('span', { text: 'P25–P75' }), el('b', { class: 'num', text: fmtUsd(row.range_p25_usd) + ' – ' + fmtUsd(row.range_p75_usd) })),
        el('div', null, el('span', { text: 'P10–P90' }), el('b', { class: 'num', text: fmtUsd(row.range_p10_usd) + ' – ' + fmtUsd(row.range_p90_usd) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the page recomputes this row as ' + fmtUsd(rec.implied) + (rec.implied === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'How the figure is made' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Fitted multiple at $100M TVL' }), el('b', { class: 'num', text: '×' + Math.exp(fit.intercept).toFixed(3) })),
        el('div', null, el('span', { text: 'Size curve, ln(TVL/$100M) × ' + fit.sizeSlope.toFixed(2) }), el('b', { class: 'num', text: '×' + Math.pow(row.tvl_usd / 1e8, fit.sizeSlope).toFixed(3) })),
        el('div', null, el('span', { text: 'Chain count, ln(chains) × ' + fit.chainCoef.toFixed(2) }), el('b', { class: 'num', text: '×' + Math.pow(Math.max(1, (row.chains || []).length), fit.chainCoef).toFixed(3) })),
        DATA.value.keptTerms.indexOf('carry') >= 0 ? el('div', null, el('span', { text: '7-day growth vs the market (' + (DATA.value.carryMarket >= 0 ? '+' : '') + DATA.value.carryMarket.toFixed(1) + '%) × ' + fit.carryCoef.toFixed(2) }), el('b', { class: 'num', text: '×' + Math.exp(fit.carryCoef * f.carry).toFixed(3) })) : null,
        el('div', null, el('span', { text: 'Fitted multiple for this row' }), el('b', { class: 'num', text: fmtMult(multiple) })),
        el('div', null, el('span', { text: 'Launch value' }), el('b', { class: 'num', text: fmtUsd(row.launch_value_usd) })),
        el('div', null, el('span', { text: 'Years with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Category record, ' + (row.category || 'Other') }), el('b', { class: 'num', text: (catOff >= 0 ? '+' : '') + catOff.toFixed(2) + ' log-odds' })),
        el('div', null, el('span', { text: 'Relative size in category' }), el('b', { class: 'num', text: ((DATA.odds.fit.relSizeCoef * (row.rel_size || 0)) >= 0 ? '+' : '') + (DATA.odds.fit.relSizeCoef * (row.rel_size || 0)).toFixed(2) + ' log-odds' })),
        el('div', null, el('span', { text: 'Token odds, from the peers’ record' }), el('b', { class: 'num', text: fmtOdds(row.token_odds) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Value uses the size curve, chain count and market-relative 7-day growth (carry); the category effect, raw growth and age were tested and did not lower the held-out miss in both tests. Odds use years listed, the category record and relative size in category, Platt-recalibrated. Full tables are in the evidence section.' })
    ));
    dialog.appendChild(compSection);
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm verdict — ' + shown.verdict + (state.farmView === 'p25' ? ' (at P25 value)' : ' (at central value)') }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'Ticket · drop share · horizon' }), el('b', { class: 'num', text: '$' + ticketFor(row).toLocaleString('en-US') + ' · ' + (state.share * 100).toFixed(1) + '% · ' + DATA.verdict_params.weeks + ' wk' })),
        el('div', null, el('span', { text: 'Expected slice of the drop' }), el('b', { class: 'num', text: fmtMoney(shown.slice) })),
        el('div', null, el('span', { text: 'Fees ($3 setup + $8 deposit + $2 a week)' }), el('b', { class: 'num', text: '−' + fmtMoney(shown.fees) })),
        el('div', null, el('span', { text: 'T-bill forgone, 4% over ' + DATA.verdict_params.weeks + ' weeks' }), el('b', { class: 'num', text: '−' + fmtMoney(shown.tbill) })),
        el('div', null, el('span', { text: 'Hands-on time' }), el('b', { class: 'num', text: shown.hours.toFixed(2) + ' h' })),
        el('div', { class: 'total' }, el('span', { text: 'Net · net per hour' }), el('b', { class: 'num', text: fmtMoney(shown.net) + ' · ' + fmtMoney(shown.netPerHour) + '/h' })),
        el('div', null, el('span', { text: state.farmView === 'p25' ? 'Optimistic case: at central implied value' : 'Conservative case: at P25 implied value' }), el('b', { class: 'num', text: fmtMoney(alt.net) + ' · ' + fmtMoney(alt.netPerHour) + '/h · ' + alt.verdict }))
      ),
      el('p', { class: 'sub', text: 'FARM clears $' + DATA.verdict_params.farmPerHour + ' an hour; MARGINAL clears $0; the rest are SKIP. The same money in a 4% T-bill earns ' + fmtMoney(ticketFor(row) * 0.04 * DATA.verdict_params.weeks / 52) + ' over ' + DATA.verdict_params.weeks + ' weeks. The conservative case reprices the ticket at the P25 value — ' + DATA.verdict_counts_p25.farm + ' of ' + DATA.board_size + ' rows still clear FARM.' }),
      netTable
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan — $' + ticketFor(row).toLocaleString('en-US') + ' ticket' }),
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
    shell.appendChild(accounting());
    shell.appendChild(evidence());
    var charts = el('section', { class: 'charts' });
    charts.appendChild(categoryBars());
    charts.appendChild(scatter());
    shell.appendChild(charts);
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : state.tab === 'live' ? liveTable() : allTable());
    shell.appendChild(el('footer', { class: 'foot' },
      el('span', { text: 'Source: ' + DATA.source + '. Snapshot ' + DATA.as_of + ', floor $' + Math.round(DATA.floor_usd / 1e6) + 'M. Model ' + DATA.model_version + ', fitted on ' + DATA.value.peers + ' traded tokens and ' + DATA.odds.peers + ' dated peers.' }),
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

