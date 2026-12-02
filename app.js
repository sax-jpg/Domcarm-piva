// ==========================================
// 1. CONFIGURAZIONE FIREBASE
// ==========================================
const firebaseConfig = {
  apiKey: "AIzaSyA3E0CGli5rVKUhYnJWf5lRd2nU1k0W4gs",
  authDomain: "domcarm-3ac7a.firebaseapp.com",
  projectId: "domcarm-3ac7a",
  storageBucket: "domcarm-3ac7a.firebasestorage.app",
  messagingSenderId: "775897292080",
  appId: "1:775897292080:web:7ac2ec9c92163f6527bcf5",
  measurementId: "G-GL8RX3V6QK"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

// ==========================================
// 2. STATO GLOBALE DELL'APPLICAZIONE
// ==========================================
let currentUser = null;
let unsubscribeEarnings = null;
let unsubscribeExpenses = null;
let unsubscribeDeadlines = null;

let state = {
  settings: {
    ivaStartDate: '2026-11-21',
    coeff: 67,
    taxRate: 5,
    inpsFixedAnnual: 2950,
    inpsThreshold: 18555,
    inpsExcessRate: 15.91
  },
  earnings: [],
  expenses: [],
  taxDeadlines: []
};

let monthlyChartInstance = null;
let weekdayChartInstance = null;

const formatEUR = (num) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(num) || 0);
const daysItalian = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
const monthsItalian = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];

function escapeHTML(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTodayDateString() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getDaysInMonth(year, monthIndex0) {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

function getDaysBetweenDates(startDateStr, endDateStr) {
  const [sy, sm, sd] = startDateStr.split('-').map(Number);
  const [ey, em, ed] = endDateStr.split('-').map(Number);
  const utcStart = Date.UTC(sy, sm - 1, sd);
  const utcEnd = Date.UTC(ey, em - 1, ed);
  const diffDays = Math.ceil((utcEnd - utcStart) / (1000 * 60 * 60 * 24));
  return Math.max(1, diffDays);
}

function formatYearMonthLabel(ym) {
  const [y, m] = ym.split('-');
  return `${monthsItalian[parseInt(m, 10) - 1]} ${y}`;
}

// Scadenziario scalabile dall'apertura P.IVA fino a 2 anni avanti
function buildRollingDeadlines() {
  const startStr = state.settings.ivaStartDate || '2026-11-21';
  const startYear = parseInt(startStr.split('-')[0], 10) || 2026;
  const nowYear = new Date().getFullYear();
  const firstYear = Math.min(startYear, nowYear);
  const lastYear = Math.max(startYear + 2, nowYear + 2);

  const list = [];
  for (let y = firstYear; y <= lastYear; y++) {
    const candidates = [
      { id: `inps_feb_${y}`, title: `Rata INPS Fissi (${y})`, date: `${y}-02-16`, type: 'inps_fixed', actual: null, paid: false },
      { id: `inps_may_${y}`, title: `1ª Rata INPS Fissi (${y})`, date: `${y}-05-16`, type: 'inps_fixed', actual: null, paid: false },
      { id: `f24_jun_${y}`, title: `Saldo Imposta + 1° Acconto (${y})`, date: `${y}-06-30`, type: 'tax_june', actual: null, paid: false },
      { id: `inps_aug_${y}`, title: `2ª Rata INPS Fissi (${y})`, date: `${y}-08-20`, type: 'inps_fixed', actual: null, paid: false },
      { id: `inps_nov_${y}`, title: `3ª Rata INPS Fissi (${y})`, date: `${y}-11-16`, type: 'inps_fixed', actual: null, paid: false },
      { id: `f24_nov_${y}`, title: `2° Acconto Imposta + INPS Ecc. (${y})`, date: `${y}-11-30`, type: 'tax_nov', actual: null, paid: false }
    ];

    candidates.forEach(item => {
      if (item.date >= startStr) {
        list.push(item);
      }
    });
  }

  return list.sort((a, b) => a.date.localeCompare(b.date));
}

// ==========================================
// 3. AUTENTICAZIONE & SINCRONIZZAZIONE CLOUD
// ==========================================
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const errEl = document.getElementById('login-error');
  const btn = document.getElementById('login-btn');

  errEl.classList.add('hidden');
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Accesso in corso...';

  try {
    await auth.signInWithEmailAndPassword(email, password);
  } catch (err) {
    errEl.textContent = 'Credenziali non valide o errore di rete. Riprova.';
    errEl.classList.remove('hidden');
    btn.disabled = false;
    btn.innerHTML = '<span>Accedi al Gestionale</span><i class="fa-solid fa-arrow-right"></i>';
  }
});

window.logoutUser = () => {
  if (confirm('Vuoi uscire dal tuo account?')) {
    auth.signOut();
  }
};

auth.onAuthStateChanged(async (user) => {
  const loginScreen = document.getElementById('login-screen');
  const appShell = document.getElementById('app-shell');

  if (user) {
    currentUser = user;
    loginScreen.classList.add('hidden');
    appShell.classList.remove('hidden');
    appShell.classList.add('flex');

    const todayStr = getTodayDateString();
    document.getElementById('earn-date').value = todayStr;
    document.getElementById('exp-date').value = todayStr;

    await initUserCloudData(user.uid);
  } else {
    currentUser = null;
    if (unsubscribeEarnings) unsubscribeEarnings();
    if (unsubscribeExpenses) unsubscribeExpenses();
    if (unsubscribeDeadlines) unsubscribeDeadlines();

    appShell.classList.add('hidden');
    appShell.classList.remove('flex');
    loginScreen.classList.remove('hidden');
  }
});

