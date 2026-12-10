/**
 * BillDesk Payment Queue & Independent Confirmation (Maker-Checker)
 * Enforces Rule R-07 (Initiator cannot confirm their own attempt),
 * Rule R-08 (No overpayment), and partial payment tracking.
 */

const PaymentComponent = (function () {
  let cachedData = null;
  let viewMode = "card";
  try {
    viewMode = localStorage.getItem("billdesk_payment_view") || "card";
  } catch (e) {}
  let pageSize = 15;
  let currentPage = 1;
  let searchQuery = "";
  let filterSection = ""; // "", "confirm", "payable"

  const FIELD_ALIASES = {
    amount: "amount", amt: "amount", net: "amount", paid: "amount",
    company: "company", comp: "company", entity: "company",
    vendor: "vendor", payee: "vendor",
    period: "period", month: "period",
    status: "status", state: "status",
    utr: "utr", ref: "utr", maker: "maker"
  };

  async function render(container) {
    cachedData = (typeof BillDeskDataStore !== "undefined" && BillDeskDataStore.isLoaded) ? BillDeskDataStore.getData() : await BillDeskAPI.getInitialData();
    let cycles = cachedData.billCycles || [];
    let attempts = cachedData.paymentAttempts || [];

    let payableBills = cycles.filter(c => c.Status === "Approved" || c.Status === "PartiallyPaid");
    let pendingConfirmations = attempts.filter(a => a.ConfirmationState === "PendingConfirmation");

    let confirmTotal = pendingConfirmations.reduce((s, a) => s + (parseFloat(a.AmountPaid) || 0), 0);
    let payableTotal = payableBills.reduce((s, c) => s + (parseFloat(c.NetPayable) || 0), 0);

    container.innerHTML = `
      <div class="view-header rec-hero-header">
        <div class="view-title-group">
          <div class="rec-title-badge">💳 TREASURY &amp; MAKER-CHECKER</div>
          <h1>Payment Queue &amp; Independent Confirmation</h1>
          <p>Maker-Checker workflow: Initiate approved payments and verify with independent confirmation.</p>
        </div>
        <div class="view-actions">
          <span class="badge badge-pending" style="font-size:0.78rem; padding:0.4rem 0.8rem;">${payableBills.length} Approved Payables</span>
          <span class="badge badge-approved" style="font-size:0.78rem; padding:0.4rem 0.8rem;">${pendingConfirmations.length} Pending Confirmations</span>
        </div>
      </div>

      <div class="rec-kpi-strip">
        <div class="rec-kpi-card theme-amber">
          <div class="rec-kpi-icon">🔐</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Pending Confirmations</div>
            <div class="rec-kpi-value">${pendingConfirmations.length}</div>
            <div class="rec-kpi-sub">Rule R-07 Maker-Checker queue</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-purple">
          <div class="rec-kpi-icon">🧾</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Awaiting Verification</div>
            <div class="rec-kpi-value">₹${confirmTotal.toLocaleString("en-IN")}</div>
            <div class="rec-kpi-sub">Paid attempts pending checker</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-blue">
          <div class="rec-kpi-icon">💳</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Approved Payables</div>
            <div class="rec-kpi-value">${payableBills.length}</div>
            <div class="rec-kpi-sub">Ready for bank payout</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-emerald">
          <div class="rec-kpi-icon">💰</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Net Outstanding</div>
            <div class="rec-kpi-value">₹${payableTotal.toLocaleString("en-IN")}</div>
            <div class="rec-kpi-sub">Total approved payable balance</div>
          </div>
        </div>
      </div>

      <div class="table-card rec-main-shell">
        <div class="table-toolbar rec-toolbar">
          <div class="rec-search-cluster">
            <div class="search-box rec-search-box">
              <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" id="pay-search" class="search-input rec-smart-input" value="${DashboardComponent.escapeHtml(searchQuery)}" placeholder="Smart search: vendor, UTR, >10000, <=50k, <>partially, 10k..1L..." oninput="PaymentComponent.filterQueue(true)">
              <button type="button" id="pay-search-clear" class="rec-search-clear" style="${searchQuery ? "" : "display:none;"}" onclick="PaymentComponent.clearSearch()" title="Clear search">✕</button>
              <button type="button" class="rec-search-help-btn" onclick="PaymentComponent.toggleSearchHelp()" title="Smart Search Operators">?</button>
            </div>
            <div class="rec-quick-chips">
              <span class="rec-chips-label">⚡ Smart:</span>
              <button type="button" class="rec-chip-btn" onclick="PaymentComponent.applyQuickSearch('> 10000')">&gt; 10,000</button>
              <button type="button" class="rec-chip-btn" onclick="PaymentComponent.applyQuickSearch('< 50k')">&lt; 50k</button>
              <button type="button" class="rec-chip-btn" onclick="PaymentComponent.applyQuickSearch('10k..1L')">10k..1L</button>
              <button type="button" class="rec-chip-btn" onclick="PaymentComponent.applyQuickSearch('status = PartiallyPaid')">= PartiallyPaid</button>
            </div>
            <div id="pay-search-help-pop" class="rec-search-help-pop" style="display:none;">
              <div class="rec-help-title">🧠 Intelligent Search Operators</div>
              <div class="rec-help-grid">
                <div><code>&gt; 10000</code> / <code>&lt; 50k</code></div><span>Net Outstanding / Paid greater or less than</span>
                <div><code>10k..1L</code></div><span>Amount range (supports k, L, cr)</span>
                <div><code>= PartiallyPaid</code> / <code>&lt;&gt; gretex</code></div><span>Exact match or exclude text</span>
                <div><code>utr = HDFC123</code> / <code>company = gretex</code></div><span>Filter by UTR, Maker, Company, Vendor</span>
              </div>
            </div>
          </div>

          <div class="rec-toolbar-right">
            <select id="pay-filter-section" class="form-select rec-select" onchange="PaymentComponent.filterQueue(true)">
              <option value="" ${filterSection === "" ? "selected" : ""}>All Queues</option>
              <option value="confirm" ${filterSection === "confirm" ? "selected" : ""}>Confirmations Only</option>
              <option value="payable" ${filterSection === "payable" ? "selected" : ""}>Approved Payables Only</option>
            </select>

            <div class="rec-pagesize-wrap" title="Entries per page">
              <span class="rec-pagesize-label">Show</span>
              <select id="pay-page-size" class="form-select rec-select rec-select-compact" onchange="PaymentComponent.setPageSize(this.value)">
                <option value="15" ${pageSize === 15 ? "selected" : ""}>15</option>
                <option value="20" ${pageSize === 20 ? "selected" : ""}>20</option>
                <option value="50" ${pageSize === 50 ? "selected" : ""}>50</option>
                <option value="100" ${pageSize === 100 ? "selected" : ""}>100</option>
                <option value="200" ${pageSize === 200 ? "selected" : ""}>200</option>
                <option value="all" ${pageSize === "all" ? "selected" : ""}>All</option>
              </select>
            </div>

            <div class="rec-view-switcher" role="group" aria-label="View mode">
              <button type="button" id="pay-btn-card" class="rec-view-btn ${viewMode === "card" ? "active" : ""}" onclick="PaymentComponent.setViewMode('card')">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
                <span>Cards</span>
              </button>
              <button type="button" id="pay-btn-table" class="rec-view-btn ${viewMode === "table" ? "active" : ""}" onclick="PaymentComponent.setViewMode('table')">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                <span>Table</span>
              </button>
            </div>
          </div>
        </div>

        <div id="pay-results-meta" class="rec-results-meta"></div>
        <div id="pay-content-area"></div>
        <div id="pay-pagination-bar" class="rec-pagination-bar"></div>
      </div>
    `;

    renderPaymentContent();
  }

  function renderPaymentContent() {
    let cycles = (cachedData && cachedData.billCycles) ? cachedData.billCycles : [];
    let attempts = (cachedData && cachedData.paymentAttempts) ? cachedData.paymentAttempts : [];
    let currentUser = BillDeskAuth.getCurrentUser();

    let parsed = BillDeskSmartUI.parseQuery(searchQuery, FIELD_ALIASES, "amount");

    let pendingConfirmations = (filterSection === "payable" ? [] : attempts.filter(a => a.ConfirmationState === "PendingConfirmation"))
      .filter(a => {
        if (!parsed.conditions.length && !parsed.textTokens.length) return true;
        let cycle = cycles.find(c => c.BillCycleID === a.BillCycleID);
        let billName = cycle ? cycle.BillName : "Bill";
        let amt = parseFloat(a.AmountPaid) || 0;
        let numFields = { amount: amt };
        let textFields = { vendor: a.PayeeName, utr: a.BankReference, maker: a.InitiatorUserID, status: "pendingconfirmation", bill: billName };
        let allText = [billName, a.PayeeName, a.BankReference, a.InitiatorUserID, "pendingconfirmation"].filter(Boolean).join(" ");
        return BillDeskSmartUI.matchesQuery(parsed, numFields, textFields, allText);
      });

    let payableBills = (filterSection === "confirm" ? [] : cycles.filter(c => c.Status === "Approved" || c.Status === "PartiallyPaid"))
      .filter(c => {
        if (!parsed.conditions.length && !parsed.textTokens.length) return true;
        let amt = parseFloat(c.NetPayable) || 0;
        let period = DashboardComponent.formatPeriod(c.PeriodKey) || "";
        let numFields = { amount: amt };
        let textFields = { company: c.CompanyName, vendor: c.VendorName, period, status: c.Status, bill: c.BillName };
        let allText = [c.BillName, c.VendorName, c.CompanyName, period, c.Status].filter(Boolean).join(" ");
        return BillDeskSmartUI.matchesQuery(parsed, numFields, textFields, allText);
      });

    // Combine into unified list for 15/20/50/100/200/All pagination
    let unified = [
      ...pendingConfirmations.map(a => ({ kind: "confirm", item: a })),
      ...payableBills.map(c => ({ kind: "payable", item: c }))
    ];

    let total = unified.length;
    let effectiveSize = pageSize === "all" ? Math.max(total, 1) : (parseInt(pageSize, 10) || 15);
    let totalPages = pageSize === "all" ? 1 : Math.max(1, Math.ceil(total / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    let startIdx = pageSize === "all" ? 0 : (currentPage - 1) * effectiveSize;
    let endIdx = pageSize === "all" ? total : Math.min(startIdx + effectiveSize, total);
    let pageItems = unified.slice(startIdx, endIdx);

    BillDeskSmartUI.renderMetaPills("pay-results-meta", total, startIdx, endIdx, viewMode, parsed, "payment items");

    let area = document.getElementById("pay-content-area");
    if (!area) return;

    if (pageItems.length === 0) {
      area.innerHTML = `<div class="rec-empty-state"><div class="rec-empty-icon">💳</div><h3>No payment items matched</h3><p>No pending confirmations or approved payables match your current filters.</p></div>`;
      BillDeskSmartUI.renderPagination("pay-pagination-bar", total, currentPage, totalPages, pageSize, "PaymentComponent.goToPage");
      return;
    }

    if (viewMode === "card") {
      area.innerHTML = `<div id="pay-cards-container" class="rec-cards-grid">${pageItems.map((entry, idx) => {
        if (entry.kind === "confirm") {
          let a = entry.item;
          let cycle = cycles.find(c => c.BillCycleID === a.BillCycleID);
          let isSameUser = (currentUser && a.InitiatorUserID && currentUser.email.toLowerCase() === a.InitiatorUserID.toLowerCase());
          return `
            <article class="rec-3d-card" style="--rec-accent:#f59e0b; --rec-accent2:#fbbf24; --rec-glow:rgba(245,158,11,0.32); --rec-soft:rgba(245,158,11,0.14); --rec-border:rgba(245,158,11,0.42); animation-delay:${Math.min(idx, 12) * 28}ms;">
              <div class="rec-card-topbar"></div>
              <div class="rec-card-ambient"></div>
              <div class="rec-card-head">
                <div class="rec-card-cat-wrap">
                  <span class="rec-card-icon-orb">🔐</span>
                  <span class="rec-card-cat-pill">Maker-Checker R-07</span>
                </div>
                <div class="rec-card-badges">
                  <span class="rec-status-pill is-paused"><span class="rec-status-dot"></span>Verify Payment</span>
                </div>
              </div>
              <div class="rec-card-title-block">
                <h3 class="rec-card-title">${DashboardComponent.escapeHtml(cycle ? cycle.BillName : "Bill")}</h3>
                <div class="rec-card-sub-tags">
                  <span class="rec-loc-chip">🏷️ ${DashboardComponent.escapeHtml(a.PayeeName)}</span>
                  <span class="rec-uid-chip">${DashboardComponent.escapeHtml(a.BankReference || "-")}</span>
                </div>
              </div>
              <div class="rec-card-amount-box">
                <div>
                  <div class="rec-amount-label">Amount Paid</div>
                  <div class="rec-amount-val">₹${(parseFloat(a.AmountPaid) || 0).toLocaleString("en-IN")}</div>
                </div>
                <div class="rec-period-chip">
                  <span>Payment Date</span>
                  <strong>${DashboardComponent.formatDate(a.PaymentDate)}</strong>
                </div>
              </div>
              <div class="rec-card-details">
                <div class="rec-detail-row">
                  <span class="rec-detail-k">👤 Maker</span>
                  <span class="rec-detail-v">${DashboardComponent.escapeHtml(a.InitiatorUserID || "-")}</span>
                </div>
              </div>
              <div class="rec-card-actions">
                ${isSameUser
                  ? `<span class="badge badge-incomplete" style="width:100%; justify-content:center; padding:0.5rem;">Awaiting Different Confirmer (R-07)</span>`
                  : `<button class="btn btn-sm rec-action-gen" onclick="PaymentComponent.openConfirmModal('${a.PaymentAttemptID}')">✅ Verify &amp; Confirm</button>`
                }
              </div>
            </article>
          `;
        } else {
          let c = entry.item;
          let isPartial = c.Status === "PartiallyPaid";
          let accent = isPartial ? "#a855f7" : "#10b981";
          let accent2 = isPartial ? "#c084fc" : "#34d399";
          let glow = isPartial ? "rgba(168,85,247,0.32)" : "rgba(16,185,129,0.32)";
          let soft = isPartial ? "rgba(168,85,247,0.14)" : "rgba(16,185,129,0.14)";
          let border = isPartial ? "rgba(168,85,247,0.42)" : "rgba(16,185,129,0.42)";
          return `
            <article class="rec-3d-card" style="--rec-accent:${accent}; --rec-accent2:${accent2}; --rec-glow:${glow}; --rec-soft:${soft}; --rec-border:${border}; animation-delay:${Math.min(idx, 12) * 28}ms;">
              <div class="rec-card-topbar"></div>
              <div class="rec-card-ambient"></div>
              <div class="rec-card-head">
                <div class="rec-card-cat-wrap">
                  <span class="rec-card-icon-orb">💳</span>
                  <span class="rec-card-cat-pill">${DashboardComponent.escapeHtml(DashboardComponent.formatPeriod(c.PeriodKey))}</span>
                </div>
                <div class="rec-card-badges">${DashboardComponent.renderStatusBadge(c.Status)}</div>
              </div>
              <div class="rec-card-title-block">
                <h3 class="rec-card-title">${DashboardComponent.escapeHtml(c.BillName)}</h3>
                <div class="rec-card-sub-tags">
                  <span class="rec-loc-chip">🏷️ ${DashboardComponent.escapeHtml(c.VendorName || "-")}</span>
                </div>
              </div>
              <div class="rec-card-amount-box">
                <div>
                  <div class="rec-amount-label">Net Outstanding</div>
                  <div class="rec-amount-val">₹${(parseFloat(c.NetPayable) || 0).toLocaleString("en-IN")}</div>
                </div>
                <div class="rec-period-chip">
                  <span>Due Date</span>
                  <strong>${DashboardComponent.formatDate(c.DueDate)}</strong>
                </div>
              </div>
              <div class="rec-card-details">
                <div class="rec-detail-row">
                  <span class="rec-detail-k">🏢 Company</span>
                  <span class="rec-detail-v">${DashboardComponent.escapeHtml(c.CompanyName || "-")}</span>
                </div>
              </div>
              <div class="rec-card-actions">
                <button class="btn btn-sm rec-action-gen" onclick="PaymentComponent.openPayModal('${c.BillCycleID}')">
                  💳 Record Payment
                </button>
              </div>
            </article>
          `;
        }
      }).join("")}</div>`;
      BillDeskSmartUI.bindCardHover("pay-cards-container");
    } else {
      area.innerHTML = `
        <div class="table-responsive">
          <table class="data-table rec-colorful-table">
            <thead>
              <tr>
                <th>Queue Type</th>
                <th>Bill / Payee</th>
                <th>Company / Maker</th>
                <th>Period / Date</th>
                <th>Amount</th>
                <th>Ref / Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${pageItems.map(entry => {
                if (entry.kind === "confirm") {
                  let a = entry.item;
                  let cycle = cycles.find(c => c.BillCycleID === a.BillCycleID);
                  let isSameUser = (currentUser && a.InitiatorUserID && currentUser.email.toLowerCase() === a.InitiatorUserID.toLowerCase());
                  return `
                    <tr style="--row-accent:#f59e0b;">
                      <td class="rec-table-accent-cell"><span class="badge badge-pending">🔐 Confirmation</span></td>
                      <td>
                        <strong style="color:#f8fafc;">${DashboardComponent.escapeHtml(cycle ? cycle.BillName : "Bill")}</strong>
                        <div style="font-size:0.75rem; color:var(--slate-400);">${DashboardComponent.escapeHtml(a.PayeeName)}</div>
                      </td>
                      <td><span class="badge badge-draft">${DashboardComponent.escapeHtml(a.InitiatorUserID)}</span></td>
                      <td>${DashboardComponent.formatDate(a.PaymentDate)}</td>
                      <td><strong style="color:#fbbf24;">₹${(parseFloat(a.AmountPaid) || 0).toLocaleString("en-IN")}</strong></td>
                      <td><code>${DashboardComponent.escapeHtml(a.BankReference)}</code></td>
                      <td>
                        ${isSameUser
                          ? `<span class="badge badge-incomplete">Awaiting Checker</span>`
                          : `<button class="btn btn-sm btn-success" onclick="PaymentComponent.openConfirmModal('${a.PaymentAttemptID}')">Verify &amp; Confirm</button>`
                        }
                      </td>
                    </tr>
                  `;
                } else {
                  let c = entry.item;
                  return `
                    <tr style="--row-accent:#10b981;">
                      <td class="rec-table-accent-cell"><span class="badge badge-approved">💳 Payable</span></td>
                      <td>
                        <strong style="color:#f8fafc;">${DashboardComponent.escapeHtml(c.BillName)}</strong>
                        <div style="font-size:0.75rem; color:var(--slate-400);">${DashboardComponent.escapeHtml(c.VendorName)}</div>
                      </td>
                      <td>${DashboardComponent.escapeHtml(c.CompanyName || "-")}</td>
                      <td>${DashboardComponent.formatPeriod(c.PeriodKey)} • ${DashboardComponent.formatDate(c.DueDate)}</td>
                      <td><strong style="color:#34d399;">₹${(parseFloat(c.NetPayable) || 0).toLocaleString("en-IN")}</strong></td>
                      <td>${DashboardComponent.renderStatusBadge(c.Status)}</td>
                      <td>
                        <button class="btn btn-sm rec-action-gen" style="padding:0.35rem 0.75rem;" onclick="PaymentComponent.openPayModal('${c.BillCycleID}')">
                          💳 Record Payment
                        </button>
                      </td>
                    </tr>
                  `;
                }
              }).join("")}
            </tbody>
          </table>
        </div>
      `;
    }

    BillDeskSmartUI.renderPagination("pay-pagination-bar", total, currentPage, totalPages, pageSize, "PaymentComponent.goToPage");
  }

  function filterQueue(resetPage = true) {
    searchQuery = document.getElementById("pay-search")?.value || "";
    filterSection = document.getElementById("pay-filter-section")?.value || "";
    let clearBtn = document.getElementById("pay-search-clear");
    if (clearBtn) clearBtn.style.display = searchQuery ? "" : "none";
    if (resetPage) currentPage = 1;
    renderPaymentContent();
  }

  function clearSearch() {
    searchQuery = "";
    let input = document.getElementById("pay-search");
    if (input) { input.value = ""; input.focus(); }
    let clearBtn = document.getElementById("pay-search-clear");
    if (clearBtn) clearBtn.style.display = "none";
    currentPage = 1;
    renderPaymentContent();
  }

  function applyQuickSearch(expr) {
    let input = document.getElementById("pay-search");
    if (!input) return;
    let cur = input.value.trim();
    input.value = cur.includes(expr) ? cur.replace(expr, "").replace(/\s+/g, " ").trim() : (cur ? `${cur} ${expr}` : expr);
    filterQueue(true);
    input.focus();
  }

  function toggleSearchHelp() {
    let pop = document.getElementById("pay-search-help-pop");
    if (pop) pop.style.display = pop.style.display === "none" ? "block" : "none";
  }

  function setViewMode(mode) {
    if (mode !== "card" && mode !== "table") return;
    viewMode = mode;
    try { localStorage.setItem("billdesk_payment_view", mode); } catch (e) {}
    document.getElementById("pay-btn-card")?.classList.toggle("active", mode === "card");
    document.getElementById("pay-btn-table")?.classList.toggle("active", mode === "table");
    renderPaymentContent();
  }

  function setPageSize(val) {
    pageSize = val === "all" ? "all" : (parseInt(val, 10) || 15);
    currentPage = 1;
    renderPaymentContent();
  }

  function goToPage(page) {
    currentPage = page;
    renderPaymentContent();
    document.querySelector(".rec-main-shell")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function openPayModal(cycleId) {
    let cycle = (cachedData?.billCycles || []).find(c => c.BillCycleID === cycleId);
    if (!cycle) return;

    let bankAccounts = (cachedData?.bankAccounts || []).filter(b => b.IsActive);
    let netOutstanding = parseFloat(cycle.NetPayable) || 0;

    let modalHtml = `
      <div class="modal-backdrop active" id="payment-modal">
        <div class="modal-dialog">
          <div class="modal-header">
            <div>
              <div class="modal-title">Initiate Payment: ${DashboardComponent.escapeHtml(cycle.BillName)}</div>
              <div style="font-size:0.8rem; color:var(--slate-500);">Net Payable Outstanding: ₹${netOutstanding.toLocaleString("en-IN")}</div>
            </div>
            <button class="modal-close-btn" onclick="App.closeModal('payment-modal')">&times;</button>
          </div>
          <div class="modal-body">
            <form id="pay-form" onsubmit="PaymentComponent.submitPaymentInitiation(event, '${cycle.BillCycleID}', ${netOutstanding})">
              
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Payment Amount (₹) *</label>
                  <input type="number" id="pay-amount" class="form-control" required step="0.01" max="${netOutstanding}" value="${netOutstanding}">
                  <div class="form-hint">Rule R-08: Partial payment permitted; cannot exceed net outstanding.</div>
                </div>
                <div class="form-group">
                  <label class="form-label">Payment Date *</label>
                  <input type="date" id="pay-date" class="form-control" required value="${new Date().toISOString().slice(0, 10)}">
                </div>
              </div>

              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Bank UTR / Transaction Reference # *</label>
                  <input type="text" id="pay-ref" class="form-control" required placeholder="e.g. CMS2948019481">
                </div>
                <div class="form-group">
                  <label class="form-label">Deduct from Bank Account *</label>
                  <select id="pay-bank" class="form-select" required>
                    <option value="">Select Account</option>
                    ${bankAccounts.map(b => `<option value="${b.BankAccountID}">${DashboardComponent.escapeHtml(b.AccountLabel)} (Usable: ₹${(parseFloat(b.UsableBalance) || 0).toLocaleString("en-IN")})</option>`).join("")}
                  </select>
                </div>
              </div>

              <div class="form-group">
                <label class="form-label">Beneficiary / Payee Name</label>
                <input type="text" id="pay-payee" class="form-control" value="${DashboardComponent.escapeHtml(cycle.VendorName)}">
              </div>

              <div class="form-group">
                <label class="form-label">Payment Screenshot / UTR Receipt Proof *</label>
                <input type="file" id="pay-proof-file" class="form-control" accept=".png,.jpg,.jpeg,.pdf">
                <div class="form-hint">Required for independent confirmer verification.</div>
              </div>

              <div class="modal-footer" style="margin: 1.5rem -1.5rem -1.5rem -1.5rem;">
                <button type="button" class="btn btn-secondary" onclick="App.closeModal('payment-modal')">Cancel</button>
                <button type="submit" class="btn btn-success">Submit for Independent Confirmation →</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    `;

    document.getElementById("modal-container").innerHTML = modalHtml;
  }

  async function submitPaymentInitiation(e, cycleId, netOutstanding) {
    e.preventDefault();

    let amountPaid = parseFloat(document.getElementById("pay-amount").value) || 0;
    let paymentDate = document.getElementById("pay-date").value;
    let bankRef = document.getElementById("pay-ref").value.trim();
    let bankAccountId = document.getElementById("pay-bank").value;
    let payeeName = document.getElementById("pay-payee").value.trim();
    let fileInput = document.getElementById("pay-proof-file");

    if (amountPaid <= 0 || amountPaid > netOutstanding) {
      alert(`Invalid Amount: Payment must be between ₹1 and ₹${netOutstanding.toLocaleString("en-IN")}`);
      return;
    }

    let payload = {
      billCycleId: cycleId,
      amountPaid: amountPaid,
      paymentDate: paymentDate,
      bankReference: bankRef,
      bankAccountId: bankAccountId,
      payeeName: payeeName,
      proofFileName: fileInput?.files[0]?.name || "payment_proof.pdf"
    };

    let file = fileInput?.files[0];
    if (file) {
      let reader = new FileReader();
      reader.onload = async function (ev) {
        payload.proofFileName = file.name;
        payload.proofFileType = file.type || "application/pdf";
        payload.proofFileData = ev.target.result;

        App.showToast("Submitting payment initiation & uploading proof...", "info");
        let res = await BillDeskAPI.initiatePayment(payload, BillDeskAuth.getCurrentUser()?.email);

        if (res && res.success) {
          App.showToast("Payment initiated! Sent to independent confirmation queue.", "success");
          App.closeModal("payment-modal");
          App.refreshCurrentView();
        } else {
          App.showToast((res && res.error) || "Failed to initiate payment", "error");
        }
      };
      reader.readAsDataURL(file);
      return;
    }

    App.showToast("Submitting payment initiation...", "info");
    let res = await BillDeskAPI.initiatePayment(payload, BillDeskAuth.getCurrentUser()?.email);

    if (res && res.success) {
      App.showToast("Payment initiated! Sent to independent confirmation queue.", "success");
      App.closeModal("payment-modal");
      App.refreshCurrentView();
    } else {
      App.showToast((res && res.error) || "Failed to initiate payment", "error");
    }
  }


  function openConfirmModal(attemptId) {
    let attempt = (cachedData?.paymentAttempts || []).find(a => a.PaymentAttemptID === attemptId);
    if (!attempt) return;

    let cycle = (cachedData?.billCycles || []).find(c => c.BillCycleID === attempt.BillCycleID);
    let bank = (cachedData?.bankAccounts || []).find(b => b.BankAccountID === attempt.BankAccountID);

    let modalHtml = `
      <div class="modal-backdrop active" id="confirm-modal">
        <div class="modal-dialog">
          <div class="modal-header">
            <div>
              <div class="modal-title">Independent Payment Confirmation</div>
              <div style="font-size:0.8rem; color:var(--slate-500);">Maker-Checker Verification (Rule R-07)</div>
            </div>
            <button class="modal-close-btn" onclick="App.closeModal('confirm-modal')">&times;</button>
          </div>
          <div class="modal-body">
            
            <table style="width:100%; font-size:0.85rem; border-collapse:collapse; margin-bottom:1rem;">
              <tr style="border-bottom:1px solid var(--slate-200); height:32px;">
                <td style="color:var(--slate-500);">Bill Name:</td>
                <td style="font-weight:600; text-align:right;">${DashboardComponent.escapeHtml(cycle ? cycle.BillName : "-")}</td>
              </tr>
              <tr style="border-bottom:1px solid var(--slate-200); height:32px;">
                <td style="color:var(--slate-500);">Beneficiary Payee:</td>
                <td style="font-weight:600; text-align:right;">${DashboardComponent.escapeHtml(attempt.PayeeName)}</td>
              </tr>
              <tr style="border-bottom:1px solid var(--slate-200); height:32px;">
                <td style="color:var(--slate-500);">Initiator (Maker):</td>
                <td style="font-weight:600; text-align:right;">${DashboardComponent.escapeHtml(attempt.InitiatorUserID)}</td>
              </tr>
              <tr style="border-bottom:1px solid var(--slate-200); height:32px;">
                <td style="color:var(--slate-500);">Bank UTR Reference:</td>
                <td style="font-weight:600; text-align:right;"><code>${DashboardComponent.escapeHtml(attempt.BankReference)}</code></td>
              </tr>
              <tr style="border-bottom:1px solid var(--slate-200); height:32px;">
                <td style="color:var(--slate-500);">Debit Account:</td>
                <td style="font-weight:600; text-align:right;">${DashboardComponent.escapeHtml(bank ? bank.AccountLabel : "Primary Account")}</td>
              </tr>
              <tr style="border-bottom:1px solid var(--slate-200); height:32px;">
                <td style="color:var(--slate-500);">Payment Proof File:</td>
                <td style="font-weight:600; text-align:right;"><span class="badge badge-paid">${DashboardComponent.escapeHtml(attempt.ProofFileID || "UTR_Receipt.pdf")}</span></td>
              </tr>
              <tr style="height:40px; background:rgba(30, 58, 138, 0.35);">
                <td style="font-weight:700; color:#38bdf8; padding-left:0.5rem;">Amount to Confirm:</td>
                <td style="font-weight:700; color:#38bdf8; text-align:right; padding-right:0.5rem; font-size:1.15rem;">₹${(parseFloat(attempt.AmountPaid) || 0).toLocaleString("en-IN")}</td>
              </tr>
            </table>

            <div class="form-group">
              <label class="form-label">Remarks / Rejection Reason (Required if failing attempt)</label>
              <textarea id="confirm-reason" class="form-control" rows="2" placeholder="e.g. UTR verified in bank statement debit entries."></textarea>
            </div>

            <div class="modal-footer" style="margin: 1.5rem -1.5rem -1.5rem -1.5rem;">
              <button type="button" class="btn btn-secondary" onclick="App.closeModal('confirm-modal')">Close</button>
              <button type="button" class="btn btn-danger" onclick="PaymentComponent.executeConfirmation('${attempt.PaymentAttemptID}', 'Failed')">
                Fail / Reject Attempt
              </button>
              <button type="button" class="btn btn-success" onclick="PaymentComponent.executeConfirmation('${attempt.PaymentAttemptID}', 'Confirmed')">
                ✓ Confirm & Settle Payment
              </button>
            </div>

          </div>
        </div>
      </div>
    `;

    document.getElementById("modal-container").innerHTML = modalHtml;
  }

  async function executeConfirmation(attemptId, decision) {
    let reason = document.getElementById("confirm-reason")?.value.trim() || "";
    if (decision === "Failed" && !reason) {
      alert("Please provide a reason when failing a payment attempt.");
      return;
    }

    App.showToast(`Recording confirmation as ${decision}...`, "info");
    let res = await BillDeskAPI.confirmPayment(
      attemptId,
      decision,
      reason,
      BillDeskAuth.getCurrentUser()?.email
    );

    if (res && res.success) {
      App.showToast(`Payment attempt successfully ${decision}!`, "success");
      App.closeModal("confirm-modal");
      App.refreshCurrentView();
    } else {
      App.showToast((res && res.error) || "Confirmation failed", "error");
    }
  }

  return {
    render: render,
    filterQueue: filterQueue,
    clearSearch: clearSearch,
    applyQuickSearch: applyQuickSearch,
    toggleSearchHelp: toggleSearchHelp,
    setViewMode: setViewMode,
    setPageSize: setPageSize,
    goToPage: goToPage,
    openPayModal: openPayModal,
    submitPaymentInitiation: submitPaymentInitiation,
    openConfirmModal: openConfirmModal,
    executeConfirmation: executeConfirmation
  };
})();
