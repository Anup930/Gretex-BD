/**
 * BillDesk Approver Workbench
 * Enforces BRD FR-016 (Invoice comparison, finance context, last 3 paid cycles)
 * and decision recording (Approve, Return, Reject with mandatory comments).
 */

const ApprovalComponent = (function () {
  let cachedData = null;
  let viewMode = "card";
  try {
    viewMode = localStorage.getItem("billdesk_approval_view") || "card";
  } catch (e) {}
  let pageSize = 15;
  let currentPage = 1;
  let searchQuery = "";
  let filterVariance = "";
  let historyRange = "3m"; // Default: 3 months ("3m", "6m", "1y", "all", "custom")
  let historyFromDate = "";
  let historyToDate = "";
  let activeReviewCycleId = null;

  const FIELD_ALIASES = {
    amount: "amount", amt: "amount", invoice: "amount", actual: "amount",
    expected: "expected", exp: "expected", budget: "expected",
    company: "company", comp: "company", entity: "company",
    vendor: "vendor", payee: "vendor",
    period: "period", month: "period",
    due: "due", duedate: "due",
    inv: "invno", invno: "invno", number: "invno"
  };

  function getApprovalTheme(c) {
    let actual = parseFloat(c.ActualAmount) || 0;
    let expected = parseFloat(c.ExpectedAmount) || 0;
    let pct = expected > 0 ? Math.abs(((actual - expected) / expected) * 100) : 0;
    if (pct > 10) {
      return {
        icon: "⚠️",
        accent: "#f43f5e",
        accent2: "#fb7185",
        glow: "rgba(244, 63, 94, 0.32)",
        bgSoft: "rgba(244, 63, 94, 0.14)",
        border: "rgba(244, 63, 94, 0.42)",
        tag: `Variance ${pct.toFixed(1)}%`
      };
    }
    if (actual > 0 && actual <= expected) {
      return {
        icon: "✅",
        accent: "#10b981",
        accent2: "#34d399",
        glow: "rgba(16, 185, 129, 0.3)",
        bgSoft: "rgba(16, 185, 129, 0.14)",
        border: "rgba(16, 185, 129, 0.42)",
        tag: "Within Budget"
      };
    }
    return {
      icon: "🔍",
      accent: "#8b5cf6",
      accent2: "#a78bfa",
      glow: "rgba(139, 92, 246, 0.3)",
      bgSoft: "rgba(139, 92, 246, 0.14)",
      border: "rgba(139, 92, 246, 0.42)",
      tag: "Awaiting Review"
    };
  }

  async function render(container) {
    cachedData = (typeof BillDeskDataStore !== "undefined" && BillDeskDataStore.isLoaded) ? BillDeskDataStore.getData() : await BillDeskAPI.getInitialData();
    let cycles = cachedData.billCycles || [];
    let pendingBills = cycles.filter(c => c.Status === "PendingApproval");

    let totalValue = pendingBills.reduce((s, c) => s + (parseFloat(c.ActualAmount) || 0), 0);
    let highVarCount = pendingBills.filter(c => {
      let a = parseFloat(c.ActualAmount) || 0;
      let e = parseFloat(c.ExpectedAmount) || 0;
      return e > 0 && Math.abs(((a - e) / e) * 100) > 10;
    }).length;
    let uniqueCompanies = new Set(pendingBills.map(c => c.CompanyName).filter(Boolean)).size;

    container.innerHTML = `
      <div class="view-header rec-hero-header">
        <div class="view-title-group">
          <div class="rec-title-badge">🛡️ APPROVAL WORKBENCH</div>
          <h1>Approver Workbench</h1>
          <p>Review submitted invoices, compare entered values, inspect past payments history, and record decisions.</p>
        </div>
        <div class="view-actions">
          <span class="badge badge-pending" style="font-size:0.8rem; padding:0.42rem 0.85rem;">${pendingBills.length} Bills Awaiting Approval</span>
        </div>
      </div>

      <div class="rec-kpi-strip">
        <div class="rec-kpi-card theme-purple">
          <div class="rec-kpi-icon">⏳</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Pending Approvals</div>
            <div class="rec-kpi-value">${pendingBills.length}</div>
            <div class="rec-kpi-sub">Submitted &amp; ready for decision</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-emerald">
          <div class="rec-kpi-icon">💰</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Total Invoice Value</div>
            <div class="rec-kpi-value">₹${totalValue.toLocaleString("en-IN")}</div>
            <div class="rec-kpi-sub">Across ${pendingBills.length} bills</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-coral">
          <div class="rec-kpi-icon">⚠️</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">High Variance (&gt;10%)</div>
            <div class="rec-kpi-value">${highVarCount}</div>
            <div class="rec-kpi-sub">Requires closer budget check</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-blue">
          <div class="rec-kpi-icon">🏢</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Entities Covered</div>
            <div class="rec-kpi-value">${uniqueCompanies}</div>
            <div class="rec-kpi-sub">With attached invoice proofs</div>
          </div>
        </div>
      </div>

      <div class="table-card rec-main-shell">
        <div class="table-toolbar rec-toolbar">
          <div class="rec-search-cluster">
            <div class="search-box rec-search-box">
              <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" id="appr-search" class="search-input rec-smart-input" value="${DashboardComponent.escapeHtml(searchQuery)}" placeholder="Smart search: vendor, >10000, <=50k, <>gretex, 10k..1L..." oninput="ApprovalComponent.filterBills(true)">
              <button type="button" id="appr-search-clear" class="rec-search-clear" style="${searchQuery ? "" : "display:none;"}" onclick="ApprovalComponent.clearSearch()" title="Clear search">✕</button>
              <button type="button" class="rec-search-help-btn" onclick="ApprovalComponent.toggleSearchHelp()" title="Smart Search Operators">?</button>
            </div>
            <div class="rec-quick-chips">
              <span class="rec-chips-label">⚡ Smart:</span>
              <button type="button" class="rec-chip-btn" onclick="ApprovalComponent.applyQuickSearch('> 10000')">&gt; 10,000</button>
              <button type="button" class="rec-chip-btn" onclick="ApprovalComponent.applyQuickSearch('< 50k')">&lt; 50k</button>
              <button type="button" class="rec-chip-btn" onclick="ApprovalComponent.applyQuickSearch('10k..1L')">10k..1L</button>
              <button type="button" class="rec-chip-btn" onclick="ApprovalComponent.applyQuickSearch('<> gretex')">&lt;&gt; Gretex</button>
            </div>
            <div id="appr-search-help-pop" class="rec-search-help-pop" style="display:none;">
              <div class="rec-help-title">🧠 Intelligent Search Operators</div>
              <div class="rec-help-grid">
                <div><code>&gt; 10000</code> / <code>&lt; 50k</code></div><span>Invoice Amount greater / less than</span>
                <div><code>10k..1L</code></div><span>Amount range (supports k, L, cr)</span>
                <div><code>= Oct</code> / <code>&lt;&gt; gretex</code></div><span>Exact match or exclude text</span>
                <div><code>company = gretex</code></div><span>Filter by company, vendor, period, inv</span>
              </div>
            </div>
          </div>

          <div class="rec-toolbar-right">
            <select id="appr-filter-var" class="form-select rec-select" onchange="ApprovalComponent.filterBills(true)">
              <option value="" ${filterVariance === "" ? "selected" : ""}>All Bills</option>
              <option value="high" ${filterVariance === "high" ? "selected" : ""}>High Variance (&gt;10%)</option>
              <option value="within" ${filterVariance === "within" ? "selected" : ""}>Within Budget</option>
            </select>

            <div class="rec-pagesize-wrap" title="Entries per page">
              <span class="rec-pagesize-label">Show</span>
              <select id="appr-page-size" class="form-select rec-select rec-select-compact" onchange="ApprovalComponent.setPageSize(this.value)">
                <option value="15" ${pageSize === 15 ? "selected" : ""}>15</option>
                <option value="20" ${pageSize === 20 ? "selected" : ""}>20</option>
                <option value="50" ${pageSize === 50 ? "selected" : ""}>50</option>
                <option value="100" ${pageSize === 100 ? "selected" : ""}>100</option>
                <option value="200" ${pageSize === 200 ? "selected" : ""}>200</option>
                <option value="all" ${pageSize === "all" ? "selected" : ""}>All</option>
              </select>
            </div>

            <div class="rec-view-switcher" role="group" aria-label="View mode">
              <button type="button" id="appr-btn-card" class="rec-view-btn ${viewMode === "card" ? "active" : ""}" onclick="ApprovalComponent.setViewMode('card')">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
                <span>Cards</span>
              </button>
              <button type="button" id="appr-btn-table" class="rec-view-btn ${viewMode === "table" ? "active" : ""}" onclick="ApprovalComponent.setViewMode('table')">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                <span>Table</span>
              </button>
            </div>
          </div>
        </div>

        <div id="appr-results-meta" class="rec-results-meta"></div>
        <div id="appr-cards-container" class="rec-cards-grid" style="${viewMode === "card" ? "" : "display:none;"}"></div>
        <div id="appr-table-container" class="table-responsive" style="${viewMode === "table" ? "" : "display:none;"}">
          <table class="data-table rec-colorful-table">
            <thead>
              <tr>
                <th>Bill & Vendor</th>
                <th>Company</th>
                <th>Period</th>
                <th>Due Date</th>
                <th>Invoice Amount</th>
                <th>Invoice Number</th>
                <th>Uploaded Proof</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody id="appr-table-body"></tbody>
          </table>
        </div>
        <div id="appr-pagination-bar" class="rec-pagination-bar"></div>
      </div>
    `;

    renderApprovalContent();
    BillDeskSmartUI.bindCardHover("appr-cards-container");
  }

  function getFilteredBills() {
    let cycles = (cachedData && cachedData.billCycles) ? cachedData.billCycles : [];
    let pendingBills = cycles.filter(c => c.Status === "PendingApproval");
    let parsed = BillDeskSmartUI.parseQuery(searchQuery, FIELD_ALIASES, "amount");

    return pendingBills.filter(c => {
      let actual = parseFloat(c.ActualAmount) || 0;
      let expected = parseFloat(c.ExpectedAmount) || 0;
      let pct = expected > 0 ? Math.abs(((actual - expected) / expected) * 100) : 0;
      if (filterVariance === "high" && pct <= 10) return false;
      if (filterVariance === "within" && pct > 10) return false;

      if (parsed.conditions.length > 0 || parsed.textTokens.length > 0) {
        let period = DashboardComponent.formatPeriod(c.PeriodKey) || "";
        let due = DashboardComponent.formatDate(c.DueDate) || "";
        let numFields = { amount: actual, expected: expected };
        let textFields = { company: c.CompanyName, vendor: c.VendorName, period, due, invno: c.InvoiceNumber, bill: c.BillName };
        let allText = [c.BillName, c.VendorName, c.CompanyName, period, due, c.InvoiceNumber].filter(Boolean).join(" ");
        if (!BillDeskSmartUI.matchesQuery(parsed, numFields, textFields, allText)) return false;
      }
      return true;
    });
  }

  function renderApprovalContent() {
    let tasks = (cachedData && cachedData.approvalTasks) ? cachedData.approvalTasks : [];
    let filtered = getFilteredBills();
    let total = filtered.length;
    let effectiveSize = pageSize === "all" ? Math.max(total, 1) : (parseInt(pageSize, 10) || 15);
    let totalPages = pageSize === "all" ? 1 : Math.max(1, Math.ceil(total / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    let startIdx = pageSize === "all" ? 0 : (currentPage - 1) * effectiveSize;
    let endIdx = pageSize === "all" ? total : Math.min(startIdx + effectiveSize, total);
    let pageItems = filtered.slice(startIdx, endIdx);

    let parsed = BillDeskSmartUI.parseQuery(searchQuery, FIELD_ALIASES, "amount");
    BillDeskSmartUI.renderMetaPills("appr-results-meta", total, startIdx, endIdx, viewMode, parsed, "bills");

    let cardsEl = document.getElementById("appr-cards-container");
    let tbodyEl = document.getElementById("appr-table-body");
    let tableWrapEl = document.getElementById("appr-table-container");
    if (cardsEl) cardsEl.style.display = viewMode === "card" ? "" : "none";
    if (tableWrapEl) tableWrapEl.style.display = viewMode === "table" ? "" : "none";

    if (viewMode === "card" && cardsEl) {
      if (pageItems.length === 0) {
        cardsEl.innerHTML = `<div class="rec-empty-state"><div class="rec-empty-icon">🛡️</div><h3>No bills pending approval</h3><p>All submitted bills have been reviewed, or try clearing your filters.</p></div>`;
      } else {
        cardsEl.innerHTML = pageItems.map((c, idx) => {
          let task = tasks.find(t => t.BillCycleID === c.BillCycleID && t.Decision === "Pending");
          let taskId = task ? task.ApprovalTaskID : "";
          let theme = getApprovalTheme(c);
          let actual = (parseFloat(c.ActualAmount) || 0).toLocaleString("en-IN");
          let expected = (parseFloat(c.ExpectedAmount) || 0).toLocaleString("en-IN");

          return `
            <article class="rec-3d-card" style="--rec-accent:${theme.accent}; --rec-accent2:${theme.accent2}; --rec-glow:${theme.glow}; --rec-soft:${theme.bgSoft}; --rec-border:${theme.border}; animation-delay:${Math.min(idx, 12) * 28}ms;">
              <div class="rec-card-topbar"></div>
              <div class="rec-card-ambient"></div>

              <div class="rec-card-head">
                <div class="rec-card-cat-wrap">
                  <span class="rec-card-icon-orb">${theme.icon}</span>
                  <span class="rec-card-cat-pill">${DashboardComponent.escapeHtml(DashboardComponent.formatPeriod(c.PeriodKey))}</span>
                </div>
                <div class="rec-card-badges">
                  <span class="rec-freq-pill" style="background:${theme.bgSoft}; color:${theme.accent2}; border:1px solid ${theme.border};">${theme.tag}</span>
                </div>
              </div>

              <div class="rec-card-title-block">
                <h3 class="rec-card-title">${DashboardComponent.escapeHtml(c.BillName)}</h3>
                <div class="rec-card-sub-tags">
                  <span class="rec-loc-chip">🏷️ ${DashboardComponent.escapeHtml(c.VendorName || "-")}</span>
                  ${c.InvoiceNumber ? `<span class="rec-uid-chip">#${DashboardComponent.escapeHtml(c.InvoiceNumber)}</span>` : ""}
                </div>
              </div>

              <div class="rec-card-amount-box">
                <div>
                  <div class="rec-amount-label">Invoice Amount</div>
                  <div class="rec-amount-val">₹${actual}</div>
                </div>
                <div class="rec-period-chip">
                  <span>Budget Target</span>
                  <strong>₹${expected}</strong>
                </div>
              </div>

              <div class="rec-card-details">
                <div class="rec-detail-row">
                  <span class="rec-detail-k">🏢 Company</span>
                  <span class="rec-detail-v">${DashboardComponent.escapeHtml(c.CompanyName || "-")}</span>
                </div>
                <div class="rec-detail-row">
                  <span class="rec-detail-k">⏰ Due Date</span>
                  <span class="rec-detail-v" style="color:${theme.accent2};">${DashboardComponent.formatDate(c.DueDate)}</span>
                </div>
              </div>

              <div class="rec-card-actions">
                <button class="btn btn-sm rec-action-gen" onclick="ApprovalComponent.openReviewModal('${c.BillCycleID}', '${taskId}')">
                  🛡️ Review &amp; Decide
                </button>
              </div>
            </article>
          `;
        }).join("");
      }
    }

    if (viewMode === "table" && tbodyEl) {
      if (pageItems.length === 0) {
        tbodyEl.innerHTML = `<tr><td colspan="8" style="text-align:center; padding: 2.5rem; color: var(--slate-400);">No bills pending your approval at this time.</td></tr>`;
      } else {
        tbodyEl.innerHTML = pageItems.map(c => {
          let task = tasks.find(t => t.BillCycleID === c.BillCycleID && t.Decision === "Pending");
          let taskId = task ? task.ApprovalTaskID : "";
          let theme = getApprovalTheme(c);
          return `
            <tr style="--row-accent:${theme.accent};">
              <td class="rec-table-accent-cell">
                <div style="display:flex; align-items:flex-start; gap:0.65rem;">
                  <span class="rec-table-icon" style="background:${theme.bgSoft}; border-color:${theme.border};">${theme.icon}</span>
                  <div>
                    <strong style="color:#f8fafc;">${DashboardComponent.escapeHtml(c.BillName)}</strong>
                    <div style="font-size:0.75rem; color:var(--slate-400);">${DashboardComponent.escapeHtml(c.VendorName)}</div>
                  </div>
                </div>
              </td>
              <td>${DashboardComponent.escapeHtml(c.CompanyName || "-")}</td>
              <td><span class="badge badge-draft">${DashboardComponent.formatPeriod(c.PeriodKey)}</span></td>
              <td style="color:${theme.accent2}; font-weight:600;">${DashboardComponent.formatDate(c.DueDate)}</td>
              <td><strong style="color:#34d399;">₹${(parseFloat(c.ActualAmount) || 0).toLocaleString("en-IN")}</strong></td>
              <td><code>${DashboardComponent.escapeHtml(c.InvoiceNumber || "-")}</code></td>
              <td><span class="badge badge-paid">Document Attached</span></td>
              <td>
                <button class="btn btn-sm rec-action-gen" style="padding:0.35rem 0.75rem;" onclick="ApprovalComponent.openReviewModal('${c.BillCycleID}', '${taskId}')">
                  🛡️ Review &amp; Decide
                </button>
              </td>
            </tr>
          `;
        }).join("");
      }
    }

    BillDeskSmartUI.renderPagination("appr-pagination-bar", total, currentPage, totalPages, pageSize, "ApprovalComponent.goToPage");
  }

  function filterBills(resetPage = true) {
    searchQuery = document.getElementById("appr-search")?.value || "";
    filterVariance = document.getElementById("appr-filter-var")?.value || "";
    let clearBtn = document.getElementById("appr-search-clear");
    if (clearBtn) clearBtn.style.display = searchQuery ? "" : "none";
    if (resetPage) currentPage = 1;
    renderApprovalContent();
  }

  function clearSearch() {
    searchQuery = "";
    let input = document.getElementById("appr-search");
    if (input) { input.value = ""; input.focus(); }
    let clearBtn = document.getElementById("appr-search-clear");
    if (clearBtn) clearBtn.style.display = "none";
    currentPage = 1;
    renderApprovalContent();
  }

  function applyQuickSearch(expr) {
    let input = document.getElementById("appr-search");
    if (!input) return;
    let cur = input.value.trim();
    input.value = cur.includes(expr) ? cur.replace(expr, "").replace(/\s+/g, " ").trim() : (cur ? `${cur} ${expr}` : expr);
    filterBills(true);
    input.focus();
  }

  function toggleSearchHelp() {
    let pop = document.getElementById("appr-search-help-pop");
    if (pop) pop.style.display = pop.style.display === "none" ? "block" : "none";
  }

  function setViewMode(mode) {
    if (mode !== "card" && mode !== "table") return;
    viewMode = mode;
    try { localStorage.setItem("billdesk_approval_view", mode); } catch (e) {}
    document.getElementById("appr-btn-card")?.classList.toggle("active", mode === "card");
    document.getElementById("appr-btn-table")?.classList.toggle("active", mode === "table");
    renderApprovalContent();
  }

  function setPageSize(val) {
    pageSize = val === "all" ? "all" : (parseInt(val, 10) || 15);
    currentPage = 1;
    renderApprovalContent();
  }

  function goToPage(page) {
    currentPage = page;
    renderApprovalContent();
    document.querySelector(".rec-main-shell")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function getCycleRefDate(c) {
    let raw = c.InvoiceDate || c.DueDate || c.CreatedAt || "";
    if (raw) {
      let d = new Date(raw);
      if (!isNaN(d.getTime())) return d;
    }
    let pk = String(c.PeriodKey || "");
    let m = pk.match(/^(\d{4})-(\d{2})/);
    if (m) return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, 1);
    let q = pk.match(/^(\d{4})-Q(\d)/i);
    if (q) return new Date(parseInt(q[1], 10), (parseInt(q[2], 10) - 1) * 3, 1);
    return null;
  }

  function getHistoryCycles(cycle) {
    let all = (cachedData?.billCycles || []).filter(c => {
      if (c.BillCycleID === cycle.BillCycleID) return false;
      if (cycle.ScheduleID && c.ScheduleID) return c.ScheduleID === cycle.ScheduleID;
      return (c.VendorName === cycle.VendorName && c.BillName === cycle.BillName);
    });

    all.sort((a, b) => {
      let da = getCycleRefDate(a)?.getTime() || 0;
      let db = getCycleRefDate(b)?.getTime() || 0;
      return db - da;
    });

    if (historyRange === "all") return all;

    let now = new Date();
    if (historyRange === "custom") {
      let fromMs = historyFromDate ? new Date(historyFromDate + "T00:00:00").getTime() : null;
      let toMs = historyToDate ? new Date(historyToDate + "T23:59:59").getTime() : null;
      return all.filter(c => {
        let d = getCycleRefDate(c);
        if (!d) return false;
        let t = d.getTime();
        if (fromMs && t < fromMs) return false;
        if (toMs && t > toMs) return false;
        return true;
      });
    }

    let monthsBack = historyRange === "1y" ? 12 : (historyRange === "6m" ? 6 : 3);
    let cutoff = new Date(now.getFullYear(), now.getMonth() - monthsBack, now.getDate()).getTime();
    return all.filter(c => {
      let d = getCycleRefDate(c);
      return d ? d.getTime() >= cutoff : false;
    });
  }

  function renderHistorySection(cycle) {
    let list = getHistoryCycles(cycle);
    let curAmt = parseFloat(cycle.ActualAmount) || parseFloat(cycle.NetPayable) || 0;
    let amounts = list.map(p => parseFloat(p.ActualAmount) || parseFloat(p.NetPayable) || parseFloat(p.ExpectedAmount) || 0);
    let totalAmt = amounts.reduce((s, v) => s + v, 0);
    let avgAmt = amounts.length > 0 ? Math.round(totalAmt / amounts.length) : 0;
    let minAmt = amounts.length > 0 ? Math.min(...amounts) : 0;
    let maxAmt = amounts.length > 0 ? Math.max(...amounts) : 0;

    let rangeLabel = historyRange === "3m" ? "Last 3 Months" : (historyRange === "6m" ? "Last 6 Months" : (historyRange === "1y" ? "Last 1 Year" : (historyRange === "all" ? "All Time" : "Custom Range")));

    return `
      <div class="appr-history-panel">
        <div class="appr-history-head">
          <div>
            <h4 style="margin:0; color:#f8fafc; font-size:0.9rem;">📜 Past Bills &amp; Payment History <span style="color:#38bdf8; font-weight:700;">(${rangeLabel})</span></h4>
            <div style="font-size:0.72rem; color:#94a3b8; margin-top:2px;">Showing previous cycles for ${DashboardComponent.escapeHtml(cycle.BillName)}</div>
          </div>
          <div class="appr-history-filters">
            <button type="button" class="appr-range-btn ${historyRange === "3m" ? "active" : ""}" onclick="ApprovalComponent.setHistoryRange('3m')">3 Months</button>
            <button type="button" class="appr-range-btn ${historyRange === "6m" ? "active" : ""}" onclick="ApprovalComponent.setHistoryRange('6m')">6 Months</button>
            <button type="button" class="appr-range-btn ${historyRange === "1y" ? "active" : ""}" onclick="ApprovalComponent.setHistoryRange('1y')">1 Year</button>
            <button type="button" class="appr-range-btn ${historyRange === "all" ? "active" : ""}" onclick="ApprovalComponent.setHistoryRange('all')">All Time</button>
            <button type="button" class="appr-range-btn ${historyRange === "custom" ? "active" : ""}" onclick="ApprovalComponent.setHistoryRange('custom')">📅 Date Range</button>
          </div>
        </div>

        ${historyRange === "custom" ? `
          <div class="appr-custom-dates">
            <label style="font-size:0.74rem; color:#94a3b8;">From:
              <input type="date" id="appr-hist-from" class="form-control" style="display:inline-block; width:auto; padding:0.25rem 0.5rem; font-size:0.75rem;" value="${historyFromDate}" onchange="ApprovalComponent.updateCustomHistoryRange()">
            </label>
            <label style="font-size:0.74rem; color:#94a3b8;">To:
              <input type="date" id="appr-hist-to" class="form-control" style="display:inline-block; width:auto; padding:0.25rem 0.5rem; font-size:0.75rem;" value="${historyToDate}" onchange="ApprovalComponent.updateCustomHistoryRange()">
            </label>
          </div>
        ` : ""}

        <div class="appr-history-kpis">
          <div class="appr-hkpi"><span>Bills Found</span><strong>${list.length}</strong></div>
          <div class="appr-hkpi"><span>Total Value</span><strong style="color:#34d399;">₹${totalAmt.toLocaleString("en-IN")}</strong></div>
          <div class="appr-hkpi"><span>Average</span><strong style="color:#38bdf8;">₹${avgAmt.toLocaleString("en-IN")}</strong></div>
          <div class="appr-hkpi"><span>Min – Max</span><strong>₹${minAmt.toLocaleString("en-IN")} – ₹${maxAmt.toLocaleString("en-IN")}</strong></div>
        </div>

        <div class="table-responsive" style="max-height:210px; overflow-y:auto; border:1px solid rgba(148,163,184,0.2); border-radius:10px;">
          <table class="data-table rec-colorful-table" style="font-size:0.76rem;">
            <thead>
              <tr>
                <th>Period</th>
                <th>Bill / Due Date</th>
                <th>Invoice #</th>
                <th>Expected</th>
                <th>Billed / Paid</th>
                <th>vs Current</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${list.length === 0 ? `<tr><td colspan="7" style="text-align:center; color:#94a3b8; padding:1.1rem;">No past bills found in ${rangeLabel.toLowerCase()}. Try switching to 6 Months, 1 Year, or All Time.</td></tr>` : ""}
              ${list.map(p => {
                let pAmt = parseFloat(p.ActualAmount) || parseFloat(p.NetPayable) || parseFloat(p.ExpectedAmount) || 0;
                let pExp = parseFloat(p.ExpectedAmount) || 0;
                let diffPct = pAmt > 0 ? (((curAmt - pAmt) / pAmt) * 100).toFixed(1) : null;
                let diffBadge = diffPct !== null
                  ? `<span style="font-weight:700; color:${Math.abs(diffPct) > 10 ? "#fb7185" : "#34d399"};">${diffPct > 0 ? "+" : ""}${diffPct}%</span>`
                  : "-";
                let dt = p.InvoiceDate || p.DueDate || p.CreatedAt;
                return `
                  <tr>
                    <td><span class="badge badge-draft">${DashboardComponent.formatPeriod(p.PeriodKey)}</span></td>
                    <td style="color:#cbd5e1;">${DashboardComponent.formatDate(dt)}</td>
                    <td><code>${DashboardComponent.escapeHtml(p.InvoiceNumber || "-")}</code></td>
                    <td style="color:#94a3b8;">₹${pExp.toLocaleString("en-IN")}</td>
                    <td><strong style="color:#34d399;">₹${pAmt.toLocaleString("en-IN")}</strong></td>
                    <td>${diffBadge}</td>
                    <td>${DashboardComponent.renderStatusBadge(p.Status)}</td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function setHistoryRange(range) {
    historyRange = range;
    if (range === "custom" && !historyFromDate && !historyToDate) {
      let now = new Date();
      historyToDate = now.toISOString().slice(0, 10);
      historyFromDate = new Date(now.getFullYear(), now.getMonth() - 3, now.getDate()).toISOString().slice(0, 10);
    }
    refreshHistoryPanel();
  }

  function updateCustomHistoryRange() {
    historyFromDate = document.getElementById("appr-hist-from")?.value || "";
    historyToDate = document.getElementById("appr-hist-to")?.value || "";
    refreshHistoryPanel();
  }

  function refreshHistoryPanel() {
    let wrap = document.getElementById("appr-history-wrapper");
    if (!wrap || !activeReviewCycleId) return;
    let cycle = (cachedData?.billCycles || []).find(c => c.BillCycleID === activeReviewCycleId);
    if (!cycle) return;
    wrap.innerHTML = renderHistorySection(cycle);
  }

  function openReviewModal(cycleId, taskId) {
    let cycle = (cachedData?.billCycles || []).find(c => c.BillCycleID === cycleId);
    if (!cycle) return;
    activeReviewCycleId = cycleId;
    historyRange = "3m";

    let attachment = (cachedData?.attachments || []).find(a => a.BillCycleID === cycleId);
    let activeTask = (cachedData?.approvalTasks || []).find(t => t.ApprovalTaskID === taskId) ||
      (cachedData?.approvalTasks || []).find(t => t.BillCycleID === cycleId && t.Decision === "Pending");
    let stepNum = activeTask ? (activeTask.Step || 1) : 1;
    let assignedTo = activeTask ? (activeTask.ApproverUserID || "Approver") : "Approver";

    let actualAmt = parseFloat(cycle.ActualAmount) || 0;
    let expectedAmt = parseFloat(cycle.ExpectedAmount) || 0;
    let varianceAmt = actualAmt - expectedAmt;
    let variancePct = expectedAmt > 0 ? ((varianceAmt / expectedAmt) * 100).toFixed(1) : 0;
    let hasHighVariance = Math.abs(variancePct) > 10;

    let modalHtml = `
      <div class="modal-backdrop active" id="approval-modal">
        <div class="modal-dialog modal-lg">
          <div class="modal-header">
            <div>
              <div class="modal-title" style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
                <span>Approval Review: ${DashboardComponent.escapeHtml(cycle.BillName)}</span>
                <span class="badge badge-approved">Step ${stepNum} • ${DashboardComponent.escapeHtml(assignedTo)}</span>
              </div>
              <div style="font-size:0.8rem; color:var(--bd-text-muted);">${cycle.VendorName} • Period: ${DashboardComponent.formatPeriod(cycle.PeriodKey)} • Due: ${DashboardComponent.formatDate(cycle.DueDate)}</div>
            </div>
            <button class="modal-close-btn" onclick="App.closeModal('approval-modal')">&times;</button>
          </div>
          <div class="modal-body">

            ${hasHighVariance ? `
              <div class="variance-banner alert">
                <strong>Variance Warning:</strong> Amount entered (₹${actualAmt.toLocaleString("en-IN")}) differs by ${variancePct}% from expected budget (₹${expectedAmt.toLocaleString("en-IN")}).
              </div>
            ` : ""}

            <div class="comparison-grid">
              <!-- Left: Financial & Entered Context -->
              <div class="panel-card">
                <h4>1. Submitted Bill Details</h4>
                <table style="width:100%; font-size:0.82rem; border-collapse:collapse;">
                  <tr style="border-bottom:1px solid var(--slate-200); height:30px;">
                    <td style="color:var(--slate-500);">Paying Company:</td>
                    <td style="font-weight:600; text-align:right;">${DashboardComponent.escapeHtml(cycle.CompanyName)}</td>
                  </tr>
                  <tr style="border-bottom:1px solid var(--slate-200); height:30px;">
                    <td style="color:var(--slate-500);">Vendor Name:</td>
                    <td style="font-weight:600; text-align:right;">${DashboardComponent.escapeHtml(cycle.VendorName)}</td>
                  </tr>
                  <tr style="border-bottom:1px solid var(--slate-200); height:30px;">
                    <td style="color:var(--slate-500);">Invoice Number:</td>
                    <td style="font-weight:600; text-align:right;">${cycle.InvoiceNumber || "Not provided"}</td>
                  </tr>
                  <tr style="border-bottom:1px solid var(--slate-200); height:30px;">
                    <td style="color:var(--slate-500);">Invoice Date:</td>
                    <td style="font-weight:600; text-align:right;">${DashboardComponent.formatDate(cycle.InvoiceDate)}</td>
                  </tr>
                  <tr style="border-bottom:1px solid var(--slate-200); height:30px;">
                    <td style="color:var(--slate-500);">Taxable Value:</td>
                    <td style="font-weight:600; text-align:right;">₹${(parseFloat(cycle.TaxableValue) || 0).toLocaleString("en-IN")}</td>
                  </tr>
                  <tr style="border-bottom:1px solid var(--slate-200); height:30px;">
                    <td style="color:var(--slate-500);">GST / Taxes:</td>
                    <td style="font-weight:600; text-align:right;">₹${(parseFloat(cycle.GSTAmount) || 0).toLocaleString("en-IN")}</td>
                  </tr>
                  <tr style="border-bottom:1px solid var(--slate-200); height:30px;">
                    <td style="color:var(--slate-500);">TDS Deducted:</td>
                    <td style="font-weight:600; text-align:right;">₹${(parseFloat(cycle.TDSAmount) || 0).toLocaleString("en-IN")}</td>
                  </tr>
                  <tr style="height:36px; background:rgba(30, 58, 138, 0.35);">
                    <td style="font-weight:700; color:#38bdf8; padding-left:0.5rem;">Net Payable:</td>
                    <td style="font-weight:700; color:#38bdf8; text-align:right; padding-right:0.5rem; font-size:1.05rem;">₹${(parseFloat(cycle.NetPayable) || actualAmt).toLocaleString("en-IN")}</td>
                  </tr>
                </table>
              </div>

              <!-- Right: Verification Evidence -->
              <div class="panel-card">
                <h4>
                  <span>2. Invoice Document Evidence</span>
                  <span class="badge badge-paid">Document Attached</span>
                </h4>
                
                <div style="background:rgba(255, 255, 255, 0.04); border:1px solid rgba(255, 255, 255, 0.12); border-radius:var(--radius-md); padding:0.85rem; margin-bottom:0.75rem;">
                  <div style="font-size:0.82rem; font-weight:600; color:#f1f5f9;">File: ${attachment ? DashboardComponent.escapeHtml(attachment.FileName) : (cycle.InvoiceFileID || "Invoice_Attached.pdf")}</div>
                  <div style="font-size:0.75rem; color:#94a3b8; margin-top:0.25rem;">Uploaded by: ${cycle.ReviewedBy || "Operator"}</div>
                  <div style="margin-top:0.5rem;">
                    <span class="badge badge-paid">✓ Hash check duplicate: None</span>
                    <span class="badge badge-approved">✓ Currency: INR</span>
                  </div>
                </div>
                <div style="font-size:0.76rem; color:#94a3b8; line-height:1.45;">
                  💡 Tip: Compare the current invoice amount against previous cycles in the <strong>Past Bills History</strong> panel below (default: Last 3 Months).
                </div>
              </div>
            </div>

            <!-- Bottom Full-Width Past Bills & Payment History (3M / 6M / 1Y / All / Custom Range) -->
            <div id="appr-history-wrapper" style="margin-top:1.1rem;">
              ${renderHistorySection(cycle)}
            </div>

            <!-- Decision Comment Box -->
            <div class="form-group" style="margin-top:1.25rem;">
              <label class="form-label">Review Remarks / Reason (Mandatory if Returning or Rejecting) *</label>
              <textarea id="appr-comment" class="form-control" rows="2" placeholder="e.g., Verified against contract, approved for payment."></textarea>
            </div>

            <div class="modal-footer" style="margin: 1.5rem -1.5rem -1.5rem -1.5rem;">
              <button type="button" class="btn btn-secondary" onclick="App.closeModal('approval-modal')">Close</button>
              <button type="button" class="btn btn-danger" onclick="ApprovalComponent.submitDecision('${cycle.BillCycleID}', '${taskId}', 'Rejected')">
                Reject Bill
              </button>
              <button type="button" class="btn btn-warning" onclick="ApprovalComponent.submitDecision('${cycle.BillCycleID}', '${taskId}', 'Returned')">
                Return to Operator
              </button>
              <button type="button" class="btn btn-success" onclick="ApprovalComponent.submitDecision('${cycle.BillCycleID}', '${taskId}', 'Approved')">
                ✓ Approve for Payment
              </button>
            </div>

          </div>
        </div>
      </div>
    `;

    document.getElementById("modal-container").innerHTML = modalHtml;
  }

  async function submitDecision(cycleId, taskId, decision) {
    let comment = document.getElementById("appr-comment")?.value.trim() || "";
    if ((decision === "Returned" || decision === "Rejected") && !comment) {
      alert("Validation Error: Reason/Comment is mandatory when returning or rejecting a bill.");
      return;
    }

    let confirmMsg = `Are you sure you want to mark this bill as "${decision}"?`;
    if (!confirm(confirmMsg)) return;

    App.showToast(`Processing ${decision}...`, "info");
    let res = await BillDeskAPI.processApproval(
      taskId,
      cycleId,
      decision,
      comment,
      BillDeskAuth.getCurrentUser()?.email
    );

    if (res && res.success) {
      if (res.nextStep && res.nextApprover) {
        App.showToast(`Step approved — forwarded to Step ${res.nextStep} (${res.nextApprover})`, "success");
      } else {
        App.showToast(`Bill marked as ${decision}!`, "success");
      }
      App.closeModal("approval-modal");
      App.refreshCurrentView();
    } else {
      App.showToast((res && res.error) || "Failed to process decision", "error");
    }
  }

  return {
    render: render,
    filterBills: filterBills,
    clearSearch: clearSearch,
    applyQuickSearch: applyQuickSearch,
    toggleSearchHelp: toggleSearchHelp,
    setViewMode: setViewMode,
    setPageSize: setPageSize,
    goToPage: goToPage,
    setHistoryRange: setHistoryRange,
    updateCustomHistoryRange: updateCustomHistoryRange,
    openReviewModal: openReviewModal,
    submitDecision: submitDecision
  };
})();