async function initUserCloudData(uid) {
  const userDocRef = db.collection('users').doc(uid);

  const userSnap = await userDocRef.get();
  if (userSnap.exists && userSnap.data().settings) {
    state.settings = { ...state.settings, ...userSnap.data().settings };
  } else {
    await userDocRef.set({ settings: state.settings }, { merge: true });
  }

  unsubscribeEarnings = userDocRef.collection('earnings').onSnapshot((snapshot) => {
    state.earnings = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    renderAll();
  });

  unsubscribeExpenses = userDocRef.collection('expenses').onSnapshot((snapshot) => {
    state.expenses = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    renderAll();
  });

  const deadlinesRef = userDocRef.collection('deadlines');
  const deadSnap = await deadlinesRef.get();
  const ivaStart = state.settings.ivaStartDate || '2026-11-21';

  const existingMap = {};
  deadSnap.docs.forEach(doc => {
    existingMap[doc.id] = doc.data();
  });

  const rollingList = buildRollingDeadlines();
  const needsSync = deadSnap.empty || rollingList.some(item => !existingMap[item.id]);

  if (needsSync) {
    const batch = db.batch();
    rollingList.forEach(item => {
      const prev = existingMap[item.id];
      const merged = prev
        ? { ...item, actual: prev.actual ?? null, paid: Boolean(prev.paid) }
        : item;
      batch.set(deadlinesRef.doc(item.id), merged, { merge: true });
    });
    await batch.commit();
  }

  unsubscribeDeadlines = deadlinesRef.onSnapshot((snapshot) => {
    state.taxDeadlines = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .filter(d => !d.date || d.date >= ivaStart)
      .sort((a, b) => a.date.localeCompare(b.date));
    renderAll();
  });
}

// ==========================================
// 4. DILAZIONE GIORNALIERA & CALCOLO FISCALE
// ==========================================
function calculateDailyDilutionPlan(deadlinesWithEst, inpsMonthlyBase) {
  const todayStr = getTodayDateString();
  const now = new Date();
  const daysInCurrentMonth = getDaysInMonth(now.getFullYear(), now.getMonth());

  const safeMonthlyBase = inpsMonthlyBase > 0
    ? inpsMonthlyBase
    : (Number(state.settings.inpsFixedAnnual || 2950) / 12);

  const upcoming = (deadlinesWithEst || [])
    .filter(d => !d.paid && d.date >= todayStr && Number(d.effective || 0) > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (upcoming.length === 0) {
    const dailyRate = safeMonthlyBase / daysInCurrentMonth;
    return {
      dailyRate,
      daysLeft: daysInCurrentMonth,
      daysInCurrentMonth,
      monthlySaveForInps: dailyRate * daysInCurrentMonth,
      nextTitle: 'Quota INPS base',
      nextAmount: safeMonthlyBase,
      nextDateStr: ''
    };
  }

  const next = upcoming[0];
  const daysLeft = getDaysBetweenDates(todayStr, next.date);
  const dailyRate = Number(next.effective) / daysLeft;
  const monthlySaveForInps = dailyRate * daysInCurrentMonth;

  return {
    dailyRate,
    daysLeft,
    daysInCurrentMonth,
    monthlySaveForInps,
    nextTitle: next.title,
    nextAmount: Number(next.effective),
    nextDateStr: next.date.split('-').reverse().join('/')
  };
}

function calculateFiscalMetrics(totalGross) {
  const coeff = Number(state.settings.coeff || 67) / 100;
  const taxRate = Number(state.settings.taxRate || 5) / 100;
  const inpsFixedAnnual = Number(state.settings.inpsFixedAnnual || 2950);
  const inpsThreshold = Number(state.settings.inpsThreshold || 18555);
  const inpsExcessRate = Number(state.settings.inpsExcessRate || 15.91) / 100;

  const imponibile = totalGross * coeff;
  const fixedQuarterly = inpsFixedAnnual / 4;
  const inpsMonthlyBase = inpsFixedAnnual / 12;

  const excessBase = Math.max(0, imponibile - inpsThreshold);
  const inpsVariable = excessBase * inpsExcessRate;
  const estimatedInpsTotal = inpsFixedAnnual + inpsVariable;

  const sourceDeadlines = (state.taxDeadlines && state.taxDeadlines.length > 0)
    ? state.taxDeadlines
    : buildRollingDeadlines();

  const estimatedImposta = Math.max(0, imponibile - inpsFixedAnnual) * taxRate;

  const deadlinesWithEst = sourceDeadlines.map(d => {
    let est = 0;
    if (d.type === 'inps_fixed') est = fixedQuarterly;
    if (d.type === 'tax_june') est = estimatedImposta * 0.50;
    if (d.type === 'tax_nov') est = (estimatedImposta * 0.50) + inpsVariable;
    const effectiveAmount = (d.actual !== null && d.actual !== undefined) ? parseFloat(d.actual) : est;
    return { ...d, estimated: est, effective: effectiveAmount };
  });

  const totalEffectiveTaxes = deadlinesWithEst.reduce((acc, d) => acc + d.effective, 0);
  const remainingToPay = deadlinesWithEst.filter(d => !d.paid).reduce((acc, d) => acc + d.effective, 0);
  const dilutionPlan = calculateDailyDilutionPlan(deadlinesWithEst, inpsMonthlyBase);

  return {
    totalGross,
    imponibile,
    estimatedInpsTotal,
    estimatedImposta,
    totalEffectiveTaxes,
    remainingToPay,
    deadlinesWithEst,
    inpsMonthlyBase,
    dilutionPlan
  };
}

// ==========================================
// 5. FILTRI COMBINATI (BASE + ANNO/MESE ARRIVO)
// ==========================================
function getTargetEndYm() {
  const y = document.getElementById('filter-target-year').value;
  const m = document.getElementById('filter-target-month').value;
  return `${y}-${m}`;
}

function getFilteredItemsByCombinedFilters(items) {
  const baseMode = document.getElementById('filter-base-mode').value;
  const targetYm = getTargetEndYm();
  const ivaStart = state.settings.ivaStartDate || '2026-11-21';
  const now = new Date();
  const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  return items.filter(item => {
    if (!item || !item.date) return false;
    if (item.date < ivaStart) return false;

    const itemYm = item.date.slice(0, 7);

    if (baseMode === 'current_month') {
      return itemYm === currentYm;
    }

    if (baseMode === 'from_start') {
      return itemYm <= targetYm;
    }

    // all_history: tutto lo storico dall'apertura P.IVA (o fino al mese target se impostato su un anno specifico)
    return true;
  });
}

function filterByPeriod(items, period) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const ivaStart = state.settings.ivaStartDate || '2026-11-21';

  return items.filter(item => {
    if (!item || !item.date) return false;
    if (item.date < ivaStart) return false;

    const [y, m, d] = item.date.split('-').map(Number);
    const itemDate = new Date(y, m - 1, d);
    if (period === 'month') {
      return itemDate.getMonth() === now.getMonth() && itemDate.getFullYear() === now.getFullYear();
    }
    if (period === 'week') {
      const diff = (today - itemDate) / (1000 * 60 * 60 * 24);
      return diff >= 0 && diff <= 7;
    }
    return true;
  });
}

