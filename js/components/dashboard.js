/**
 * BillDesk Dashboard Component
 * Displays actionable KPI cards, pending tasks, overdue alerts, and financial overview.
 */

const DashboardComponent = (function () {
  let cachedData = null;
  let viewMode = "card";
  try {
    viewMode = localStorage.getItem("billdesk_dashboard_view") || "card";
  } catch (e) {}
  let pageSize = 15;
  let currentPage = 1;
  let searchQuery = "";
  let filterStatus = "";

  const FIELD_ALIASES = {
    amount: "amount", amt: "amount", net: "amount", expected: "amount", actual: "amount",
    company: "company", comp: "company", entity: "company",
    vendor: "vendor", payee: "vendor",
    period: "period", month: "period",
    status: "status", state: "status",
    due: "due", duedate: "due",
    bill: "bill", name: "bill"
  };

  function getCycleTheme(c) {
    let s = (c.Status || "").toLowerCase();
    if (s === "paid") return { icon: "✅", accent: "#10b981", accent2: "#34d399", glow: "rgba(16,185,129,0.3)", bgSoft: "rgba(16,185,129,0.14)", border: "rgba(16,185,129,0.42)" };
    if (s === "approved" || s === "partiallypaid") return { icon: "💳", accent: "#06b6d4", accent2: "#38bdf8", glow: "rgba(6,182,212,0.3)", bgSoft: "rgba(6,182,212,0.14)", border: "rgba(6,182,212,0.42)" };
    if (s === "pendingapproval" || s === "paymentinprogress") return { icon: "⏳", accent: "#8b5cf6", accent2: "#a78bfa", glow: "rgba(139,92,246,0.3)", bgSoft: "rgba(139,92,246,0.14)", border: "rgba(139,92,246,0.42)" };
    if (s === "returned" || s === "rejected") return { icon: "🚨", accent: "#f43f5e", accent2: "#fb7185", glow: "rgba(244,63,94,0.3)", bgSoft: "rgba(244,63,94,0.14)", border: "rgba(244,63,94,0.42)" };
    return { icon: "⚡", accent: "#f59e0b", accent2: "#fbbf24", glow: "rgba(245,158,11,0.3)", bgSoft: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.42)" };
  }

  async function render(container) {
    cachedData = (typeof BillDeskDataStore !== "undefined" && BillDeskDataStore.isLoaded) ? BillDeskDataStore.getData() : await BillDeskAPI.getInitialData();
    let data = cachedData;
    let cycles = data.billCycles || [];
    let user = BillDeskAuth.getCurrentUser();

    // Compute Metrics
    let myTasksCount = cycles.filter(c => c.Status === "Incomplete" || c.Status === "ReadyForSubmission" || c.Status === "Returned").length;
    let pendingApprovalCount = cycles.filter(c => c.Status === "PendingApproval").length;
    let approvedPaymentCount = cycles.filter(c => c.Status === "Approved" || c.Status === "PartiallyPaid").length;
    let paidCount = cycles.filter(c => c.Status === "Paid").length;

    let todayStr = new Date().toISOString().slice(0, 10);
    let overdueCount = cycles.filter(c => c.DueDate && c.DueDate < todayStr && c.Status !== "Paid" && c.Status !== "Rejected").length;

    let totalApprovedOutstanding = cycles
      .filter(c => c.Status === "Approved" || c.Status === "PartiallyPaid")
      .reduce((sum, c) => sum + (parseFloat(c.NetPayable) || 0), 0);

    let totalBankUsable = (data.bankAccounts || [])
      .filter(b => b.IsActive)
      .reduce((sum, b) => sum + (parseFloat(b.UsableBalance) || 0), 0);

    let shortfall = Math.max(0, totalApprovedOutstanding - totalBankUsable);

    let totalCount = Math.max(cycles.length, 1);
    let pctIncomplete = Math.round((myTasksCount / totalCount) * 100);
    let pctApproval = Math.round((pendingApprovalCount / totalCount) * 100);
    let pctApproved = Math.round((approvedPaymentCount / totalCount) * 100);
    let pctPaid = Math.max(0, 100 - pctIncomplete - pctApproval - pctApproved);

    container.innerHTML = `
      <div class="view-header rec-hero-header">
        <div class="view-title-group">
          <div style="display:flex; align-items:center; gap:0.6rem; flex-wrap:wrap; margin-bottom:0.4rem;">
            <div class="rec-title-badge" style="margin-bottom:0;">🚀 COMMAND COCKPIT</div>
            <div class="dashboard-sync-pill" style="margin-bottom:0;" onclick="BillDeskDataStore.forceSync()" title="Auto-syncs every 3 mins. Click to sync now.">
              <span class="sync-live-dot"></span>
              <span>Backend Sync in <strong class="sync-countdown-val">03:00</strong></span>
            </div>
            ${overdueCount > 0 ? `<span class="badge badge-rejected">🔥 ${overdueCount} Overdue</span>` : ""}
          </div>
          <h1>Welcome, ${escapeHtml(user ? (user.displayName || user.fullName || "User") : "User")}</h1>
          <p>Operational control center for recurring obligations, approvals, and live cash planning.</p>
        </div>
        <div class="view-actions">
          <button class="btn btn-secondary rec-btn-glass" onclick="App.refreshCurrentView()">
            🔄 Refresh
          </button>
          <button class="btn btn-secondary rec-btn-glass" onclick="App.navigateTo('era_ai')">
            ✨ Ask Era AI
          </button>
          ${BillDeskAuth.hasCapability("CanEnterBills") ? `
            <button class="btn btn-primary rec-btn-glow" onclick="App.navigateTo('recurring')">
              + Manage Recurring Schedules
            </button>
          ` : ""}
        </div>
      </div>

      <!-- Colorful 3D KPI Strip -->
      <div class="rec-kpi-strip">
        <div class="rec-kpi-card theme-blue" onclick="App.navigateTo('operator')" style="cursor:pointer;">
          <div class="rec-kpi-icon">📝</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Operator Incomplete</div>
            <div class="rec-kpi-value">${myTasksCount}</div>
            <div class="rec-kpi-sub">Awaiting amount / invoice upload</div>
          </div>
        </div>

        <div class="rec-kpi-card theme-purple" onclick="App.navigateTo('approval')" style="cursor:pointer;">
          <div class="rec-kpi-icon">⏳</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Pending Approvals</div>
            <div class="rec-kpi-value">${pendingApprovalCount}</div>
            <div class="rec-kpi-sub">Bills awaiting reviewer sign-off</div>
          </div>
        </div>

        <div class="rec-kpi-card theme-emerald" onclick="App.navigateTo('payment')" style="cursor:pointer;">
          <div class="rec-kpi-icon">💳</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Approved for Payment</div>
            <div class="rec-kpi-value">${approvedPaymentCount}</div>
            <div class="rec-kpi-sub">₹${totalApprovedOutstanding.toLocaleString("en-IN")} net payable</div>
          </div>
        </div>

        <div class="rec-kpi-card ${shortfall > 0 ? "theme-coral" : "theme-amber"}" onclick="App.navigateTo('fund_report')" style="cursor:pointer;">
          <div class="rec-kpi-icon">${shortfall > 0 ? "🚨" : "🏦"}</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">${shortfall > 0 ? "Cash Shortfall Alert" : "Funding Status"}</div>
            <div class="rec-kpi-value">₹${shortfall > 0 ? shortfall.toLocaleString("en-IN") : totalBankUsable.toLocaleString("en-IN")}</div>
            <div class="rec-kpi-sub">${shortfall > 0 ? "Bank usable funds below due" : "Usable bank funds available"}</div>
          </div>
        </div>
      </div>

      <!-- Interactive Pipeline Progress Bar -->
      <div class="dash-pipeline-card">
        <div class="dash-pipeline-head">
          <span class="dash-pipeline-title">⚡ Live Cycle Pipeline (${cycles.length} Total)</span>
          <div class="dash-pipeline-legend">
            <button type="button" class="dash-legend-pill ${filterStatus === "" ? "active" : ""}" onclick="DashboardComponent.quickStageFilter('')">All (${cycles.length})</button>
            <button type="button" class="dash-legend-pill is-amber ${filterStatus === "Incomplete" ? "active" : ""}" onclick="DashboardComponent.quickStageFilter('Incomplete')">Incomplete (${myTasksCount})</button>
            <button type="button" class="dash-legend-pill is-purple ${filterStatus === "PendingApproval" ? "active" : ""}" onclick="DashboardComponent.quickStageFilter('PendingApproval')">Approval (${pendingApprovalCount})</button>
            <button type="button" class="dash-legend-pill is-cyan ${filterStatus === "Approved" ? "active" : ""}" onclick="DashboardComponent.quickStageFilter('Approved')">Approved (${approvedPaymentCount})</button>
            <button type="button" class="dash-legend-pill is-emerald ${filterStatus === "Paid" ? "active" : ""}" onclick="DashboardComponent.quickStageFilter('Paid')">Paid (${paidCount})</button>
          </div>
        </div>
        <div class="dash-pipeline-track" aria-hidden="true">
          <div class="dash-seg seg-amber" style="width:${pctIncomplete}%"></div>
          <div class="dash-seg seg-purple" style="width:${pctApproval}%"></div>
          <div class="dash-seg seg-cyan" style="width:${pctApproved}%"></div>
          <div class="dash-seg seg-emerald" style="width:${pctPaid}%"></div>
        </div>
      </div>

      <!-- Actionable Work Queue -->
      <div class="table-card rec-main-shell">
        <div class="table-toolbar rec-toolbar">
          <div class="rec-search-cluster">
            <div class="search-box rec-search-box">
              <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" id="dash-search" class="search-input rec-smart-input" value="${escapeHtml(searchQuery)}" placeholder="Smart search: naman, >10000, <=50k, <>Paid, 10k..1.2L..." oninput="DashboardComponent.filterQueue(true)">
              <button type="button" id="dash-search-clear" class="rec-search-clear" style="${searchQuery ? "" : "display:none;"}" onclick="DashboardComponent.clearSearch()" title="Clear search">✕</button>
              <button type="button" class="rec-search-help-btn" onclick="DashboardComponent.toggleSearchHelp()" title="Smart Search Operators">?</button>
            </div>
            <div class="rec-quick-chips">
              <span class="rec-chips-label">⚡ Smart:</span>
              <button type="button" class="rec-chip-btn" onclick="DashboardComponent.applyQuickSearch('> 10000')">&gt; 10,000</button>
              <button type="button" class="rec-chip-btn" onclick="DashboardComponent.applyQuickSearch('< 50k')">&lt; 50k</button>
              <button type="button" class="rec-chip-btn" onclick="DashboardComponent.applyQuickSearch('10k..1.2L')">10k..1.2L</button>
              <button type="button" class="rec-chip-btn" onclick="DashboardComponent.applyQuickSearch('<> Paid')">&lt;&gt; Paid</button>
              <button type="button" class="rec-chip-btn" onclick="DashboardComponent.applyQuickSearch('status = Incomplete')">= Incomplete</button>
            </div>
            <div id="dash-search-help-pop" class="rec-search-help-pop" style="display:none;">
              <div class="rec-help-title">🧠 Intelligent Search Operators</div>
              <div class="rec-help-grid">
                <div><code>&gt; 10000</code> / <code>&lt; 50k</code></div><span>Bill Amount greater / less than</span>
                <div><code>10k..1.2L</code></div><span>Amount range (supports k, L, cr)</span>
                <div><code>= Incomplete</code> / <code>&lt;&gt; Paid</code></div><span>Exact match or exclude status/text</span>
                <div><code>company = gretex</code> / <code>period = oct</code></div><span>Filter by Company, Vendor, Period</span>
              </div>
            </div>
          </div>

          <div class="rec-toolbar-right">
            <select id="dash-filter-status" class="form-select rec-select" onchange="DashboardComponent.filterQueue(true)">
              <option value="" ${filterStatus === "" ? "selected" : ""}>All Status</option>
              <option value="Incomplete" ${filterStatus === "Incomplete" ? "selected" : ""}>Incomplete</option>
              <option value="ReadyForSubmission" ${filterStatus === "ReadyForSubmission" ? "selected" : ""}>Ready</option>
              <option value="PendingApproval" ${filterStatus === "PendingApproval" ? "selected" : ""}>Pending Approval</option>
              <option value="Returned" ${filterStatus === "Returned" ? "selected" : ""}>Returned</option>
              <option value="Approved" ${filterStatus === "Approved" ? "selected" : ""}>Approved</option>
              <option value="Paid" ${filterStatus === "Paid" ? "selected" : ""}>Paid</option>
            </select>

            <div class="rec-pagesize-wrap" title="Entries per page">
              <span class="rec-pagesize-label">Show</span>
              <select id="dash-page-size" class="form-select rec-select rec-select-compact" onchange="DashboardComponent.setPageSize(this.value)">
                <option value="15" ${pageSize === 15 ? "selected" : ""}>15</option>
                <option value="20" ${pageSize === 20 ? "selected" : ""}>20</option>
                <option value="50" ${pageSize === 50 ? "selected" : ""}>50</option>
                <option value="100" ${pageSize === 100 ? "selected" : ""}>100</option>
                <option value="200" ${pageSize === 200 ? "selected" : ""}>200</option>
                <option value="all" ${pageSize === "all" ? "selected" : ""}>All</option>
              </select>
            </div>

            <div class="rec-view-switcher" role="group" aria-label="View mode">
              <button type="button" id="dash-btn-card" class="rec-view-btn ${viewMode === "card" ? "active" : ""}" onclick="DashboardComponent.setViewMode('card')">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
                <span>Cards</span>
              </button>
              <button type="button" id="dash-btn-table" class="rec-view-btn ${viewMode === "table" ? "active" : ""}" onclick="DashboardComponent.setViewMode('table')">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                <span>Table</span>
              </button>
            </div>
          </div>
        </div>

        <div id="dash-results-meta" class="rec-results-meta"></div>
        <div id="dash-cards-container" class="rec-cards-grid" style="${viewMode === "card" ? "" : "display:none;"}"></div>
        <div id="dash-table-container" class="table-responsive" style="${viewMode === "table" ? "" : "display:none;"}">
          <table class="data-table rec-colorful-table">
            <thead>
              <tr>
                <th>Bill / Vendor</th>
                <th>Company</th>
                <th>Period</th>
                <th>Due Date</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody id="dash-table-body"></tbody>
          </table>
        </div>
        <div id="dash-pagination-bar" class="rec-pagination-bar"></div>
      </div>
    `;

    renderDashboardContent();
    BillDeskSmartUI.bindCardHover("dash-cards-container");
  }

  function getFilteredCycles() {
    let cycles = (cachedData && cachedData.billCycles) ? cachedData.billCycles : [];
    let parsed = BillDeskSmartUI.parseQuery(searchQuery, FIELD_ALIASES, "amount");
    return cycles.filter(c => {
      if (filterStatus && c.Status !== filterStatus) return false;
      if (parsed.conditions.length > 0 || parsed.textTokens.length > 0) {
        let amt = parseFloat(c.NetPayable) || parseFloat(c.ActualAmount) || parseFloat(c.ExpectedAmount) || 0;
        let period = formatPeriod(c.PeriodKey) || "";
        let due = formatDate(c.DueDate) || "";
        let numFields = { amount: amt };
        let textFields = { company: c.CompanyName, vendor: c.VendorName, period, status: c.Status, due, bill: c.BillName };
        let allText = [c.BillName, c.VendorName, c.CompanyName, period, due, c.Status].filter(Boolean).join(" ");
        if (!BillDeskSmartUI.matchesQuery(parsed, numFields, textFields, allText)) return false;
      }
      return true;
    });
  }

  function renderDashboardContent() {
    let filtered = getFilteredCycles();
    let total = filtered.length;
    let effectiveSize = pageSize === "all" ? Math.max(total, 1) : (parseInt(pageSize, 10) || 15);
    let totalPages = pageSize === "all" ? 1 : Math.max(1, Math.ceil(total / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    let startIdx = pageSize === "all" ? 0 : (currentPage - 1) * effectiveSize;
    let endIdx = pageSize === "all" ? total : Math.min(startIdx + effectiveSize, total);
    let pageItems = filtered.slice(startIdx, endIdx);

    let parsed = BillDeskSmartUI.parseQuery(searchQuery, FIELD_ALIASES, "amount");
    BillDeskSmartUI.renderMetaPills("dash-results-meta", total, startIdx, endIdx, viewMode, parsed, "records");

    let cardsEl = document.getElementById("dash-cards-container");
    let tbodyEl = document.getElementById("dash-table-body");
    let tableWrapEl = document.getElementById("dash-table-container");
    if (cardsEl) cardsEl.style.display = viewMode === "card" ? "" : "none";
    if (tableWrapEl) tableWrapEl.style.display = viewMode === "table" ? "" : "none";

    if (viewMode === "card" && cardsEl) {
      if (pageItems.length === 0) {
        cardsEl.innerHTML = `<div class="rec-empty-state"><div class="rec-empty-icon">📊</div><h3>No active bill cycles matched</h3><p>Click "Manage Recurring Schedules" to generate cycles, or adjust your filters.</p></div>`;
      } else {
        cardsEl.innerHTML = pageItems.map((c, idx) => {
          let theme = getCycleTheme(c);
          let amt = (parseFloat(c.NetPayable) || parseFloat(c.ActualAmount) || parseFloat(c.ExpectedAmount) || 0).toLocaleString("en-IN");
          let period = formatPeriod(c.PeriodKey) || "-";
          let due = formatDate(c.DueDate);

          return `
            <article class="rec-3d-card" style="--rec-accent:${theme.accent}; --rec-accent2:${theme.accent2}; --rec-glow:${theme.glow}; --rec-soft:${theme.bgSoft}; --rec-border:${theme.border}; animation-delay:${Math.min(idx, 12) * 26}ms;">
              <div class="rec-card-topbar"></div>
              <div class="rec-card-ambient"></div>

              <div class="rec-card-head">
                <div class="rec-card-cat-wrap">
                  <span class="rec-card-icon-orb">${theme.icon}</span>
                  <span class="rec-card-cat-pill">${escapeHtml(period)}</span>
                </div>
                <div class="rec-card-badges">${renderStatusBadge(c.Status)}</div>
              </div>

              <div class="rec-card-title-block">
                <h3 class="rec-card-title">${escapeHtml(c.BillName || "Unnamed")}</h3>
                <div class="rec-card-sub-tags">
                  <span class="rec-loc-chip">🏷️ ${escapeHtml(c.VendorName || "-")}</span>
                </div>
              </div>

              <div class="rec-card-amount-box">
                <div>
                  <div class="rec-amount-label">Cycle Amount</div>
                  <div class="rec-amount-val">₹${amt}</div>
                </div>
                <div class="rec-period-chip">
                  <span>Due Date</span>
                  <strong style="color:${theme.accent2};">${escapeHtml(due)}</strong>
                </div>
              </div>

              <div class="rec-card-details">
                <div class="rec-detail-row">
                  <span class="rec-detail-k">🏢 Company</span>
                  <span class="rec-detail-v">${escapeHtml(c.CompanyName || "-")}</span>
                </div>
              </div>

              <div class="rec-card-actions">
                ${getActionBtnForStatus(c, true)}
              </div>
            </article>
          `;
        }).join("");
      }
    }

    if (viewMode === "table" && tbodyEl) {
      if (pageItems.length === 0) {
        tbodyEl.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 2.5rem; color: var(--slate-400);">No active bill cycles found.</td></tr>`;
      } else {
        tbodyEl.innerHTML = pageItems.map(c => {
          let theme = getCycleTheme(c);
          let amt = (parseFloat(c.NetPayable) || parseFloat(c.ActualAmount) || parseFloat(c.ExpectedAmount) || 0).toLocaleString("en-IN");
          return `
            <tr style="--row-accent:${theme.accent};">
              <td class="rec-table-accent-cell">
                <div style="display:flex; align-items:flex-start; gap:0.65rem;">
                  <span class="rec-table-icon" style="background:${theme.bgSoft}; border-color:${theme.border};">${theme.icon}</span>
                  <div>
                    <strong style="color:#f8fafc;">${escapeHtml(c.BillName || "Unnamed")}</strong>
                    <div style="font-size:0.75rem; color:var(--slate-400);">${escapeHtml(c.VendorName || "")}</div>
                  </div>
                </div>
              </td>
              <td>${escapeHtml(c.CompanyName || "-")}</td>
              <td><span class="badge badge-draft">${escapeHtml(formatPeriod(c.PeriodKey) || "")}</span></td>
              <td style="color:${theme.accent2}; font-weight:600;">${formatDate(c.DueDate)}</td>
              <td><strong style="color:#34d399;">₹${amt}</strong></td>
              <td>${renderStatusBadge(c.Status)}</td>
              <td>${getActionBtnForStatus(c, false)}</td>
            </tr>
          `;
        }).join("");
      }
    }

    BillDeskSmartUI.renderPagination("dash-pagination-bar", total, currentPage, totalPages, pageSize, "DashboardComponent.goToPage");
  }

  function quickStageFilter(status) {
    filterStatus = status;
    let sel = document.getElementById("dash-filter-status");
    if (sel) sel.value = status;
    currentPage = 1;
    document.querySelectorAll(".dash-legend-pill").forEach(btn => {
      let matches = (status === "" && btn.textContent.startsWith("All")) || (status && btn.getAttribute("onclick")?.includes(`'${status}'`));
      btn.classList.toggle("active", Boolean(matches));
    });
    renderDashboardContent();
  }

  function filterQueue(resetPage = true) {
    searchQuery = document.getElementById("dash-search")?.value || "";
    filterStatus = document.getElementById("dash-filter-status")?.value || "";
    let clearBtn = document.getElementById("dash-search-clear");
    if (clearBtn) clearBtn.style.display = searchQuery ? "" : "none";
    if (resetPage) currentPage = 1;
    renderDashboardContent();
  }

  function clearSearch() {
    searchQuery = "";
    let input = document.getElementById("dash-search");
    if (input) { input.value = ""; input.focus(); }
    let clearBtn = document.getElementById("dash-search-clear");
    if (clearBtn) clearBtn.style.display = "none";
    currentPage = 1;
    renderDashboardContent();
  }

  function applyQuickSearch(expr) {
    let input = document.getElementById("dash-search");
    if (!input) return;
    let cur = input.value.trim();
    input.value = cur.includes(expr) ? cur.replace(expr, "").replace(/\s+/g, " ").trim() : (cur ? `${cur} ${expr}` : expr);
    filterQueue(true);
    input.focus();
  }

  function toggleSearchHelp() {
    let pop = document.getElementById("dash-search-help-pop");
    if (pop) pop.style.display = pop.style.display === "none" ? "block" : "none";
  }

  function setViewMode(mode) {
    if (mode !== "card" && mode !== "table") return;
    viewMode = mode;
    try { localStorage.setItem("billdesk_dashboard_view", mode); } catch (e) {}
    document.getElementById("dash-btn-card")?.classList.toggle("active", mode === "card");
    document.getElementById("dash-btn-table")?.classList.toggle("active", mode === "table");
    renderDashboardContent();
  }

  function setPageSize(val) {
    pageSize = val === "all" ? "all" : (parseInt(val, 10) || 15);
    currentPage = 1;
    renderDashboardContent();
  }

  function goToPage(page) {
    currentPage = page;
    renderDashboardContent();
    document.querySelector(".rec-main-shell")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function getActionBtnForStatus(cycle, isCard = false) {
    let cls = isCard ? "btn btn-sm rec-action-gen" : "btn btn-sm";
    if (cycle.Status === "Incomplete" || cycle.Status === "ReadyForSubmission" || cycle.Status === "Returned") {
      return `<button class="${cls} ${isCard ? "" : "btn-primary"}" onclick="OperatorComponent.openBillModal('${cycle.BillCycleID}')">⚡ Edit &amp; Upload</button>`;
    }
    if (cycle.Status === "PendingApproval") {
      return `<button class="${cls} ${isCard ? "" : "btn-warning"}" onclick="App.navigateTo('approval')">🛡️ Review</button>`;
    }
    if (cycle.Status === "Approved" || cycle.Status === "PartiallyPaid") {
      return `<button class="${cls} ${isCard ? "" : "btn-success"}" onclick="PaymentComponent.openPayModal('${cycle.BillCycleID}')">💳 Initiate Pay</button>`;
    }
    if (cycle.Status === "PaymentInProgress") {
      return `<button class="btn btn-sm btn-secondary" style="${isCard ? "width:100%;" : ""}" onclick="App.navigateTo('payment')">🔐 Awaiting Confirmation</button>`;
    }
    return `<span style="font-size:0.8rem; color:#34d399; font-weight:600;">✅ Completed</span>`;
  }

  function escapeHtml(str) {
    return String(str || "").replace(/[&<>"']/g, function (m) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m];
    });
  }

  function renderStatusBadge(status) {
    let s = (status || "Draft").toLowerCase();
    if (s === "incomplete") return `<span class="badge badge-incomplete">Incomplete</span>`;
    if (s === "readyforsubmission") return `<span class="badge badge-pending">Ready</span>`;
    if (s === "pendingapproval") return `<span class="badge badge-pending">Pending Approval</span>`;
    if (s === "returned") return `<span class="badge badge-returned">Returned</span>`;
    if (s === "approved") return `<span class="badge badge-approved">Approved</span>`;
    if (s === "paymentinprogress") return `<span class="badge badge-pending">Pay In-Progress</span>`;
    if (s === "partiallypaid") return `<span class="badge badge-partial">Partially Paid</span>`;
    if (s === "paid") return `<span class="badge badge-paid">Paid</span>`;
    if (s === "rejected") return `<span class="badge badge-rejected">Rejected</span>`;
    return `<span class="badge badge-draft">${escapeHtml(status)}</span>`;
  }

  function formatDate(val) {
    if (!val || val === "-" || val === "—") return "-";
    let s = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      let [y, m, d] = s.split("-");
      let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      return `${d.padStart(2, "0")} ${months[parseInt(m, 10) - 1]} ${y}`;
    }
    let d = new Date(s);
    if (!isNaN(d.getTime())) {
      let day = String(d.getDate()).padStart(2, "0");
      let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      let month = months[d.getMonth()];
      let year = d.getFullYear();
      return `${day} ${month} ${year}`;
    }
    return s;
  }

  function formatPeriod(val) {
    if (!val || val === "-" || val === "—") return "-";
    let s = String(val).trim();
    if (/^\d{4}-\d{2}$/.test(s)) {
      let [y, m] = s.split("-");
      let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      return `${months[parseInt(m, 10) - 1]} ${y}`;
    }
    let d = new Date(s);
    if (!isNaN(d.getTime()) && (s.includes("-") || s.includes("T"))) {
      let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      return `${months[d.getMonth()]} ${d.getFullYear()}`;
    }
    return s;
  }

  function formatDateTime(val) {
    if (!val || val === "-" || val === "—") return "-";
    let d = new Date(val);
    if (!isNaN(d.getTime())) {
      let day = String(d.getDate()).padStart(2, "0");
      let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      let month = months[d.getMonth()];
      let year = d.getFullYear();
      let hours = d.getHours();
      let minutes = String(d.getMinutes()).padStart(2, "0");
      let ampm = hours >= 12 ? "PM" : "AM";
      hours = hours % 12 || 12;
      return `${day} ${month} ${year}, ${hours}:${minutes} ${ampm}`;
    }
    return String(val);
  }

  function formatDateInput(val) {
    if (!val || val === "-" || val === "—") return "";
    let s = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    let d = new Date(s);
    if (isNaN(d.getTime())) return "";
    let year = d.getFullYear();
    let month = String(d.getMonth() + 1).padStart(2, "0");
    let day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  return {
    render: render,
    quickStageFilter: quickStageFilter,
    filterQueue: filterQueue,
    clearSearch: clearSearch,
    applyQuickSearch: applyQuickSearch,
    toggleSearchHelp: toggleSearchHelp,
    setViewMode: setViewMode,
    setPageSize: setPageSize,
    goToPage: goToPage,
    renderStatusBadge: renderStatusBadge,
    escapeHtml: escapeHtml,
    formatDate: formatDate,
    formatPeriod: formatPeriod,
    formatDateTime: formatDateTime,
    formatDateInput: formatDateInput
  };
})();
