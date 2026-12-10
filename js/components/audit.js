/**
 * BillDesk Audit Trail & Global Search Component
 * FR-028 (Audit events), FR-029 (Search across bills/vendors), Rule R-14 (Retention).
 */

const AuditComponent = (function () {
  let cachedLogs = [];
  let viewMode = "card";
  try {
    viewMode = localStorage.getItem("billdesk_audit_view") || "card";
  } catch (e) {}
  let pageSize = 15;
  let currentPage = 1;
  let searchQuery = "";
  let filterType = "";

  const FIELD_ALIASES = {
    actor: "actor", email: "actor", user: "actor",
    action: "action", event: "action",
    type: "type", recordtype: "type",
    id: "recid", recordid: "recid",
    reason: "reason"
  };

  function getAuditTheme(actionStr) {
    let a = (actionStr || "").toLowerCase();
    if (a.includes("reject") || a.includes("return") || a.includes("delete") || a.includes("fail")) {
      return { icon: "🚨", accent: "#f43f5e", accent2: "#fb7185", glow: "rgba(244,63,94,0.3)", bgSoft: "rgba(244,63,94,0.14)", border: "rgba(244,63,94,0.42)" };
    }
    if (a.includes("approve") || a.includes("confirm") || a.includes("paid") || a.includes("create") || a.includes("generate")) {
      return { icon: "✅", accent: "#10b981", accent2: "#34d399", glow: "rgba(16,185,129,0.3)", bgSoft: "rgba(16,185,129,0.14)", border: "rgba(16,185,129,0.42)" };
    }
    if (a.includes("login") || a.includes("logout") || a.includes("auth")) {
      return { icon: "🔐", accent: "#06b6d4", accent2: "#38bdf8", glow: "rgba(6,182,212,0.3)", bgSoft: "rgba(6,182,212,0.14)", border: "rgba(6,182,212,0.42)" };
    }
    if (a.includes("update") || a.includes("edit") || a.includes("save")) {
      return { icon: "✏️", accent: "#f59e0b", accent2: "#fbbf24", glow: "rgba(245,158,11,0.3)", bgSoft: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.42)" };
    }
    return { icon: "📜", accent: "#8b5cf6", accent2: "#a78bfa", glow: "rgba(139,92,246,0.3)", bgSoft: "rgba(139,92,246,0.14)", border: "rgba(139,92,246,0.42)" };
  }

  async function render(container) {
    cachedLogs = await BillDeskAPI.getAuditLogs();

    let uniqueActors = new Set(cachedLogs.map(l => (l && l.ActorEmail) || "System")).size;
    let uniqueTypes = [...new Set(cachedLogs.map(l => (l && l.RecordType) || "").filter(Boolean))].sort();
    let latestTime = cachedLogs[0] ? DashboardComponent.formatDateTime(cachedLogs[0].Timestamp) : "No events";

    container.innerHTML = `
      <div class="view-header rec-hero-header">
        <div class="view-title-group">
          <div class="rec-title-badge">📜 GOVERNANCE &amp; AUDIT LOGS</div>
          <h1>Audit Trail &amp; Search</h1>
          <p>Immutable record of system events, logins, approvals, payment attempts, and user actions.</p>
        </div>
        <div class="view-actions">
          <button class="btn btn-secondary rec-btn-glass" onclick="App.refreshCurrentView()">
            🔄 Refresh Logs
          </button>
        </div>
      </div>

      <div class="rec-kpi-strip">
        <div class="rec-kpi-card theme-purple">
          <div class="rec-kpi-icon">📜</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Total Logged Events</div>
            <div class="rec-kpi-value">${cachedLogs.length}</div>
            <div class="rec-kpi-sub">Immutable governance trail</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-blue">
          <div class="rec-kpi-icon">👥</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Active Actors</div>
            <div class="rec-kpi-value">${uniqueActors}</div>
            <div class="rec-kpi-sub">Distinct users &amp; system</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-emerald">
          <div class="rec-kpi-icon">🗂️</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Record Types</div>
            <div class="rec-kpi-value">${uniqueTypes.length}</div>
            <div class="rec-kpi-sub">Tracked entity modules</div>
          </div>
        </div>
        <div class="rec-kpi-card theme-amber">
          <div class="rec-kpi-icon">🕒</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Latest Activity</div>
            <div class="rec-kpi-value" style="font-size:1rem;">${DashboardComponent.escapeHtml(latestTime)}</div>
            <div class="rec-kpi-sub">Most recent timestamp (IST)</div>
          </div>
        </div>
      </div>

      <div class="table-card rec-main-shell">
        <div class="table-toolbar rec-toolbar">
          <div class="rec-search-cluster">
            <div class="search-box rec-search-box">
              <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" id="audit-search" class="search-input rec-smart-input" value="${DashboardComponent.escapeHtml(searchQuery)}" placeholder="Smart search: actor, action, =LOGIN, <>System, type=BillCycle..." oninput="AuditComponent.filterLogs(true)">
              <button type="button" id="audit-search-clear" class="rec-search-clear" style="${searchQuery ? "" : "display:none;"}" onclick="AuditComponent.clearSearch()" title="Clear search">✕</button>
              <button type="button" class="rec-search-help-btn" onclick="AuditComponent.toggleSearchHelp()" title="Smart Search Operators">?</button>
            </div>
            <div class="rec-quick-chips">
              <span class="rec-chips-label">⚡ Smart:</span>
              <button type="button" class="rec-chip-btn" onclick="AuditComponent.applyQuickSearch('<> System')">&lt;&gt; System</button>
              <button type="button" class="rec-chip-btn" onclick="AuditComponent.applyQuickSearch('action = Login')">= Login</button>
              <button type="button" class="rec-chip-btn" onclick="AuditComponent.applyQuickSearch('Approve')">Approve</button>
              <button type="button" class="rec-chip-btn" onclick="AuditComponent.applyQuickSearch('Payment')">Payment</button>
            </div>
            <div id="audit-search-help-pop" class="rec-search-help-pop" style="display:none;">
              <div class="rec-help-title">🧠 Intelligent Search Operators</div>
              <div class="rec-help-grid">
                <div><code>&lt;&gt; System</code> / <code>!= Login</code></div><span>Exclude matching logs</span>
                <div><code>actor = anup</code></div><span>Filter by Actor Email</span>
                <div><code>action = Approve</code></div><span>Filter by Action name</span>
                <div><code>type = BillCycle</code></div><span>Filter by Record Type</span>
              </div>
            </div>
          </div>

          <div class="rec-toolbar-right">
            <select id="audit-filter-type" class="form-select rec-select" onchange="AuditComponent.filterLogs(true)">
              <option value="" ${filterType === "" ? "selected" : ""}>All Record Types</option>
              ${uniqueTypes.map(t => `<option value="${DashboardComponent.escapeHtml(t)}" ${filterType === t ? "selected" : ""}>${DashboardComponent.escapeHtml(t)}</option>`).join("")}
            </select>

            <div class="rec-pagesize-wrap" title="Entries per page">
              <span class="rec-pagesize-label">Show</span>
              <select id="audit-page-size" class="form-select rec-select rec-select-compact" onchange="AuditComponent.setPageSize(this.value)">
                <option value="15" ${pageSize === 15 ? "selected" : ""}>15</option>
                <option value="20" ${pageSize === 20 ? "selected" : ""}>20</option>
                <option value="50" ${pageSize === 50 ? "selected" : ""}>50</option>
                <option value="100" ${pageSize === 100 ? "selected" : ""}>100</option>
                <option value="200" ${pageSize === 200 ? "selected" : ""}>200</option>
                <option value="all" ${pageSize === "all" ? "selected" : ""}>All</option>
              </select>
            </div>

            <div class="rec-view-switcher" role="group" aria-label="View mode">
              <button type="button" id="audit-btn-card" class="rec-view-btn ${viewMode === "card" ? "active" : ""}" onclick="AuditComponent.setViewMode('card')">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
                <span>Cards</span>
              </button>
              <button type="button" id="audit-btn-table" class="rec-view-btn ${viewMode === "table" ? "active" : ""}" onclick="AuditComponent.setViewMode('table')">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                <span>Table</span>
              </button>
            </div>
          </div>
        </div>

        <div id="audit-results-meta" class="rec-results-meta"></div>
        <div id="audit-cards-container" class="rec-cards-grid" style="${viewMode === "card" ? "" : "display:none;"}"></div>
        <div id="audit-table-container" class="table-responsive" style="${viewMode === "table" ? "" : "display:none;"}">
          <table class="data-table rec-colorful-table" id="audit-table">
            <thead>
              <tr>
                <th>Timestamp (IST)</th>
                <th>Actor Email</th>
                <th>Action</th>
                <th>Record Type</th>
                <th>Record ID</th>
                <th>Reason / Evidence</th>
              </tr>
            </thead>
            <tbody id="audit-table-body"></tbody>
          </table>
        </div>
        <div id="audit-pagination-bar" class="rec-pagination-bar"></div>
      </div>
    `;

    renderAuditContent();
    BillDeskSmartUI.bindCardHover("audit-cards-container");
  }

  function getFilteredLogs() {
    let parsed = BillDeskSmartUI.parseQuery(searchQuery, FIELD_ALIASES, "recid");
    return cachedLogs.filter(l => {
      let recType = String((l && l.RecordType) || "-");
      if (filterType && recType !== filterType) return false;

      if (parsed.conditions.length > 0 || parsed.textTokens.length > 0) {
        let recId = String(l && l.RecordID !== undefined && l.RecordID !== null ? l.RecordID : "");
        let email = String((l && l.ActorEmail) || "System");
        let action = String((l && l.Action) || "");
        let reason = String((l && l.Reason) || (typeof (l && l.NewValue) === "object" ? JSON.stringify(l.NewValue) : ((l && l.NewValue) || "-")));
        let textFields = { actor: email, action, type: recType, recid: recId, reason };
        let allText = [email, action, recType, recId, reason].join(" ");
        if (!BillDeskSmartUI.matchesQuery(parsed, {}, textFields, allText)) return false;
      }
      return true;
    });
  }

  function renderAuditContent() {
    let filtered = getFilteredLogs();
    let total = filtered.length;
    let effectiveSize = pageSize === "all" ? Math.max(total, 1) : (parseInt(pageSize, 10) || 15);
    let totalPages = pageSize === "all" ? 1 : Math.max(1, Math.ceil(total / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    let startIdx = pageSize === "all" ? 0 : (currentPage - 1) * effectiveSize;
    let endIdx = pageSize === "all" ? total : Math.min(startIdx + effectiveSize, total);
    let pageItems = filtered.slice(startIdx, endIdx);

    let parsed = BillDeskSmartUI.parseQuery(searchQuery, FIELD_ALIASES, "recid");
    BillDeskSmartUI.renderMetaPills("audit-results-meta", total, startIdx, endIdx, viewMode, parsed, "events");

    let cardsEl = document.getElementById("audit-cards-container");
    let tbodyEl = document.getElementById("audit-table-body");
    let tableWrapEl = document.getElementById("audit-table-container");
    if (cardsEl) cardsEl.style.display = viewMode === "card" ? "" : "none";
    if (tableWrapEl) tableWrapEl.style.display = viewMode === "table" ? "" : "none";

    if (viewMode === "card" && cardsEl) {
      if (pageItems.length === 0) {
        cardsEl.innerHTML = `<div class="rec-empty-state"><div class="rec-empty-icon">📜</div><h3>No audit events matched</h3><p>Try adjusting your search or record type filter.</p></div>`;
      } else {
        cardsEl.innerHTML = pageItems.map((l, idx) => {
          let recId = String(l && l.RecordID !== undefined && l.RecordID !== null ? l.RecordID : "");
          let shortId = recId ? (recId.length > 22 ? recId.slice(0, 22) + "..." : recId) : "-";
          let email = String((l && l.ActorEmail) || "System");
          let action = String((l && l.Action) || "Event");
          let recType = String((l && l.RecordType) || "-");
          let reason = String((l && l.Reason) || (typeof (l && l.NewValue) === "object" ? JSON.stringify(l.NewValue) : ((l && l.NewValue) || "-")));
          let timeStr = DashboardComponent.formatDateTime(l && l.Timestamp);
          let theme = getAuditTheme(action);

          return `
            <article class="rec-3d-card" style="--rec-accent:${theme.accent}; --rec-accent2:${theme.accent2}; --rec-glow:${theme.glow}; --rec-soft:${theme.bgSoft}; --rec-border:${theme.border}; animation-delay:${Math.min(idx, 12) * 24}ms;">
              <div class="rec-card-topbar"></div>
              <div class="rec-card-ambient"></div>

              <div class="rec-card-head">
                <div class="rec-card-cat-wrap">
                  <span class="rec-card-icon-orb">${theme.icon}</span>
                  <span class="rec-card-cat-pill">${DashboardComponent.escapeHtml(recType)}</span>
                </div>
                <div class="rec-card-badges">
                  <span class="rec-freq-pill" style="background:${theme.bgSoft}; color:${theme.accent2}; border:1px solid ${theme.border};">${DashboardComponent.escapeHtml(action)}</span>
                </div>
              </div>

              <div class="rec-card-title-block">
                <h3 class="rec-card-title" style="font-size:0.95rem;">${DashboardComponent.escapeHtml(email)}</h3>
                <div class="rec-card-sub-tags">
                  <span class="rec-uid-chip">${DashboardComponent.escapeHtml(shortId)}</span>
                  <span class="rec-loc-chip">🕒 ${DashboardComponent.escapeHtml(timeStr)}</span>
                </div>
              </div>

              <div class="rec-card-timeline" style="font-size:0.75rem; color:#cbd5e1; word-break:break-word;">
                ${DashboardComponent.escapeHtml(reason.length > 160 ? reason.slice(0, 160) + "..." : reason)}
              </div>
            </article>
          `;
        }).join("");
      }
    }

    if (viewMode === "table" && tbodyEl) {
      if (pageItems.length === 0) {
        tbodyEl.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 2.5rem; color: var(--slate-400);">No audit log events recorded yet.</td></tr>`;
      } else {
        tbodyEl.innerHTML = pageItems.map(l => {
          let recId = String(l && l.RecordID !== undefined && l.RecordID !== null ? l.RecordID : "");
          let shortId = recId ? (recId.length > 16 ? recId.slice(0, 16) + "..." : recId) : "-";
          let email = String((l && l.ActorEmail) || "System");
          let action = String((l && l.Action) || "");
          let recType = String((l && l.RecordType) || "-");
          let reason = String((l && l.Reason) || (typeof (l && l.NewValue) === "object" ? JSON.stringify(l.NewValue) : ((l && l.NewValue) || "-")));
          let timeStr = DashboardComponent.formatDateTime(l && l.Timestamp);
          let theme = getAuditTheme(action);
          return `
            <tr style="--row-accent:${theme.accent};">
              <td class="rec-table-accent-cell" style="font-size:0.75rem; white-space:nowrap; color:var(--slate-400);">${DashboardComponent.escapeHtml(timeStr)}</td>
              <td><strong style="color:#f8fafc;">${DashboardComponent.escapeHtml(email)}</strong></td>
              <td><span class="badge" style="background:${theme.bgSoft}; color:${theme.accent2}; border:1px solid ${theme.border};">${theme.icon} ${DashboardComponent.escapeHtml(action)}</span></td>
              <td>${DashboardComponent.escapeHtml(recType)}</td>
              <td style="font-size:0.75rem;"><code>${DashboardComponent.escapeHtml(shortId)}</code></td>
              <td style="max-width:340px; word-break:break-word;">${DashboardComponent.escapeHtml(reason)}</td>
            </tr>
          `;
        }).join("");
      }
    }

    BillDeskSmartUI.renderPagination("audit-pagination-bar", total, currentPage, totalPages, pageSize, "AuditComponent.goToPage");
  }

  function filterLogs(resetPage = true) {
    searchQuery = document.getElementById("audit-search")?.value || "";
    filterType = document.getElementById("audit-filter-type")?.value || "";
    let clearBtn = document.getElementById("audit-search-clear");
    if (clearBtn) clearBtn.style.display = searchQuery ? "" : "none";
    if (resetPage) currentPage = 1;
    renderAuditContent();
  }

  function clearSearch() {
    searchQuery = "";
    let input = document.getElementById("audit-search");
    if (input) { input.value = ""; input.focus(); }
    let clearBtn = document.getElementById("audit-search-clear");
    if (clearBtn) clearBtn.style.display = "none";
    currentPage = 1;
    renderAuditContent();
  }

  function applyQuickSearch(expr) {
    let input = document.getElementById("audit-search");
    if (!input) return;
    let cur = input.value.trim();
    input.value = cur.includes(expr) ? cur.replace(expr, "").replace(/\s+/g, " ").trim() : (cur ? `${cur} ${expr}` : expr);
    filterLogs(true);
    input.focus();
  }

  function toggleSearchHelp() {
    let pop = document.getElementById("audit-search-help-pop");
    if (pop) pop.style.display = pop.style.display === "none" ? "block" : "none";
  }

  function setViewMode(mode) {
    if (mode !== "card" && mode !== "table") return;
    viewMode = mode;
    try { localStorage.setItem("billdesk_audit_view", mode); } catch (e) {}
    document.getElementById("audit-btn-card")?.classList.toggle("active", mode === "card");
    document.getElementById("audit-btn-table")?.classList.toggle("active", mode === "table");
    renderAuditContent();
  }

  function setPageSize(val) {
    pageSize = val === "all" ? "all" : (parseInt(val, 10) || 15);
    currentPage = 1;
    renderAuditContent();
  }

  function goToPage(page) {
    currentPage = page;
    renderAuditContent();
    document.querySelector(".rec-main-shell")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return {
    render: render,
    filterLogs: filterLogs,
    clearSearch: clearSearch,
    applyQuickSearch: applyQuickSearch,
    toggleSearchHelp: toggleSearchHelp,
    setViewMode: setViewMode,
    setPageSize: setPageSize,
    goToPage: goToPage
  };
})();