// ==========================================
// 6. RENDERING DASHBOARD & GRAFICI
// ==========================================
function renderAll() {
  if (!currentUser) return;

  const ivaStart = state.settings.ivaStartDate || '2026-11-21';
  const allValidEarnings = state.earnings.filter(e => e.date && e.date >= ivaStart);
  const allValidExpenses = state.expenses.filter(e => e.date && e.date >= ivaStart);

  const cumulativeGross = allValidEarnings.reduce((sum, e) => sum + Number(e.amount || 0) + Number(e.tips || 0), 0);
  const fiscal = calculateFiscalMetrics(cumulativeGross);

  const coeff = Number(state.settings.coeff || 67) / 100;
  const taxRate = Number(state.settings.taxRate || 5) / 100;

  // Salvadanaio mensile: quota tasse mese + quota INPS basata su giorni rimasti e giorni del mese corrente
  const thisMonthEarnings = filterByPeriod(allValidEarnings, 'month');
  const thisMonthGross = thisMonthEarnings.reduce((sum, e) => sum + Number(e.amount || 0) + Number(e.tips || 0), 0);
  const thisMonthImponibile = thisMonthGross * coeff;
  const thisMonthTaxQuota = thisMonthImponibile * taxRate;

  const plan = fiscal.dilutionPlan;
  const thisMonthInpsQuota = Number(plan.monthlySaveForInps || 0);
  const thisMonthTotalToSave = thisMonthTaxQuota + thisMonthInpsQuota;

  document.getElementById('save-month-total').textContent = formatEUR(thisMonthTotalToSave);
  document.getElementById('save-month-tax').textContent = formatEUR(thisMonthTaxQuota);
  document.getElementById('save-month-inps').textContent = formatEUR(thisMonthInpsQuota);
  document.getElementById('save-month-daily-pill').textContent = `${formatEUR(plan.dailyRate)} / giorno`;

  if (plan.nextAmount > 0 && plan.nextDateStr) {
    document.getElementById('save-month-next-info').innerHTML =
      `Prossima scadenza: <strong class="text-slate-200">${escapeHTML(plan.nextTitle)}</strong> (${formatEUR(plan.nextAmount)} al ${plan.nextDateStr}) → mancano <strong class="text-amber-300">${plan.daysLeft} ${plan.daysLeft === 1 ? 'giorno' : 'giorni'}</strong> (${formatEUR(plan.dailyRate)}/giorno). Questo mese ha <strong class="text-slate-200">${plan.daysInCurrentMonth} giorni</strong> → accantoni <strong class="text-amber-300">${formatEUR(thisMonthInpsQuota)}</strong> di INPS.`;
  } else {
    document.getElementById('save-month-next-info').textContent =
      `Mese corrente di ${plan.daysInCurrentMonth} giorni • Quota INPS su base giornaliera (${formatEUR(plan.dailyRate)}/giorno).`;
  }

  // Applica i filtri combinati
  const baseMode = document.getElementById('filter-base-mode').value;
  const targetYm = getTargetEndYm();
  document.getElementById('dash-filter-summary').textContent =
    `Filtro attivo: ${baseMode === 'current_month' ? 'Mese Corrente' : baseMode === 'from_start' ? `Dal ${ivaStart.split('-').reverse().join('/')} fino a ${formatYearMonthLabel(targetYm)}` : 'Tutto lo Storico'} • Orizzonte: ${formatYearMonthLabel(targetYm)}`;

  const filteredEarnings = getFilteredItemsByCombinedFilters(allValidEarnings);
  const filteredExpenses = getFilteredItemsByCombinedFilters(allValidExpenses);

  const periodGross = filteredEarnings.reduce((sum, e) => sum + Number(e.amount || 0) + Number(e.tips || 0), 0);
  const periodHours = filteredEarnings.reduce((sum, e) => sum + Number(e.hours || 0), 0);
  const periodKm = filteredEarnings.reduce((sum, e) => sum + Number(e.km || 0), 0);
  const periodExpenses = filteredExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);

  const activeMonths = getActiveMonthsCount(baseMode, targetYm);
  const periodInpsAccrual = thisMonthInpsQuota * activeMonths;
  const periodTaxAccrual = (periodGross * coeff) * taxRate;
  const periodTaxes = periodInpsAccrual + periodTaxAccrual;

  const periodNetReal = periodGross - periodTaxes - periodExpenses;
  const marginPct = periodGross > 0 ? ((periodNetReal / periodGross) * 100).toFixed(1) : '0.0';

  document.getElementById('kpi-gross').textContent = formatEUR(periodGross);
  document.getElementById('kpi-shifts-count').textContent = `${filteredEarnings.length} turni`;
  document.getElementById('kpi-hourly').textContent = periodHours > 0 ? `${formatEUR(periodGross / periodHours)}/h` : '€ 0,00/h';

  document.getElementById('kpi-net-real').textContent = formatEUR(periodNetReal);
  document.getElementById('kpi-margin').textContent = `${marginPct}%`;

  document.getElementById('kpi-taxes-total').textContent = formatEUR(periodTaxes);
  document.getElementById('kpi-taxes-sub').textContent = `INPS (${activeMonths} ${activeMonths === 1 ? 'mese' : 'mesi'}: ${formatEUR(periodInpsAccrual)}) + Tasse ${formatEUR(periodTaxAccrual)}`;
  document.getElementById('kpi-expenses').textContent = formatEUR(periodExpenses);

  const vehicleExpenses = filteredExpenses
    .filter(e => e.category === 'Benzina' || e.category === 'Manutenzione')
    .reduce((s, e) => s + Number(e.amount || 0), 0);
  document.getElementById('kpi-cost-km').textContent = periodKm > 0 ? `${formatEUR(vehicleExpenses / periodKm)}/km` : '€ 0,00/km';

  computeSmartInsights(allValidEarnings);
  renderPlatformBreakdown(filteredEarnings);
  renderCharts(allValidEarnings, allValidExpenses, thisMonthInpsQuota, targetYm);
  renderEarningsTable(allValidEarnings);
  renderExpensesTable(allValidExpenses);
  renderTaxesSection(fiscal);
}

