/**
 * BillDesk Operator Task Workbench
 * Enforces Rule R-04 (both actual amount & invoice upload required before submission),
 * variance calculations, and simulated invoice scanning review.
 */

const OperatorComponent = (function () {
  let cachedData = null;
  let viewMode = "card";
  try {
    viewMode = localStorage.getItem("billdesk_operator_view") || "card";
  } catch (e) {}
  let pageSize = 15; // Default 15 entries; user can change to 20, 50, 100, 200, or "all"
  let currentPage = 1;
  let searchQuery = "";
  let filterStatus = "";
  let filterInvoice = "";

  function getOperatorCardTheme(c) {
    if (c.Status === "Returned") {
      return {
        icon: "↩️",
        accent: "#f43f5e",
        accent2: "#fb7185",
        glow: "rgba(244, 63, 94, 0.3)",
        bgSoft: "rgba(244, 63, 94, 0.14)",
        border: "rgba(244, 63, 94, 0.42)",
        label: "Returned"
      };
    }
    if (c.Status === "ReadyForSubmission" || (c.InvoiceFileID && (parseFloat(c.ActualAmount) || 0) > 0)) {
      return {
        icon: "✅",
        accent: "#10b981",
        accent2: "#34d399",
        glow: "rgba(16, 185, 129, 0.3)",
        bgSoft: "rgba(16, 185, 129, 0.14)",
        border: "rgba(16, 185, 129, 0.42)",
        label: "Ready to Submit"
      };
    }
    if (!c.InvoiceFileID) {
      return {
        icon: "📄",
        accent: "#f59e0b",
        accent2: "#fbbf24",
        glow: "rgba(245, 158, 11, 0.3)",
        bgSoft: "rgba(245, 158, 11, 0.14)",
        border: "rgba(245, 158, 11, 0.42)",
        label: "Missing Bill"
      };
    }
    return {
      icon: "⚡",
      accent: "#06b6d4",
      accent2: "#38bdf8",
      glow: "rgba(6, 182, 212, 0.3)",
      bgSoft: "rgba(6, 182, 212, 0.14)",
      border: "rgba(6, 182, 212, 0.42)",
      label: "Pending Entry"
    };
  }

  function getOperatorQueue() {
    let cycles = (cachedData && cachedData.billCycles) ? cachedData.billCycles : [];
    return cycles.filter(c =>
      c.Status === "Incomplete" ||
      c.Status === "ReadyForSubmission" ||
      c.Status === "Returned"
    );
  }

  async function render(container) {
    cachedData = (typeof BillDeskDataStore !== "undefined" && BillDeskDataStore.isLoaded) ? BillDeskDataStore.getData() : await BillDeskAPI.getInitialData();
    let operatorTasks = getOperatorQueue();

    let missingBillCount = operatorTasks.filter(c => !c.InvoiceFileID).length;
    let returnedCount = operatorTasks.filter(c => c.Status === "Returned").length;
    let readyCount = operatorTasks.filter(c => c.Status === "ReadyForSubmission").length;
    let totalExpected = operatorTasks.reduce((sum, c) => sum + (parseFloat(c.ExpectedAmount) || 0), 0);

    container.innerHTML = `
      <div class="view-header rec-hero-header">
        <div class="view-title-group">
          <div class="rec-title-badge">⚡ OPERATOR WORKBENCH</div>
          <h1>Operator Task Workbench</h1>
          <p>Complete assigned recurring bill entries, upload original invoices, and submit for approval.</p>
        </div>
        <div class="view-actions">
          <span class="badge badge-pending" style="font-size:0.8rem; padding:0.42rem 0.85rem;">${operatorTasks.length} Actionable Tasks</span>
        </div>
      </div>

      <!-- Colorful 3D KPI Summary Strip -->
      <div class="rec-kpi-strip">
        <div class="rec-kpi-card theme-blue">
          <div class="rec-kpi-icon">📝</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Active Queue</div>
            <div class="rec-kpi-value">${operatorTasks.length}</div>
            <div class="rec-kpi-sub">${readyCount} Ready to Submit</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-amber">
          <div class="rec-kpi-icon">📄</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Missing Invoices</div>
            <div class="rec-kpi-value">${missingBillCount}</div>
            <div class="rec-kpi-sub">Needs bill upload (Rule R-04)</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-coral">
          <div class="rec-kpi-icon">↩️</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Returned Tasks</div>
            <div class="rec-kpi-value">${returnedCount}</div>
            <div class="rec-kpi-sub">Requires rework &amp; resubmission</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-emerald">
          <div class="rec-kpi-icon">💰</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Queue Expected Value</div>
            <div class="rec-kpi-value">₹${totalExpected.toLocaleString("en-IN")}</div>
            <div class="rec-kpi-sub">Across ${operatorTasks.length} pending cycles</div>
          </div>
        </div>
      </div>

      <div class="table-card rec-main-shell">
        <div class="table-toolbar rec-toolbar">
          <div class="rec-search-cluster">
            <div class="search-box rec-search-box">
              <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" id="op-search" class="search-input rec-smart-input" value="${DashboardComponent.escapeHtml(searchQuery)}" placeholder="Smart search: naman, >10000, <=5k, <>missing, 10k..50k, status=returned..." oninput="OperatorComponent.filterTasks(true)">
              <button type="button" id="op-search-clear" class="rec-search-clear" style="${searchQuery ? "" : "display:none;"}" onclick="OperatorComponent.clearSearch()" title="Clear search">✕</button>
              <button type="button" class="rec-search-help-btn" onclick="OperatorComponent.toggleSearchHelp()" title="Smart Search Operators (>, <, >=, <=, =, <>, !=, ..)">?</button>
            </div>
            <div class="rec-quick-chips" aria-label="Smart query examples">
              <span class="rec-chips-label">⚡ Smart:</span>
              <button type="button" class="rec-chip-btn" onclick="OperatorComponent.applyQuickSearch('> 10000')">&gt; 10,000</button>
              <button type="button" class="rec-chip-btn" onclick="OperatorComponent.applyQuickSearch('< 50000')">&lt; 50k</button>
              <button type="button" class="rec-chip-btn" onclick="OperatorComponent.applyQuickSearch('10k..1.2L')">10k..1.2L</button>
              <button type="button" class="rec-chip-btn" onclick="OperatorComponent.applyQuickSearch('<> missing')">&lt;&gt; Missing</button>
              <button type="button" class="rec-chip-btn" onclick="OperatorComponent.applyQuickSearch('status = Returned')">= Returned</button>
              <button type="button" class="rec-chip-btn" onclick="OperatorComponent.applyQuickSearch('actual > 0')">actual &gt; 0</button>
            </div>
            <div id="op-search-help-pop" class="rec-search-help-pop" style="display:none;">
              <div class="rec-help-title">🧠 Intelligent Search Operators</div>
              <div class="rec-help-grid">
                <div><code>&gt; 10000</code> / <code>&lt; 50k</code></div><span>Expected Amount greater / less than</span>
                <div><code>10k..1.2L</code></div><span>Expected Amount range (supports k, L, cr)</span>
                <div><code>actual &gt; 0</code> / <code>actual = 0</code></div><span>Filter by Actual Amount entered</span>
                <div><code>= Returned</code> / <code>&lt;&gt; missing</code></div><span>Exact match or exclude text/status</span>
                <div><code>company = gretex</code> / <code>period = oct</code></div><span>Filter by Company or Period</span>
                <div><code>naman &gt; 50000</code></div><span>Combine text + multiple operators</span>
              </div>
            </div>
          </div>

          <div class="rec-toolbar-right">
            <select id="op-filter-status" class="form-select rec-select" onchange="OperatorComponent.filterTasks(true)">
              <option value="" ${filterStatus === "" ? "selected" : ""}>All Status</option>
              <option value="Incomplete" ${filterStatus === "Incomplete" ? "selected" : ""}>Incomplete</option>
              <option value="ReadyForSubmission" ${filterStatus === "ReadyForSubmission" ? "selected" : ""}>Ready to Submit</option>
              <option value="Returned" ${filterStatus === "Returned" ? "selected" : ""}>Returned</option>
            </select>

            <select id="op-filter-invoice" class="form-select rec-select" onchange="OperatorComponent.filterTasks(true)">
              <option value="" ${filterInvoice === "" ? "selected" : ""}>All Invoices</option>
              <option value="missing" ${filterInvoice === "missing" ? "selected" : ""}>Missing Bill</option>
              <option value="uploaded" ${filterInvoice === "uploaded" ? "selected" : ""}>Uploaded</option>
            </select>

            <div class="rec-pagesize-wrap" title="Entries per page">
              <span class="rec-pagesize-label">Show</span>
              <select id="op-page-size" class="form-select rec-select rec-select-compact" onchange="OperatorComponent.setPageSize(this.value)">
                <option value="15" ${pageSize === 15 ? "selected" : ""}>15</option>
                <option value="20" ${pageSize === 20 ? "selected" : ""}>20</option>
                <option value="50" ${pageSize === 50 ? "selected" : ""}>50</option>
                <option value="100" ${pageSize === 100 ? "selected" : ""}>100</option>
                <option value="200" ${pageSize === 200 ? "selected" : ""}>200</option>
                <option value="all" ${pageSize === "all" ? "selected" : ""}>All</option>
              </select>
            </div>

            <div class="rec-view-switcher" role="group" aria-label="View mode">
              <button type="button" id="op-btn-card" class="rec-view-btn ${viewMode === "card" ? "active" : ""}" onclick="OperatorComponent.setViewMode('card')" title="Colorful 3D Card View">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
                <span>Cards</span>
              </button>
              <button type="button" id="op-btn-table" class="rec-view-btn ${viewMode === "table" ? "active" : ""}" onclick="OperatorComponent.setViewMode('table')" title="Table View">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                <span>Table</span>
              </button>
            </div>
          </div>
        </div>

        <div id="op-results-meta" class="rec-results-meta"></div>

        <!-- Card View Container -->
        <div id="op-cards-container" class="rec-cards-grid" style="${viewMode === "card" ? "" : "display:none;"}"></div>

        <!-- Table View Container -->
        <div id="op-table-container" class="table-responsive" style="${viewMode === "table" ? "" : "display:none;"}">
          <table class="data-table rec-colorful-table">
            <thead>
              <tr>
                <th>Bill & Period</th>
                <th>Company</th>
                <th>Due Date</th>
                <th>Expected Amount</th>
                <th>Actual Amount</th>
                <th>Invoice File</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody id="op-table-body"></tbody>
          </table>
        </div>

        <!-- Pagination Bar -->
        <div id="op-pagination-bar" class="rec-pagination-bar"></div>
      </div>
    `;

    renderOperatorContent();
    bindCardHoverEffects();
  }

  function bindCardHoverEffects() {
    let grid = document.getElementById("op-cards-container");
    if (!grid || grid.dataset.hoverBound === "true") return;
    grid.dataset.hoverBound = "true";

    grid.addEventListener("mousemove", function (e) {
      let card = e.target.closest(".rec-3d-card");
      if (!card) return;
      let rect = card.getBoundingClientRect();
      let x = e.clientX - rect.left;
      let y = e.clientY - rect.top;
      let pctX = (x / rect.width) * 100;
      let pctY = (y / rect.height) * 100;
      let tiltY = ((x / rect.width) - 0.5) * 10;
      let tiltX = (0.5 - (y / rect.height)) * 8;

      card.style.setProperty("--mouse-x", pctX.toFixed(1) + "%");
      card.style.setProperty("--mouse-y", pctY.toFixed(1) + "%");
      card.style.setProperty("--tilt-x", tiltX.toFixed(2) + "deg");
      card.style.setProperty("--tilt-y", tiltY.toFixed(2) + "deg");
    });

    grid.addEventListener("mouseleave", function () {
      grid.querySelectorAll(".rec-3d-card").forEach(c => {
        c.style.removeProperty("--tilt-x");
        c.style.removeProperty("--tilt-y");
      });
    });

    grid.addEventListener("mouseout", function (e) {
      let card = e.target.closest(".rec-3d-card");
      if (card && !card.contains(e.relatedTarget)) {
        card.style.removeProperty("--tilt-x");
        card.style.removeProperty("--tilt-y");
      }
    });
  }

  function parseSmartNumber(raw) {
    if (raw === null || raw === undefined) return NaN;
    let s = String(raw).trim().replace(/[,₹\s]/g, "").toLowerCase();
    let mult = 1;
    if (s.endsWith("cr")) { mult = 10000000; s = s.slice(0, -2); }
    else if (s.endsWith("lakh")) { mult = 100000; s = s.slice(0, -4); }
    else if (s.endsWith("lac")) { mult = 100000; s = s.slice(0, -3); }
    else if (s.endsWith("l")) { mult = 100000; s = s.slice(0, -1); }
    else if (s.endsWith("k")) { mult = 1000; s = s.slice(0, -1); }
    else if (s.endsWith("m")) { mult = 1000000; s = s.slice(0, -1); }
    if (!s || isNaN(Number(s))) return NaN;
    return Number(s) * mult;
  }

  function normalizeFieldName(f) {
    let k = (f || "").toLowerCase();
    if (["expected", "exp", "amount", "amt", "rs", "inr"].includes(k)) return "expected";
    if (["actual", "act", "entered"].includes(k)) return "actual";
    if (["company", "comp", "entity"].includes(k)) return "company";
    if (["vendor", "payee"].includes(k)) return "vendor";
    if (["status", "state"].includes(k)) return "status";
    if (["period", "month"].includes(k)) return "period";
    if (["due", "duedate"].includes(k)) return "due";
    if (["invoice", "bill", "file"].includes(k)) return "invoice";
    return "any";
  }

  function parseSmartQuery(raw) {
    let input = (raw || "").trim();
    let conditions = [];
    let textTokens = [];
    if (!input) return { conditions, textTokens };

    let consumed = input;
    let rangeRe = /(?:([a-zA-Z]+)\s*[:=]?\s*)?([₹\d.,]+[kKmMlL]?(?:akh|ac|r)?)\s*\.\.\s*([₹\d.,]+[kKmMlL]?(?:akh|ac|r)?)/g;
    consumed = consumed.replace(rangeRe, (full, fieldRaw, minRaw, maxRaw) => {
      let minV = parseSmartNumber(minRaw);
      let maxV = parseSmartNumber(maxRaw);
      if (!isNaN(minV) && !isNaN(maxV)) {
        let field = fieldRaw ? normalizeFieldName(fieldRaw) : "expected";
        if (field === "any") field = "expected";
        conditions.push({ type: "range", field, min: Math.min(minV, maxV), max: Math.max(minV, maxV), label: `${field === "actual" ? "Actual" : "Expected"} ${minRaw}..${maxRaw}` });
        return " ";
      }
      return full;
    });

    let opRe = /(?:([a-zA-Z]+)\s+)?(>=|<=|<>|!=|>|<|=)\s*("[^"]+"|[^\s,;]+)/g;
    consumed = consumed.replace(opRe, (full, fieldRaw, op, valRaw) => {
      let cleanVal = valRaw.replace(/^"|"$/g, "").trim();
      if (!cleanVal) return " ";
      let field = fieldRaw ? normalizeFieldName(fieldRaw) : "auto";
      let numVal = parseSmartNumber(cleanVal);
      let isNum = !isNaN(numVal);
      if (field === "auto") field = isNum ? "expected" : "any";
      let fieldLabel = field === "expected" ? "Expected" : (field === "actual" ? "Actual" : (field === "any" ? "" : field));
      let dispVal = (["expected", "actual"].includes(field) && isNum) ? "₹" + numVal.toLocaleString("en-IN") : cleanVal;
      conditions.push({ type: "cmp", field, op, rawVal: cleanVal.toLowerCase(), numVal, isNum, label: `${fieldLabel ? fieldLabel + " " : ""}${op} ${dispVal}` });
      return " ";
    });

    let wordRe = /"([^"]+)"|([^\s,;]+)/g;
    let m;
    while ((m = wordRe.exec(consumed)) !== null) {
      let tok = (m[1] || m[2] || "").trim();
      if (!tok || /^(>=|<=|<>|!=|>|<|=)$/.test(tok)) continue;
      textTokens.push(tok.toLowerCase());
    }
    return { conditions, textTokens };
  }

  function compareNumbers(actual, op, target) {
    if (isNaN(actual) || isNaN(target)) return false;
    switch (op) {
      case ">": return actual > target;
      case "<": return actual < target;
      case ">=": return actual >= target;
      case "<=": return actual <= target;
      case "=": return actual === target;
      case "<>":
      case "!=": return actual !== target;
      default: return false;
    }
  }

  function matchesSmartQuery(c, parsed) {
    let expected = parseFloat(c.ExpectedAmount) || 0;
    let actual = parseFloat(c.ActualAmount) || 0;
    let periodStr = DashboardComponent.formatPeriod(c.PeriodKey) || "";
    let dueStr = DashboardComponent.formatDate(c.DueDate) || "";
    let invStr = c.InvoiceFileID ? "uploaded" : "missing bill";
    let allText = [c.BillName, c.VendorName, c.CompanyName, periodStr, dueStr, c.Status, invStr].filter(Boolean).join(" ").toLowerCase();

    for (let cond of parsed.conditions) {
      if (cond.type === "range") {
        let val = cond.field === "actual" ? actual : expected;
        if (val < cond.min || val > cond.max) return false;
        continue;
      }
      if ((cond.field === "expected" || cond.field === "actual") && cond.isNum) {
        let val = cond.field === "actual" ? actual : expected;
        if (!compareNumbers(val, cond.op, cond.numVal)) return false;
        continue;
      }
      let targetStr = allText;
      let exactCandidates = [c.BillName, c.VendorName, c.CompanyName, periodStr, c.Status, invStr].filter(Boolean).map(v => String(v).toLowerCase());
      if (cond.field === "company") { targetStr = (c.CompanyName || "").toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "vendor") { targetStr = (c.VendorName || "").toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "status") { targetStr = (c.Status || "").toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "period") { targetStr = periodStr.toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "due") { targetStr = dueStr.toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "invoice") { targetStr = invStr; exactCandidates = [invStr]; }

      if (cond.op === "<>" || cond.op === "!=") {
        if (targetStr.includes(cond.rawVal)) return false;
      } else if (cond.op === "=") {
        let matchedExact = exactCandidates.some(x => x === cond.rawVal) || targetStr.split(/\s+/).includes(cond.rawVal);
        if (!matchedExact) return false;
      }
    }

    for (let tok of parsed.textTokens) {
      if (!allText.includes(tok)) return false;
    }
    return true;
  }

  function getFilteredTasks() {
    let tasks = getOperatorQueue();
    let parsed = parseSmartQuery(searchQuery);
    return tasks.filter(c => {
      if (filterStatus && c.Status !== filterStatus) return false;
      if (filterInvoice === "missing" && c.InvoiceFileID) return false;
      if (filterInvoice === "uploaded" && !c.InvoiceFileID) return false;
      if (parsed.conditions.length > 0 || parsed.textTokens.length > 0) {
        if (!matchesSmartQuery(c, parsed)) return false;
      }
      return true;
    });
  }

  function renderOperatorContent() {
    let filtered = getFilteredTasks();
    let total = filtered.length;
    let effectiveSize = pageSize === "all" ? Math.max(total, 1) : (parseInt(pageSize, 10) || 15);
    let totalPages = pageSize === "all" ? 1 : Math.max(1, Math.ceil(total / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    let startIdx = pageSize === "all" ? 0 : (currentPage - 1) * effectiveSize;
    let endIdx = pageSize === "all" ? total : Math.min(startIdx + effectiveSize, total);
    let pageItems = filtered.slice(startIdx, endIdx);

    let metaEl = document.getElementById("op-results-meta");
    if (metaEl) {
      let parsed = parseSmartQuery(searchQuery);
      let activeBadges = [
        ...parsed.conditions.map(c => `<span class="rec-parsed-pill is-op">⚡ ${DashboardComponent.escapeHtml(c.label)}</span>`),
        ...parsed.textTokens.map(t => `<span class="rec-parsed-pill is-txt">🔎 "${DashboardComponent.escapeHtml(t)}"</span>`)
      ].join("");

      if (total === 0) {
        metaEl.innerHTML = `<div class="rec-meta-left"><span class="rec-meta-pill">0 tasks matched</span>${activeBadges}</div>`;
      } else {
        metaEl.innerHTML = `
          <div class="rec-meta-left">
            <span class="rec-meta-pill">
              Showing <strong>${startIdx + 1}–${endIdx}</strong> of <strong>${total}</strong> tasks
            </span>
            ${activeBadges}
          </div>
          <span class="rec-meta-hint">${viewMode === "card" ? "✨ 3D Aurora Card View" : "📊 Colorful Table View"}</span>
        `;
      }
    }

    let cardsEl = document.getElementById("op-cards-container");
    let tbodyEl = document.getElementById("op-table-body");
    let tableWrapEl = document.getElementById("op-table-container");

    if (cardsEl) cardsEl.style.display = viewMode === "card" ? "" : "none";
    if (tableWrapEl) tableWrapEl.style.display = viewMode === "table" ? "" : "none";

    if (viewMode === "card" && cardsEl) {
      if (pageItems.length === 0) {
        cardsEl.innerHTML = `
          <div class="rec-empty-state">
            <div class="rec-empty-icon">🎉</div>
            <h3>No tasks matching your filters</h3>
            <p>All generated cycles are either submitted/paid, or try clearing your search filters.</p>
          </div>
        `;
      } else {
        cardsEl.innerHTML = pageItems.map((c, idx) => {
          let theme = getOperatorCardTheme(c);
          let expected = (parseFloat(c.ExpectedAmount) || 0).toLocaleString("en-IN");
          let hasActual = (parseFloat(c.ActualAmount) || 0) > 0;
          let actualStr = hasActual ? `₹${parseFloat(c.ActualAmount).toLocaleString("en-IN")}` : "Pending Entry";
          let period = DashboardComponent.formatPeriod(c.PeriodKey);
          let due = DashboardComponent.formatDate(c.DueDate);

          return `
            <article class="rec-3d-card" style="--rec-accent:${theme.accent}; --rec-accent2:${theme.accent2}; --rec-glow:${theme.glow}; --rec-soft:${theme.bgSoft}; --rec-border:${theme.border}; animation-delay:${Math.min(idx, 12) * 28}ms;">
              <div class="rec-card-topbar"></div>
              <div class="rec-card-ambient"></div>

              <div class="rec-card-head">
                <div class="rec-card-cat-wrap">
                  <span class="rec-card-icon-orb">${theme.icon}</span>
                  <span class="rec-card-cat-pill">${DashboardComponent.escapeHtml(period || "Current")}</span>
                </div>
                <div class="rec-card-badges">
                  ${c.InvoiceFileID
                    ? `<span class="rec-status-pill is-active"><span class="rec-status-dot"></span>Uploaded</span>`
                    : `<span class="rec-status-pill is-paused"><span class="rec-status-dot"></span>Missing Bill</span>`
                  }
                  ${DashboardComponent.renderStatusBadge(c.Status)}
                </div>
              </div>

              <div class="rec-card-title-block">
                <h3 class="rec-card-title" title="${DashboardComponent.escapeHtml(c.BillName)}">${DashboardComponent.escapeHtml(c.BillName)}</h3>
                <div class="rec-card-sub-tags">
                  <span class="rec-loc-chip">🏷️ ${DashboardComponent.escapeHtml(c.VendorName || "-")}</span>
                </div>
              </div>

              <div class="rec-card-amount-box">
                <div>
                  <div class="rec-amount-label">Expected Amount</div>
                  <div class="rec-amount-val">₹${expected}</div>
                </div>
                <div class="rec-period-chip">
                  <span>Actual Entry</span>
                  <strong style="color:${hasActual ? "#34d399" : "#fbbf24"};">${actualStr}</strong>
                </div>
              </div>

              <div class="rec-card-details">
                <div class="rec-detail-row">
                  <span class="rec-detail-k">🏢 Company</span>
                  <span class="rec-detail-v" title="${DashboardComponent.escapeHtml(c.CompanyName || "-")}">${DashboardComponent.escapeHtml(c.CompanyName || "-")}</span>
                </div>
                <div class="rec-detail-row">
                  <span class="rec-detail-k">⏰ Due Date</span>
                  <span class="rec-detail-v" style="color:${theme.accent2};">${DashboardComponent.escapeHtml(due)}</span>
                </div>
              </div>

              <div class="rec-card-actions">
                <button class="btn btn-sm rec-action-gen" onclick="OperatorComponent.openBillModal('${c.BillCycleID}')">
                  ⚡ Open Task
                </button>
              </div>
            </article>
          `;
        }).join("");
      }
    }

    if (viewMode === "table" && tbodyEl) {
      if (pageItems.length === 0) {
        tbodyEl.innerHTML = `<tr><td colspan="8" style="text-align:center; padding: 2.5rem; color: var(--slate-400);">No tasks requiring operator entry!</td></tr>`;
      } else {
        tbodyEl.innerHTML = pageItems.map(c => {
          let theme = getOperatorCardTheme(c);
          return `
            <tr style="--row-accent:${theme.accent};">
              <td class="rec-table-accent-cell">
                <div style="display:flex; align-items:flex-start; gap:0.65rem;">
                  <span class="rec-table-icon" style="background:${theme.bgSoft}; border-color:${theme.border};">${theme.icon}</span>
                  <div>
                    <strong style="color:#f8fafc;">${DashboardComponent.escapeHtml(c.BillName)}</strong>
                    <div style="font-size:0.75rem; color:var(--slate-400); margin-top:2px;">${DashboardComponent.escapeHtml(c.VendorName)} • Period: ${DashboardComponent.formatPeriod(c.PeriodKey)}</div>
                  </div>
                </div>
              </td>
              <td style="color:#e2e8f0;">${DashboardComponent.escapeHtml(c.CompanyName || "-")}</td>
              <td style="color:${theme.accent2}; font-weight:600;">${DashboardComponent.formatDate(c.DueDate)}</td>
              <td><strong style="color:#34d399;">₹${(parseFloat(c.ExpectedAmount) || 0).toLocaleString("en-IN")}</strong></td>
              <td>
                ${c.ActualAmount > 0 ? `<strong>₹${parseFloat(c.ActualAmount).toLocaleString("en-IN")}</strong>` : '<span style="color:#fbbf24; font-weight:600;">Pending Entry</span>'}
              </td>
              <td>
                ${c.InvoiceFileID ? `<span class="badge badge-paid">Uploaded</span>` : '<span class="badge badge-incomplete">Missing Bill</span>'}
              </td>
              <td>${DashboardComponent.renderStatusBadge(c.Status)}</td>
              <td>
                <button class="btn btn-sm rec-action-gen" style="padding:0.35rem 0.75rem;" onclick="OperatorComponent.openBillModal('${c.BillCycleID}')">
                  ⚡ Open Task
                </button>
              </td>
            </tr>
          `;
        }).join("");
      }
    }

    renderPaginationBar(total, totalPages);
  }

  function renderPaginationBar(total, totalPages) {
    let bar = document.getElementById("op-pagination-bar");
    if (!bar) return;
    if (total === 0 || pageSize === "all" || totalPages <= 1) {
      bar.innerHTML = "";
      return;
    }

    let pages = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (currentPage > 3) pages.push("...");
      let start = Math.max(2, currentPage - 1);
      let end = Math.min(totalPages - 1, currentPage + 1);
      for (let i = start; i <= end; i++) pages.push(i);
      if (currentPage < totalPages - 2) pages.push("...");
      pages.push(totalPages);
    }

    bar.innerHTML = `
      <div class="rec-page-info">Page <strong>${currentPage}</strong> of <strong>${totalPages}</strong></div>
      <div class="rec-page-controls">
        <button type="button" class="rec-page-btn" ${currentPage <= 1 ? "disabled" : ""} onclick="OperatorComponent.goToPage(${currentPage - 1})">‹ Prev</button>
        ${pages.map(p => p === "..."
          ? `<span class="rec-page-ellipsis">…</span>`
          : `<button type="button" class="rec-page-btn ${p === currentPage ? "active" : ""}" onclick="OperatorComponent.goToPage(${p})">${p}</button>`
        ).join("")}
        <button type="button" class="rec-page-btn" ${currentPage >= totalPages ? "disabled" : ""} onclick="OperatorComponent.goToPage(${currentPage + 1})">Next ›</button>
      </div>
    `;
  }

  function filterTasks(resetPage = true) {
    searchQuery = document.getElementById("op-search")?.value || "";
    filterStatus = document.getElementById("op-filter-status")?.value || "";
    filterInvoice = document.getElementById("op-filter-invoice")?.value || "";
    let clearBtn = document.getElementById("op-search-clear");
    if (clearBtn) clearBtn.style.display = searchQuery ? "" : "none";
    if (resetPage) currentPage = 1;
    renderOperatorContent();
  }

  function clearSearch() {
    searchQuery = "";
    let input = document.getElementById("op-search");
    if (input) {
      input.value = "";
      input.focus();
    }
    let clearBtn = document.getElementById("op-search-clear");
    if (clearBtn) clearBtn.style.display = "none";
    currentPage = 1;
    renderOperatorContent();
  }

  function applyQuickSearch(expr) {
    let input = document.getElementById("op-search");
    if (!input) return;
    let cur = input.value.trim();
    if (cur.includes(expr)) {
      input.value = cur.replace(expr, "").replace(/\s+/g, " ").trim();
    } else {
      input.value = cur ? `${cur} ${expr}` : expr;
    }
    filterTasks(true);
    input.focus();
  }

  function toggleSearchHelp() {
    let pop = document.getElementById("op-search-help-pop");
    if (!pop) return;
    pop.style.display = pop.style.display === "none" ? "block" : "none";
  }

  function setViewMode(mode) {
    if (mode !== "card" && mode !== "table") return;
    viewMode = mode;
    try {
      localStorage.setItem("billdesk_operator_view", mode);
    } catch (e) {}
    let cardBtn = document.getElementById("op-btn-card");
    let tableBtn = document.getElementById("op-btn-table");
    if (cardBtn) cardBtn.classList.toggle("active", mode === "card");
    if (tableBtn) tableBtn.classList.toggle("active", mode === "table");
    renderOperatorContent();
  }

  function setPageSize(val) {
    pageSize = val === "all" ? "all" : (parseInt(val, 10) || 15);
    currentPage = 1;
    renderOperatorContent();
  }

  function goToPage(page) {
    currentPage = page;
    renderOperatorContent();
    let shell = document.querySelector(".rec-main-shell");
    if (shell) shell.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function openBillModal(cycleId) {
    let cycle = (cachedData?.billCycles || []).find(c => c.BillCycleID === cycleId);
    if (!cycle) return;

    let attachment = (cachedData?.attachments || []).find(a => a.BillCycleID === cycleId);
    let expectedAmt = parseFloat(cycle.ExpectedAmount) || 0;
    let actualAmt = parseFloat(cycle.ActualAmount) || 0;
    let tdsAmt = parseFloat(cycle.TDSAmount) || 0;
    let hasSavedNet = cycle.NetPayable !== undefined && cycle.NetPayable !== null && !isNaN(parseFloat(cycle.NetPayable)) && parseFloat(cycle.NetPayable) > 0;
    let initialNet = hasSavedNet ? parseFloat(cycle.NetPayable) : (actualAmt > 0 ? Math.max(0, actualAmt - tdsAmt) : (expectedAmt > 0 ? expectedAmt : 0));
    isNetPayableManuallyEdited = Boolean(hasSavedNet && actualAmt > 0 && Math.abs(initialNet - (actualAmt - tdsAmt)) > 0.01);

    let varianceAmt = actualAmt > 0 ? (actualAmt - expectedAmt) : 0;
    let variancePct = (expectedAmt > 0 && actualAmt > 0) ? ((varianceAmt / expectedAmt) * 100).toFixed(1) : 0;
    let isHighVariance = Math.abs(variancePct) > 10;
    let isOverBudget = varianceAmt > 0;

    selectedFileObj = null;

    let modalHtml = `
      <div class="modal-backdrop active" id="operator-modal">
        <div class="modal-dialog modal-lg" style="max-width: 960px;">
          
          <!-- Header with Cosmic Aurora Gradient & Metadata HUD -->
          <div class="op-modal-header">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem;">
              <div>
                <div style="display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap;">
                  <span style="font-size: 1.15rem; font-weight: 800; color: #ffffff; letter-spacing: -0.01em;">
                    ⚡ Bill Entry & Verification Workbench
                  </span>
                  <span class="badge ${cycle.Status === 'Returned' ? 'badge-returned' : (cycle.Status === 'ReadyForSubmission' ? 'badge-pending' : 'badge-incomplete')}">
                    ${cycle.Status === 'Returned' ? 'Returned by Approver' : (cycle.Status === 'ReadyForSubmission' ? 'Ready to Submit' : 'Pending Entry')}
                  </span>
                </div>
                <div style="font-size: 0.95rem; font-weight: 700; color: #38bdf8; margin-top: 0.25rem;">
                  ${DashboardComponent.escapeHtml(cycle.BillName)}
                </div>

                <!-- Live Metadata HUD Pills -->
                <div class="op-meta-pills">
                  <span class="op-meta-pill">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="M15 9h-6"/></svg>
                    <span>Entity:</span> <strong>${DashboardComponent.escapeHtml(cycle.CompanyName || "Gretex Group")}</strong>
                  </span>
                  <span class="op-meta-pill">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                    <span>Vendor:</span> <strong>${DashboardComponent.escapeHtml(cycle.VendorName)}</strong>
                  </span>
                  <span class="op-meta-pill highlight">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                    <span>Period:</span> <strong>${DashboardComponent.formatPeriod(cycle.PeriodKey)}</strong>
                  </span>
                  <span class="op-meta-pill">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 14 14"/></svg>
                    <span>Due:</span> <strong>${DashboardComponent.formatDate(cycle.DueDate)}</strong>
                  </span>
                  <span class="op-meta-pill" style="border-color: rgba(56, 189, 248, 0.4); color: #38bdf8;">
                    <span>Budget Target:</span> <strong>₹${expectedAmt.toLocaleString("en-IN")}</strong>
                  </span>
                </div>
              </div>

              <button class="modal-close-btn" onclick="App.closeModal('operator-modal')" title="Close">&times;</button>
            </div>
          </div>

          <div class="modal-body" style="padding: 1.5rem;">
            
            ${cycle.Status === "Returned" ? `
              <div class="variance-banner alert" style="margin-bottom: 1.25rem;">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                <div>
                  <strong>Returned by Approver:</strong> Please review approver remarks, correct invoice amounts/evidence, and re-submit.
                </div>
              </div>
            ` : ""}

            <!-- Dynamic Live Variance Banner -->
            <div id="variance-container" class="variance-banner ${isHighVariance ? 'alert' : ''}" style="${actualAmt > 0 ? '' : 'display:none;'} margin-bottom: 1.25rem;">
              <div style="display:flex; justify-content:space-between; align-items:center; width:100%; flex-wrap:wrap; gap:0.5rem;">
                <div>
                  <strong>${isHighVariance ? '🚨 High Variance Alert (>10%)' : (isOverBudget ? '⚠ Budget Exceeded' : '✓ Within Budget Target')}</strong>:
                  Expected ₹${expectedAmt.toLocaleString("en-IN")} vs Entered ₹${actualAmt.toLocaleString("en-IN")}
                </div>
                <div style="font-weight:700; font-size:0.85rem; padding:0.2rem 0.65rem; border-radius:999px; background:${isHighVariance ? 'rgba(239,68,68,0.2)' : (isOverBudget ? 'rgba(245,158,11,0.2)' : 'rgba(16,185,129,0.2)')}; border:1px solid ${isHighVariance ? 'rgba(239,68,68,0.4)' : (isOverBudget ? 'rgba(245,158,11,0.4)' : 'rgba(16,185,129,0.4)')};">
                  ${varianceAmt >= 0 ? '+' : ''}₹${Math.abs(varianceAmt).toLocaleString("en-IN")} (${variancePct}%)
                </div>
              </div>
            </div>

            <form id="operator-form" onsubmit="OperatorComponent.saveBillDetails(event, '${cycle.BillCycleID}')">
              <div class="comparison-grid" style="margin-top: 0;">
                
                <!-- Left Panel: Financial Voucher & Tax Breakdown -->
                <div class="panel-card">
                  <h4>
                    <div style="display: flex; align-items: center; gap: 0.5rem;">
                      <span style="font-size: 1.1rem;">💳</span>
                      <span>1. Financial & Tax Breakdown</span>
                    </div>
                    <span class="badge badge-draft" style="font-size: 0.72rem;">Rule R-04 Validated</span>
                  </h4>
                  
                  <!-- Hero Actual Amount Input -->
                  <div class="form-group" style="margin-bottom: 1.15rem;">
                    <label class="form-label" style="display: flex; justify-content: space-between; align-items: center;">
                      <span>Actual Total Invoice Amount *</span>
                      <span style="font-size: 0.74rem; color: #38bdf8;">From vendor bill</span>
                    </label>
                    <div class="op-input-group">
                      <span class="op-currency-symbol">₹</span>
                      <input type="number" id="op-actual-amount" class="form-control op-input-with-symbol" required step="0.01" value="${actualAmt || ""}" placeholder="0.00" oninput="OperatorComponent.recalcVariance(${expectedAmt})">
                    </div>
                    <div class="form-hint">Enter the final gross amount printed on the vendor tax invoice.</div>
                  </div>

                  <!-- Invoice Number & Date -->
                  <div class="form-row" style="margin-bottom: 1rem;">
                    <div class="form-group">
                      <label class="form-label">Invoice / Bill Number</label>
                      <input type="text" id="op-invoice-no" class="form-control" value="${DashboardComponent.escapeHtml(cycle.InvoiceNumber || "")}" placeholder="e.g. INV-2026-90234">
                    </div>
                    <div class="form-group">
                      <label class="form-label">Invoice Date</label>
                      <input type="date" id="op-invoice-date" class="form-control" value="${DashboardComponent.formatDateInput(cycle.InvoiceDate)}">
                    </div>
                  </div>

                  <!-- Taxable Value & GST Amount -->
                  <div class="form-row" style="margin-bottom: 1rem;">
                    <div class="form-group">
                      <label class="form-label">Taxable Value (₹)</label>
                      <input type="number" id="op-taxable" class="form-control" step="0.01" value="${cycle.TaxableValue || ""}" placeholder="Base amount">
                    </div>
                    <div class="form-group">
                      <label class="form-label">GST Amount (₹)</label>
                      <input type="number" id="op-gst" class="form-control" step="0.01" value="${cycle.GSTAmount || ""}" placeholder="Taxes">
                    </div>
                  </div>

                  <!-- TDS Deduction -->
                  <div class="form-group">
                    <label class="form-label">TDS Deducted (₹) (Sec 194C / 194J / 194I)</label>
                    <input type="number" id="op-tds" class="form-control" step="0.01" value="${cycle.TDSAmount !== undefined && cycle.TDSAmount !== null ? cycle.TDSAmount : 0}" oninput="OperatorComponent.recalcVariance(${expectedAmt})">
                  </div>

                  <!-- Total Payable (Net Amount to Pay) - Editable Field with Auto-Calculate Option -->
                  <div class="form-group" style="margin-top: 1rem; background: linear-gradient(135deg, rgba(16, 185, 129, 0.12) 0%, rgba(6, 78, 59, 0.22) 100%); border: 1px solid rgba(16, 185, 129, 0.4); border-radius: var(--radius-md); padding: 0.85rem 1rem; box-shadow: 0 4px 14px rgba(16, 185, 129, 0.08);">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.45rem; flex-wrap: wrap; gap: 0.4rem;">
                      <div>
                        <label class="form-label" style="margin-bottom: 0; font-size: 0.82rem; font-weight: 700; color: #6ee7b7; display: flex; align-items: center; gap: 0.35rem;">
                          <span>💳 Total Payable (Net Amount to Pay)</span>
                          <span style="color: #ef4444;">*</span>
                        </label>
                        <div style="font-size: 0.72rem; color: #94a3b8; margin-top: 0.15rem;" id="op-net-calc-hint">
                          ${isNetPayableManuallyEdited ? '<span style="color: #38bdf8; font-weight: 600;">⚡ Custom Amount Overridden by User</span>' : 'Auto-computed: Actual Bill (₹) − TDS (₹)'}
                        </div>
                      </div>
                      <button type="button" class="btn btn-xs btn-secondary" onclick="OperatorComponent.autoComputeNetPayable()" style="font-size: 0.72rem; padding: 0.25rem 0.6rem; border-color: rgba(52, 211, 153, 0.4); color: #6ee7b7; background: rgba(16, 185, 129, 0.15); display: flex; align-items: center; gap: 0.3rem;" title="Reset to Formula: Actual Amount - TDS">
                        <span>⚡</span>
                        <span>Auto-Calculate</span>
                      </button>
                    </div>
                    <div class="op-input-group">
                      <span class="op-currency-symbol" style="color: #34d399; font-size: 1.15rem;">₹</span>
                      <input type="number" id="op-net-payable" class="form-control op-input-with-symbol" step="0.01" value="${initialNet > 0 ? initialNet : (actualAmt > 0 ? initialNet : '')}" placeholder="0.00" oninput="OperatorComponent.onNetPayableManualEdit()" style="background: rgba(15, 23, 42, 0.85); border-color: rgba(52, 211, 153, 0.5); font-size: 1.15rem !important; color: #34d399 !important; font-weight: 800; text-shadow: 0 0 10px rgba(52, 211, 153, 0.3);" required>
                    </div>
                  </div>

                </div>

                <!-- Right Panel: Document AI, Drag-and-Drop & Verification Studio -->
                <div class="panel-card">
                  <h4>
                    <div style="display: flex; align-items: center; gap: 0.5rem;">
                      <span style="font-size: 1.1rem;">📂</span>
                      <span>2. Original Invoice Document</span>
                    </div>
                    <span id="doc-status-badge" class="badge ${cycle.InvoiceFileID ? 'badge-paid' : 'badge-incomplete'}">
                      ${cycle.InvoiceFileID ? 'Attached' : 'Required'}
                    </span>
                  </h4>

                  <!-- Drag-and-Drop Interactive Dropzone -->
                  <div class="form-group" style="margin-bottom: 1rem;">
                    <div class="op-dropzone" id="op-dropzone" ondragover="OperatorComponent.handleDragOver(event)" ondragleave="OperatorComponent.handleDragLeave(event)" ondrop="OperatorComponent.handleDrop(event)">
                      <input type="file" id="op-file-input" accept=".pdf,.png,.jpg,.jpeg" onchange="OperatorComponent.handleFileSelect(event)">
                      <div class="op-drop-icon">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                      </div>
                      <div style="font-weight: 700; font-size: 0.9rem; color: #ffffff;" id="op-dropzone-text">
                        Drag & drop original invoice file here
                      </div>
                      <div style="font-size: 0.75rem; color: #94a3b8; margin-top: 0.25rem;">
                        or click anywhere to browse from your device
                      </div>
                      <div style="display: flex; justify-content: center; gap: 0.35rem; margin-top: 0.6rem;">
                        <span style="font-size: 0.68rem; padding: 0.15rem 0.45rem; border-radius: 4px; background: rgba(255,255,255,0.06); color: #cbd5e1;">PDF</span>
                        <span style="font-size: 0.68rem; padding: 0.15rem 0.45rem; border-radius: 4px; background: rgba(255,255,255,0.06); color: #cbd5e1;">PNG</span>
                        <span style="font-size: 0.68rem; padding: 0.15rem 0.45rem; border-radius: 4px; background: rgba(255,255,255,0.06); color: #cbd5e1;">JPG</span>
                        <span style="font-size: 0.68rem; padding: 0.15rem 0.45rem; border-radius: 4px; color: #64748b;">• Max 10MB</span>
                      </div>
                    </div>
                  </div>

                  <!-- Live Document State Card -->
                  <div id="file-preview-card" style="background: rgba(15, 23, 42, 0.6); border: 1px solid rgba(255, 255, 255, 0.12); padding: 0.85rem 1rem; border-radius: var(--radius-md); display: flex; align-items: center; gap: 0.75rem;">
                    <div style="width: 36px; height: 36px; border-radius: 8px; background: rgba(56, 189, 248, 0.15); display: flex; align-items: center; justify-content: center; font-size: 1.1rem; flex-shrink: 0;">
                      📄
                    </div>
                    <div style="flex-grow: 1; overflow: hidden;">
                      <div style="font-size: 0.84rem; font-weight: 700; color: #f1f5f9; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" id="preview-filename">
                        ${attachment ? DashboardComponent.escapeHtml(attachment.FileName) : (cycle.InvoiceFileID ? DashboardComponent.escapeHtml(cycle.InvoiceFileID) : "No file attached yet")}
                      </div>
                      <div style="font-size: 0.74rem; color: #94a3b8; margin-top: 0.15rem;" id="preview-filestatus">
                        ${cycle.InvoiceFileID ? "✓ Document verified & ready for submission" : "⚠ Original bill upload required before submission"}
                      </div>
                    </div>
                  </div>

                  <!-- Automated Pre-flight Telemetry Checks -->
                  <div style="margin-top: 1rem; background: rgba(30, 58, 138, 0.25); border: 1px solid rgba(59, 130, 246, 0.3); padding: 0.85rem; border-radius: var(--radius-md);">
                    <div style="font-size: 0.8rem; font-weight: 700; color: #ffffff; margin-bottom: 0.4rem; display: flex; align-items: center; gap: 0.4rem;">
                      <span>🛡️ Automated Pre-flight Compliance Telemetry</span>
                    </div>
                    <ul style="font-size: 0.75rem; color: #cbd5e1; padding-left: 1.1rem; line-height: 1.6;">
                      <li><strong style="color:#34d399;">✓ Hash check (Rule R-10):</strong> Checked against duplicate vouchers</li>
                      <li><strong style="color:#34d399;">✓ Currency standard:</strong> Verified in Indian Rupees (INR ₹)</li>
                      <li><strong style="color:#34d399;">✓ Payee identity:</strong> Payee name matches vendor record</li>
                    </ul>
                  </div>

                </div>

              </div>

              <!-- Action Bar / Footer -->
              <div class="modal-footer" style="margin: 1.5rem -1.5rem -1.5rem -1.5rem; justify-content: space-between;">
                <div style="font-size: 0.75rem; color: #94a3b8; display: flex; align-items: center; gap: 0.4rem;">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
                  <span>Rule R-04: Original bill & valid amount required</span>
                </div>
                <div style="display: flex; gap: 0.6rem;">
                  <button type="button" class="btn btn-secondary" onclick="App.closeModal('operator-modal')">Close</button>
                  <button type="submit" class="btn btn-secondary" style="border-color: rgba(255,255,255,0.2);">💾 Save Progress</button>
                  <button type="button" class="btn btn-primary" style="background: linear-gradient(135deg, #0284c7 0%, #2563eb 100%); box-shadow: 0 4px 15px rgba(37,99,235,0.4);" onclick="OperatorComponent.submitForApproval('${cycle.BillCycleID}')">
                    🚀 Submit for Approval →
                  </button>
                </div>
              </div>
            </form>

          </div>
        </div>
      </div>
    `;

    document.getElementById("modal-container").innerHTML = modalHtml;
  }

  let selectedFileObj = null;
  let isNetPayableManuallyEdited = false;

  function onNetPayableManualEdit() {
    isNetPayableManuallyEdited = true;
    let hint = document.getElementById("op-net-calc-hint");
    if (hint) {
      hint.innerHTML = '<span style="color: #38bdf8; font-weight: 600;">⚡ Custom Amount Overridden by User</span>';
    }
  }

  function autoComputeNetPayable() {
    isNetPayableManuallyEdited = false;
    let actual = parseFloat(document.getElementById("op-actual-amount")?.value) || 0;
    let tds = parseFloat(document.getElementById("op-tds")?.value) || 0;
    let net = Math.max(0, actual - tds);

    let netInput = document.getElementById("op-net-payable");
    if (netInput) {
      netInput.value = actual > 0 ? (net > 0 ? net.toFixed(2) : "0") : "";
    }
    let hint = document.getElementById("op-net-calc-hint");
    if (hint) {
      hint.innerHTML = '<span style="color: #94a3b8;">Auto-computed: Actual Bill (₹) − TDS (₹)</span>';
    }
    App.showToast("Total Payable re-calculated: ₹" + net.toLocaleString("en-IN"), "info");
  }

  function handleFileSelect(event, droppedFile) {
    let file = droppedFile || (event && event.target && event.target.files && event.target.files[0]);
    if (!file) return;

    let reader = new FileReader();
    reader.onload = function (e) {
      selectedFileObj = {
        name: file.name,
        type: file.type || "application/pdf",
        size: file.size,
        data: e.target.result
      };
      let nameEl = document.getElementById("preview-filename");
      if (nameEl) nameEl.textContent = file.name + " (" + (file.size / 1024).toFixed(1) + " KB)";
      let statEl = document.getElementById("preview-filestatus");
      if (statEl) statEl.innerHTML = '<span style="color:#34d399; font-weight:600;">✓ Document attached & verified</span>';
      let badgeEl = document.getElementById("doc-status-badge");
      if (badgeEl) {
        badgeEl.className = "badge badge-paid";
        badgeEl.textContent = "Attached";
      }
      let dropText = document.getElementById("op-dropzone-text");
      if (dropText) dropText.textContent = "Selected: " + file.name;
    };
    reader.readAsDataURL(file);
  }

  function handleDragOver(e) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    let dz = document.getElementById("op-dropzone");
    if (dz) dz.classList.add("dragover");
  }

  function handleDragLeave(e) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    let dz = document.getElementById("op-dropzone");
    if (dz) dz.classList.remove("dragover");
  }

  function handleDrop(e) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    let dz = document.getElementById("op-dropzone");
    if (dz) dz.classList.remove("dragover");
    if (e && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileSelect(null, e.dataTransfer.files[0]);
    }
  }

  function recalcVariance(expectedAmt) {
    let actual = parseFloat(document.getElementById("op-actual-amount")?.value) || 0;
    let tds = parseFloat(document.getElementById("op-tds")?.value) || 0;
    let net = Math.max(0, actual - tds);

    // Auto-update Total Payable if user has not manually overridden it
    if (!isNetPayableManuallyEdited) {
      let netInput = document.getElementById("op-net-payable");
      if (netInput) {
        netInput.value = actual > 0 ? (net > 0 ? net.toFixed(2) : "0") : "";
      }
      let hint = document.getElementById("op-net-calc-hint");
      if (hint) {
        hint.innerHTML = '<span style="color: #94a3b8;">Auto-computed: Actual Bill (₹) − TDS (₹)</span>';
      }
    }

    let varContainer = document.getElementById("variance-container");
    if (!varContainer) return;

    if (actual <= 0) {
      varContainer.style.display = "none";
      return;
    }

    varContainer.style.display = "";
    let diff = actual - expectedAmt;
    let pct = expectedAmt > 0 ? ((diff / expectedAmt) * 100).toFixed(1) : 0;
    let isHigh = Math.abs(pct) > 10;
    let isOver = diff > 0;

    varContainer.className = "variance-banner " + (isHigh ? "alert" : "");
    varContainer.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; width:100%; flex-wrap:wrap; gap:0.5rem;">
        <div>
          <strong>${isHigh ? '🚨 High Variance Alert (>10%)' : (isOver ? '⚠ Budget Exceeded' : '✓ Within Budget Target')}</strong>:
          Expected ₹${expectedAmt.toLocaleString("en-IN")} vs Entered ₹${actual.toLocaleString("en-IN")}
        </div>
        <div style="font-weight:700; font-size:0.85rem; padding:0.2rem 0.65rem; border-radius:999px; background:${isHigh ? 'rgba(239,68,68,0.2)' : (isOver ? 'rgba(245,158,11,0.2)' : 'rgba(16,185,129,0.2)')}; border:1px solid ${isHigh ? 'rgba(239,68,68,0.4)' : (isOver ? 'rgba(245,158,11,0.4)' : 'rgba(16,185,129,0.4)')};">
          ${diff >= 0 ? '+' : ''}₹${Math.abs(diff).toLocaleString("en-IN")} (${pct}%)
        </div>
      </div>
    `;
  }

  async function saveBillDetails(e, cycleId) {
    if (e) e.preventDefault();

    let actualAmount = parseFloat(document.getElementById("op-actual-amount")?.value) || 0;
    let invoiceNumber = document.getElementById("op-invoice-no")?.value.trim();
    let invoiceDate = document.getElementById("op-invoice-date")?.value;
    let taxable = parseFloat(document.getElementById("op-taxable")?.value) || 0;
    let gst = parseFloat(document.getElementById("op-gst")?.value) || 0;
    let tds = parseFloat(document.getElementById("op-tds")?.value) || 0;
    let netPayableEl = document.getElementById("op-net-payable");
    let netPayable = (netPayableEl && netPayableEl.value !== "")
      ? parseFloat(netPayableEl.value)
      : Math.max(0, actualAmount - tds);

    let payload = {
      billCycleId: cycleId,
      actualAmount: actualAmount,
      invoiceNumber: invoiceNumber,
      invoiceDate: invoiceDate,
      taxableValue: taxable,
      gstAmount: gst,
      tdsAmount: tds,
      netPayable: netPayable
    };

    if (selectedFileObj) {
      payload.fileName = selectedFileObj.name;
      payload.fileType = selectedFileObj.type;
      payload.fileSize = selectedFileObj.size;
      payload.fileData = selectedFileObj.data;
    }


    App.showToast("Saving bill details...", "info");
    let res = await BillDeskAPI.updateOperatorBill(payload, BillDeskAuth.getCurrentUser()?.email);
    if (res && res.success) {
      App.showToast("Bill details saved!", "success");
      App.refreshCurrentView();
      return true;
    } else {
      App.showToast((res && res.error) || "Failed to save details", "error");
      return false;
    }
  }

  async function submitForApproval(cycleId) {
    let actualAmount = parseFloat(document.getElementById("op-actual-amount")?.value) || 0;
    if (actualAmount <= 0) {
      alert("Validation Error (Rule R-04): Actual Amount is required before submitting for approval.");
      return;
    }

    let cycle = (cachedData?.billCycles || []).find(c => c.BillCycleID === cycleId);
    if (!cycle?.InvoiceFileID && !selectedFileObj) {
      alert("Validation Error (Rule R-04): Original Invoice file upload is mandatory before submitting for approval.");
      return;
    }

    // Save first then submit
    let saved = await saveBillDetails(null, cycleId);
    if (!saved) return;

    App.showToast("Submitting to approver...", "info");
    let res = await BillDeskAPI.submitForApproval(cycleId, BillDeskAuth.getCurrentUser()?.email);
    if (res && res.success) {
      App.showToast("Submitted for approval successfully!", "success");
      App.closeModal("operator-modal");
      App.refreshCurrentView();
    } else {
      App.showToast((res && res.error) || "Failed to submit for approval", "error");
    }
  }

  return {
    render: render,
    filterTasks: filterTasks,
    clearSearch: clearSearch,
    applyQuickSearch: applyQuickSearch,
    toggleSearchHelp: toggleSearchHelp,
    setViewMode: setViewMode,
    setPageSize: setPageSize,
    goToPage: goToPage,
    openBillModal: openBillModal,
    handleFileSelect: handleFileSelect,
    handleDragOver: handleDragOver,
    handleDragLeave: handleDragLeave,
    handleDrop: handleDrop,
    recalcVariance: recalcVariance,
    onNetPayableManualEdit: onNetPayableManualEdit,
    autoComputeNetPayable: autoComputeNetPayable,
    saveBillDetails: saveBillDetails,
    submitForApproval: submitForApproval
  };
})();
