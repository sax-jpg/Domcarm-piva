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

let currentUser = null;
let unsubEarnings = null;
let unsubExpenses = null;
let unsubDeadlines = null;

let state = {
  settings: {
    ivaStartDate: '2026-11-21',
    coeff: 67,
    taxRate: 5,
    inpsFixedAnnual: 2950
  },
  earnings: [],
  expenses: [],
  deadlines: []
};

let monthlyChart = null;
let weekdayChart = null;

const formatEUR = (n) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(n) || 0);
const monthsShort = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
const daysShort = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];

function escapeHTML(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hasValidDate(item) {
  return Boolean(item && typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(item.date));
}

function getTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getDaysInMonth(year, monthIndex0) {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

function getDaysRemaining(fromStr, toStr) {
  if (!fromStr || !toStr) return 1;
  const [fy, fm, fd] = fromStr.split('-').map(Number);
  const [ty, tm, td] = toStr.split('-').map(Number);
  const diff = Math.ceil((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
  return Math.max(1, diff);
}

function getDefaultDeadlines(inpsFixedAnnual) {
  const q = Number(inpsFixedAnnual || 2950) / 4;
  return [
    { id: 'inps_feb_2027', title: 'Rata INPS (Feb 2027)', date: '2027-02-16', amount: q, paid: false },
    { id: 'inps_may_2027', title: 'Rata INPS (Mag 2027)', date: '2027-05-16', amount: q, paid: false },
    { id: 'inps_aug_2027', title: 'Rata INPS (Ago 2027)', date: '2027-08-20', amount: q, paid: false },
    { id: 'inps_nov_2027', title: 'Rata INPS (Nov 2027)', date: '2027-11-16', amount: q, paid: false }
  ];
}

// LOGIN & AUTH
const loginForm = document.getElementById('login-form');
if (loginForm) {
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const pass = document.getElementById('login-password').value;
    const err = document.getElementById('login-error');
    const btn = document.getElementById('login-btn');

    err.classList.add('hidden');
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>Accesso...</span>';

    try {
      await auth.signInWithEmailAndPassword(email, pass);
    } catch (error) {
      console.error('Errore login:', error);
      err.textContent = 'Credenziali non valide o errore di connessione.';
      err.classList.remove('hidden');
      btn.disabled = false;
      btn.innerHTML = '<span>Accedi</span><i class="fa-solid fa-arrow-right"></i>';
    }
  });
}

window.logoutUser = () => {
  auth.signOut().catch((err) => console.error('Errore logout:', err));
};

function showAppShell() {
  const loginEl = document.getElementById('login-screen');
  const shellEl = document.getElementById('app-shell');
  if (loginEl) loginEl.classList.add('hidden');
  if (shellEl) {
    shellEl.classList.remove('hidden');
    shellEl.classList.add('flex');
  }
}

function showLoginScreen() {
  const loginEl = document.getElementById('login-screen');
  const shellEl = document.getElementById('app-shell');
  const btn = document.getElementById('login-btn');
  if (btn) {
    btn.disabled = false;
    btn.innerHTML = '<span>Accedi</span><i class="fa-solid fa-arrow-right"></i>';
  }
  if (shellEl) {
    shellEl.classList.add('hidden');
    shellEl.classList.remove('flex');
  }
  if (loginEl) loginEl.classList.remove('hidden');
}

auth.onAuthStateChanged(async (user) => {
  if (unsubEarnings) { unsubEarnings(); unsubEarnings = null; }
  if (unsubExpenses) { unsubExpenses(); unsubExpenses = null; }
  if (unsubDeadlines) { unsubDeadlines(); unsubDeadlines = null; }

  if (user) {
    currentUser = user;
    showAppShell();

    const today = getTodayStr();
    const earnDateEl = document.getElementById('earn-date');
    const expDateEl = document.getElementById('exp-date');
    if (earnDateEl && !earnDateEl.value) earnDateEl.value = today;
    if (expDateEl && !expDateEl.value) expDateEl.value = today;

    await loadUserData(user.uid);
    renderAll();
  } else {
    currentUser = null;
    state.earnings = [];
    state.expenses = [];
    state.deadlines = [];
    showLoginScreen();
  }
});

async function loadUserData(uid) {
  try {
    const userRef = db.collection('users').doc(uid);

    try {
      const snap = await userRef.get();
      if (snap.exists && snap.data() && snap.data().settings) {
        state.settings = { ...state.settings, ...snap.data().settings };
      }
    } catch (err) {
      console.error('Errore lettura settings:', err);
    }

    unsubEarnings = userRef.collection('earnings').onSnapshot(
      (s) => {
        state.earnings = s.docs.map(d => ({ id: d.id, ...d.data() }));
        renderAll();
      },
      (err) => console.error('Errore listener earnings:', err)
    );

    unsubExpenses = userRef.collection('expenses').onSnapshot(
      (s) => {
        state.expenses = s.docs.map(d => ({ id: d.id, ...d.data() }));
        renderAll();
      },
      (err) => console.error('Errore listener expenses:', err)
    );

    const deadRef = userRef.collection('deadlines');
    try {
      const deadSnap = await deadRef.get();
      const hasOldFormat = deadSnap.docs.some(d => d.data() && d.data().amount === undefined);
      if (deadSnap.empty || hasOldFormat) {
        const batch = db.batch();
        deadSnap.docs.forEach(doc => batch.delete(doc.ref));
        getDefaultDeadlines(state.settings.inpsFixedAnnual).forEach(item => {
          batch.set(deadRef.doc(item.id), item);
        });
        await batch.commit();
      }
    } catch (err) {
      console.error('Errore inizializzazione deadlines:', err);
    }

    unsubDeadlines = deadRef.onSnapshot(
      (s) => {
        state.deadlines = s.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(hasValidDate)
          .sort((a, b) => a.date.localeCompare(b.date));
        renderAll();
      },
      (err) => console.error('Errore listener deadlines:', err)
    );
  } catch (err) {
    console.error('Errore generale loadUserData:', err);
  }
}

// FILTRO ANNO + MESE + CHECKBOX TUTTO L'ANNO
window.toggleAllYearFilter = () => {
  const checked = Boolean(document.getElementById('filter-all-year')?.checked);
  const monthSelect = document.getElementById('filter-month');
  if (monthSelect) {
    monthSelect.disabled = checked;
    monthSelect.classList.toggle('opacity-40', checked);
  }
  renderAll();
};

function filterBySelectedPeriod(items) {
  const year = document.getElementById('filter-year')?.value || '2026';
  const month = document.getElementById('filter-month')?.value || '12';
  const allYear = Boolean(document.getElementById('filter-all-year')?.checked);
  const start = state.settings.ivaStartDate || '2026-11-21';

  return (items || []).filter(item => {
    if (!hasValidDate(item) || item.date < start) return false;
    return allYear ? item.date.startsWith(`${year}-`) : item.date.startsWith(`${year}-${month}`);
  });
}

// CALCOLO DILAZIONE GIORNALIERA + MESE CORRENTE
function getNextInstallmentPlan() {
  const today = getTodayStr();
  const now = new Date();
  const daysInCurrentMonth = getDaysInMonth(now.getFullYear(), now.getMonth());

  const upcoming = (state.deadlines || [])
    .filter(d => !d.paid && hasValidDate(d) && d.date >= today && Number(d.amount || 0) > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (upcoming.length === 0) {
    const fallbackMonth = Number(state.settings.inpsFixedAnnual || 2950) / 12;
    const daily = fallbackMonth / daysInCurrentMonth;
    return {
      title: 'Quota mensile base',
      amount: fallbackMonth,
      dateStr: '',
      daysLeft: daysInCurrentMonth,
      daily,
      daysInCurrentMonth,
      monthQuota: daily * daysInCurrentMonth
    };
  }

  const next = upcoming[0];
  const daysLeft = getDaysRemaining(today, next.date);
  const daily = Number(next.amount) / daysLeft;
  const monthQuota = daily * daysInCurrentMonth;

  return {
    title: next.title || 'Rata INPS',
    amount: Number(next.amount),
    dateStr: next.date.split('-').reverse().join('/'),
    daysLeft,
    daily,
    daysInCurrentMonth,
    monthQuota
  };
}

function renderAll() {
  if (!currentUser) return;

  const year = document.getElementById('filter-year')?.value || '2026';
  const month = document.getElementById('filter-month')?.value || '12';
  const allYear = Boolean(document.getElementById('filter-all-year')?.checked);
  const start = state.settings.ivaStartDate || '2026-11-21';

  const filterLabelEl = document.getElementById('dash-filter-label');
  if (filterLabelEl) {
    filterLabelEl.textContent = allYear
      ? `Anno ${year} (dal ${start.split('-').reverse().join('/')})`
      : `${monthsShort[Math.max(0, Math.min(11, parseInt(month, 10) - 1))]} ${year} (dal ${start.split('-').reverse().join('/')})`;
  }

  const coeff = Number(state.settings.coeff || 67) / 100;
  const taxRate = Number(state.settings.taxRate || 5) / 100;
  const plan = getNextInstallmentPlan();

  const validEarnings = (state.earnings || []).filter(e => hasValidDate(e) && e.date >= start);
  const validExpenses = (state.expenses || []).filter(e => hasValidDate(e) && e.date >= start);

  const filteredEarnings = filterBySelectedPeriod(validEarnings);
  const filteredExpenses = filterBySelectedPeriod(validExpenses);

  const gross = filteredEarnings.reduce((s, e) => s + Number(e.amount || 0) + Number(e.tips || 0), 0);
  const hours = filteredEarnings.reduce((s, e) => s + Number(e.hours || 0), 0);
  const km = filteredEarnings.reduce((s, e) => s + Number(e.km || 0), 0);
  const expensesTotal = filteredExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);

  const taxQuota = (gross * coeff) * taxRate;
  const inpsQuota = allYear ? plan.monthQuota * 12 : plan.monthQuota;
  const totalTaxesAndQuota = taxQuota + inpsQuota;
  const netReal = gross - totalTaxesAndQuota - expensesTotal;
  const margin = gross > 0 ? ((netReal / gross) * 100).toFixed(1) : '0.0';

  const now = new Date();
  const curYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const curMonthGross = validEarnings
    .filter(e => e.date.startsWith(curYm))
    .reduce((s, e) => s + Number(e.amount || 0) + Number(e.tips || 0), 0);
  const curMonthTax = (curMonthGross * coeff) * taxRate;
  const curMonthSaveTotal = curMonthTax + plan.monthQuota;

  document.getElementById('save-daily-badge').textContent = `${formatEUR(plan.daily)} / giorno`;
  document.getElementById('save-month-total').textContent = formatEUR(curMonthSaveTotal);
  document.getElementById('save-month-tax').textContent = formatEUR(curMonthTax);
  document.getElementById('save-month-inps').textContent = formatEUR(plan.monthQuota);

  const detailEl = document.getElementById('save-month-detail');
  if (detailEl) {
    if (plan.dateStr) {
      detailEl.innerHTML =
        `Prossima rata: <strong class="text-slate-200">${escapeHTML(plan.title)}</strong> (${formatEUR(plan.amount)} al ${plan.dateStr}) → mancano <strong class="text-amber-300">${plan.daysLeft} giorni</strong> (${formatEUR(plan.daily)}/gg). Mese attuale: <strong class="text-slate-200">${plan.daysInCurrentMonth} giorni</strong> → <strong class="text-amber-300">${formatEUR(plan.monthQuota)}</strong> per la rata.`;
    } else {
      detailEl.textContent =
        `Mese attuale di ${plan.daysInCurrentMonth} giorni (${formatEUR(plan.daily)}/giorno).`;
    }
  }

  document.getElementById('kpi-gross').textContent = formatEUR(gross);
  document.getElementById('kpi-shifts').textContent = `${filteredEarnings.length} turni`;
  document.getElementById('kpi-hourly').textContent = hours > 0 ? `${formatEUR(gross / hours)}/h` : '€ 0,00/h';

  document.getElementById('kpi-net').textContent = formatEUR(netReal);
  document.getElementById('kpi-margin').textContent = `${margin}%`;

  document.getElementById('kpi-taxes').textContent = formatEUR(totalTaxesAndQuota);
  document.getElementById('kpi-taxes-sub').textContent = `Tasse ${formatEUR(taxQuota)} + Quota ${formatEUR(inpsQuota)}`;

  document.getElementById('kpi-expenses').textContent = formatEUR(expensesTotal);
  const vehicleExp = filteredExpenses
    .filter(e => e.category === 'Benzina' || e.category === 'Manutenzione')
    .reduce((s, e) => s + Number(e.amount || 0), 0);
  document.getElementById('kpi-cost-km').textContent = km > 0 ? `${formatEUR(vehicleExp / km)}/km` : '€ 0,00/km';

  renderCharts(validEarnings, validExpenses, plan.monthQuota, year, month, allYear);
  renderEarningsTable(validEarnings);
  renderExpensesTable(validExpenses);
  renderDeadlines(plan.daysInCurrentMonth);
}

function renderCharts(earningsList, expensesList, monthInpsQuota, year, month, allYear) {
  const c1 = document.getElementById('monthlyChart');
  const c2 = document.getElementById('weekdayChart');
  if (!c1 || !c2 || typeof Chart === 'undefined') return;

  const yms = allYear
    ? Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
    : [`${year}-${month}`];

  const coeff = Number(state.settings.coeff || 67) / 100;
  const taxRate = Number(state.settings.taxRate || 5) / 100;

  const grossSeries = yms.map(ym =>
    earningsList.filter(e => e.date.startsWith(ym)).reduce((s, e) => s + Number(e.amount || 0) + Number(e.tips || 0), 0)
  );

  const netSeries = yms.map((ym, idx) => {
    const g = grossSeries[idx];
    const exp = expensesList.filter(e => e.date.startsWith(ym)).reduce((s, e) => s + Number(e.amount || 0), 0);
    if (g === 0 && exp === 0) return 0;
    return +(g - (g * coeff) * taxRate - monthInpsQuota - exp).toFixed(2);
  });

  if (monthlyChart) monthlyChart.destroy();
  monthlyChart = new Chart(c1.getContext('2d'), {
    type: 'bar',
    data: {
      labels: yms.map(ym => `${monthsShort[parseInt(ym.split('-')[1], 10) - 1]} ${ym.split('-')[0]}`),
      datasets: [
        { label: 'Lordo (€)', data: grossSeries, backgroundColor: 'rgba(59, 130, 246, 0.7)', borderRadius: 6 },
        { label: 'Netto (€)', data: netSeries, backgroundColor: 'rgba(16, 185, 129, 0.85)', borderRadius: 6 }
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

  const scoped = filterBySelectedPeriod(earningsList);
  const dowSum = Array(7).fill(0);
  const dowCnt = Array(7).fill(0);
  scoped.forEach(e => {
    const [y, m, d] = e.date.split('-').map(Number);
    let idx = new Date(y, m - 1, d).getDay();
    idx = idx === 0 ? 6 : idx - 1;
    dowSum[idx] += Number(e.amount || 0) + Number(e.tips || 0);
    dowCnt[idx] += 1;
  });

  if (weekdayChart) weekdayChart.destroy();
  weekdayChart = new Chart(c2.getContext('2d'), {
    type: 'line',
    data: {
      labels: daysShort,
      datasets: [{
        label: 'Media €/Turno',
        data: dowSum.map((t, i) => dowCnt[i] > 0 ? +(t / dowCnt[i]).toFixed(2) : 0),
        borderColor: '#a855f7',
        backgroundColor: 'rgba(168, 85, 247, 0.15)',
        fill: true,
        tension: 0.35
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

// CRUD TURNI
function renderEarningsTable(list) {
  const sorted = [...(list || [])].sort((a, b) => b.date.localeCompare(a.date));
  const tbody = document.getElementById('earnings-table-body');
  if (!tbody) return;
  if (sorted.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-slate-500 text-xs">Nessun turno registrato.</td></tr>`;
    return;
  }
  tbody.innerHTML = sorted.map(e => {
    const tot = Number(e.amount || 0) + Number(e.tips || 0);
    const hourly = e.hours > 0 ? tot / e.hours : 0;
    return `
      <tr>
        <td class="py-3 px-2 text-slate-300 text-xs">${escapeHTML(e.date.split('-').reverse().join('/'))}</td>
        <td class="py-3 px-2 text-xs font-semibold ${e.platform === 'Glovo' ? 'text-amber-300' : 'text-teal-300'}">${escapeHTML(e.platform)}</td>
        <td class="py-3 px-2 text-xs text-slate-300">${escapeHTML(e.slot)}</td>
        <td class="py-3 px-2 text-right font-bold text-white">${formatEUR(tot)}</td>
        <td class="py-3 px-2 text-right text-xs text-slate-400">${formatEUR(hourly)}/h</td>
        <td class="py-3 px-2 text-center">
          <button onclick="deleteEarning('${escapeHTML(e.id)}')" class="text-slate-500 hover:text-rose-400 p-1"><i class="fa-solid fa-trash-can"></i></button>
        </td>
      </tr>
    `;
  }).join('');
}

document.getElementById('earning-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const platform = document.querySelector('input[name="earn-platform"]:checked')?.value || 'Glovo';
  await db.collection('users').doc(currentUser.uid).collection('earnings').add({
    date: document.getElementById('earn-date').value,
    slot: document.getElementById('earn-slot').value,
    platform,
    amount: parseFloat(document.getElementById('earn-amount').value) || 0,
    tips: parseFloat(document.getElementById('earn-tips').value) || 0,
    hours: parseFloat(document.getElementById('earn-hours').value) || 1,
    km: parseFloat(document.getElementById('earn-km').value) || 0
  });
  document.getElementById('earn-amount').value = '';
  document.getElementById('earn-tips').value = '0';
});

window.deleteEarning = async (id) => {
  if (!currentUser || !confirm('Eliminare questo turno?')) return;
  await db.collection('users').doc(currentUser.uid).collection('earnings').doc(id).delete();
};

// CRUD SPESE
function renderExpensesTable(list) {
  const sorted = [...(list || [])].sort((a, b) => b.date.localeCompare(a.date));
  const tbody = document.getElementById('expenses-table-body');
  if (!tbody) return;
  if (sorted.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-slate-500 text-xs">Nessuna spesa registrata.</td></tr>`;
    return;
  }
  tbody.innerHTML = sorted.map(e => `
    <tr>
      <td class="py-3 px-2 text-slate-300 text-xs">${escapeHTML(e.date.split('-').reverse().join('/'))}</td>
      <td class="py-3 px-2 text-xs text-slate-200">${escapeHTML(e.category)}</td>
      <td class="py-3 px-2 text-xs text-slate-400">${escapeHTML(e.desc)}</td>
      <td class="py-3 px-2 text-xs text-slate-300">${escapeHTML(e.type)}</td>
      <td class="py-3 px-2 text-right font-bold text-rose-400">${formatEUR(e.amount)}</td>
      <td class="py-3 px-2 text-center">
        <button onclick="deleteExpense('${escapeHTML(e.id)}')" class="text-slate-500 hover:text-rose-400 p-1"><i class="fa-solid fa-trash-can"></i></button>
      </td>
    </tr>
  `).join('');
}

document.getElementById('expense-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  await db.collection('users').doc(currentUser.uid).collection('expenses').add({
    date: document.getElementById('exp-date').value,
    type: document.getElementById('exp-type').value,
    category: document.getElementById('exp-category').value,
    desc: document.getElementById('exp-desc').value,
    amount: parseFloat(document.getElementById('exp-amount').value) || 0
  });
  document.getElementById('exp-desc').value = '';
  document.getElementById('exp-amount').value = '';
});

window.deleteExpense = async (id) => {
  if (!currentUser || !confirm('Eliminare questa spesa?')) return;
  await db.collection('users').doc(currentUser.uid).collection('expenses').doc(id).delete();
};

// SCADENZE
function renderDeadlines(daysInCurrentMonth) {
  const today = getTodayStr();
  const grid = document.getElementById('tax-deadlines-grid');
  if (!grid) return;
  grid.innerHTML = (state.deadlines || []).map(d => {
    const isFuture = d.date >= today && !d.paid;
    const daysLeft = getDaysRemaining(today, d.date);
    const daily = Number(d.amount || 0) / daysLeft;
    const monthEstimate = daily * daysInCurrentMonth;

    return `
      <div class="bg-dark-900 border ${d.paid ? 'border-emerald-500/30' : 'border-slate-800'} p-4 rounded-2xl flex flex-col justify-between">
        <div>
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs text-slate-400">${escapeHTML(d.date.split('-').reverse().join('/'))}</span>
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${d.paid ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/15 text-amber-300'}">
              ${d.paid ? 'Pagata' : 'Da Pagare'}
            </span>
          </div>
          <h4 class="font-bold text-sm text-white">${escapeHTML(d.title)}</h4>
          <div class="text-xl font-extrabold text-white mt-2">${formatEUR(d.amount)}</div>
          ${isFuture ? `<p class="text-[11px] text-amber-300 mt-1">${formatEUR(daily)}/gg (${daysLeft} gg) • ${formatEUR(monthEstimate)}/mese (${daysInCurrentMonth} gg)</p>` : ''}
        </div>
        <button onclick="openTaxModal('${escapeHTML(d.id)}')" class="mt-4 w-full py-2 rounded-xl text-xs font-semibold bg-dark-800 hover:bg-slate-700 text-slate-200 border border-slate-700">
          Modifica / Segna Pagata
        </button>
      </div>
    `;
  }).join('');
}

window.openTaxModal = (id) => {
  const item = (state.deadlines || []).find(d => d.id === id);
  if (!item) return;
  document.getElementById('modal-tax-id').value = id;
  document.getElementById('modal-tax-title').textContent = item.title;
  document.getElementById('modal-tax-actual').value = Number(item.amount || 0).toFixed(2);
  document.getElementById('modal-tax-paid').checked = Boolean(item.paid);
  document.getElementById('tax-modal').classList.remove('hidden');
};

window.closeTaxModal = () => document.getElementById('tax-modal').classList.add('hidden');

document.getElementById('tax-edit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const id = document.getElementById('modal-tax-id').value;
  await db.collection('users').doc(currentUser.uid).collection('deadlines').doc(id).set({
    amount: parseFloat(document.getElementById('modal-tax-actual').value) || 0,
    paid: document.getElementById('modal-tax-paid').checked
  }, { merge: true });
  closeTaxModal();
});

// IMPOSTAZIONI, TAB & CSV
window.openSettingsModal = () => {
  document.getElementById('set-iva-start').value = state.settings.ivaStartDate || '2026-11-21';
  document.getElementById('set-coeff').value = state.settings.coeff;
  document.getElementById('set-tax-rate').value = state.settings.taxRate;
  document.getElementById('set-inps-fixed').value = state.settings.inpsFixedAnnual;
  document.getElementById('settings-modal').classList.remove('hidden');
};

window.closeSettingsModal = () => document.getElementById('settings-modal').classList.add('hidden');

document.getElementById('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  state.settings = {
    ivaStartDate: document.getElementById('set-iva-start').value || '2026-11-21',
    coeff: parseFloat(document.getElementById('set-coeff').value) || 67,
    taxRate: parseFloat(document.getElementById('set-tax-rate').value) || 5,
    inpsFixedAnnual: parseFloat(document.getElementById('set-inps-fixed').value) || 2950
  };
  await db.collection('users').doc(currentUser.uid).set({ settings: state.settings }, { merge: true });
  closeSettingsModal();
  renderAll();
});

window.switchTab = (tab) => {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
  const target = document.getElementById(`tab-${tab}`);
  if (target) target.classList.remove('hidden');

  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.remove('active');
    b.classList.add('text-slate-400');
  });
  const desk = document.getElementById(`nav-${tab}`);
  if (desk) { desk.classList.add('active'); desk.classList.remove('text-slate-400'); }

  document.querySelectorAll('.mob-btn').forEach(b => {
    b.classList.remove('active', 'text-emerald-400');
    b.classList.add('text-slate-400');
  });
  const mob = document.getElementById(`mob-${tab}`);
  if (mob) { mob.classList.add('active', 'text-emerald-400'); mob.classList.remove('text-slate-400'); }
};

window.exportCSV = () => {
  let csv = 'Tipo;Data;Categoria;Dettaglio;Importo\n';
  (state.earnings || []).forEach(e => {
    csv += `Guadagno;${e.date};${e.platform};${e.slot};${Number(e.amount || 0) + Number(e.tips || 0)}\n`;
  });
  (state.expenses || []).forEach(e => {
    csv += `Spesa;${e.date};${e.category};${e.desc};-${e.amount}\n`;
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `RiderFlow_${getTodayStr()}.csv`;
  a.click();
};