function getActiveMonthsCount(baseMode, targetYm) {
  const ivaStart = state.settings.ivaStartDate || '2026-11-21';
  const [startY, startM] = ivaStart.split('-').map(Number);
  const now = new Date();
  const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  if (baseMode === 'current_month') {
    return 1;
  }

  const endYm = baseMode === 'from_start' ? targetYm : (targetYm > currentYm ? targetYm : currentYm);
  const [endY, endM] = endYm.split('-').map(Number);
  const diff = (endY - startY) * 12 + (endM - startM) + 1;
  return Math.max(1, diff);
}

function computeSmartInsights(earningsList) {
  if (!earningsList || earningsList.length === 0) return;

  const dayMap = Array.from({ length: 7 }, () => ({ total: 0, count: 0 }));
  earningsList.forEach(e => {
    const [y, m, d] = e.date.split('-').map(Number);
    const dow = new Date(y, m - 1, d).getDay();
    dayMap[dow].total += (Number(e.amount || 0) + Number(e.tips || 0));
    dayMap[dow].count += 1;
  });

  let bestDow = 0, bestAvg = 0;
  dayMap.forEach((val, idx) => {
    const avg = val.count > 0 ? val.total / val.count : 0;
    if (avg > bestAvg) { bestAvg = avg; bestDow = idx; }
  });
  document.getElementById('stat-best-day').textContent = daysItalian[bestDow];
  document.getElementById('stat-best-day-avg').textContent = `Media ${formatEUR(bestAvg)} / turno`;

  const pranzo = earningsList.filter(e => e.slot === 'Pranzo');
  const cena = earningsList.filter(e => e.slot === 'Cena');
  const avgPranzo = pranzo.length ? pranzo.reduce((s, e) => s + Number(e.amount || 0) + Number(e.tips || 0), 0) / pranzo.length : 0;
  const avgCena = cena.length ? cena.reduce((s, e) => s + Number(e.amount || 0) + Number(e.tips || 0), 0) / cena.length : 0;

  if (avgCena >= avgPranzo) {
    document.getElementById('stat-best-slot').textContent = '🌙 Cena';
    document.getElementById('stat-best-slot-detail').textContent = `Media ${formatEUR(avgCena)} vs ${formatEUR(avgPranzo)} pranzo`;
  } else {
    document.getElementById('stat-best-slot').textContent = '☀️ Pranzo';
    document.getElementById('stat-best-slot-detail').textContent = `Media ${formatEUR(avgPranzo)} vs ${formatEUR(avgCena)} cena`;
  }

  const monthMap = {};
  earningsList.forEach(e => {
    const ym = e.date.slice(0, 7);
    monthMap[ym] = (monthMap[ym] || 0) + Number(e.amount || 0) + Number(e.tips || 0);
  });
  let bestYm = '', bestMonthTotal = 0;
  Object.entries(monthMap).forEach(([ym, tot]) => {
    if (tot > bestMonthTotal) { bestMonthTotal = tot; bestYm = ym; }
  });
  if (bestYm) {
    document.getElementById('stat-best-month').textContent = formatYearMonthLabel(bestYm);
    document.getElementById('stat-best-month-val').textContent = `${formatEUR(bestMonthTotal)} lordi`;
  }
}

