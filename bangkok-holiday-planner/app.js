(() => {
  'use strict';

  const STORAGE_KEY = 'bangkok_7d6n_planner_v1';

  const clone = (obj) => JSON.parse(JSON.stringify(obj));

  function loadState() {
    const defaultMethodFor = (e) => {
      if (e.method === 'Credit Card' || e.method === 'Cash') return e.method;
      const cat = (e.category || '').toLowerCase();
      if (cat.includes('flight') || cat.includes('accommodation') || cat.includes('attraction')) return 'Credit Card';
      const itemLow = (e.item || '').toLowerCase();
      if (itemLow.includes('cruise') || itemLow.includes('car rental')) return 'Credit Card';
      return 'Cash';
    };

    const normalizeState = (st) => {
      if (!st.wallet) {
        st.wallet = {
          creditCard: { name: 'Credit Card', limitIdr: 15000000 },
          cash: { name: 'Cash', startingThb: 5000, startingIdr: 1000000 }
        };
      }
      if (!st.sync) {
        st.sync = { binId: '', apiKey: '', autoSync: false, lastCloudSync: null };
      }
      if (Array.isArray(st.expenses)) {
        st.expenses.forEach((e) => {
          e.method = defaultMethodFor(e);
        });
      }
      return st;
    };

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.days && parsed.expenses && parsed.checklist) {
          return normalizeState(parsed);
        }
      }
    } catch (err) {
      console.warn('Could not load saved state:', err);
    }
    const seed = clone(window.TRIP_SEED_DATA);
    return normalizeState({
      meta: seed.meta,
      days: seed.days,
      expenses: seed.expenses,
      checklist: seed.checklist,
      budgetOptions: seed.budgetOptions,
      freeIdeas: seed.freeIdeas,
      calendar: seed.calendar,
      categories: seed.categories,
      personalNotes: '',
      wallet: {
        creditCard: { name: 'Credit Card', limitIdr: 15000000 },
        cash: { name: 'Cash', startingThb: 5000, startingIdr: 1000000 }
      },
      sync: {
        binId: '',
        apiKey: '',
        autoSync: false,
        lastCloudSync: null
      },
      settings: {
        baseCurrency: 'IDR',
        thbToIdr: seed.meta.thbToIdr,
        activeScenario: 'A'
      },
      lastSaved: null
    });
  }

  let state = loadState();

  const ui = {
    tab: 'dashboard',
    itineraryDay: 'ALL',
    itineraryView: 'timeline',
    budgetSearch: '',
    budgetCategory: 'ALL',
    budgetDay: 'ALL',
    budgetStatus: 'ALL',
    budgetMethod: 'ALL',
    walletFilter: 'ALL',
    convIdr: '',
    convThb: ''
  };

  let pendingConfirmFn = null;
  function askConfirm(title, message, onConfirm) {
    const modal = document.getElementById('confirm-modal');
    const titleEl = document.getElementById('confirm-modal-title');
    const msgEl = document.getElementById('confirm-modal-msg');
    if (!modal || !titleEl || !msgEl) return;
    titleEl.textContent = title;
    msgEl.textContent = message;
    pendingConfirmFn = onConfirm;
    modal.classList.add('open');
  }

  let autoSyncTimer = null;
  function saveState(toastMsg, skipCloud) {
    state.lastSaved = new Date().toISOString();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('Save failed:', err);
    }
    updateSyncLabel();
    if (toastMsg) showToast(toastMsg);
    if (!skipCloud && state.sync && state.sync.autoSync && state.sync.binId && state.sync.apiKey) {
      clearTimeout(autoSyncTimer);
      autoSyncTimer = setTimeout(() => { pushToCloud(true); }, 1200);
    }
  }

  function buildCloudPayload() {
    const copy = clone(state);
    if (copy.sync) {
      copy.sync = { binId: state.sync.binId, autoSync: state.sync.autoSync, lastCloudSync: state.sync.lastCloudSync, apiKey: '' };
    }
    return copy;
  }

  async function pushToCloud(silent = false) {
    if (!state.sync.binId || !state.sync.apiKey) {
      if (!silent) showToast('Enter Bin ID and API Key first');
      return;
    }
    try {
      const res = await fetch('https://api.jsonbin.io/v3/b/' + encodeURIComponent(state.sync.binId.trim()), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Master-Key': state.sync.apiKey.trim()
        },
        body: JSON.stringify(buildCloudPayload())
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      state.sync.lastCloudSync = new Date().toISOString();
      saveState(silent ? null : 'Synced to cloud!', true);
      if (!silent && (ui.tab === 'wallet' || ui.tab === 'checklist')) render();
    } catch (err) {
      console.warn('Cloud push error:', err);
      if (!silent) showToast('Cloud sync failed');
    }
  }

  async function pullFromCloud() {
    if (!state.sync.binId || !state.sync.apiKey) {
      showToast('Enter Bin ID and API Key first');
      return;
    }
    try {
      const res = await fetch('https://api.jsonbin.io/v3/b/' + encodeURIComponent(state.sync.binId.trim()) + '/latest', {
        headers: { 'X-Master-Key': state.sync.apiKey.trim() }
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const rec = data && data.record;
      if (!rec || !rec.days || !rec.expenses) throw new Error('Invalid cloud data');
      const keepKey = state.sync.apiKey;
      const keepBin = state.sync.binId;
      const keepAuto = state.sync.autoSync;
      state = rec;
      state.sync = { binId: keepBin, apiKey: keepKey, autoSync: keepAuto, lastCloudSync: new Date().toISOString() };
      saveState('Pulled latest from cloud!', true);
      render();
    } catch (err) {
      console.warn('Cloud pull error:', err);
      showToast('Cloud pull failed');
    }
  }

  function encodeSyncCode() {
    const json = JSON.stringify(buildCloudPayload());
    return btoa(unescape(encodeURIComponent(json)));
  }

  function decodeSyncCode(code) {
    const json = decodeURIComponent(escape(atob(code.trim())));
    return JSON.parse(json);
  }

  function copyTextFallback(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch {
      return false;
    }
  }

  function updateSyncLabel() {
    const el = document.getElementById('topbar-sync-text');
    if (!el) return;
    if (!state.lastSaved) {
      el.textContent = 'Dec 9–16, 2027';
      return;
    }
    const d = new Date(state.lastSaved);
    el.textContent = `Saved ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }

  // Currency Helpers
  function toIdr(amount, curr) {
    const n = Number(amount) || 0;
    return curr === 'THB' ? n * state.settings.thbToIdr : n;
  }

  function toBase(amount, curr) {
    const idr = toIdr(amount, curr);
    return state.settings.baseCurrency === 'THB'
      ? idr / state.settings.thbToIdr
      : idr;
  }

  function fmtBase(valInBase, opts = {}) {
    const v = Number(valInBase) || 0;
    if (state.settings.baseCurrency === 'THB') {
      return `฿${v.toLocaleString('en-US', {
        minimumFractionDigits: opts.decimals ?? 0,
        maximumFractionDigits: opts.decimals ?? 0
      })}`;
    }
    return `Rp ${Math.round(v).toLocaleString('id-ID')}`;
  }

  function fmtOrig(amount, curr) {
    const n = Number(amount) || 0;
    if (curr === 'THB') {
      return `฿${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
    }
    return `Rp ${Math.round(n).toLocaleString('id-ID')}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtDateShort(iso) {
    const d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  }

  function daysUntilTrip() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const target = new Date(state.meta.departureDate + 'T00:00:00');
    return Math.ceil((target - today) / (1000 * 60 * 60 * 24));
  }

  // Toast
  let toastTimer = null;
  function showToast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // Computations
  function computeTotals() {
    let plannedBase = 0;
    let actualBase = 0;
    let plannedIdr = 0;
    let actualIdr = 0;
    const byCat = {};
    state.categories.forEach((c) => {
      byCat[c] = { category: c, plannedBase: 0, actualBase: 0, count: 0 };
    });
    const byDay = {};
    state.days.forEach((d) => {
      byDay[d.label] = { day: d.label, date: d.date, dest: d.destination, plannedBase: 0, actualBase: 0 };
    });

    state.expenses.forEach((e) => {
      const pIdr = toIdr(e.planned, e.currency);
      const aIdr = toIdr(e.actual, e.currency);
      const pB = state.settings.baseCurrency === 'THB' ? pIdr / state.settings.thbToIdr : pIdr;
      const aB = state.settings.baseCurrency === 'THB' ? aIdr / state.settings.thbToIdr : aIdr;
      plannedIdr += pIdr;
      actualIdr += aIdr;
      plannedBase += pB;
      actualBase += aB;
      if (!byCat[e.category]) {
        byCat[e.category] = { category: e.category, plannedBase: 0, actualBase: 0, count: 0 };
      }
      byCat[e.category].plannedBase += pB;
      byCat[e.category].actualBase += aB;
      byCat[e.category].count += 1;
      if (byDay[e.day]) {
        byDay[e.day].plannedBase += pB;
        byDay[e.day].actualBase += aB;
      }
    });

    const catList = Object.values(byCat)
      .filter((c) => c.plannedBase > 0 || c.actualBase > 0 || c.count > 0)
      .sort((a, b) => b.plannedBase - a.plannedBase);

    return {
      plannedBase,
      actualBase,
      remainingBase: plannedBase - actualBase,
      plannedIdr,
      actualIdr,
      pctUsed: plannedBase > 0 ? (actualBase / plannedBase) * 100 : 0,
      categories: catList,
      days: Object.values(byDay)
    };
  }

  function scenarioSavingsIdr(key) {
    if (key === 'A') return 0;
    return state.budgetOptions.reduce((sum, opt) => {
      const flag = key === 'B' ? opt.scenarioB : key === 'C' ? opt.scenarioC : opt.scenarioD;
      return sum + (flag ? opt.savingThb * state.settings.thbToIdr : 0);
    }, 0);
  }

  function syncCurrencyUI() {
    document.querySelectorAll('.curr-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.curr === state.settings.baseCurrency);
    });
    const mToggle = document.getElementById('mobile-curr-toggle');
    if (mToggle) mToggle.textContent = state.settings.baseCurrency;
    const rateInput = document.getElementById('settings-rate-input');
    if (rateInput && document.activeElement !== rateInput) {
      rateInput.value = Number(state.settings.thbToIdr).toFixed(2);
    }
  }

  function syncNavUI() {
    document.querySelectorAll('[data-tab]').forEach((el) => {
      el.classList.toggle('active', el.dataset.tab === ui.tab);
    });
  }

  function scrollToTop() {
    const scroller = document.getElementById('phone-scroll');
    if (scroller) scroller.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ================= DASHBOARD =================
  function renderDashboard() {
    const t = computeTotals();
    const daysLeft = daysUntilTrip();
    const targetBase = state.settings.baseCurrency === 'THB'
      ? state.meta.targetBudgetIdr / state.settings.thbToIdr
      : state.meta.targetBudgetIdr;
    const targetPct = targetBase > 0 ? (t.plannedBase / targetBase) * 100 : 0;
    const targetDiffBase = t.plannedBase - targetBase;

    const maxCat = Math.max(...t.categories.map((c) => Math.max(c.plannedBase, c.actualBase)), 1);

    const catRowsHtml = t.categories.map((c) => {
      const pW = Math.max((c.plannedBase / maxCat) * 100, c.plannedBase > 0 ? 2 : 0);
      const aW = Math.max((c.actualBase / maxCat) * 100, c.actualBase > 0 ? 2 : 0);
      const over = c.actualBase > c.plannedBase + 0.01;
      const pct = c.plannedBase > 0 ? Math.round((c.actualBase / c.plannedBase) * 100) : 0;
      return `
        <div class="cat-row" data-jump-cat="${escapeHtml(c.category)}" title="Filter budget by ${escapeHtml(c.category)}">
          <div class="cat-row-head">
            <div class="cat-name">
              <span>${escapeHtml(c.category)}</span>
              <span class="badge ${over ? 'badge-over' : 'badge-ok'}">${over ? 'OVER' : pct + '%'}</span>
            </div>
            <div class="cat-nums">
              <strong>${fmtBase(c.actualBase)}</strong> / ${fmtBase(c.plannedBase)}
            </div>
          </div>
          <div class="cat-bar-stack">
            <div class="bar-track"><div class="bar-planned" style="width:${pW}%"></div></div>
            <div class="bar-track"><div class="bar-actual ${over ? 'over' : ''}" style="width:${aW}%"></div></div>
          </div>
        </div>
      `;
    }).join('');

    const daySpendHtml = t.days.map((d) => {
      const pct = d.plannedBase > 0 ? Math.round((d.actualBase / d.plannedBase) * 100) : 0;
      return `
        <button type="button" class="day-spend-item" data-jump-day="${escapeHtml(d.day)}">
          <div class="day-spend-left">
            <div class="day-spend-title">
              <span>${escapeHtml(d.day)}</span>
              <span class="badge badge-teal">${fmtDateShort(d.date)}</span>
            </div>
            <div class="day-spend-sub">${escapeHtml(d.dest)}</div>
          </div>
          <div class="day-spend-right">
            <div class="day-spend-amt">${fmtBase(d.actualBase)}</div>
            <div class="day-spend-pct">of ${fmtBase(d.plannedBase)} (${pct}%)</div>
          </div>
        </button>
      `;
    }).join('');

    const scenarioDefs = [
      { key: 'A', label: 'A: Current Plan', desc: 'Both day trips kept' },
      { key: 'B', label: 'B: Keep Both + Cuts', desc: 'Apply options 5–9' },
      { key: 'C', label: 'C: Skip Khao Yai', desc: 'Free Bangkok day' },
      { key: 'D', label: 'D: Skip Pattaya', desc: 'Chatuchak Sunday' }
    ];

    const scenHtml = scenarioDefs.map((s) => {
      const savingIdr = scenarioSavingsIdr(s.key);
      const projIdr = t.plannedIdr - savingIdr;
      const projBase = state.settings.baseCurrency === 'THB' ? projIdr / state.settings.thbToIdr : projIdr;
      const meets = projIdr <= state.meta.targetBudgetIdr;
      return `
        <button type="button" class="scenario-btn ${state.settings.activeScenario === s.key ? 'active' : ''}" data-scenario="${s.key}">
          <div class="scenario-btn-title">${s.label}</div>
          <div class="scenario-btn-desc">${s.desc}</div>
          <div class="scenario-btn-val"><strong>${fmtBase(projBase)}</strong></div>
          <div style="margin-top:5px;">
            <span class="badge ${meets ? 'badge-ok' : 'badge-pending'}">${meets ? 'Meets Rp 18M' : 'Over target'}</span>
          </div>
        </button>
      `;
    }).join('');

    const totalChk = state.checklist.length;
    const doneChk = state.checklist.filter((c) => c.completed).length;

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Overview</h1>
          <p class="page-subtitle">1 THB = Rp ${Number(state.settings.thbToIdr).toFixed(2)} • ${doneChk}/${totalChk} checklist done</p>
        </div>
        <button class="btn btn-primary btn-fab-inline" type="button" id="btn-dash-add-exp">+ Expense</button>
      </div>

      <section class="hero-banner">
        <div class="hero-top">
          <div>
            <div class="hero-kicker">✈️ Thailand Trip</div>
            <h2 class="hero-title">Bangkok • Pattaya • Khao Yai</h2>
            <div class="hero-meta">2 Adults + 1 Infant • ${escapeHtml(state.meta.dateRange)}</div>
          </div>
          <div class="countdown-chip">
            <div class="countdown-num">${daysLeft > 0 ? daysLeft : 'NOW'}</div>
            <div class="countdown-lbl">${daysLeft > 0 ? 'Days left' : 'Trip'}</div>
          </div>
        </div>
        <div class="hero-target">
          <div class="hero-target-top">
            <span>Target: ${fmtBase(targetBase)}</span>
            <span>${Math.round(targetPct)}%</span>
          </div>
          <div class="progress-track on-dark">
            <div class="progress-fill on-dark" style="width:${Math.min(targetPct, 100)}%"></div>
          </div>
          <div class="hero-target-foot">
            ${targetDiffBase > 0
              ? `Current plan is ${fmtBase(targetDiffBase)} above target`
              : `${fmtBase(Math.abs(targetDiffBase))} under target goal`}
          </div>
        </div>
      </section>

      <section class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Total Budget</div>
          <div class="kpi-value teal num">${fmtBase(t.plannedBase)}</div>
          <div class="kpi-foot">${state.expenses.length} planned items</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Spent</div>
          <div class="kpi-value num">${fmtBase(t.actualBase)}</div>
          <div class="kpi-foot">${t.pctUsed.toFixed(1)}% used</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Remaining</div>
          <div class="kpi-value num ${t.remainingBase < 0 ? 'danger' : 'green'}">${fmtBase(t.remainingBase)}</div>
          <div class="kpi-foot">${t.remainingBase < 0 ? 'Over budget' : 'Available'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Departure</div>
          <div class="kpi-value num" style="font-size:0.98rem;">${fmtDateShort(state.meta.departureDate)}</div>
          <div class="kpi-foot">Prep ${fmtDateShort(state.meta.prepDate)}</div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Spent vs. Planned</h2>
            <div class="card-desc">Tap a category to filter expenses</div>
          </div>
          <div class="chart-legend">
            <span><i class="legend-dot" style="background:rgba(11,110,106,0.28)"></i>Plan</span>
            <span><i class="legend-dot" style="background:var(--primary)"></i>Spent</span>
          </div>
        </div>
        <div class="cat-bars">${catRowsHtml}</div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Budget by Day</h2>
            <div class="card-desc">Tap a day to jump to its timeline</div>
          </div>
        </div>
        <div class="day-spend-list">${daySpendHtml}</div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Rp 18M Scenario Simulator</h2>
            <div class="card-desc">Live with current THB/IDR rate</div>
          </div>
        </div>
        <div class="scenario-grid">${scenHtml}</div>
      </section>
    `;
  }

  // Google Maps Navigation Helpers
  function mapCityContext(dayLabel, loc) {
    const l = (loc || '').toLowerCase();
    if (l.includes('ladprao') || l.includes('onnut') || l.includes('suvarnabhumi') || l.includes('asok') || l.includes('siam') || l.includes('iconsiam') || l.includes('yaowarat') || l.includes('chinatown') || l.includes('pratunam') || l.includes('erawan') || l.includes('lumpini') || l.includes('banthat') || l.includes('sanam chai') || l.includes('tha tien') || l.includes('pak khlong') || l.includes('empire tower') || l.includes('chao phraya')) return 'Bangkok, Thailand';
    if (l.includes('pattaya') || l.includes('khao phra') || l.includes('lighthouse bay') || l.includes('banlai') || l.includes('amir halal') || l.includes('khamis zain')) return 'Pattaya, Thailand';
    if (l.includes('khao yai') || l.includes('toscana') || l.includes('hokkaido') || l.includes('hmong') || l.includes('take me home')) return 'Khao Yai, Thailand';
    if (l.includes('changi') || l.includes('singapore')) return 'Singapore';
    if (l.includes('jakarta') || l.includes('cgk') || l.includes('swiss-belhotel')) return 'Jakarta, Indonesia';
    if (dayLabel === 'H-1') return 'Jakarta, Indonesia';
    if (dayLabel === 'Day 3') return 'Pattaya, Thailand';
    if (dayLabel === 'Day 5') return 'Khao Yai, Thailand';
    return 'Bangkok, Thailand';
  }

  function enrichPlace(raw, dayLabel) {
    const s = String(raw || '').trim();
    if (!s) return '';
    const low = s.toLowerCase();
    if (low.includes('thailand') || low.includes('indonesia') || low.includes('singapore') || low.includes('bangkok') || low.includes('pattaya') || low.includes('khao yai') || low.includes('jakarta')) {
      return s;
    }
    return s + ', ' + mapCityContext(dayLabel, s);
  }

  function buildMapUrl(location, dayLabel, activityName) {
    const loc = String(location || '').trim();
    if (!loc) {
      return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(enrichPlace(activityName, dayLabel));
    }
    if (loc.includes('→')) {
      const parts = loc.split('→').map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 2) {
        return 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(enrichPlace(parts[0], dayLabel)) + '&destination=' + encodeURIComponent(enrichPlace(parts[parts.length - 1], dayLabel));
      }
    }
    return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(enrichPlace(loc, dayLabel));
  }

  function buildDayRouteUrl(day) {
    const seen = new Set();
    const stops = [];
    for (const a of (day.activities || [])) {
      const loc = String(a.location || '').trim();
      if (!loc || loc.includes('→') || /^(hotel room|cafe \/ mall|car rental pick-up point)$/i.test(loc)) continue;
      const key = loc.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        stops.push(enrichPlace(loc, day.label));
      }
    }
    if (stops.length < 2) return '';
    const origin = stops[0];
    const dest = stops[stops.length - 1];
    const waypoints = stops.slice(1, -1).slice(0, 8);
    let url = 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(origin) + '&destination=' + encodeURIComponent(dest);
    if (waypoints.length > 0) {
      url += '&waypoints=' + encodeURIComponent(waypoints.join('|'));
    }
    return url;
  }

  // ================= ITINERARY =================
  function renderItinerary() {
    const dayPills = [
      `<button type="button" class="day-pill ${ui.itineraryDay === 'ALL' ? 'active' : ''}" data-day-pill="ALL">
         <div class="day-pill-label">All Days</div>
         <div class="day-pill-date">${state.days.length} days</div>
       </button>`,
      ...state.days.map((d) => {
        const done = d.activities.filter((a) => a.completed).length;
        return `
          <button type="button" class="day-pill ${ui.itineraryDay === d.label ? 'active' : ''}" data-day-pill="${escapeHtml(d.label)}">
            <div class="day-pill-label">${escapeHtml(d.label)}</div>
            <div class="day-pill-date">${fmtDateShort(d.date)} • ${done}/${d.activities.length}</div>
          </button>
        `;
      })
    ].join('');

    let bodyHtml = '';
    if (ui.itineraryView === 'grid') {
      const ths = state.calendar.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
      const trs = state.calendar.rows.map((r) => `<tr>${r.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('');
      bodyHtml = `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Hourly Calendar (06:00–23:00)</h2>
              <div class="card-desc">Swipe sideways to browse all trip days</div>
            </div>
          </div>
          <div class="cal-wrap">
            <table class="cal-table">
              <thead><tr>${ths}</tr></thead>
              <tbody>${trs}</tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      const daysToShow = ui.itineraryDay === 'ALL'
        ? state.days
        : state.days.filter((d) => d.label === ui.itineraryDay);

      bodyHtml = daysToShow.map((d) => {
        const dayExps = state.expenses.filter((e) => e.day === d.label);
        const dayPlanned = dayExps.reduce((s, e) => s + toBase(e.planned, e.currency), 0);
        const dayActual = dayExps.reduce((s, e) => s + toBase(e.actual, e.currency), 0);
        const doneCount = d.activities.filter((a) => a.completed).length;

        const driveHtml = d.driveInfo ? `
          <div class="drive-strip">
            <span>🚗 Depart ${escapeHtml(d.driveInfo.departTime)}</span>
            <span>Drive ${escapeHtml(d.driveInfo.totalDriving)}h</span>
            <span>Stops ${escapeHtml(d.driveInfo.totalAtStops)}h</span>
            <span>Back ${escapeHtml(d.driveInfo.backAtHotel)}</span>
          </div>
        ` : '';

        const actsHtml = d.activities.map((a) => `
          <div class="activity-card ${a.completed ? 'completed' : ''}">
            <div class="activity-body">
              <div class="activity-top">
                <span class="time-badge">${escapeHtml(a.time)}</span>
                ${a.location
                  ? `<a class="loc-chip" href="${buildMapUrl(a.location, d.label, a.activity)}" target="_blank" rel="noopener noreferrer">📍 ${escapeHtml(a.location)} <span class="nav-arrow">↗</span></a>`
                  : `<a class="loc-chip" href="${buildMapUrl('', d.label, a.activity)}" target="_blank" rel="noopener noreferrer">📍 Navigate <span class="nav-arrow">↗</span></a>`}
              </div>
              <div class="activity-name">${escapeHtml(a.activity)}</div>
              ${a.notes ? `<div class="activity-notes">${escapeHtml(a.notes)}</div>` : ''}
            </div>
            <button type="button" class="check-btn ${a.completed ? 'done' : ''}" data-toggle-act="${escapeHtml(a.id)}" aria-label="Mark activity completed">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </button>
          </div>
        `).join('');

        const tipsHtml = d.tips && d.tips.length ? `
          <details class="tips-box">
            <summary>💡 ${d.label} Tips & Reminders (${d.tips.length})</summary>
            <ul class="tips-list">
              ${d.tips.map((tip) => `<li>${escapeHtml(tip)}</li>`).join('')}
            </ul>
          </details>
        ` : '';

        const routeUrl = buildDayRouteUrl(d);

        return `
          <section class="day-group">
            <div class="day-banner">
              <div class="day-banner-head">
                <div style="min-width:0; flex:1;">
                  <h3>${escapeHtml(d.label)} — ${escapeHtml(d.destination)}</h3>
                  <div class="day-banner-meta">${fmtDateShort(d.date)}${d.hotel && d.hotel !== '-' ? ` • 🏨 ${escapeHtml(d.hotel)}` : ''} • ${doneCount}/${d.activities.length} done</div>
                </div>
                <div class="day-banner-cost">
                  <strong>${fmtBase(dayActual)}</strong>
                  <span>of ${fmtBase(dayPlanned)}</span>
                </div>
              </div>
              <div class="day-banner-actions">
                ${routeUrl ? `<a class="btn btn-secondary btn-sm" style="flex:1; text-decoration:none;" href="${routeUrl}" target="_blank" rel="noopener noreferrer">🗺️ Day Route</a>` : ''}
                <button type="button" class="btn btn-ghost btn-sm" style="flex:1;" data-open-act-day="${escapeHtml(d.label)}">+ Add activity</button>
              </div>
            </div>
            ${driveHtml}
            <div class="timeline">${actsHtml}</div>
            ${tipsHtml}
          </section>
        `;
      }).join('');
    }

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Itinerary</h1>
          <p class="page-subtitle">Tap locations for Maps • check off stops</p>
        </div>
        <button class="btn btn-primary btn-fab-inline" type="button" id="btn-add-activity">+ Activity</button>
      </div>

      <div class="itin-controls">
        <div class="view-toggle" role="group" aria-label="Itinerary view mode">
          <button type="button" class="${ui.itineraryView === 'timeline' ? 'active' : ''}" data-itin-view="timeline">Timeline</button>
          <button type="button" class="${ui.itineraryView === 'grid' ? 'active' : ''}" data-itin-view="grid">Hourly Grid</button>
        </div>
        <span class="badge badge-teal">${state.days.length} trip days</span>
      </div>

      ${ui.itineraryView === 'timeline' ? `<div class="day-pills">${dayPills}</div>` : ''}
      ${bodyHtml}
    `;
  }

  // ================= BUDGET TRACKER =================
  function getFilteredExpenses() {
    const q = ui.budgetSearch.trim().toLowerCase();
    return state.expenses.filter((e) => {
      if (ui.budgetCategory !== 'ALL' && e.category !== ui.budgetCategory) return false;
      if (ui.budgetDay !== 'ALL' && e.day !== ui.budgetDay) return false;
      if (ui.budgetStatus !== 'ALL' && e.status !== ui.budgetStatus) return false;
      if (ui.budgetMethod !== 'ALL' && e.method !== ui.budgetMethod) return false;
      if (q) {
        const hay = `${e.item} ${e.category} ${e.day} ${e.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderBudget() {
    const filtered = getFilteredExpenses();
    const fPlanned = filtered.reduce((s, e) => s + toBase(e.planned, e.currency), 0);
    const fActual = filtered.reduce((s, e) => s + toBase(e.actual, e.currency), 0);
    const fRem = fPlanned - fActual;

    const catChips = ['ALL', ...state.categories].map((c) => `
      <button type="button" class="chip ${ui.budgetCategory === c ? 'active' : ''}" data-cat-chip="${escapeHtml(c)}">
        ${c === 'ALL' ? 'All' : escapeHtml(c)}
      </button>
    `).join('');

    const dayOpts = ['<option value="ALL">All Days</option>', ...state.days.map((d) =>
      `<option value="${escapeHtml(d.label)}" ${ui.budgetDay === d.label ? 'selected' : ''}>${escapeHtml(d.label)}</option>`
    )].join('');

    const statusBadge = (s) => {
      const cls = s === 'Paid' ? 'badge-ok' : s === 'Free' ? 'badge-free' : 'badge-pending';
      return `<span class="badge ${cls}">${escapeHtml(s)}</span>`;
    };

    const mobileCards = filtered.length ? filtered.map((e) => `
      <div class="expense-card">
        <div class="expense-card-top">
          <div style="min-width:0; flex:1;">
            <div class="expense-item-name">${escapeHtml(e.item)}</div>
            <div class="expense-meta">${escapeHtml(e.day)} • ${escapeHtml(e.category)} ${e.notes ? `• ${escapeHtml(e.notes)}` : ''}</div>
            <div style="margin-top:5px;">
              <span class="method-pill ${e.method === 'Cash' ? 'cash' : 'card'}">${e.method === 'Cash' ? '💵 Cash' : '💳 Card'}</span>
            </div>
          </div>
          ${statusBadge(e.status)}
        </div>
        <div class="expense-card-amounts">
          <div>
            <div style="color:var(--text-muted); font-size:0.65rem; font-weight:700; text-transform:uppercase;">Planned</div>
            <strong>${fmtBase(toBase(e.planned, e.currency))}</strong>
            ${e.currency !== state.settings.baseCurrency ? `<div class="orig-tag">${fmtOrig(e.planned, e.currency)}</div>` : ''}
          </div>
          <div>
            <div style="color:var(--text-muted); font-size:0.65rem; font-weight:700; text-transform:uppercase;">Actual</div>
            <strong style="color:${e.actual > e.planned + 0.01 ? 'var(--danger)' : 'inherit'};">${fmtBase(toBase(e.actual, e.currency))}</strong>
            ${e.currency !== state.settings.baseCurrency && e.actual > 0 ? `<div class="orig-tag">${fmtOrig(e.actual, e.currency)}</div>` : ''}
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-edit-exp="${escapeHtml(e.id)}">Edit</button>
        </div>
      </div>
    `).join('') : `<div class="empty-state card">No expenses match your filters.</div>`;

    const idrIn = Number(ui.convIdr) || 0;
    const thbIn = Number(ui.convThb) || 0;

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Budget</h1>
          <p class="page-subtitle">Viewing in ${state.settings.baseCurrency} • originals preserved</p>
        </div>
        <button class="btn btn-primary btn-fab-inline" type="button" id="btn-budget-add-exp">+ Expense</button>
      </div>

      <div class="filter-stack">
        <input type="search" class="input" id="budget-search" placeholder="Search items, notes, or days..." value="${escapeHtml(ui.budgetSearch)}" />
        <div class="filter-select-grid">
          <select class="select" id="budget-day-filter" aria-label="Filter by day">${dayOpts}</select>
          <select class="select" id="budget-status-filter" aria-label="Filter by status">
            <option value="ALL" ${ui.budgetStatus === 'ALL' ? 'selected' : ''}>All Status</option>
            <option value="Paid" ${ui.budgetStatus === 'Paid' ? 'selected' : ''}>Paid</option>
            <option value="Pending" ${ui.budgetStatus === 'Pending' ? 'selected' : ''}>Pending</option>
            <option value="Free" ${ui.budgetStatus === 'Free' ? 'selected' : ''}>Free</option>
          </select>
          <select class="select" id="budget-method-filter" aria-label="Filter by wallet account">
            <option value="ALL" ${ui.budgetMethod === 'ALL' ? 'selected' : ''}>All Accts</option>
            <option value="Credit Card" ${ui.budgetMethod === 'Credit Card' ? 'selected' : ''}>💳 Card</option>
            <option value="Cash" ${ui.budgetMethod === 'Cash' ? 'selected' : ''}>💵 Cash</option>
          </select>
        </div>
      </div>

      <div class="cat-chips">${catChips}</div>

      <div class="summary-strip">
        <div class="summary-strip-item">
          <div class="summary-strip-label">Planned (${filtered.length})</div>
          <div class="summary-strip-val">${fmtBase(fPlanned)}</div>
        </div>
        <div class="summary-strip-item">
          <div class="summary-strip-label">Actual</div>
          <div class="summary-strip-val">${fmtBase(fActual)}</div>
        </div>
        <div class="summary-strip-item">
          <div class="summary-strip-label">Left</div>
          <div class="summary-strip-val" style="color:${fRem < 0 ? 'var(--danger)' : 'var(--success)'};">${fmtBase(fRem)}</div>
        </div>
      </div>

      <div class="expense-cards">${mobileCards}</div>

      <section class="card" style="margin-top:12px;">
        <div class="card-header">
          <div>
            <h2 class="card-title">Quick Converter</h2>
            <div class="card-desc">1 THB = Rp ${Number(state.settings.thbToIdr).toFixed(2)}</div>
          </div>
        </div>
        <div class="converter-grid">
          <div class="conv-box">
            <label class="form-label" for="conv-idr">IDR → THB</label>
            <input class="input mono" id="conv-idr" type="number" min="0" placeholder="500000" value="${escapeHtml(ui.convIdr)}" />
            <div class="conv-result" id="conv-idr-out">฿${(idrIn / state.settings.thbToIdr).toLocaleString('en-US', { maximumFractionDigits: 2 })}</div>
          </div>
          <div class="conv-box">
            <label class="form-label" for="conv-thb">THB → IDR</label>
            <input class="input mono" id="conv-thb" type="number" min="0" placeholder="800" value="${escapeHtml(ui.convThb)}" />
            <div class="conv-result" id="conv-thb-out">Rp ${Math.round(thbIn * state.settings.thbToIdr).toLocaleString('id-ID')}</div>
          </div>
        </div>
      </section>
    `;
  }

  // ================= WALLET =================
  function renderWallet() {
    const rate = state.settings.thbToIdr;
    const isThb = state.settings.baseCurrency === 'THB';

    const cardExps = state.expenses.filter((e) => e.method === 'Credit Card');
    const cashExps = state.expenses.filter((e) => e.method === 'Cash');

    const cardSpentIdr = cardExps.reduce((s, e) => s + toIdr(e.actual, e.currency), 0);
    const cardPlannedIdr = cardExps.reduce((s, e) => s + toIdr(e.planned, e.currency), 0);
    const cardLimitIdr = Number(state.wallet.creditCard.limitIdr) || 0;
    const cardAvailIdr = cardLimitIdr - cardSpentIdr;

    const cashStartThb = Number(state.wallet.cash.startingThb) || 0;
    const cashStartIdr = Number(state.wallet.cash.startingIdr) || 0;
    const cashSpentThb = cashExps.filter((e) => e.currency === 'THB').reduce((s, e) => s + (Number(e.actual) || 0), 0);
    const cashSpentIdrLocal = cashExps.filter((e) => e.currency === 'IDR').reduce((s, e) => s + (Number(e.actual) || 0), 0);
    const cashRemThb = cashStartThb - cashSpentThb;
    const cashRemIdrLocal = cashStartIdr - cashSpentIdrLocal;

    const totalCashStartIdr = cashStartIdr + cashStartThb * rate;
    const totalCashSpentIdr = cashSpentIdrLocal + cashSpentThb * rate;
    const totalCashRemIdr = totalCashStartIdr - totalCashSpentIdr;

    const toDisp = (idr) => isThb ? idr / rate : idr;

    const filteredTx = state.expenses
      .filter((e) => ui.walletFilter === 'ALL' || e.method === ui.walletFilter)
      .filter((e) => e.actual > 0 || e.planned > 0);

    const txRows = filteredTx.length ? filteredTx.map((e) => `
      <div class="expense-card" style="box-shadow:none; background:var(--bg); padding:10px 11px;">
        <div class="expense-card-top">
          <div style="min-width:0; flex:1;">
            <div class="expense-item-name" style="font-size:0.82rem;">${escapeHtml(e.item)}</div>
            <div class="expense-meta">${escapeHtml(e.day)} • <span class="method-pill ${e.method === 'Cash' ? 'cash' : 'card'}">${e.method === 'Cash' ? '💵 Cash' : '💳 Card'}</span></div>
          </div>
          <div style="text-align:right; font-variant-numeric:tabular-nums; flex-shrink:0;">
            <div style="font-weight:800; font-size:0.82rem;">${fmtBase(toBase(e.actual > 0 ? e.actual : e.planned, e.currency))}</div>
            <div class="orig-tag">${e.actual > 0 ? 'Spent' : 'Plan'} (${e.currency})</div>
          </div>
        </div>
      </div>
    `).join('') : '<div class="empty-state">No transactions for this account yet.</div>';

    const lastSyncText = state.sync.lastCloudSync
      ? 'Last synced: ' + new Date(state.sync.lastCloudSync).toLocaleString()
      : 'Local storage active';

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Wallet</h1>
          <p class="page-subtitle">Credit Card limit & Cash on hand</p>
        </div>
        <button class="btn btn-primary btn-fab-inline" type="button" id="btn-wallet-add-exp">+ Log Spend</button>
      </div>

      <div class="wallet-stack">
        <div class="wallet-card card-account">
          <div class="wallet-card-top">
            <div class="wallet-type">💳 Credit Card</div>
            <div class="wallet-badge">${cardExps.length} items</div>
          </div>
          <div>
            <div class="wallet-balance-label">Available Limit Remaining</div>
            <div class="wallet-balance-val num">${fmtBase(toDisp(cardAvailIdr))}</div>
          </div>
          <div class="wallet-sub-row">
            <div class="wallet-sub-item">
              <span>Spent</span>
              <strong>${fmtBase(toDisp(cardSpentIdr))}</strong>
            </div>
            <div class="wallet-sub-item">
              <span>Planned</span>
              <strong>${fmtBase(toDisp(cardPlannedIdr))}</strong>
            </div>
            <div class="wallet-sub-item">
              <span>Limit</span>
              <strong>${fmtBase(toDisp(cardLimitIdr))}</strong>
            </div>
          </div>
        </div>

        <div class="wallet-card cash-account">
          <div class="wallet-card-top">
            <div class="wallet-type">💵 Cash on Hand</div>
            <div class="wallet-badge">${cashExps.length} items</div>
          </div>
          <div>
            <div class="wallet-balance-label">Remaining (${state.settings.baseCurrency})</div>
            <div class="wallet-balance-val num">${fmtBase(toDisp(totalCashRemIdr))}</div>
          </div>
          <div class="wallet-sub-row">
            <div class="wallet-sub-item">
              <span>THB Left</span>
              <strong>฿${cashRemThb.toLocaleString('en-US', { maximumFractionDigits: 0 })}</strong>
            </div>
            <div class="wallet-sub-item">
              <span>IDR Left</span>
              <strong>Rp ${Math.round(cashRemIdrLocal).toLocaleString('id-ID')}</strong>
            </div>
            <div class="wallet-sub-item">
              <span>Spent</span>
              <strong>${fmtBase(toDisp(totalCashSpentIdr))}</strong>
            </div>
          </div>
        </div>
      </div>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Balances & Quick Top-Up</h2>
            <div class="card-desc">Update card limit or starting cash</div>
          </div>
        </div>
        <form id="wallet-settings-form" class="form-grid">
          <div class="form-group full">
            <label class="form-label" for="w-card-limit">Credit Card Limit (IDR)</label>
            <input class="input mono" id="w-card-limit" type="number" min="0" step="10000" value="${cardLimitIdr}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="w-cash-thb">Starting THB</label>
            <input class="input mono" id="w-cash-thb" type="number" min="0" step="100" value="${cashStartThb}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="w-cash-idr">Starting IDR</label>
            <input class="input mono" id="w-cash-idr" type="number" min="0" step="10000" value="${cashStartIdr}" />
          </div>
          <div class="form-group full">
            <button class="btn btn-primary" type="submit" style="width:100%;">Save Balances</button>
          </div>
        </form>
        <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:10px;">
          <button type="button" class="btn btn-secondary btn-sm" style="flex:1;" data-topup-thb="1000">+฿1,000</button>
          <button type="button" class="btn btn-secondary btn-sm" style="flex:1;" data-topup-thb="2000">+฿2,000</button>
          <button type="button" class="btn btn-secondary btn-sm" style="flex:1;" data-topup-idr="500000">+Rp 500k</button>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Transactions</h2>
            <div class="card-desc">${filteredTx.length} entries</div>
          </div>
          <div class="view-toggle" role="group" aria-label="Filter transactions by account">
            <button type="button" class="${ui.walletFilter === 'ALL' ? 'active' : ''}" data-wf="ALL">All</button>
            <button type="button" class="${ui.walletFilter === 'Credit Card' ? 'active' : ''}" data-wf="Credit Card">Card</button>
            <button type="button" class="${ui.walletFilter === 'Cash' ? 'active' : ''}" data-wf="Cash">Cash</button>
          </div>
        </div>
        <div class="tx-scroll">${txRows}</div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Sync & Transfer</h2>
            <div class="card-desc">${escapeHtml(lastSyncText)}</div>
          </div>
          <span class="badge ${state.sync.binId && state.sync.apiKey ? 'badge-ok' : 'badge-pending'}">${state.sync.binId && state.sync.apiKey ? 'Connected' : 'Optional'}</span>
        </div>
        <div class="sync-hint" style="margin-bottom:10px;">
          <strong>Quick Sync Code:</strong> Copy this code to move your budget, wallet & checklist to another device without an account.
        </div>
        <textarea class="sync-code-box" id="sync-code-input" placeholder="Paste a sync code here to import..."></textarea>
        <div style="display:flex; gap:8px; margin-top:8px; margin-bottom:12px;">
          <button type="button" class="btn btn-secondary btn-sm" style="flex:1;" id="btn-copy-sync">Copy Code</button>
          <button type="button" class="btn btn-primary btn-sm" style="flex:1;" id="btn-apply-sync">Load Code</button>
        </div>
        <details>
          <summary style="font-size:0.76rem; font-weight:700; color:var(--text-secondary); cursor:pointer; padding:4px 0;">Optional JSONBin Cloud Sync</summary>
          <div style="margin-top:8px; display:flex; flex-direction:column; gap:8px;">
            <input class="input mono" id="sync-bin-id" placeholder="JSONBin Bin ID" value="${escapeHtml(state.sync.binId)}" />
            <input class="input mono" id="sync-api-key" type="password" placeholder="X-Master-Key" value="${escapeHtml(state.sync.apiKey)}" />
            <label style="display:flex; align-items:center; gap:8px; font-size:0.76rem; cursor:pointer;">
              <input type="checkbox" id="sync-auto" ${state.sync.autoSync ? 'checked' : ''} />
              Auto-push changes when editing
            </label>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-primary btn-sm" style="flex:1;" id="btn-sync-save">Save</button>
              <button type="button" class="btn btn-secondary btn-sm" style="flex:1;" id="btn-sync-push">Push</button>
              <button type="button" class="btn btn-secondary btn-sm" style="flex:1;" id="btn-sync-pull">Pull</button>
            </div>
          </div>
        </details>
      </section>
    `;
  }

  // ================= CHECKLIST & NOTES =================
  function renderChecklist() {
    const done = state.checklist.filter((c) => c.completed).length;
    const total = state.checklist.length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    const chkHtml = state.checklist.map((c) => `
      <div class="checklist-item ${c.completed ? 'done' : ''}">
        <button type="button" class="check-btn ${c.completed ? 'done' : ''}" data-toggle-chk="${escapeHtml(c.id)}" aria-label="Toggle checklist item">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
        </button>
        <div style="flex:1; min-width:0;">
          <div class="chk-title">${escapeHtml(c.item)}</div>
          ${c.notes ? `<div class="chk-notes">${escapeHtml(c.notes)}</div>` : ''}
        </div>
        <button type="button" class="btn-danger-ghost btn-sm" data-del-chk="${escapeHtml(c.id)}" title="Remove">✕</button>
      </div>
    `).join('');

    const ideasHtml = state.freeIdeas.map((i) => `
      <div class="idea-card">
        <div style="display:flex; justify-content:space-between; gap:8px; align-items:center;">
          <strong style="font-size:0.82rem;">${escapeHtml(i.activity)}</strong>
          <span class="badge badge-ok">${escapeHtml(i.cost)}</span>
        </div>
        <div style="font-size:0.72rem; margin-top:3px;"><a class="loc-link" href="${buildMapUrl(i.activity + ', ' + i.area, 'Day 4', i.activity)}" target="_blank" rel="noopener noreferrer">📍 ${escapeHtml(i.area)} ↗</a></div>
        <div style="font-size:0.73rem; color:var(--text-secondary); margin-top:3px;">${escapeHtml(i.note)}</div>
      </div>
    `).join('');

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Lists & Notes</h1>
          <p class="page-subtitle">Bookings, packing, free ideas & backup</p>
        </div>
      </div>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Checklist Progress</h2>
            <div class="card-desc">${done} of ${total} completed</div>
          </div>
          <span class="badge badge-teal">${pct}%</span>
        </div>
        <div class="progress-track" style="margin-bottom:12px;">
          <div class="progress-fill ok" style="width:${pct}%"></div>
        </div>
        <form id="add-chk-form" style="display:flex; gap:8px; margin-bottom:12px;">
          <input class="input" id="new-chk-input" placeholder="Add task..." style="flex:1;" required />
          <button class="btn btn-primary btn-sm" type="submit">Add</button>
        </form>
        <div style="display:flex; flex-direction:column; gap:8px;">${chkHtml}</div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Personal Trip Notes</h2>
            <div class="card-desc">Auto-saved locally as you type</div>
          </div>
        </div>
        <textarea class="textarea" id="personal-notes" rows="4" placeholder="Confirmation numbers, flight notes, shopping wish list...">${escapeHtml(state.personalNotes || '')}</textarea>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Free Ideas (Bangkok)</h2>
            <div class="card-desc">Zero-cost stops from your workbook</div>
          </div>
        </div>
        <div class="ideas-list">${ideasHtml}</div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Backup & Reset</h2>
            <div class="card-desc">Export CSV/JSON or restore defaults</div>
          </div>
        </div>
        <div class="export-grid">
          <button class="btn btn-primary btn-sm" type="button" id="btn-export-budget-csv">Budget CSV</button>
          <button class="btn btn-secondary btn-sm" type="button" id="btn-export-itin-csv">Itinerary CSV</button>
          <button class="btn btn-secondary btn-sm" type="button" id="btn-export-json">JSON Backup</button>
          <button class="btn btn-secondary btn-sm" type="button" id="btn-import-json">Import JSON</button>
        </div>
        <button class="btn btn-danger-ghost btn-sm" type="button" id="btn-reset-data" style="width:100%; margin-top:8px;">Reset to Excel Defaults</button>
      </section>
    `;
  }

  // Main Render
  function render() {
    syncCurrencyUI();
    syncNavUI();
    updateSyncLabel();
    const root = document.getElementById('app-root');
    if (!root) return;
    if (ui.tab === 'dashboard') root.innerHTML = renderDashboard();
    else if (ui.tab === 'itinerary') root.innerHTML = renderItinerary();
    else if (ui.tab === 'budget') root.innerHTML = renderBudget();
    else if (ui.tab === 'wallet') root.innerHTML = renderWallet();
    else if (ui.tab === 'checklist') root.innerHTML = renderChecklist();
    bindViewEvents();
  }

  // Export Helpers
  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function csvEsc(val) {
    const s = String(val ?? '');
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  function exportBudgetCsv() {
    const headers = ['Day', 'Date', 'Item', 'Category', 'PaymentMethod', 'OriginalCurrency', 'PlannedOriginal', 'ActualOriginal', 'PlannedIDR', 'ActualIDR', 'Status', 'Notes'];
    const rows = state.expenses.map((e) => [
      e.day, e.date, e.item, e.category, e.method || 'Cash', e.currency,
      e.planned, e.actual,
      Math.round(toIdr(e.planned, e.currency)),
      Math.round(toIdr(e.actual, e.currency)),
      e.status, e.notes
    ].map(csvEsc).join(','));
    downloadFile('Bangkok_7D6N_Budget.csv', [headers.join(','), ...rows].join('\n'), 'text/csv;charset=utf-8;');
    showToast('Budget CSV exported');
  }

  function exportItineraryCsv() {
    const headers = ['Day', 'Date', 'Time', 'Activity', 'Location', 'Notes', 'Completed'];
    const rows = [];
    state.days.forEach((d) => {
      d.activities.forEach((a) => {
        rows.push([d.label, d.date, a.time, a.activity, a.location, a.notes, a.completed ? 'Yes' : 'No'].map(csvEsc).join(','));
      });
    });
    downloadFile('Bangkok_7D6N_Itinerary.csv', [headers.join(','), ...rows].join('\n'), 'text/csv;charset=utf-8;');
    showToast('Itinerary CSV exported');
  }

  function exportJsonBackup() {
    downloadFile('Bangkok_7D6N_Backup.json', JSON.stringify(state, null, 2), 'application/json');
    showToast('JSON backup exported');
  }

  // Modal Controls
  function openExpenseModal(expId = null) {
    const modal = document.getElementById('expense-modal');
    const title = document.getElementById('expense-modal-title');
    const delBtn = document.getElementById('btn-delete-expense');
    const daySel = document.getElementById('exp-day');
    const catSel = document.getElementById('exp-category');

    daySel.innerHTML = state.days.map((d) => `<option value="${escapeHtml(d.label)}">${escapeHtml(d.label)} (${fmtDateShort(d.date)})</option>`).join('');
    catSel.innerHTML = state.categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

    if (expId) {
      const e = state.expenses.find((x) => x.id === expId);
      if (!e) return;
      title.textContent = 'Edit Expense';
      document.getElementById('exp-id').value = e.id;
      document.getElementById('exp-item').value = e.item;
      daySel.value = e.day;
      catSel.value = e.category;
      document.getElementById('exp-currency').value = e.currency;
      document.getElementById('exp-status').value = e.status;
      document.getElementById('exp-method').value = e.method || 'Cash';
      document.getElementById('exp-planned').value = e.planned;
      document.getElementById('exp-actual').value = e.actual;
      document.getElementById('exp-notes').value = e.notes || '';
      delBtn.style.display = 'inline-flex';
    } else {
      title.textContent = 'Add Expense';
      document.getElementById('exp-id').value = '';
      document.getElementById('exp-item').value = '';
      daySel.value = ui.budgetDay !== 'ALL' ? ui.budgetDay : 'Day 1';
      catSel.value = ui.budgetCategory !== 'ALL' ? ui.budgetCategory : 'Food & Beverages';
      document.getElementById('exp-currency').value = state.settings.baseCurrency;
      document.getElementById('exp-status').value = 'Paid';
      document.getElementById('exp-method').value = ui.walletFilter === 'Credit Card' ? 'Credit Card' : 'Cash';
      document.getElementById('exp-planned').value = '0';
      document.getElementById('exp-actual').value = '';
      document.getElementById('exp-notes').value = '';
      delBtn.style.display = 'none';
    }
    modal.classList.add('open');
  }

  function openActivityModal(defaultDay = null) {
    const modal = document.getElementById('activity-modal');
    const daySel = document.getElementById('act-day');
    daySel.innerHTML = state.days.map((d) => `<option value="${escapeHtml(d.label)}">${escapeHtml(d.label)} (${fmtDateShort(d.date)})</option>`).join('');
    daySel.value = defaultDay || (ui.itineraryDay !== 'ALL' ? ui.itineraryDay : 'Day 1');
    document.getElementById('act-time').value = '';
    document.getElementById('act-name').value = '';
    document.getElementById('act-loc').value = '';
    document.getElementById('act-notes').value = '';
    modal.classList.add('open');
  }

  function closeModal(id) {
    const m = document.getElementById(id);
    if (m) m.classList.remove('open');
  }

  // Per-view Event Binding
  function bindViewEvents() {
    const dashAdd = document.getElementById('btn-dash-add-exp');
    if (dashAdd) dashAdd.addEventListener('click', () => openExpenseModal());

    document.querySelectorAll('[data-jump-cat]').forEach((el) => {
      el.addEventListener('click', () => {
        ui.budgetCategory = el.dataset.jumpCat;
        ui.tab = 'budget';
        render();
        scrollToTop();
      });
    });

    document.querySelectorAll('[data-jump-day]').forEach((el) => {
      el.addEventListener('click', () => {
        ui.itineraryDay = el.dataset.jumpDay;
        ui.itineraryView = 'timeline';
        ui.tab = 'itinerary';
        render();
        scrollToTop();
      });
    });

    document.querySelectorAll('[data-scenario]').forEach((el) => {
      el.addEventListener('click', () => {
        state.settings.activeScenario = el.dataset.scenario;
        saveState(`Scenario ${el.dataset.scenario} selected`);
        render();
      });
    });

    document.querySelectorAll('[data-day-pill]').forEach((el) => {
      el.addEventListener('click', () => {
        ui.itineraryDay = el.dataset.dayPill;
        render();
      });
    });

    document.querySelectorAll('[data-itin-view]').forEach((el) => {
      el.addEventListener('click', () => {
        ui.itineraryView = el.dataset.itinView;
        render();
      });
    });

    const addActBtn = document.getElementById('btn-add-activity');
    if (addActBtn) addActBtn.addEventListener('click', () => openActivityModal());

    document.querySelectorAll('[data-open-act-day]').forEach((el) => {
      el.addEventListener('click', () => openActivityModal(el.dataset.openActDay));
    });

    document.querySelectorAll('[data-toggle-act]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.toggleAct;
        for (const d of state.days) {
          const act = d.activities.find((a) => a.id === id);
          if (act) {
            act.completed = !act.completed;
            saveState(act.completed ? 'Activity completed!' : 'Marked incomplete');
            render();
            break;
          }
        }
      });
    });

    const bAdd = document.getElementById('btn-budget-add-exp');
    if (bAdd) bAdd.addEventListener('click', () => openExpenseModal());

    const bSearch = document.getElementById('budget-search');
    if (bSearch) {
      bSearch.addEventListener('input', (e) => {
        ui.budgetSearch = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const next = document.getElementById('budget-search');
        if (next) {
          next.focus();
          next.setSelectionRange(pos, pos);
        }
      });
    }

    const bDay = document.getElementById('budget-day-filter');
    if (bDay) bDay.addEventListener('change', (e) => { ui.budgetDay = e.target.value; render(); });

    const bStat = document.getElementById('budget-status-filter');
    if (bStat) bStat.addEventListener('change', (e) => { ui.budgetStatus = e.target.value; render(); });

    const bMeth = document.getElementById('budget-method-filter');
    if (bMeth) bMeth.addEventListener('change', (e) => { ui.budgetMethod = e.target.value; render(); });

    const wAdd = document.getElementById('btn-wallet-add-exp');
    if (wAdd) wAdd.addEventListener('click', () => openExpenseModal());

    const wForm = document.getElementById('wallet-settings-form');
    if (wForm) {
      wForm.addEventListener('submit', (e) => {
        e.preventDefault();
        state.wallet.creditCard.limitIdr = parseFloat(document.getElementById('w-card-limit').value) || 0;
        state.wallet.cash.startingThb = parseFloat(document.getElementById('w-cash-thb').value) || 0;
        state.wallet.cash.startingIdr = parseFloat(document.getElementById('w-cash-idr').value) || 0;
        saveState('Wallet balances updated');
        render();
      });
    }

    document.querySelectorAll('[data-topup-thb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const amt = parseFloat(btn.dataset.topupThb) || 0;
        state.wallet.cash.startingThb = (Number(state.wallet.cash.startingThb) || 0) + amt;
        saveState('Added ฿' + amt.toLocaleString('en-US') + ' cash');
        render();
      });
    });

    document.querySelectorAll('[data-topup-idr]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const amt = parseFloat(btn.dataset.topupIdr) || 0;
        state.wallet.cash.startingIdr = (Number(state.wallet.cash.startingIdr) || 0) + amt;
        saveState('Added Rp ' + amt.toLocaleString('id-ID') + ' cash');
        render();
      });
    });

    document.querySelectorAll('[data-wf]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.walletFilter = btn.dataset.wf;
        render();
      });
    });

    const syncSave = document.getElementById('btn-sync-save');
    if (syncSave) {
      syncSave.addEventListener('click', () => {
        state.sync.binId = document.getElementById('sync-bin-id').value.trim();
        state.sync.apiKey = document.getElementById('sync-api-key').value.trim();
        state.sync.autoSync = document.getElementById('sync-auto').checked;
        saveState('Cloud sync settings saved', true);
        render();
      });
    }
    const syncPush = document.getElementById('btn-sync-push');
    if (syncPush) {
      syncPush.addEventListener('click', () => {
        state.sync.binId = document.getElementById('sync-bin-id').value.trim();
        state.sync.apiKey = document.getElementById('sync-api-key').value.trim();
        state.sync.autoSync = document.getElementById('sync-auto').checked;
        pushToCloud(false);
      });
    }
    const syncPull = document.getElementById('btn-sync-pull');
    if (syncPull) {
      syncPull.addEventListener('click', () => {
        state.sync.binId = document.getElementById('sync-bin-id').value.trim();
        state.sync.apiKey = document.getElementById('sync-api-key').value.trim();
        state.sync.autoSync = document.getElementById('sync-auto').checked;
        pullFromCloud();
      });
    }

    const copySync = document.getElementById('btn-copy-sync');
    if (copySync) {
      copySync.addEventListener('click', async () => {
        try {
          const code = encodeSyncCode();
          const box = document.getElementById('sync-code-input');
          if (box) box.value = code;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            try { await navigator.clipboard.writeText(code); } catch { copyTextFallback(code); }
          } else {
            copyTextFallback(code);
          }
          showToast('Sync code copied!');
        } catch {
          showToast('Could not generate code');
        }
      });
    }

    const applySync = document.getElementById('btn-apply-sync');
    if (applySync) {
      applySync.addEventListener('click', () => {
        const box = document.getElementById('sync-code-input');
        const raw = box ? box.value.trim() : '';
        if (!raw) {
          showToast('Paste a sync code first');
          return;
        }
        try {
          const parsed = decodeSyncCode(raw);
          if (!parsed || !parsed.days || !parsed.expenses) throw new Error('Invalid code');
          state = parsed;
          saveState('Sync code loaded!', true);
          render();
        } catch {
          showToast('Invalid sync code');
        }
      });
    }

    document.querySelectorAll('[data-cat-chip]').forEach((el) => {
      el.addEventListener('click', () => { ui.budgetCategory = el.dataset.catChip; render(); });
    });

    document.querySelectorAll('[data-edit-exp]').forEach((el) => {
      el.addEventListener('click', () => openExpenseModal(el.dataset.editExp));
    });

    const convIdr = document.getElementById('conv-idr');
    if (convIdr) {
      convIdr.addEventListener('input', (e) => {
        ui.convIdr = e.target.value;
        const out = document.getElementById('conv-idr-out');
        if (out) out.textContent = `฿${((Number(ui.convIdr) || 0) / state.settings.thbToIdr).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
      });
    }
    const convThb = document.getElementById('conv-thb');
    if (convThb) {
      convThb.addEventListener('input', (e) => {
        ui.convThb = e.target.value;
        const out = document.getElementById('conv-thb-out');
        if (out) out.textContent = `Rp ${Math.round((Number(ui.convThb) || 0) * state.settings.thbToIdr).toLocaleString('id-ID')}`;
      });
    }

    document.querySelectorAll('[data-toggle-chk]').forEach((el) => {
      el.addEventListener('click', () => {
        const item = state.checklist.find((c) => c.id === el.dataset.toggleChk);
        if (item) {
          item.completed = !item.completed;
          saveState(item.completed ? 'Task checked off' : 'Task unchecked');
          render();
        }
      });
    });

    document.querySelectorAll('[data-del-chk]').forEach((el) => {
      el.addEventListener('click', () => {
        state.checklist = state.checklist.filter((c) => c.id !== el.dataset.delChk);
        saveState('Task removed');
        render();
      });
    });

    const chkForm = document.getElementById('add-chk-form');
    if (chkForm) {
      chkForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = document.getElementById('new-chk-input');
        const text = inp.value.trim();
        if (!text) return;
        state.checklist.push({ id: `chk-${Date.now()}`, item: text, completed: false, notes: 'Added manually' });
        saveState('Task added');
        render();
      });
    }

    const pNotes = document.getElementById('personal-notes');
    if (pNotes) {
      pNotes.addEventListener('input', (e) => {
        state.personalNotes = e.target.value;
        saveState();
      });
    }

    const eBud = document.getElementById('btn-export-budget-csv');
    if (eBud) eBud.addEventListener('click', exportBudgetCsv);
    const eItin = document.getElementById('btn-export-itin-csv');
    if (eItin) eItin.addEventListener('click', exportItineraryCsv);
    const eJson = document.getElementById('btn-export-json');
    if (eJson) eJson.addEventListener('click', exportJsonBackup);
    const iJson = document.getElementById('btn-import-json');
    if (iJson) iJson.addEventListener('click', () => document.getElementById('import-json-input').click());
    const resetBtn = document.getElementById('btn-reset-data');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        askConfirm('Reset to Defaults', 'Reset all edits back to the original Excel workbook data?', () => {
          try { localStorage.removeItem(STORAGE_KEY); } catch {}
          state = loadState();
          showToast('Reset to original data');
          render();
        });
      });
    }
  }

  // Global Listeners
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.tab = btn.dataset.tab;
        render();
        scrollToTop();
      });
    });

    document.querySelectorAll('.curr-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.baseCurrency = btn.dataset.curr;
        saveState(`Switched to ${btn.dataset.curr}`);
        render();
      });
    });

    const mToggle = document.getElementById('mobile-curr-toggle');
    if (mToggle) {
      mToggle.addEventListener('click', () => {
        state.settings.baseCurrency = state.settings.baseCurrency === 'IDR' ? 'THB' : 'IDR';
        saveState(`Switched to ${state.settings.baseCurrency}`);
        render();
      });
    }

    const openSet = document.getElementById('btn-open-settings');
    if (openSet) {
      openSet.addEventListener('click', () => {
        syncCurrencyUI();
        document.getElementById('settings-modal').classList.add('open');
      });
    }

    const saveRateBtn = document.getElementById('btn-save-rate');
    if (saveRateBtn) {
      saveRateBtn.addEventListener('click', () => {
        const val = parseFloat(document.getElementById('settings-rate-input').value);
        if (val && val > 0) {
          state.settings.thbToIdr = val;
          saveState(`Rate: 1 THB = Rp ${val}`);
          closeModal('settings-modal');
          render();
        } else {
          showToast('Enter a valid rate');
        }
      });
    }

    const sExpBud = document.getElementById('btn-sheet-export-budget');
    if (sExpBud) sExpBud.addEventListener('click', () => { exportBudgetCsv(); closeModal('settings-modal'); });
    const sExpItin = document.getElementById('btn-sheet-export-itin');
    if (sExpItin) sExpItin.addEventListener('click', () => { exportItineraryCsv(); closeModal('settings-modal'); });
    const sExpJson = document.getElementById('btn-sheet-export-json');
    if (sExpJson) sExpJson.addEventListener('click', () => { exportJsonBackup(); closeModal('settings-modal'); });
    const sImpJson = document.getElementById('btn-sheet-import-json');
    if (sImpJson) sImpJson.addEventListener('click', () => { closeModal('settings-modal'); document.getElementById('import-json-input').click(); });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.remove('open');
      });
    });

    document.getElementById('btn-confirm-cancel').addEventListener('click', () => {
      pendingConfirmFn = null;
      closeModal('confirm-modal');
    });
    document.getElementById('btn-confirm-ok').addEventListener('click', () => {
      const fn = pendingConfirmFn;
      pendingConfirmFn = null;
      closeModal('confirm-modal');
      if (fn) fn();
    });

    document.getElementById('expense-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const id = document.getElementById('exp-id').value;
      const dayLabel = document.getElementById('exp-day').value;
      const dayObj = state.days.find((d) => d.label === dayLabel);
      const entry = {
        id: id || `exp-${Date.now()}`,
        day: dayLabel,
        date: dayObj ? dayObj.date : state.meta.departureDate,
        item: document.getElementById('exp-item').value.trim(),
        category: document.getElementById('exp-category').value,
        currency: document.getElementById('exp-currency').value,
        status: document.getElementById('exp-status').value,
        method: document.getElementById('exp-method').value || 'Cash',
        planned: parseFloat(document.getElementById('exp-planned').value) || 0,
        actual: parseFloat(document.getElementById('exp-actual').value) || 0,
        notes: document.getElementById('exp-notes').value.trim()
      };
      if (id) {
        const idx = state.expenses.findIndex((x) => x.id === id);
        if (idx >= 0) state.expenses[idx] = entry;
        showToast('Expense updated');
      } else {
        state.expenses.unshift(entry);
        showToast('Expense added');
      }
      saveState();
      closeModal('expense-modal');
      render();
    });

    document.getElementById('btn-delete-expense').addEventListener('click', () => {
      const id = document.getElementById('exp-id').value;
      if (!id) return;
      closeModal('expense-modal');
      askConfirm('Delete Expense', 'Remove this expense item from your budget?', () => {
        state.expenses = state.expenses.filter((x) => x.id !== id);
        saveState('Expense deleted');
        render();
      });
    });

    document.getElementById('activity-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const dayLabel = document.getElementById('act-day').value;
      const d = state.days.find((x) => x.label === dayLabel);
      if (!d) return;
      d.activities.push({
        id: `act-${Date.now()}`,
        day: dayLabel,
        time: document.getElementById('act-time').value.trim(),
        activity: document.getElementById('act-name').value.trim(),
        location: document.getElementById('act-loc').value.trim(),
        notes: document.getElementById('act-notes').value.trim(),
        completed: false
      });
      saveState('Activity added');
      closeModal('activity-modal');
      render();
    });

    document.getElementById('import-json-input').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          if (parsed && parsed.days && parsed.expenses) {
            state = parsed;
            saveState('Backup imported!');
            render();
          } else {
            showToast('Invalid backup file');
          }
        } catch {
          showToast('Could not parse JSON');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    render();
  });
})();