function renderPlatformBreakdown(earnings) {
  const groups = [
    { label: 'Glovo • Pranzo', filter: e => e.platform === 'Glovo' && e.slot === 'Pranzo', color: 'amber' },
    { label: 'Glovo • Cena', filter: e => e.platform === 'Glovo' && e.slot === 'Cena', color: 'amber' },
    { label: 'Deliveroo • Pranzo', filter: e => e.platform === 'Deliveroo' && e.slot === 'Pranzo', color: 'teal' },
    { label: 'Deliveroo • Cena', filter: e => e.platform === 'Deliveroo' && e.slot === 'Cena', color: 'teal' }
  ];

  const container = document.getElementById('platform-breakdown');
  container.innerHTML = groups.map(g => {
    const list = earnings.filter(g.filter);
    const tot = list.reduce((s, e) => s + Number(e.amount || 0) + Number(e.tips || 0), 0);
    const hrs = list.reduce((s, e) => s + Number(e.hours || 0), 0);
    const hourly = hrs > 0 ? tot / hrs : 0;
    return `
      <div class="bg-dark-900/80 border border-slate-800 p-4 rounded-xl">
        <div class="flex items-center justify-between mb-1">
          <span class="text-xs font-semibold text-${g.color}-400">${g.label}</span>
          <span class="text-[11px] text-slate-500">${list.length} turni</span>
        </div>
        <div class="text-lg font-bold text-white">${formatEUR(tot)}</div>
        <div class="text-xs text-slate-400 mt-1">Resa oraria: <span class="text-slate-200 font-medium">${formatEUR(hourly)}/h</span></div>
      </div>
    `;
  }).join('');
}

function renderCharts(earningsList, expensesList, monthlyInps, targetYm) {
  const ivaStart = state.settings.ivaStartDate || '2026-11-21';
  const startYm = ivaStart.slice(0, 7);
  const now = new Date();
  const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const endYm = targetYm > currentYm ? targetYm : currentYm;

  const ymSet = new Set();
  let [cursorY, cursorM] = startYm.split('-').map(Number);
  const [endY, endM] = endYm.split('-').map(Number);

  while (cursorY < endY || (cursorY === endY && cursorM <= endM)) {
    ymSet.add(`${cursorY}-${String(cursorM).padStart(2, '0')}`);
    cursorM += 1;
    if (cursorM > 12) {
      cursorM = 1;
      cursorY += 1;
    }
  }

  const sortedYms = Array.from(ymSet).sort();
  const grossByYm = {};
  const expByYm = {};

  earningsList.forEach(e => {
    if (!e.date || e.date < ivaStart) return;
    const ym = e.date.slice(0, 7);
    grossByYm[ym] = (grossByYm[ym] || 0) + Number(e.amount || 0) + Number(e.tips || 0);
  });

  expensesList.forEach(e => {
    if (!e.date || e.date < ivaStart) return;
    const ym = e.date.slice(0, 7);
    expByYm[ym] = (expByYm[ym] || 0) + Number(e.amount || 0);
  });

  const coeff = Number(state.settings.coeff || 67) / 100;
  const taxRate = Number(state.settings.taxRate || 5) / 100;

  const labels = sortedYms.map(formatYearMonthLabel);
  const grossSeries = sortedYms.map(ym => +(grossByYm[ym] || 0).toFixed(2));
  const netSeries = sortedYms.map(ym => {
    const g = grossByYm[ym] || 0;
    const exp = expByYm[ym] || 0;
    if (g === 0 && exp === 0) return 0;
    const taxMonth = (g * coeff) * taxRate;
    return +(g - taxMonth - monthlyInps - exp).toFixed(2);
  });

  const ctx1 = document.getElementById('monthlyChart').getContext('2d');
  if (monthlyChartInstance) monthlyChartInstance.destroy();
  monthlyChartInstance = new Chart(ctx1, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'Lordo (€)', data: grossSeries, backgroundColor: 'rgba(59, 130, 246, 0.7)', borderRadius: 6 },
        { label: 'Netto Reale (€)', data: netSeries, backgroundColor: 'rgba(16, 185, 129, 0.85)', borderRadius: 6 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#94a3b8', font: { size: 11 } } } },
      scales: {
        x: { ticks: { color: '#64748b' }, grid: { display: false } },
        y: { ticks: { color: '#64748b' }, grid: { color: 'rgba(51, 65, 85, 0.3)' } }
      }
    }
  });

  const orderedLabels = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
  const dowTotals = Array(7).fill(0);
  const dowCounts = Array(7).fill(0);
  earningsList.forEach(e => {
    const [y, m, d] = e.date.split('-').map(Number);
    let dow = new Date(y, m - 1, d).getDay();
    dow = dow === 0 ? 6 : dow - 1;
    dowTotals[dow] += (Number(e.amount || 0) + Number(e.tips || 0));
    dowCounts[dow] += 1;
  });
  const dowAverages = dowTotals.map((t, i) => dowCounts[i] > 0 ? +(t / dowCounts[i]).toFixed(2) : 0);

  const ctx2 = document.getElementById('weekdayChart').getContext('2d');
  if (weekdayChartInstance) weekdayChartInstance.destroy();
  weekdayChartInstance = new Chart(ctx2, {
    type: 'line',
    data: {
      labels: orderedLabels,
      datasets: [{
        label: 'Media €/Turno',
        data: dowAverages,
        borderColor: '#a855f7',
        backgroundColor: 'rgba(168, 85, 247, 0.15)',
        fill: true,
        tension: 0.35,
        pointBackgroundColor: '#a855f7'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: '#64748b' }, grid: { display: false } },
        y: { ticks: { color: '#64748b' }, grid: { color: 'rgba(51, 65, 85, 0.3)' } }
      }
    }
  });
}

// ==========================================
// 7. GESTIONE TABELLE & CRUD FIRESTORE
// ==========================================
function renderEarningsTable(baseEarnings = state.earnings) {
  const period = document.getElementById('filter-earn-period').value;
  const slot = document.getElementById('filter-earn-slot').value;
  const platform = document.getElementById('filter-earn-platform').value;

  let list = filterByPeriod(baseEarnings, period);
  if (slot !== 'all') list = list.filter(e => e.slot === slot);
  if (platform !== 'all') list = list.filter(e => e.platform === platform);
  list.sort((a, b) => b.date.localeCompare(a.date));

  const tbody = document.getElementById('earnings-table-body');
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-slate-500 text-xs">Nessun turno trovato. Inserisci il primo turno a sinistra!</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(e => {
    const tot = Number(e.amount || 0) + Number(e.tips || 0);
    const hourly = e.hours > 0 ? tot / e.hours : 0;
    const badgeColor = e.platform === 'Glovo' ? 'bg-amber-500/15 text-amber-300 border-amber-500/30' : 'bg-teal-500/15 text-teal-300 border-teal-500/30';
    return `
      <tr class="hover:bg-slate-800/30 transition">
        <td class="py-3 px-2 text-slate-300 font-medium">${escapeHTML(e.date.split('-').reverse().join('/'))}</td>
        <td class="py-3 px-2"><span class="px-2 py-0.5 rounded-md text-xs font-semibold border ${badgeColor}">${escapeHTML(e.platform)}</span></td>
        <td class="py-3 px-2 text-slate-300 text-xs">${e.slot === 'Pranzo' ? '☀️ Pranzo' : '🌙 Cena'}</td>
        <td class="py-3 px-2 text-right font-bold text-white">${formatEUR(tot)} ${e.tips > 0 ? `<span class="text-[10px] text-emerald-400 block">+${formatEUR(e.tips)} mance</span>` : ''}</td>
        <td class="py-3 px-2 text-right text-xs text-slate-400">${formatEUR(hourly)}/h<span class="block text-[10px]">${Number(e.km || 0)} km</span></td>
        <td class="py-3 px-2 text-center">
          <button onclick="deleteEarning('${escapeHTML(e.id)}')" class="text-slate-500 hover:text-rose-400 transition p-1"><i class="fa-solid fa-trash-can"></i></button>
        </td>
      </tr>
    `;
  }).join('');
}

document.getElementById('earning-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const btn = document.getElementById('btn-save-earning');
  btn.disabled = true;

  try {
    const platform = document.querySelector('input[name="earn-platform"]:checked').value;
    await db.collection('users').doc(currentUser.uid).collection('earnings').add({
      date: document.getElementById('earn-date').value,
      slot: document.getElementById('earn-slot').value,
      platform,
      amount: parseFloat(document.getElementById('earn-amount').value),
      tips: parseFloat(document.getElementById('earn-tips').value) || 0,
      hours: parseFloat(document.getElementById('earn-hours').value) || 1,
      km: parseFloat(document.getElementById('earn-km').value) || 0,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    document.getElementById('earn-amount').value = '';
    document.getElementById('earn-tips').value = '0';
  } finally {
    btn.disabled = false;
  }
});

window.deleteEarning = async (id) => {
  if (!currentUser || !confirm('Eliminare questo turno?')) return;
  await db.collection('users').doc(currentUser.uid).collection('earnings').doc(id).delete();
};

function renderExpensesTable(baseExpenses = state.expenses) {
  const typeFilter = document.getElementById('filter-exp-type').value;
  let list = [...baseExpenses];
  if (typeFilter !== 'all') list = list.filter(e => e.type === typeFilter);
  list.sort((a, b) => b.date.localeCompare(a.date));

  const catTotals = {};
  baseExpenses.forEach(e => { catTotals[e.category] = (catTotals[e.category] || 0) + Number(e.amount || 0); });
  document.getElementById('expense-category-summary').innerHTML = Object.entries(catTotals).map(([cat, tot]) => `
    <div class="bg-dark-900/80 border border-slate-800 p-3 rounded-xl">
      <p class="text-[11px] text-slate-400">${escapeHTML(cat)}</p>
      <p class="text-sm font-bold text-rose-400 mt-0.5">${formatEUR(tot)}</p>
    </div>
  `).join('');

  const tbody = document.getElementById('expenses-table-body');
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-slate-500 text-xs">Nessuna spesa registrata.</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(e => `
    <tr class="hover:bg-slate-800/30 transition">
      <td class="py-3 px-2 text-slate-300 text-xs">${escapeHTML(e.date.split('-').reverse().join('/'))}</td>
      <td class="py-3 px-2 font-medium text-slate-200 text-xs">${escapeHTML(e.category)}</td>
      <td class="py-3 px-2 text-slate-400 text-xs">${escapeHTML(e.desc)}</td>
      <td class="py-3 px-2"><span class="px-2 py-0.5 rounded text-[10px] font-semibold ${e.type === 'Fissa' ? 'bg-purple-500/15 text-purple-300' : 'bg-slate-800 text-slate-300'}">${escapeHTML(e.type)}</span></td>
      <td class="py-3 px-2 text-right font-bold text-rose-400">${formatEUR(e.amount)}</td>
      <td class="py-3 px-2 text-center">
        <button onclick="deleteExpense('${escapeHTML(e.id)}')" class="text-slate-500 hover:text-rose-400 transition p-1"><i class="fa-solid fa-trash-can"></i></button>
      </td>
    </tr>
  `).join('');
}

document.getElementById('expense-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const btn = document.getElementById('btn-save-expense');
  btn.disabled = true;

  try {
    await db.collection('users').doc(currentUser.uid).collection('expenses').add({
      date: document.getElementById('exp-date').value,
      type: document.getElementById('exp-type').value,
      category: document.getElementById('exp-category').value,
      desc: document.getElementById('exp-desc').value,
      amount: parseFloat(document.getElementById('exp-amount').value),
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    document.getElementById('exp-desc').value = '';
    document.getElementById('exp-amount').value = '';
  } finally {
    btn.disabled = false;
  }
});

window.deleteExpense = async (id) => {
  if (!currentUser || !confirm('Eliminare questa spesa?')) return;
  await db.collection('users').doc(currentUser.uid).collection('expenses').doc(id).delete();
};

// ==========================================
// 8. SEZIONE TASSE & RETTIFICA F24
// ==========================================
function renderTaxesSection(fiscal) {
  document.getElementById('tax-fatturato').textContent = formatEUR(fiscal.totalGross);
  document.getElementById('tax-imponibile').textContent = formatEUR(fiscal.imponibile);
  document.getElementById('tax-inps-total').textContent = formatEUR(fiscal.estimatedInpsTotal);
  document.getElementById('tax-inps-monthly').textContent = formatEUR(fiscal.inpsMonthlyBase);
  document.getElementById('tax-imposta').textContent = formatEUR(fiscal.estimatedImposta);
  document.getElementById('tax-grand-total').textContent = formatEUR(fiscal.totalEffectiveTaxes);
  document.getElementById('tax-remaining').textContent = formatEUR(fiscal.remainingToPay);

  const todayStr = getTodayDateString();
  const now = new Date();
  const daysInMonth = getDaysInMonth(now.getFullYear(), now.getMonth());

  const grid = document.getElementById('tax-deadlines-grid');
  grid.innerHTML = fiscal.deadlinesWithEst.map(d => {
    const isModified = d.actual !== null && d.actual !== undefined;
    const isPast = d.date < todayStr;
    const daysLeft = getDaysBetweenDates(todayStr, d.date);
    const dailyQuota = Number(d.effective || 0) / daysLeft;
    const monthQuota = dailyQuota * daysInMonth;

    const statusBadge = d.paid
      ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300"><i class="fa-solid fa-check mr-1"></i>Pagato</span>`
      : isPast
        ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-300">Scaduta</span>`
        : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300">Da Pagare</span>`;

    return `
      <div class="bg-dark-900/90 border ${d.paid ? 'border-emerald-500/30' : 'border-slate-800'} p-4 rounded-2xl flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between gap-2 mb-2">
            <span class="text-xs font-semibold text-slate-400"><i class="fa-regular fa-calendar mr-1"></i> ${d.date.split('-').reverse().join('/')}</span>
            ${statusBadge}
          </div>
          <h4 class="font-bold text-sm text-white">${escapeHTML(d.title)}</h4>
          <div class="mt-3">
            <span class="text-xl font-extrabold ${d.paid ? 'text-emerald-400' : 'text-white'}">${formatEUR(d.effective)}</span>
            ${(!d.paid && !isPast) ? `<span class="block text-[11px] text-amber-300 mt-0.5">${formatEUR(dailyQuota)}/giorno su <strong>${daysLeft} gg</strong> • ~<strong>${formatEUR(monthQuota)}</strong>/mese (${daysInMonth} gg)</span>` : ''}
            ${isModified ? `<span class="block text-[10px] text-cyan-400 mt-0.5">Importo F24 rettificato (Stima: ${formatEUR(d.estimated)})</span>` : `<span class="block text-[10px] text-slate-500 mt-0.5">Importo stimato dal software</span>`}
          </div>
        </div>
        <button onclick="openTaxModal('${escapeHTML(d.id)}', ${Number(d.estimated || 0)})" class="mt-4 w-full py-2 rounded-xl text-xs font-semibold bg-dark-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition">
          <i class="fa-solid fa-pen-to-square mr-1"></i> Modifica / Segna Pagato
        </button>
      </div>
    `;
  }).join('');
}

window.openTaxModal = (id, estimated) => {
  const item = state.taxDeadlines.find(d => d.id === id) || buildRollingDeadlines().find(d => d.id === id);
  if (!item) return;
  document.getElementById('modal-tax-id').value = id;
  document.getElementById('modal-tax-title').textContent = item.title;
  document.getElementById('modal-tax-est').value = formatEUR(estimated);
  document.getElementById('modal-tax-actual').value = (item.actual !== null && item.actual !== undefined) ? item.actual : Number(estimated).toFixed(2);
  document.getElementById('modal-tax-paid').checked = Boolean(item.paid);
  document.getElementById('tax-modal').classList.remove('hidden');
};

window.closeTaxModal = () => document.getElementById('tax-modal').classList.add('hidden');

document.getElementById('tax-edit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const id = document.getElementById('modal-tax-id').value;
  await db.collection('users').doc(currentUser.uid).collection('deadlines').doc(id).set({
    actual: parseFloat(document.getElementById('modal-tax-actual').value),
    paid: document.getElementById('modal-tax-paid').checked
  }, { merge: true });
  closeTaxModal();
});

window.resetTaxActual = async () => {
  if (!currentUser) return;
  const id = document.getElementById('modal-tax-id').value;
  await db.collection('users').doc(currentUser.uid).collection('deadlines').doc(id).set({
    actual: null,
    paid: false
  }, { merge: true });
  closeTaxModal();
};

// ==========================================
// 9. IMPOSTAZIONI, NAVIGAZIONE & EXPORT CSV
// ==========================================
window.openSettingsModal = () => {
  document.getElementById('set-iva-start').value = state.settings.ivaStartDate || '2026-11-21';
  document.getElementById('set-coeff').value = state.settings.coeff;
  document.getElementById('set-tax-rate').value = state.settings.taxRate;
  document.getElementById('set-inps-fixed').value = state.settings.inpsFixedAnnual;
  document.getElementById('set-inps-threshold').value = state.settings.inpsThreshold;
  document.getElementById('settings-modal').classList.remove('hidden');
};
window.closeSettingsModal = () => document.getElementById('settings-modal').classList.add('hidden');

document.getElementById('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  state.settings.ivaStartDate = document.getElementById('set-iva-start').value || '2026-11-21';
  state.settings.coeff = parseFloat(document.getElementById('set-coeff').value);
  state.settings.taxRate = parseFloat(document.getElementById('set-tax-rate').value);
  state.settings.inpsFixedAnnual = parseFloat(document.getElementById('set-inps-fixed').value);
  state.settings.inpsThreshold = parseFloat(document.getElementById('set-inps-threshold').value);

  await db.collection('users').doc(currentUser.uid).set({ settings: state.settings }, { merge: true });
  closeSettingsModal();
  renderAll();
});

window.switchTab = (tabName) => {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
  document.getElementById(`tab-${tabName}`).classList.remove('hidden');

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.remove('active', 'text-emerald-400');
    btn.classList.add('text-slate-400');
  });
  const activeDesk = document.getElementById(`nav-${tabName}`);
  if (activeDesk) {
    activeDesk.classList.add('active');
    activeDesk.classList.remove('text-slate-400');
  }

  document.querySelectorAll('.mob-btn').forEach(btn => {
    btn.classList.remove('active', 'text-emerald-400');
    btn.classList.add('text-slate-400');
  });
  const activeMob = document.getElementById(`mob-${tabName}`);
  if (activeMob) {
    activeMob.classList.add('active', 'text-emerald-400');
    activeMob.classList.remove('text-slate-400');
  }
};

window.exportCSV = () => {
  let csv = 'Tipo;Data;Piattaforma/Categoria;Fascia/Descrizione;Importo;Mance;Ore;KM\n';
  state.earnings.forEach(e => {
    csv += `Guadagno;${e.date};${e.platform};${e.slot};${e.amount};${e.tips || 0};${e.hours || 0};${e.km || 0}\n`;
  });
  state.expenses.forEach(e => {
    csv += `Spesa (${e.type});${e.date};${e.category};${e.desc};-${e.amount};0;0;0\n`;
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `RiderFlow_PIVA_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
};
