/**
 * BillDesk Recurring Schedules Component
 * Manages recurring master register and single/batch cycle generation.
 */

const RecurringComponent = (function () {
  let cachedData = null;
  let viewMode = "table"; // Default compact table view for fast scanning
  try {
    let savedView = localStorage.getItem("billdesk_recurring_view");
    if (savedView === "card" || savedView === "table") viewMode = savedView;
  } catch (e) {}
  let pageSize = 15; // Default 15 entries; user can change to 20, 50, 100, 200, or "all"
  let currentPage = 1;
  let searchQuery = "";
  let filterFreq = "";
  let filterStatus = "";
  let selectedDayFilter = null; // Day (1..31) selected on Monthly Timeline

  function cleanText(str) {
    return String(str || "")
      .replace(/brocking/gi, m => (m[0] === "B" ? "Broking" : "broking"))
      .replace(/connecttion/gi, m => (m[0] === "C" ? "Connection" : "connection"))
      .replace(/\s+/g, " ")
      .trim();
  }

  function formatINR(val) {
    return "₹" + (parseFloat(val) || 0).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function normalizeCompanyKey(name) {
    return cleanText(name).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function isScheduleDueInMonth(s, year, month0) {
    if (s.IsActive === false) return false;
    let freq = (s.Frequency || "Monthly").toLowerCase();
    if (freq === "monthly" || freq === "weekly") return true;
    if (freq === "one-time" || freq === "onetime") {
      if (s.SpecificDueDate) {
        let d = new Date(s.SpecificDueDate);
        if (!isNaN(d.getTime())) return d.getFullYear() === year && d.getMonth() === month0;
      }
      return !s.LastGeneratedPeriod;
    }
    if (freq === "quarterly") {
      if (s.StartDate) {
        let sd = new Date(s.StartDate);
        if (!isNaN(sd.getTime())) {
          let diffMonths = (year - sd.getFullYear()) * 12 + (month0 - sd.getMonth());
          return diffMonths >= 0 && diffMonths % 3 === 0;
        }
      }
      return (month0 % 3) === 2 || (month0 % 3) === 0; // Quarter boundary months
    }
    if (freq === "yearly") {
      if (s.StartDate) {
        let sd = new Date(s.StartDate);
        if (!isNaN(sd.getTime())) return sd.getMonth() === month0;
      }
      return month0 === 2; // FY end (March) default if no StartDate
    }
    return true;
  }

  function getDueDayInMonth(s, year, month0) {
    let daysInMonth = new Date(year, month0 + 1, 0).getDate();
    let rule = s.DueRule || "GenerationPlusDays";
    if (rule === "SpecificDates" && s.SpecificDueDate) {
      let d = new Date(s.SpecificDueDate);
      if (!isNaN(d.getTime())) return Math.min(d.getDate(), daysInMonth);
    }
    if (rule === "FixedCalendarDay" || rule === "MonthEnd") {
      if (s.DueCalendarDay === "last") return daysInMonth;
      return Math.min(parseInt(s.DueCalendarDay || s.DueDay || 10, 10) || 10, daysInMonth);
    }
    if (rule === "ImmediateSameDay") {
      return Math.min(parseInt(s.GenerationDay || s.DueDay || 1, 10) || 1, daysInMonth);
    }
    let gen = parseInt(s.GenerationDay || s.DueDay || 10, 10) || 10;
    let dueIn = parseInt(s.DueInDays || 0, 10) || 0;
    return Math.min(gen + dueIn, daysInMonth);
  }

  const CATEGORY_THEMES = [
    {
      key: "amber",
      match: ["electric", "power", "energy", "utility", "fuel", "dg"],
      icon: "⚡",
      accent: "#f59e0b",
      accent2: "#fbbf24",
      glow: "rgba(245, 158, 11, 0.28)",
      bgSoft: "rgba(245, 158, 11, 0.14)",
      border: "rgba(245, 158, 11, 0.4)"
    },
    {
      key: "cyan",
      match: ["cloud", "telecom", "internet", "broadband", "mobile", "network", "data", "fiber"],
      icon: "🌐",
      accent: "#06b6d4",
      accent2: "#38bdf8",
      glow: "rgba(6, 182, 212, 0.28)",
      bgSoft: "rgba(6, 182, 212, 0.14)",
      border: "rgba(6, 182, 212, 0.4)"
    },
    {
      key: "violet",
      match: ["rent", "lease", "property", "office", "facility", "space"],
      icon: "🏢",
      accent: "#8b5cf6",
      accent2: "#a78bfa",
      glow: "rgba(139, 92, 246, 0.28)",
      bgSoft: "rgba(139, 92, 246, 0.14)",
      border: "rgba(139, 92, 246, 0.4)"
    },
    {
      key: "emerald",
      match: ["software", "saas", "license", "tech", "hosting", "server", "subscription"],
      icon: "💻",
      accent: "#10b981",
      accent2: "#34d399",
      glow: "rgba(16, 185, 129, 0.28)",
      bgSoft: "rgba(16, 185, 129, 0.14)",
      border: "rgba(16, 185, 129, 0.4)"
    },
    {
      key: "rose",
      match: ["tax", "gst", "tds", "legal", "audit", "compliance", "statutory", "insurance"],
      icon: "🛡️",
      accent: "#f43f5e",
      accent2: "#fb7185",
      glow: "rgba(244, 63, 94, 0.28)",
      bgSoft: "rgba(244, 63, 94, 0.14)",
      border: "rgba(244, 63, 94, 0.4)"
    },
    {
      key: "indigo",
      match: ["maint", "security", "housekeep", "admin", "travel", "courier"],
      icon: "🔧",
      accent: "#6366f1",
      accent2: "#818cf8",
      glow: "rgba(99, 102, 241, 0.28)",
      bgSoft: "rgba(99, 102, 241, 0.14)",
      border: "rgba(99, 102, 241, 0.4)"
    }
  ];

  function getScheduleTheme(categoryName, seedStr) {
    let catLower = (categoryName || "").toLowerCase();
    for (let t of CATEGORY_THEMES) {
      if (t.match.some(m => catLower.includes(m))) return t;
    }
    // Deterministic colorful fallback based on category or bill name
    let str = catLower || (seedStr || "bill").toLowerCase();
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash |= 0;
    }
    return CATEGORY_THEMES[Math.abs(hash) % CATEGORY_THEMES.length];
  }

  function getFreqBadgeStyle(freq) {
    switch (freq) {
      case "Monthly":
        return "background:rgba(59,130,246,0.16); color:#60a5fa; border:1px solid rgba(59,130,246,0.38);";
      case "Quarterly":
        return "background:rgba(168,85,247,0.16); color:#c084fc; border:1px solid rgba(168,85,247,0.38);";
      case "Yearly":
        return "background:rgba(16,185,129,0.16); color:#34d399; border:1px solid rgba(16,185,129,0.38);";
      case "Weekly":
        return "background:rgba(6,182,212,0.16); color:#22d3ee; border:1px solid rgba(6,182,212,0.38);";
      case "One-Time":
        return "background:rgba(245,158,11,0.16); color:#fbbf24; border:1px solid rgba(245,158,11,0.38);";
      default:
        return "background:rgba(148,163,184,0.16); color:#cbd5e1; border:1px solid rgba(148,163,184,0.35);";
    }
  }

  async function render(container) {
    cachedData = (typeof BillDeskDataStore !== "undefined" && BillDeskDataStore.isLoaded) ? BillDeskDataStore.getData() : await BillDeskAPI.getInitialData();
    let schedules = cachedData.recurringSchedules || [];

    let now = new Date();
    let curYear = now.getFullYear();
    let curMonth0 = now.getMonth();
    let todayDay = now.getDate();
    let daysInMonth = new Date(curYear, curMonth0 + 1, 0).getDate();
    let monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let curPeriodPrefix = `${curYear}-${String(curMonth0 + 1).padStart(2, "0")}`;

    // Build daily due buckets for current month (only schedules actually due this month)
    let dayTotals = Array(daysInMonth + 1).fill(0);
    let dayCounts = Array(daysInMonth + 1).fill(0);
    let thisMonthTotal = 0;
    let thisMonthCount = 0;

    let entityKeys = new Set();
    let activeCount = 0;
    schedules.forEach(s => {
      let comp = (cachedData.companies || []).find(c => c.CompanyID === s.CompanyID);
      if (comp && comp.CompanyName) entityKeys.add(normalizeCompanyKey(comp.CompanyName));
      if (s.IsActive !== false) activeCount++;
      if (isScheduleDueInMonth(s, curYear, curMonth0)) {
        let amt = parseFloat(s.ExpectedAmount) || 0;
        let dueDay = getDueDayInMonth(s, curYear, curMonth0);
        dayTotals[dueDay] += amt;
        dayCounts[dueDay] += 1;
        thisMonthTotal += amt;
        thisMonthCount += 1;
      }
    });
    let maxDayAmt = Math.max(...dayTotals, 1);

    container.innerHTML = `
      <div class="view-header rec-hero-header">
        <div class="view-title-group">
          <h1>Recurring Schedule Register</h1>
          <p>${schedules.length} schedules (${activeCount} active) • ${entityKeys.size} distinct entities • ${monthNames[curMonth0]} ${curYear}</p>
        </div>
        <div class="view-actions">
          ${BillDeskAuth.hasCapability("CanManageMasters") ? `
            <button class="btn btn-secondary rec-btn-glass" onclick="RecurringComponent.autoGenerateDue()" title="Automatically generate all due bill cycles for active schedules">
              Auto-Generate Due
            </button>
            <button class="btn btn-secondary rec-btn-glass" onclick="RecurringComponent.openImportModal()">
              Import
            </button>
            <button class="btn btn-primary rec-btn-glow" onclick="RecurringComponent.openScheduleModal()">
              + New Schedule
            </button>
          ` : ""}
        </div>
      </div>

      <!-- Monthly Due Timeline Bar Chart -->
      <div class="rec-timeline-panel">
        <div class="rec-timeline-head">
          <div>
            <div class="rec-timeline-title">Due This Month (${monthNames[curMonth0]} ${curYear})</div>
            <div class="rec-timeline-total">${formatINR(thisMonthTotal)}</div>
            <div class="rec-timeline-sub">${thisMonthCount} schedules due this month • Click any day bar to filter</div>
          </div>
          <div class="rec-timeline-legend">
            <span class="rec-leg-item"><span class="rec-leg-dot" style="background:var(--overdue);"></span>Overdue</span>
            <span class="rec-leg-item"><span class="rec-leg-dot" style="background:var(--due-soon);"></span>Due Soon (3d)</span>
            <span class="rec-leg-item"><span class="rec-leg-dot" style="background:var(--accent);"></span>Upcoming</span>
            ${selectedDayFilter ? `<button type="button" class="btn btn-sm btn-secondary" onclick="RecurringComponent.selectTimelineDay(null)" style="padding:0.2rem 0.55rem; font-size:0.72rem;">Clear Day ${selectedDayFilter}</button>` : ""}
          </div>
        </div>
        <div class="rec-timeline-bars" id="rec-timeline-bars">
          ${Array.from({ length: daysInMonth }, (_, i) => {
            let d = i + 1;
            let amt = dayTotals[d];
            let cnt = dayCounts[d];
            let hPct = amt > 0 ? Math.max(10, Math.round((amt / maxDayAmt) * 100)) : 4;
            let stateCls = "";
            if (amt > 0) {
              if (d < todayDay) stateCls = "is-overdue";
              else if (d <= todayDay + 3) stateCls = "is-soon";
              else stateCls = "is-upcoming";
            }
            let isToday = d === todayDay ? "is-today" : "";
            let isActive = selectedDayFilter === d ? "active" : "";
            let tip = amt > 0 ? `Day ${d} ${monthNames[curMonth0]} • ${formatINR(amt)} (${cnt} bill${cnt > 1 ? "s" : ""})` : `Day ${d} • No dues`;
            return `
              <button type="button" class="rec-tbar-col ${isToday} ${isActive}" data-day="${d}" data-tip="${tip}" onclick="RecurringComponent.selectTimelineDay(${d})">
                <div class="rec-tbar-track">
                  <div class="rec-tbar-fill ${stateCls}" style="height:${hPct}%;"></div>
                </div>
                <span class="rec-tbar-day">${d}</span>
              </button>
            `;
          }).join("")}
        </div>
      </div>

      <div class="table-card rec-main-shell">
        <div class="table-toolbar rec-toolbar">
          <div class="rec-search-cluster">
            <div class="search-box rec-search-box">
              <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" id="schedule-search" class="search-input rec-smart-input" value="${DashboardComponent.escapeHtml(searchQuery)}" placeholder="Smart search: airtel, >10000, <=5k, <>paused, 10k..50k, day>10..." oninput="RecurringComponent.filterTable(true)">
              <button type="button" id="rec-search-clear" class="rec-search-clear" style="${searchQuery ? "" : "display:none;"}" onclick="RecurringComponent.clearSearch()" title="Clear search">✕</button>
              <button type="button" class="rec-search-help-btn" onclick="RecurringComponent.toggleSearchHelp()" title="Smart Search Operators (>, <, >=, <=, =, <>, !=, ..)">?</button>
            </div>
            <div class="rec-quick-chips" aria-label="Smart query examples">
              <span class="rec-chips-label">⚡ Smart:</span>
              <button type="button" class="rec-chip-btn" onclick="RecurringComponent.applyQuickSearch('> 10000')">&gt; 10,000</button>
              <button type="button" class="rec-chip-btn" onclick="RecurringComponent.applyQuickSearch('< 5k')">&lt; 5k</button>
              <button type="button" class="rec-chip-btn" onclick="RecurringComponent.applyQuickSearch('10k..50k')">10k..50k</button>
              <button type="button" class="rec-chip-btn" onclick="RecurringComponent.applyQuickSearch('<> paused')">&lt;&gt; Paused</button>
              <button type="button" class="rec-chip-btn" onclick="RecurringComponent.applyQuickSearch('day > 15')">day &gt; 15</button>
              <button type="button" class="rec-chip-btn" onclick="RecurringComponent.applyQuickSearch('= Monthly')">= Monthly</button>
            </div>
            <div id="rec-search-help-pop" class="rec-search-help-pop" style="display:none;">
              <div class="rec-help-title">🧠 Intelligent Search Operators</div>
              <div class="rec-help-grid">
                <div><code>&gt; 10000</code> / <code>&lt; 5k</code></div><span>Expected Amount greater / less than</span>
                <div><code>&gt;= 25k</code> / <code>&lt;= 1.5L</code></div><span>Supports <code>k</code> (thousand), <code>L</code> (lakh)</span>
                <div><code>10k..50k</code></div><span>Amount range (between 10k and 50k)</span>
                <div><code>= 5900</code> / <code>= Monthly</code></div><span>Exact match on amount or field</span>
                <div><code>&lt;&gt; paused</code> / <code>!= airtel</code></div><span>Exclude matching schedules</span>
                <div><code>day &gt; 10</code> / <code>due &lt;= 15</code></div><span>Filter by Gen Day or Due In Days</span>
                <div><code>airtel &gt; 2000 &lt; 10k</code></div><span>Combine text + multiple operators</span>
              </div>
            </div>
          </div>

          <div class="rec-toolbar-right">
            <select id="schedule-filter-freq" class="form-select rec-select" onchange="RecurringComponent.filterTable(true)">
              <option value="" ${filterFreq === "" ? "selected" : ""}>All Frequencies</option>
              <option value="Monthly" ${filterFreq === "Monthly" ? "selected" : ""}>Monthly</option>
              <option value="Weekly" ${filterFreq === "Weekly" ? "selected" : ""}>Weekly</option>
              <option value="Quarterly" ${filterFreq === "Quarterly" ? "selected" : ""}>Quarterly</option>
              <option value="Yearly" ${filterFreq === "Yearly" ? "selected" : ""}>Yearly</option>
              <option value="One-Time" ${filterFreq === "One-Time" ? "selected" : ""}>One-Time</option>
            </select>

            <select id="schedule-filter-status" class="form-select rec-select" onchange="RecurringComponent.filterTable(true)">
              <option value="" ${filterStatus === "" ? "selected" : ""}>All Status</option>
              <option value="active" ${filterStatus === "active" ? "selected" : ""}>Active</option>
              <option value="paused" ${filterStatus === "paused" ? "selected" : ""}>Paused</option>
            </select>

            <div class="rec-pagesize-wrap" title="Entries per page">
              <span class="rec-pagesize-label">Show</span>
              <select id="schedule-page-size" class="form-select rec-select rec-select-compact" onchange="RecurringComponent.setPageSize(this.value)">
                <option value="15" ${pageSize === 15 ? "selected" : ""}>15</option>
                <option value="20" ${pageSize === 20 ? "selected" : ""}>20</option>
                <option value="50" ${pageSize === 50 ? "selected" : ""}>50</option>
                <option value="100" ${pageSize === 100 ? "selected" : ""}>100</option>
                <option value="200" ${pageSize === 200 ? "selected" : ""}>200</option>
                <option value="all" ${pageSize === "all" ? "selected" : ""}>All</option>
              </select>
            </div>

            <div class="rec-view-switcher" role="group" aria-label="View mode">
              <button type="button" id="rec-btn-card" class="rec-view-btn ${viewMode === "card" ? "active" : ""}" onclick="RecurringComponent.setViewMode('card')" title="Colorful 3D Card View">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
                <span>Cards</span>
              </button>
              <button type="button" id="rec-btn-table" class="rec-view-btn ${viewMode === "table" ? "active" : ""}" onclick="RecurringComponent.setViewMode('table')" title="Table View">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                <span>Table</span>
              </button>
            </div>
          </div>
        </div>

        <div id="rec-results-meta" class="rec-results-meta"></div>

        <!-- Card View Container -->
        <div id="rec-cards-container" class="rec-cards-grid" style="${viewMode === "card" ? "" : "display:none;"}"></div>

        <!-- Table View Container (Default Compact Table) -->
        <div id="rec-table-container" class="table-responsive" style="${viewMode === "table" ? "" : "display:none;"}">
          <table class="data-table rec-colorful-table rec-compact-table" id="schedules-table">
            <thead>
              <tr>
                <th>Bill Name</th>
                <th>Company</th>
                <th>Category</th>
                <th>Frequency</th>
                <th>Gen Day → Due Day</th>
                <th style="text-align:right;">Expected Amount</th>
                <th>Last Period</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="schedules-table-body"></tbody>
          </table>
        </div>

        <!-- Pagination Bar -->
        <div id="rec-pagination-bar" class="rec-pagination-bar"></div>
      </div>
      <div id="rec-drawer-host"></div>
    `;

    renderSchedulesContent();
    bindCardHoverEffects();
  }

  function bindCardHoverEffects() {
    let grid = document.getElementById("rec-cards-container");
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
      let tiltY = ((x / rect.width) - 0.5) * 10; // -5deg to +5deg
      let tiltX = (0.5 - (y / rect.height)) * 8; // -4deg to +4deg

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
    if (["amount", "amt", "expected", "rs", "inr"].includes(k)) return "amount";
    if (["day", "genday", "gen"].includes(k)) return "genday";
    if (["due", "duein", "duedays"].includes(k)) return "due";
    if (["company", "comp", "entity"].includes(k)) return "company";
    if (["cat", "category"].includes(k)) return "category";
    if (["freq", "frequency"].includes(k)) return "frequency";
    if (["status", "state"].includes(k)) return "status";
    if (["city", "loc", "location"].includes(k)) return "location";
    if (["ledger"].includes(k)) return "ledger";
    if (["id", "uid", "code"].includes(k)) return "uid";
    if (["period", "last"].includes(k)) return "period";
    if (["name", "bill", "billname"].includes(k)) return "billname";
    return "any";
  }

  function parseSmartQuery(raw) {
    let input = (raw || "").trim();
    let conditions = [];
    let textTokens = [];
    if (!input) return { conditions, textTokens };

    let consumed = input;

    // 1. Extract range expressions like: 10k..50k, amount:1000..5000, day 1..15
    let rangeRe = /(?:([a-zA-Z]+)\s*[:=]?\s*)?([₹\d.,]+[kKmMlL]?(?:akh|ac|r)?)\s*\.\.\s*([₹\d.,]+[kKmMlL]?(?:akh|ac|r)?)/g;
    consumed = consumed.replace(rangeRe, (full, fieldRaw, minRaw, maxRaw) => {
      let minV = parseSmartNumber(minRaw);
      let maxV = parseSmartNumber(maxRaw);
      if (!isNaN(minV) && !isNaN(maxV)) {
        let field = fieldRaw ? normalizeFieldName(fieldRaw) : "amount";
        if (field === "any") field = "amount";
        conditions.push({ type: "range", field, min: Math.min(minV, maxV), max: Math.max(minV, maxV), label: `${field === "amount" ? "Amount" : field} ${minRaw}..${maxRaw}` });
        return " ";
      }
      return full;
    });

    // 2. Extract operator expressions: [field] (>=|<=|<>|!=|>|<|=) ("quoted"|value)
    let opRe = /(?:([a-zA-Z]+)\s+)?(>=|<=|<>|!=|>|<|=)\s*("[^"]+"|[^\s,;]+)/g;
    consumed = consumed.replace(opRe, (full, fieldRaw, op, valRaw) => {
      let cleanVal = valRaw.replace(/^"|"$/g, "").trim();
      if (!cleanVal) return " ";
      let field = fieldRaw ? normalizeFieldName(fieldRaw) : "auto";
      let numVal = parseSmartNumber(cleanVal);
      let isNum = !isNaN(numVal);

      if (field === "auto") {
        field = isNum ? "amount" : "any";
      }

      let fieldLabel = field === "amount" ? "Amount" : (field === "genday" ? "Gen Day" : (field === "due" ? "Due Days" : (field === "any" ? "" : field)));
      let dispVal = (field === "amount" && isNum) ? "₹" + numVal.toLocaleString("en-IN") : cleanVal;
      conditions.push({
        type: "cmp",
        field,
        op,
        rawVal: cleanVal.toLowerCase(),
        numVal,
        isNum,
        label: `${fieldLabel ? fieldLabel + " " : ""}${op} ${dispVal}`
      });
      return " ";
    });

    // 3. Remaining words / quoted phrases -> standard AND text tokens
    let wordRe = /"([^"]+)"|([^\s,;]+)/g;
    let m;
    while ((m = wordRe.exec(consumed)) !== null) {
      let tok = (m[1] || m[2] || "").trim();
      // Ignore dangling bare operator while user is mid-typing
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

  function matchesSmartQuery(s, parsed, comp, cat) {
    let amount = parseFloat(s.ExpectedAmount) || 0;
    let genDay = parseFloat(s.GenerationDay || s.DueDay || 0) || 0;
    let dueDays = parseFloat(s.DueInDays || 0) || 0;
    let statusStr = s.IsActive !== false ? "active" : "paused";
    let compName = comp?.CompanyName || "";
    let catName = cat?.CategoryName || "";
    let locStr = [s.CityName, s.WorkLocation].filter(Boolean).join(" ");
    let periodStr = DashboardComponent.formatPeriod(s.LastGeneratedPeriod) || "none";

    let allText = [
      s.BillName,
      s.UniqueID,
      s.AccountingEntity,
      s.AccountingLedger,
      locStr,
      compName,
      catName,
      s.Frequency,
      statusStr,
      periodStr
    ].filter(Boolean).join(" ").toLowerCase();

    for (let cond of parsed.conditions) {
      if (cond.type === "range") {
        let actual = cond.field === "genday" ? genDay : (cond.field === "due" ? dueDays : amount);
        if (actual < cond.min || actual > cond.max) return false;
        continue;
      }

      // Numeric field comparisons
      if (["amount", "genday", "due"].includes(cond.field) && cond.isNum) {
        let actual = cond.field === "genday" ? genDay : (cond.field === "due" ? dueDays : amount);
        if (!compareNumbers(actual, cond.op, cond.numVal)) return false;
        continue;
      }

      // Text / specific field comparisons (=, <>, !=)
      let targetStr = allText;
      let exactCandidates = [
        s.BillName, s.UniqueID, compName, catName, s.Frequency, statusStr, s.CityName, s.WorkLocation, s.AccountingLedger, periodStr
      ].filter(Boolean).map(v => String(v).toLowerCase());

      if (cond.field === "company") { targetStr = compName.toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "category") { targetStr = catName.toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "frequency") { targetStr = (s.Frequency || "").toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "status") { targetStr = statusStr; exactCandidates = [statusStr]; }
      else if (cond.field === "location") { targetStr = locStr.toLowerCase(); exactCandidates = [s.CityName, s.WorkLocation].filter(Boolean).map(v => v.toLowerCase()); }
      else if (cond.field === "ledger") { targetStr = (s.AccountingLedger || "").toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "uid") { targetStr = (s.UniqueID || "").toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "period") { targetStr = periodStr.toLowerCase(); exactCandidates = [targetStr]; }
      else if (cond.field === "billname") { targetStr = (s.BillName || "").toLowerCase(); exactCandidates = [targetStr]; }

      if (cond.op === "<>" || cond.op === "!=") {
        if (targetStr.includes(cond.rawVal)) return false;
      } else if (cond.op === "=") {
        let matchedExact = exactCandidates.some(c => c === cond.rawVal) || targetStr.split(/\s+/).includes(cond.rawVal);
        if (!matchedExact) return false;
      } else {
        // Fallback lexicographical compare if user did > or < on text
        if (cond.op === ">" && !(targetStr > cond.rawVal)) return false;
        if (cond.op === "<" && !(targetStr < cond.rawVal)) return false;
      }
    }

    for (let tok of parsed.textTokens) {
      if (!allText.includes(tok)) return false;
    }

    return true;
  }

  function getFilteredSchedules() {
    let schedules = (cachedData && cachedData.recurringSchedules) ? cachedData.recurringSchedules : [];
    let parsed = parseSmartQuery(searchQuery);
    let now = new Date();
    let curYear = now.getFullYear();
    let curMonth0 = now.getMonth();

    return schedules.filter(s => {
      if (filterFreq && s.Frequency !== filterFreq) return false;
      let isActive = s.IsActive !== false;
      if (filterStatus === "active" && !isActive) return false;
      if (filterStatus === "paused" && isActive) return false;

      if (selectedDayFilter !== null) {
        if (!isScheduleDueInMonth(s, curYear, curMonth0)) return false;
        if (getDueDayInMonth(s, curYear, curMonth0) !== selectedDayFilter) return false;
      }

      if (parsed.conditions.length > 0 || parsed.textTokens.length > 0) {
        let comp = (cachedData.companies || []).find(c => c.CompanyID === s.CompanyID);
        let cat = (cachedData.categories || []).find(c => c.CategoryID === s.CategoryID);
        if (!matchesSmartQuery(s, parsed, comp, cat)) return false;
      }
      return true;
    });
  }

  function renderSchedulesContent() {
    let filtered = getFilteredSchedules();
    let total = filtered.length;
    let effectiveSize = pageSize === "all" ? Math.max(total, 1) : (parseInt(pageSize, 10) || 15);
    let totalPages = pageSize === "all" ? 1 : Math.max(1, Math.ceil(total / effectiveSize));
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    let startIdx = pageSize === "all" ? 0 : (currentPage - 1) * effectiveSize;
    let endIdx = pageSize === "all" ? total : Math.min(startIdx + effectiveSize, total);
    let pageItems = filtered.slice(startIdx, endIdx);

    // Update meta bar with active smart query pills
    let metaEl = document.getElementById("rec-results-meta");
    if (metaEl) {
      let parsed = parseSmartQuery(searchQuery);
      let activeBadges = [
        ...parsed.conditions.map(c => `<span class="rec-parsed-pill is-op">⚡ ${DashboardComponent.escapeHtml(c.label)}</span>`),
        ...parsed.textTokens.map(t => `<span class="rec-parsed-pill is-txt">🔎 "${DashboardComponent.escapeHtml(t)}"</span>`)
      ].join("");

      if (total === 0) {
        metaEl.innerHTML = `<div class="rec-meta-left"><span class="rec-meta-pill">0 schedules matched</span>${activeBadges}</div>`;
      } else {
        metaEl.innerHTML = `
          <div class="rec-meta-left">
            <span class="rec-meta-pill">
              Showing <strong>${startIdx + 1}–${endIdx}</strong> of <strong>${total}</strong> schedules
            </span>
            ${activeBadges}
          </div>
          <span class="rec-meta-hint">${viewMode === "card" ? "✨ 3D Aurora Card View" : "📊 Colorful Table View"}</span>
        `;
      }
    }

    let cardsEl = document.getElementById("rec-cards-container");
    let tbodyEl = document.getElementById("schedules-table-body");
    let tableWrapEl = document.getElementById("rec-table-container");

    if (cardsEl) cardsEl.style.display = viewMode === "card" ? "" : "none";
    if (tableWrapEl) tableWrapEl.style.display = viewMode === "table" ? "" : "none";

    let canManage = BillDeskAuth.hasCapability("CanManageMasters");

    if (viewMode === "card" && cardsEl) {
      if (pageItems.length === 0) {
        cardsEl.innerHTML = `
          <div class="rec-empty-state">
            <div class="rec-empty-icon">🔍</div>
            <h3>No recurring schedules found</h3>
            <p>Try adjusting your search or filters, or create a new recurring schedule.</p>
          </div>
        `;
      } else {
        cardsEl.innerHTML = pageItems.map((s, idx) => {
          let comp = (cachedData.companies || []).find(c => c.CompanyID === s.CompanyID);
          let cat = (cachedData.categories || []).find(c => c.CategoryID === s.CategoryID);
          let catName = cleanText(cat ? cat.CategoryName : "General");
          let compName = cleanText(comp ? comp.CompanyName : "-");
          let billName = cleanText(s.BillName);
          let theme = getScheduleTheme(catName, billName);
          let locDisplay = cleanText([s.CityName, s.WorkLocation].filter(Boolean).join(" • "));
          let isActive = s.IsActive !== false;
          let amount = formatINR(s.ExpectedAmount);
          let lastPeriod = DashboardComponent.formatPeriod(s.LastGeneratedPeriod) || "None";

          return `
            <article class="rec-3d-card" style="--rec-accent:${theme.accent}; --rec-accent2:${theme.accent2}; --rec-glow:${theme.glow}; --rec-soft:${theme.bgSoft}; --rec-border:${theme.border}; animation-delay:${Math.min(idx, 12) * 28}ms;">
              <div class="rec-card-topbar"></div>
              <div class="rec-card-ambient"></div>

              <div class="rec-card-head">
                <div class="rec-card-cat-wrap">
                  <span class="rec-card-icon-orb">${theme.icon}</span>
                  <span class="rec-card-cat-pill">${DashboardComponent.escapeHtml(catName)}</span>
                </div>
                <div class="rec-card-badges">
                  <span class="rec-freq-pill" style="${getFreqBadgeStyle(s.Frequency)}">${DashboardComponent.escapeHtml(s.Frequency || "Monthly")}</span>
                  <span class="rec-status-pill ${isActive ? "is-active" : "is-paused"}">
                    <span class="rec-status-dot"></span>
                    ${isActive ? "Active" : "Paused"}
                  </span>
                </div>
              </div>

              <div class="rec-card-title-block">
                <h3 class="rec-card-title" title="${DashboardComponent.escapeHtml(billName)}">${DashboardComponent.escapeHtml(billName)}</h3>
                <div class="rec-card-sub-tags">
                  ${s.UniqueID ? `<span class="rec-uid-chip">${DashboardComponent.escapeHtml(s.UniqueID)}</span>` : ""}
                  ${locDisplay ? `<span class="rec-loc-chip">📍 ${DashboardComponent.escapeHtml(locDisplay)}</span>` : ""}
                </div>
              </div>

              <div class="rec-card-amount-box">
                <div>
                  <div class="rec-amount-label">Expected Amount</div>
                  <div class="rec-amount-val">${amount}</div>
                </div>
                <div class="rec-period-chip">
                  <span>Last Period</span>
                  <strong>${DashboardComponent.escapeHtml(lastPeriod)}</strong>
                </div>
              </div>

              <div class="rec-card-details">
                <div class="rec-detail-row">
                  <span class="rec-detail-k">🏢 Company</span>
                  <span class="rec-detail-v" title="${DashboardComponent.escapeHtml(compName)}">${DashboardComponent.escapeHtml(compName)}</span>
                </div>
                ${s.AccountingLedger ? `
                  <div class="rec-detail-row">
                    <span class="rec-detail-k">📖 Ledger</span>
                    <span class="rec-detail-v" title="${DashboardComponent.escapeHtml(s.AccountingLedger)}">${DashboardComponent.escapeHtml(s.AccountingLedger)}</span>
                  </div>
                ` : ""}
              </div>

              <div class="rec-card-timeline">
                ${formatScheduleTiming(s)}
              </div>

              <div class="rec-card-actions">
                <button class="btn btn-sm rec-action-gen" title="Generate New Bill Cycle" onclick="RecurringComponent.generateCycle('${s.ScheduleID}')">
                  ⚡ Generate Cycle
                </button>
                ${canManage ? `
                  <button class="btn btn-sm rec-action-edit" title="Edit Schedule" onclick="RecurringComponent.openScheduleModal('${s.ScheduleID}')">
                    ✏️ Edit
                  </button>
                ` : ""}
              </div>
            </article>
          `;
        }).join("");
      }
    }

    if (viewMode === "table" && tbodyEl) {
      if (pageItems.length === 0) {
        tbodyEl.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 2.5rem; color: var(--slate-400);">No recurring schedules match your filters.</td></tr>`;
      } else {
        tbodyEl.innerHTML = pageItems.map(s => {
          let comp = (cachedData.companies || []).find(c => c.CompanyID === s.CompanyID);
          let cat = (cachedData.categories || []).find(c => c.CategoryID === s.CategoryID);
          let catName = cleanText(cat ? cat.CategoryName : "-");
          let compName = cleanText(comp ? comp.CompanyName : "-");
          let billName = cleanText(s.BillName);
          let theme = getScheduleTheme(catName, billName);
          let locDisplay = cleanText([s.CityName, s.WorkLocation].filter(Boolean).join(" • "));
          let isActive = s.IsActive !== false;

          return `
            <tr data-id="${s.ScheduleID}" style="--row-accent:${theme.accent};" onclick="RecurringComponent.openDetailDrawer('${s.ScheduleID}')">
              <td class="rec-table-accent-cell">
                <div>
                  <strong style="color:#E8ECF4;">${DashboardComponent.escapeHtml(billName)}</strong>
                  <div style="display:flex; gap:0.35rem; align-items:center; flex-wrap:wrap; margin-top:2px;">
                    ${s.UniqueID ? `<span class="rec-uid-chip">${DashboardComponent.escapeHtml(s.UniqueID)}</span>` : ""}
                    ${locDisplay ? `<span style="font-size:0.7rem; color:#94a3b8;">${DashboardComponent.escapeHtml(locDisplay)}</span>` : ""}
                  </div>
                </div>
              </td>
              <td>
                <div style="color:#E8ECF4;">${DashboardComponent.escapeHtml(compName)}</div>
                ${s.AccountingLedger ? `<div style="font-size:0.7rem; color:#94a3b8; margin-top:2px;">${DashboardComponent.escapeHtml(s.AccountingLedger)}</div>` : ""}
              </td>
              <td><span class="badge badge-draft">${theme.icon} ${DashboardComponent.escapeHtml(catName)}</span></td>
              <td><span class="badge badge-draft">${DashboardComponent.escapeHtml(s.Frequency)}</span></td>
              <td>${formatScheduleTiming(s)}</td>
              <td style="text-align:right;"><strong class="tabular-nums" style="font-size:0.88rem;">${formatINR(s.ExpectedAmount)}</strong></td>
              <td><span class="badge badge-draft">${DashboardComponent.formatPeriod(s.LastGeneratedPeriod) || "None"}</span></td>
              <td>
                <span class="rec-status-pill ${isActive ? "is-active" : "is-paused"}">
                  <span class="rec-status-dot"></span>
                  ${isActive ? "Active" : "Paused"}
                </span>
              </td>
              <td onclick="event.stopPropagation()">
                <div style="display: flex; gap: 0.35rem;">
                  <button class="btn btn-sm btn-primary" style="padding:0.28rem 0.55rem; font-size:0.72rem;" title="Generate New Bill Cycle" onclick="RecurringComponent.generateCycle('${s.ScheduleID}')">
                    Generate
                  </button>
                  ${canManage ? `
                    <button class="btn btn-sm btn-secondary" style="padding:0.28rem 0.55rem; font-size:0.72rem;" title="Edit Schedule" onclick="RecurringComponent.openScheduleModal('${s.ScheduleID}')">
                      Edit
                    </button>
                  ` : ""}
                </div>
              </td>
            </tr>
          `;
        }).join("");
      }
    }

    renderPaginationBar(total, totalPages);
  }

  function renderPaginationBar(total, totalPages) {
    let bar = document.getElementById("rec-pagination-bar");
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
        <button type="button" class="rec-page-btn" ${currentPage <= 1 ? "disabled" : ""} onclick="RecurringComponent.goToPage(${currentPage - 1})">‹ Prev</button>
        ${pages.map(p => p === "..."
          ? `<span class="rec-page-ellipsis">…</span>`
          : `<button type="button" class="rec-page-btn ${p === currentPage ? "active" : ""}" onclick="RecurringComponent.goToPage(${p})">${p}</button>`
        ).join("")}
        <button type="button" class="rec-page-btn" ${currentPage >= totalPages ? "disabled" : ""} onclick="RecurringComponent.goToPage(${currentPage + 1})">Next ›</button>
      </div>
    `;
  }

  function filterTable(resetPage = true) {
    searchQuery = document.getElementById("schedule-search")?.value || "";
    filterFreq = document.getElementById("schedule-filter-freq")?.value || "";
    filterStatus = document.getElementById("schedule-filter-status")?.value || "";
    let clearBtn = document.getElementById("rec-search-clear");
    if (clearBtn) clearBtn.style.display = searchQuery ? "" : "none";
    if (resetPage) currentPage = 1;
    renderSchedulesContent();
  }

  function clearSearch() {
    searchQuery = "";
    let input = document.getElementById("schedule-search");
    if (input) {
      input.value = "";
      input.focus();
    }
    let clearBtn = document.getElementById("rec-search-clear");
    if (clearBtn) clearBtn.style.display = "none";
    currentPage = 1;
    renderSchedulesContent();
  }

  function applyQuickSearch(expr) {
    let input = document.getElementById("schedule-search");
    if (!input) return;
    let cur = input.value.trim();
    if (cur.includes(expr)) {
      input.value = cur.replace(expr, "").replace(/\s+/g, " ").trim();
    } else {
      input.value = cur ? `${cur} ${expr}` : expr;
    }
    filterTable(true);
    input.focus();
  }

  function toggleSearchHelp() {
    let pop = document.getElementById("rec-search-help-pop");
    if (!pop) return;
    pop.style.display = pop.style.display === "none" ? "block" : "none";
  }

  function setViewMode(mode) {
    if (mode !== "card" && mode !== "table") return;
    viewMode = mode;
    try {
      localStorage.setItem("billdesk_recurring_view", mode);
    } catch (e) {}
    let cardBtn = document.getElementById("rec-btn-card");
    let tableBtn = document.getElementById("rec-btn-table");
    if (cardBtn) cardBtn.classList.toggle("active", mode === "card");
    if (tableBtn) tableBtn.classList.toggle("active", mode === "table");
    renderSchedulesContent();
  }

  function setPageSize(val) {
    pageSize = val === "all" ? "all" : (parseInt(val, 10) || 15);
    currentPage = 1;
    renderSchedulesContent();
  }

  function goToPage(page) {
    currentPage = page;
    renderSchedulesContent();
    let shell = document.querySelector(".rec-main-shell");
    if (shell) shell.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function getOrdinal(n) {
    let s = ["th", "st", "nd", "rd"], v = n % 100;
    return s[(v - 20) % 10] || s[v] || s[0];
  }

  function formatScheduleTiming(s) {
    let rule = s.DueRule || "GenerationPlusDays";
    if (rule === "FixedCalendarDay") {
      let gen = s.GenerationDay || 1;
      let due = s.DueCalendarDay === "last" ? "Last Day" : `Day ${s.DueCalendarDay || s.DueDay || 10}`;
      let timing = s.DueMonthTiming === "NextMonth" ? "Next Mo" : "Same Mo";
      return `
        <div><span style="font-weight:700;">Day ${gen}</span> <span style="color:var(--slate-400);">→</span> <span style="font-weight:700; color:#059669;">${due}</span></div>
        <div style="display:flex; gap:3px; align-items:center; margin-top:2px;">
          <span class="badge" style="font-size:0.62rem; padding:1px 5px; background:rgba(167,139,250,0.15); color:#a78bfa; border:1px solid rgba(167,139,250,0.3);">${timing}</span>
        </div>
      `;
    }
    if (rule === "SpecificDates") {
      let now = new Date();
      let genRaw = s.SpecificGenDate || s.StartDate || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(s.GenerationDay || s.DueDay || 10).padStart(2, "0")}`;
      let dueRaw = s.SpecificDueDate || s.EndDate || BillDeskAPI.calculateScheduleDueDate(s, `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
      let genFmt = DashboardComponent.formatDate(genRaw);
      let dueFmt = DashboardComponent.formatDate(dueRaw);
      return `
        <div style="font-size:0.75rem;" class="tabular-nums"><span style="font-weight:700;">${genFmt}</span> <span style="color:#64748b;">→</span> <span style="font-weight:700; color:var(--accent);">${dueFmt}</span></div>
        <div style="margin-top:2px;"><span class="badge" style="font-size:0.62rem; padding:1px 5px; background:rgba(124,140,255,0.14); color:var(--accent); border:1px solid rgba(124,140,255,0.3);">Single Cycle</span></div>
      `;
    }
    if (rule === "ImmediateSameDay") {
      let gen = s.GenerationDay || 1;
      return `
        <div><span style="font-weight:700;">Day ${gen}</span> <span style="color:var(--slate-400);">→</span> <span style="font-weight:700; color:#10b981;">Day ${gen}</span></div>
        <div style="margin-top:2px;"><span class="badge" style="font-size:0.62rem; padding:1px 5px; background:rgba(16,185,129,0.15); color:#10b981; border:1px solid rgba(16,185,129,0.3);">Immediate (Net 0)</span></div>
      `;
    }
    if (rule === "MonthEnd") {
      let due = s.DueCalendarDay === "last" ? "Last Day" : `Day ${s.DueCalendarDay || s.DueDay || 10}`;
      return `
        <div><span style="font-weight:700;">Month-End</span> <span style="color:var(--slate-400);">→</span> <span style="font-weight:700; color:#059669;">${due}</span></div>
        <div style="margin-top:2px;"><span class="badge" style="font-size:0.62rem; padding:1px 5px; background:rgba(236,72,153,0.15); color:#ec4899; border:1px solid rgba(236,72,153,0.3);">Next Mo</span></div>
      `;
    }
    // Default GenerationPlusDays
    let gen = s.GenerationDay || s.DueDay || 10;
    let dueIn = s.DueInDays || 0;
    let computed = gen + dueIn;
    return `
      <div>
        <span style="font-weight:700;">Day ${gen}</span>
        <span style="color:var(--slate-400); margin:0 2px;">→</span>
        <span style="font-weight:700; color:#059669;">Day ${computed}</span>
      </div>
      ${dueIn ? `<div style="font-size:0.7rem; color:var(--slate-500);">+${dueIn} days</div>` : ""}
    `;
  }

  async function autoGenerateDue() {
    App.showToast("Checking all active schedules for due cycles...", "info");
    try {
      let res = await BillDeskAPI.autoGenerateDueCycles(BillDeskAuth.getCurrentUser()?.email || "AutoScheduler");
      if (res && res.success) {
        let cnt = res.createdCount || 0;
        if (cnt > 0) {
          App.showToast(`⚡ Auto-generated ${cnt} new bill cycle(s) in Operator Tasks!`, "success");
          if (typeof BillDeskNotifications !== "undefined") BillDeskNotifications.refresh();
          App.refreshCurrentView();
        } else {
          App.showToast("✓ All due cycles for the current period are already generated.", "info");
        }
      } else {
        App.showToast((res && res.error) || "Auto-generation failed", "error");
      }
    } catch (err) {
      App.showToast("Auto-generation error: " + err.message, "error");
    }
  }

  function openScheduleModal(scheduleId = null) {
    let schedule = scheduleId ? (cachedData.recurringSchedules || []).find(s => s.ScheduleID === scheduleId) : null;
    let companies = cachedData.companies || [];
    let vendors = cachedData.vendors || [];
    let categories = cachedData.categories || [];
    let locations = (typeof BillDeskAPI !== "undefined" && BillDeskAPI.getLocations) ? BillDeskAPI.getLocations() : (cachedData.locations || []);
    let activeLocations = locations.filter(l => l.IsActive !== false);
    let masterCities = [...new Set(activeLocations.filter(l => l.CityName).map(l => l.CityName.trim()))].sort();
    if (masterCities.length === 0) {
      masterCities = ["Mumbai", "Kolkata", "New Delhi", "Bengaluru", "Pune", "Hyderabad", "Chennai", "Ahmedabad", "Jaipur"];
    }

    let initialAmount = schedule ? (parseFloat(schedule.ExpectedAmount) || 0) : 25000;
    let initialGenDay = schedule ? (schedule.GenerationDay || schedule.DueDay || 10) : 10;
    let initialDueIn = schedule ? (schedule.DueInDays || 10) : 10;
    let initialFreq = schedule ? schedule.Frequency : "Monthly";
    let defaultUniqueId = schedule ? (schedule.UniqueID || schedule.ScheduleID || "") : `REC-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    let initialDueRule = schedule?.DueRule || "GenerationPlusDays";
    let initialDueTiming = schedule?.DueMonthTiming || "ThisMonth";
    let initialDueCalDay = schedule?.DueCalendarDay || 10;
    let initialSpecGenDate = schedule?.SpecificGenDate || new Date().toISOString().slice(0, 10);
    let initialSpecDueDate = schedule?.SpecificDueDate || new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);

    let modalHtml = `
      <div class="modal-backdrop active" id="schedule-modal" style="padding: 1rem;">
        <div class="modal-dialog sch-split-modal" style="position:relative;">
          <div class="sch-split-wrapper">
            <!-- Left Gradient Sidebar with Live Intel Preview -->
            <div class="sch-sidebar">
              <div class="sch-sidebar-icon">⚡</div>
              <div class="sch-sidebar-title">${schedule ? "Edit Schedule" : "Create Recurring Schedule"}</div>
              <div class="sch-sidebar-desc">
                Set it once. BillDesk automatically triggers bill generation and computes statutory due dates every period.
              </div>

              <!-- Real-time Live Preview Card -->
              <div class="sch-live-preview">
                <div class="sch-preview-label">Live Preview</div>
                <div class="sch-preview-amount" id="sch-prev-amount">₹${initialAmount.toLocaleString("en-IN")}</div>
                <div class="sch-preview-amount-sub" id="sch-prev-freq-sub">per ${initialFreq.toLowerCase()} • Day ${initialGenDay} → Day ${initialGenDay + initialDueIn}</div>

                <div class="sch-preview-meta">
                  <div class="sch-preview-row">
                    <span class="label">Bill Cycle Day</span>
                    <span class="value" id="sch-prev-gen">Day ${initialGenDay}</span>
                  </div>
                  <div class="sch-preview-row">
                    <span class="label">Payment Due</span>
                    <span class="value" id="sch-prev-due">Day ${initialGenDay + initialDueIn}</span>
                  </div>
                  <div class="sch-preview-row">
                    <span class="label">Yearly Outflow</span>
                    <span class="value" id="sch-prev-yearly">₹${(initialAmount * 12).toLocaleString("en-IN")}</span>
                  </div>
                  <div class="sch-preview-row">
                    <span class="label">Paying Entity</span>
                    <span class="value" id="sch-prev-entity">${schedule ? DashboardComponent.escapeHtml(schedule.CompanyName || "Not selected") : "Select company"}</span>
                  </div>
                  <div class="sch-preview-row">
                    <span class="label">City & Location</span>
                    <span class="value" id="sch-prev-loc">${schedule ? DashboardComponent.escapeHtml([schedule.CityName, schedule.WorkLocation].filter(Boolean).join(" • ") || "Not set") : "Not set"}</span>
                  </div>
                  <div class="sch-preview-row">
                    <span class="label">Accounting Ledger</span>
                    <span class="value" id="sch-prev-ledger">${schedule && schedule.AccountingLedger ? DashboardComponent.escapeHtml(schedule.AccountingLedger) : "Not set"}</span>
                  </div>
                </div>
              </div>

              <div style="font-size:0.62rem; color:rgba(255,255,255,0.55); margin-top:1rem; line-height:1.4;">
                🔒 Compliant with Corporate Governance & MSME 45-day statutory timelines.
              </div>
            </div>

            <!-- Right Form Panel -->
            <div class="sch-form-panel" style="position:relative;">
              <button type="button" class="modal-close-btn" onclick="App.closeModal('schedule-modal')" style="position:absolute; top:1rem; right:1.25rem;">&times;</button>

              <form id="schedule-form" onsubmit="RecurringComponent.saveSchedule(event, '${scheduleId || ""}')">
                
                <!-- SECTION 1: BASIC DETAILS & IDENTIFIERS -->
                <div class="sch-section-label sec-blue">
                  <span class="sec-dot"></span> BASIC DETAILS & IDENTIFIERS
                </div>

                <div class="sch-form-row cols-2">
                  <div class="form-group">
                    <label class="form-label">Bill / Obligation Name *</label>
                    <input type="text" id="sch-billname" class="form-control" required value="${schedule ? DashboardComponent.escapeHtml(schedule.BillName) : ""}" placeholder="e.g. Airtel Broadband Bandra" oninput="RecurringComponent.updateDuePreview()">
                  </div>
                  <div class="form-group">
                    <label class="form-label">Unique ID (Schedule Code) *</label>
                    <div style="display:flex; gap:0.4rem;">
                      <input type="text" id="sch-unique-id" class="form-control" required value="${DashboardComponent.escapeHtml(defaultUniqueId)}" placeholder="e.g. REC-2026-MUM-001" oninput="RecurringComponent.updateDuePreview()">
                      <button type="button" class="btn btn-sm btn-secondary" onclick="RecurringComponent.generateUniqueId()" title="Generate Unique ID" style="white-space:nowrap; padding:0 0.65rem; font-size:0.75rem;">⚡ Auto</button>
                    </div>
                  </div>
                </div>

                <div class="sch-form-row cols-2">
                  <div class="form-group">
                    <label class="form-label">Company (Paying Entity) *</label>
                    <select id="sch-company" class="form-select" required onchange="RecurringComponent.handleCompanyChange()">
                      <option value="">Select Company</option>
                      ${companies.map(c => `<option value="${c.CompanyID}" ${schedule && schedule.CompanyID === c.CompanyID ? "selected" : ""}>${DashboardComponent.escapeHtml(c.CompanyName)}</option>`).join("")}
                    </select>
                  </div>
                  <div class="form-group">
                    <label class="form-label">Vendor (Payee) *</label>
                    <select id="sch-vendor" class="form-select" required onchange="RecurringComponent.updateDuePreview()">
                      <option value="">Select Vendor</option>
                      ${vendors.map(v => `<option value="${v.VendorID}" ${schedule && schedule.VendorID === v.VendorID ? "selected" : ""}>${DashboardComponent.escapeHtml(v.VendorName)}</option>`).join("")}
                    </select>
                  </div>
                </div>

                <div class="sch-form-row cols-2">
                  <div class="form-group">
                    <label class="form-label">Category / Expense Head *</label>
                    <select id="sch-category" class="form-select" required>
                      <option value="">Select Category</option>
                      ${categories.map(cat => `<option value="${cat.CategoryID}" ${schedule && schedule.CategoryID === cat.CategoryID ? "selected" : ""}>${DashboardComponent.escapeHtml(cat.CategoryName)}</option>`).join("")}
                    </select>
                  </div>
                  <div class="form-group">
                    <label class="form-label">Expected Amount (₹) *</label>
                    <input type="number" id="sch-amount" class="form-control" required step="0.01" value="${schedule ? schedule.ExpectedAmount : "25000"}" placeholder="25000" oninput="RecurringComponent.updateDuePreview()">
                  </div>
                </div>

                <!-- SECTION 2: ACCOUNTING & LOCATION MAPPING -->
                <div class="sch-section-label sec-purple">
                  <span class="sec-dot"></span> ACCOUNTING & WORK LOCATION MAPPING
                </div>

                <div class="sch-form-row cols-2">
                  <div class="form-group">
                    <label class="form-label">Accounting Entity</label>
                    <select id="sch-accounting-entity" class="form-select" onchange="RecurringComponent.handleAccountingEntityChange()">
                      <option value="">Select Accounting Entity</option>
                      ${companies.map(c => {
                        let isSelected = schedule && (schedule.AccountingEntity === c.CompanyName || schedule.AccountingEntity === c.CompanyID);
                        return `<option value="${DashboardComponent.escapeHtml(c.CompanyName)}" ${isSelected ? "selected" : ""}>${DashboardComponent.escapeHtml(c.CompanyName)}</option>`;
                      }).join("")}
                      ${schedule && schedule.AccountingEntity && !companies.some(c => c.CompanyName === schedule.AccountingEntity || c.CompanyID === schedule.AccountingEntity) ? `<option value="${DashboardComponent.escapeHtml(schedule.AccountingEntity)}" selected>${DashboardComponent.escapeHtml(schedule.AccountingEntity)}</option>` : ""}
                    </select>
                  </div>
                  <div class="form-group">
                    <label class="form-label">Accounting Ledger</label>
                    <input type="text" id="sch-accounting-ledger" class="form-control" value="${schedule ? DashboardComponent.escapeHtml(schedule.AccountingLedger || "") : ""}" placeholder="e.g. Electricity OPEX A/c #5010" oninput="RecurringComponent.updateDuePreview()">
                  </div>
                </div>

                <div class="sch-form-row cols-2">
                  <div class="form-group">
                    <label class="form-label">City Name</label>
                    <input type="text" id="sch-city-name" list="city-suggestions" class="form-control" value="${schedule ? DashboardComponent.escapeHtml(schedule.CityName || schedule.City || "") : ""}" placeholder="e.g. Mumbai, Kolkata, Delhi" oninput="RecurringComponent.onCityInputChange()">
                    <datalist id="city-suggestions">
                      ${masterCities.map(c => `<option value="${DashboardComponent.escapeHtml(c)}">`).join("")}
                    </datalist>
                  </div>
                  <div class="form-group">
                    <label class="form-label">Work Location</label>
                    <select id="sch-work-location" class="form-select" onchange="RecurringComponent.handleLocationChange()">
                      <option value="">Select Work Location</option>
                      ${activeLocations.map(loc => {
                        let optVal = loc.LocationName;
                        let label = loc.LocationName + (loc.CityName ? ` (${loc.CityName})` : '');
                        let isSelected = schedule && (schedule.WorkLocation === loc.LocationName || schedule.WorkLocation === label);
                        return `<option value="${DashboardComponent.escapeHtml(optVal)}" data-city="${DashboardComponent.escapeHtml(loc.CityName || '')}" ${isSelected ? "selected" : ""}>${DashboardComponent.escapeHtml(label)}</option>`;
                      }).join("")}
                      ${schedule && schedule.WorkLocation && !activeLocations.some(l => l.LocationName === schedule.WorkLocation) ? `<option value="${DashboardComponent.escapeHtml(schedule.WorkLocation)}" selected>${DashboardComponent.escapeHtml(schedule.WorkLocation)}</option>` : ""}
                    </select>
                  </div>
                </div>

                <!-- SECTION 3: BILLING CYCLE & DUE RULES -->
                <div class="sch-section-label sec-teal">
                  <span class="sec-dot"></span> BILLING CYCLE & DUE SCHEDULE
                </div>

                <div class="sch-form-row cols-2" style="margin-bottom:0.85rem;">
                  <div class="form-group">
                    <label class="form-label">Billing Frequency *</label>
                    <select id="sch-frequency" class="form-select" required onchange="RecurringComponent.updateDuePreview()">
                      <option value="Monthly" ${!schedule || schedule.Frequency === "Monthly" ? "selected" : ""}>Monthly</option>
                      <option value="Weekly" ${schedule && schedule.Frequency === "Weekly" ? "selected" : ""}>Weekly</option>
                      <option value="Quarterly" ${schedule && schedule.Frequency === "Quarterly" ? "selected" : ""}>Quarterly</option>
                      <option value="Yearly" ${schedule && schedule.Frequency === "Yearly" ? "selected" : ""}>Yearly</option>
                      <option value="One-Time" ${schedule && schedule.Frequency === "One-Time" ? "selected" : ""}>One-Time / Single Cycle</option>
                    </select>
                  </div>
                  <div class="form-group">
                    <label class="form-label">Schedule Mode / Due Rule *</label>
                    <select id="sch-due-rule" class="form-select" required onchange="RecurringComponent.onDueRuleChange()">
                      <option value="GenerationPlusDays" ${initialDueRule === "GenerationPlusDays" ? "selected" : ""}>Mode 1: Day + Offset Days (e.g. Day 10 + 10d)</option>
                      <option value="FixedCalendarDay" ${initialDueRule === "FixedCalendarDay" ? "selected" : ""}>Mode 2: Fixed Calendar Days (This/Next Month)</option>
                      <option value="SpecificDates" ${initialDueRule === "SpecificDates" ? "selected" : ""}>Mode 3: Specific Single-Cycle Exact Dates</option>
                      <option value="ImmediateSameDay" ${initialDueRule === "ImmediateSameDay" ? "selected" : ""}>Mode 4: Same-Day Immediate Due (Net 0)</option>
                      <option value="MonthEnd" ${initialDueRule === "MonthEnd" ? "selected" : ""}>Mode 5: Month-End Generation (Due Next Month)</option>
                    </select>
                  </div>
                </div>

                <!-- Rule Mode 1: Day + Offset -->
                <div id="sch-mode-genplus" class="sch-rule-container" style="${initialDueRule === 'GenerationPlusDays' ? '' : 'display:none;'}">
                  <div style="font-size:0.75rem; color:#38bdf8; font-weight:600; margin-bottom:0.5rem; display:flex; align-items:center; gap:0.4rem;">
                    <span>⚡</span> Day + Offset Mode: Calculates payment due date by adding N days to the generation day.
                  </div>
                  <div class="sch-form-row cols-2">
                    <div class="form-group">
                      <label class="form-label">Bill Generation Day (1–31) *</label>
                      <select id="sch-genday" class="form-select" onchange="RecurringComponent.updateDuePreview()">
                        ${Array.from({length: 31}, (_, i) => i + 1).map(d => `<option value="${d}" ${(schedule ? (schedule.GenerationDay || schedule.DueDay || 10) : 10) == d ? "selected" : ""}>Day ${d}</option>`).join("")}
                      </select>
                    </div>
                    <div class="form-group">
                      <label class="form-label">Payment Due In (Days) *</label>
                      <select id="sch-duein" class="form-select" onchange="RecurringComponent.updateDuePreview()">
                        ${Array.from({length: 60}, (_, i) => i + 1).map(d => `<option value="${d}" ${(schedule ? (schedule.DueInDays || 10) : 10) == d ? "selected" : ""}>+ ${d} Days</option>`).join("")}
                      </select>
                    </div>
                  </div>
                </div>

                <!-- Rule Mode 2: Fixed Calendar Day -->
                <div id="sch-mode-fixedcal" class="sch-rule-container" style="${initialDueRule === 'FixedCalendarDay' ? '' : 'display:none;'}">
                  <div style="font-size:0.75rem; color:#a78bfa; font-weight:600; margin-bottom:0.5rem; display:flex; align-items:center; gap:0.4rem;">
                    <span>📅</span> Fixed Calendar Day Mode: Set generation day and specify due date in This Month or Next Month.
                  </div>
                  <div class="sch-form-row cols-3">
                    <div class="form-group">
                      <label class="form-label">Bill Generation Day *</label>
                      <select id="sch-fixed-genday" class="form-select" onchange="RecurringComponent.updateDuePreview()">
                        ${Array.from({length: 31}, (_, i) => i + 1).map(d => `<option value="${d}" ${(schedule ? (schedule.GenerationDay || 2) : 2) == d ? "selected" : ""}>${d}${getOrdinal(d)} of Month</option>`).join("")}
                      </select>
                    </div>
                    <div class="form-group">
                      <label class="form-label">Due Month Timing *</label>
                      <select id="sch-fixed-timing" class="form-select" onchange="RecurringComponent.updateDuePreview()">
                        <option value="ThisMonth" ${initialDueTiming === 'ThisMonth' ? 'selected' : ''}>This Month (Same Month)</option>
                        <option value="NextMonth" ${initialDueTiming === 'NextMonth' ? 'selected' : ''}>Next Month</option>
                      </select>
                    </div>
                    <div class="form-group">
                      <label class="form-label">Due Calendar Day *</label>
                      <select id="sch-fixed-dueday" class="form-select" onchange="RecurringComponent.updateDuePreview()">
                        ${Array.from({length: 31}, (_, i) => i + 1).map(d => `<option value="${d}" ${(initialDueCalDay == d) ? "selected" : ""}>${d}${getOrdinal(d)} Day</option>`).join("")}
                        <option value="last" ${initialDueCalDay === 'last' ? 'selected' : ''}>Last Day of Month</option>
                      </select>
                    </div>
                  </div>
                </div>

                <!-- Rule Mode 3: Specific Single-Cycle Dates -->
                <div id="sch-mode-specific" class="sch-rule-container" style="${initialDueRule === 'SpecificDates' ? '' : 'display:none;'}">
                  <div style="font-size:0.75rem; color:#f59e0b; font-weight:600; margin-bottom:0.5rem; display:flex; align-items:center; gap:0.4rem;">
                    <span>🎯</span> Single-Cycle Exact Dates: Applies exact calendar dates for this specific billing cycle only.
                  </div>
                  <div class="sch-form-row cols-2">
                    <div class="form-group">
                      <label class="form-label">Bill Generation Date *</label>
                      <input type="date" id="sch-spec-gendate" class="form-control" value="${initialSpecGenDate}" onchange="RecurringComponent.updateDuePreview()">
                    </div>
                    <div class="form-group">
                      <label class="form-label">Bill Due Date *</label>
                      <input type="date" id="sch-spec-duedate" class="form-control" value="${initialSpecDueDate}" onchange="RecurringComponent.updateDuePreview()">
                    </div>
                  </div>
                </div>

                <!-- Rule Mode 4: Immediate Same Day (Net 0) -->
                <div id="sch-mode-immediate" class="sch-rule-container" style="${initialDueRule === 'ImmediateSameDay' ? '' : 'display:none;'}">
                  <div style="font-size:0.75rem; color:#10b981; font-weight:600; margin-bottom:0.5rem; display:flex; align-items:center; gap:0.4rem;">
                    <span>⚡</span> Immediate Due (Net 0): Auto-debit / instant payment obligations due on the generation day.
                  </div>
                  <div class="sch-form-row cols-2">
                    <div class="form-group">
                      <label class="form-label">Bill Generation Day *</label>
                      <select id="sch-immed-genday" class="form-select" onchange="RecurringComponent.updateDuePreview()">
                        ${Array.from({length: 31}, (_, i) => i + 1).map(d => `<option value="${d}" ${(schedule ? (schedule.GenerationDay || 1) : 1) == d ? "selected" : ""}>Day ${d}</option>`).join("")}
                      </select>
                    </div>
                    <div class="form-group">
                      <label class="form-label">Payment Due Grace Period</label>
                      <input type="text" class="form-control" value="Same Day (0 Days Grace / Instant)" disabled style="opacity:0.75;">
                    </div>
                  </div>
                </div>

                <!-- Rule Mode 5: Month-End Generation -->
                <div id="sch-mode-monthend" class="sch-rule-container" style="${initialDueRule === 'MonthEnd' ? '' : 'display:none;'}">
                  <div style="font-size:0.75rem; color:#ec4899; font-weight:600; margin-bottom:0.5rem; display:flex; align-items:center; gap:0.4rem;">
                    <span>🏁</span> Month-End Billing: Generates on the final day of each calendar month, due in Next Month.
                  </div>
                  <div class="sch-form-row cols-2">
                    <div class="form-group">
                      <label class="form-label">Generation Timing</label>
                      <input type="text" class="form-control" value="Last Day of Billing Month (28th–31st auto)" disabled style="opacity:0.75;">
                    </div>
                    <div class="form-group">
                      <label class="form-label">Due In Next Month *</label>
                      <select id="sch-monthend-dueday" class="form-select" onchange="RecurringComponent.updateDuePreview()">
                        ${Array.from({length: 31}, (_, i) => i + 1).map(d => `<option value="${d}" ${(initialDueCalDay == d) ? "selected" : ""}>Day ${d} of Next Month</option>`).join("")}
                        <option value="last" ${initialDueCalDay === 'last' ? 'selected' : ''}>Last Day of Next Month</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div class="sch-due-preview-bar" id="sch-due-preview">
                  <span style="font-size:1rem;">🗓️</span>
                  <span id="sch-due-preview-text">Bill generates on Day ${initialGenDay} → Due on Day ${initialGenDay + initialDueIn} of the month (+${initialDueIn} days)</span>
                </div>

                <!-- SECTION 4: REFERENCE & AUDIT -->
                <div class="sch-section-label sec-amber">
                  <span class="sec-dot"></span> REFERENCE & AUDIT TRAIL
                </div>

                <div class="form-group" style="margin-bottom:1.25rem;">
                  <label class="form-label">Notes & GL / PO Reference</label>
                  <input type="text" id="sch-notes" class="form-control" value="${schedule ? DashboardComponent.escapeHtml(schedule.Notes || "") : ""}" placeholder="e.g. Contract No. 49204, Cost Centre 102, PO #8812">
                </div>

                <div class="sch-form-footer">
                  <div class="sch-footer-note">
                    Fields marked * are mandatory. Calculation auto-syncs with backend schedules.
                  </div>
                  <div class="sch-footer-actions">
                    <button type="button" class="btn btn-secondary" onclick="App.closeModal('schedule-modal')">Cancel</button>
                    <button type="submit" class="btn btn-primary" id="m-sch-submit-btn">${schedule ? 'Update Schedule' : 'Save Schedule'}</button>
                  </div>
                </div>

              </form>
            </div>
          </div>
        </div>
      </div>
    `;

    document.getElementById("modal-container").innerHTML = modalHtml;
    updateDuePreview();
  }

  async function saveSchedule(e, scheduleId) {
    e.preventDefault();
    let billName = document.getElementById("sch-billname").value.trim();
    let uniqueId = document.getElementById("sch-unique-id")?.value.trim() || ("SCH-" + Date.now());
    let companyId = document.getElementById("sch-company").value;
    let vendorId = document.getElementById("sch-vendor").value;
    let categoryId = document.getElementById("sch-category").value;
    let accountingEntity = document.getElementById("sch-accounting-entity")?.value.trim() || "";
    let accountingLedger = document.getElementById("sch-accounting-ledger")?.value.trim() || "";
    let cityName = document.getElementById("sch-city-name")?.value.trim() || "";
    let workLocation = document.getElementById("sch-work-location")?.value || "";
    let expectedAmount = parseFloat(document.getElementById("sch-amount").value) || 0;
    let frequency = document.getElementById("sch-frequency").value;
    let dueRule = document.getElementById("sch-due-rule")?.value || "GenerationPlusDays";

    let generationDay = 10;
    let dueInDays = 10;
    let dueDay = 20;
    let dueCalendarDay = 10;
    let dueMonthTiming = "ThisMonth";
    let specificGenDate = "";
    let specificDueDate = "";

    if (dueRule === "FixedCalendarDay") {
      generationDay = parseInt(document.getElementById("sch-fixed-genday")?.value, 10) || 2;
      dueMonthTiming = document.getElementById("sch-fixed-timing")?.value || "ThisMonth";
      let calVal = document.getElementById("sch-fixed-dueday")?.value || "10";
      dueCalendarDay = calVal === "last" ? "last" : parseInt(calVal, 10);
      dueDay = dueCalendarDay === "last" ? 31 : dueCalendarDay;
      dueInDays = dueMonthTiming === "NextMonth" ? 30 : Math.max(0, (typeof dueCalendarDay === "number" ? dueCalendarDay - generationDay : 10));
    } else if (dueRule === "SpecificDates") {
      specificGenDate = document.getElementById("sch-spec-gendate")?.value || "";
      specificDueDate = document.getElementById("sch-spec-duedate")?.value || "";
      generationDay = specificGenDate ? new Date(specificGenDate).getDate() : 1;
      dueDay = specificDueDate ? new Date(specificDueDate).getDate() : 10;
      if (specificGenDate && specificDueDate) {
        dueInDays = Math.max(0, Math.round((new Date(specificDueDate) - new Date(specificGenDate)) / 86400000));
      }
    } else if (dueRule === "ImmediateSameDay") {
      generationDay = parseInt(document.getElementById("sch-immed-genday")?.value, 10) || 1;
      dueInDays = 0;
      dueDay = generationDay;
    } else if (dueRule === "MonthEnd") {
      generationDay = 31;
      let calVal = document.getElementById("sch-monthend-dueday")?.value || "10";
      dueCalendarDay = calVal === "last" ? "last" : parseInt(calVal, 10);
      dueDay = dueCalendarDay === "last" ? 31 : dueCalendarDay;
      dueMonthTiming = "NextMonth";
      dueInDays = 10;
    } else {
      // GenerationPlusDays
      generationDay = parseInt(document.getElementById("sch-genday")?.value, 10) || 10;
      dueInDays = parseInt(document.getElementById("sch-duein")?.value, 10) || 10;
      dueDay = generationDay + dueInDays;
    }

    let notes = document.getElementById("sch-notes").value.trim();

    let comp = (cachedData.companies || []).find(c => c.CompanyID === companyId);
    let vend = (cachedData.vendors || []).find(v => v.VendorID === vendorId);
    let cat = (cachedData.categories || []).find(c => c.CategoryID === categoryId);

    let scheduleData = {
      ScheduleID: scheduleId || undefined,
      UniqueID: uniqueId,
      BillName: billName,
      CompanyID: companyId,
      CompanyName: comp ? comp.CompanyName : "",
      VendorID: vendorId,
      VendorName: vend ? vend.VendorName : "",
      CategoryID: categoryId,
      CategoryName: cat ? cat.CategoryName : "",
      AccountingEntity: accountingEntity,
      AccountingLedger: accountingLedger,
      CityName: cityName,
      WorkLocation: workLocation,
      ExpectedAmount: expectedAmount,
      Frequency: frequency,
      DueRule: dueRule,
      GenerationDay: generationDay,
      DueInDays: dueInDays,
      DueDay: dueDay,
      DueCalendarDay: dueCalendarDay,
      DueMonthTiming: dueMonthTiming,
      SpecificGenDate: specificGenDate,
      SpecificDueDate: specificDueDate,
      Currency: "INR",
      InvoiceDeadlineDays: 5,
      OwnerUserID: BillDeskAuth.getCurrentUser()?.userId || "",
      Notes: notes,
      IsActive: true
    };

    let btn = document.getElementById("m-sch-submit-btn");
    let origText = btn ? btn.innerHTML : "Save Schedule";
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span style="display:inline-block; animation:spin 1s infinite linear; margin-right:6px;">⌛</span> Saving to Google Sheet...`;
    }

    try {
      let res = await BillDeskAPI.saveSchedule(scheduleData, BillDeskAuth.getCurrentUser()?.email);
      if (btn) btn.innerHTML = `✓ Saved to Google Sheet!`;
      App.showToast("✓ Recurring schedule saved successfully to Google Sheet!", "success");
      setTimeout(() => {
        App.closeModal("schedule-modal");
        App.refreshCurrentView();
      }, 500);
    } catch (err) {
      App.showToast("Failed to save schedule: " + err.message, "error");
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origText;
      }
    }
  }

  async function generateCycle(scheduleId) {
    let periodKey = prompt("Enter Period Key for this cycle (e.g. 2026-10 or 2026-Q4):", new Date().toISOString().slice(0, 7));
    if (!periodKey) return;

    App.showToast("Generating cycle for " + periodKey + "...", "info");
    let res = await BillDeskAPI.generateCycle(scheduleId, periodKey, BillDeskAuth.getCurrentUser()?.email);
    if (res && res.success) {
      App.showToast("Cycle created successfully for " + periodKey + "!", "success");
      App.refreshCurrentView();
    } else {
      App.showToast((res && res.error) || "Failed to generate cycle", "error");
    }
  }

  // ==========================================
  // BULK CSV / EXCEL IMPORT FOR RECURRING SCHEDULES
  // ==========================================
  const IMPORT_CONFIG = {
    title: "Recurring Schedules",
    filename: "Recurring_Schedules_Template.csv",
    headers: [
      "Bill Name",
      "Company Name",
      "Vendor Name",
      "Category Name",
      "Expected Amount",
      "Frequency",
      "Generation Day",
      "Due In Days",
      "Notes"
    ],
    sample: [
      [
        "Airtel Office LeaseLine Bandra",
        "Gretex Corporate Services Ltd",
        "Tata Tele Business Services",
        "Cloud & Telecom Subscriptions",
        "15000",
        "Monthly",
        "10",
        "15",
        "Contract #98234"
      ],
      [
        "BKC Office Rent",
        "Gretex Corporate Services Ltd",
        "Amazon Web Services India",
        "Office Rent & Maintenance",
        "125000",
        "Monthly",
        "5",
        "10",
        "Floor 4 Lease"
      ]
    ],
    previewCols: [
      { label: "Bill Name", key: "BillName" },
      { label: "Company", key: "CompanyName" },
      { label: "Vendor", key: "VendorName" },
      { label: "Category", key: "CategoryName" },
      { label: "Amount", key: "ExpectedAmountFormatted" },
      { label: "Freq", key: "Frequency" },
      { label: "Gen Day", key: "GenerationDay" },
      { label: "Due In", key: "DueInDays" }
    ]
  };

  let activeImportRows = [];

  function openImportModal() {
    activeImportRows = [];

    let modalHtml = `
      <div class="modal-backdrop active" id="recurring-import-modal">
        <div class="modal-dialog" style="max-width: 720px;">
          <div class="modal-header">
            <div class="modal-title">Bulk Import Recurring Schedules</div>
            <button class="modal-close-btn" onclick="App.closeModal('recurring-import-modal')">&times;</button>
          </div>
          <div class="modal-body">
            <!-- Step 1: Download Template -->
            <div style="background:rgba(255, 255, 255, 0.04); border:1px solid rgba(255, 255, 255, 0.12); border-radius:var(--radius-md); padding:0.85rem 1rem; margin-bottom:1.25rem; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem;">
              <div>
                <div style="font-weight:700; font-size:0.88rem; color:#ffffff;">Step 1: Download Standard Template</div>
                <div style="font-size:0.75rem; color:#94a3b8;">Use our sample template to format your Excel or CSV recurring schedules.</div>
              </div>
              <button type="button" class="btn btn-sm btn-secondary" onclick="RecurringComponent.downloadSampleTemplate()">
                📥 Download Template (.csv)
              </button>
            </div>

            <!-- Step 2: Upload File -->
            <div class="form-group" style="margin-bottom:1rem;">
              <label class="form-label" style="font-weight:700;">Step 2: Upload CSV or Excel (.xlsx, .xls, .csv)</label>
              <input type="file" id="rec-import-file" class="form-control" accept=".csv, .xlsx, .xls" onchange="RecurringComponent.handleImportFileSelect(event)">
            </div>

            <!-- Paste CSV Alternative -->
            <div class="form-group" style="margin-bottom:1.25rem;">
              <details>
                <summary style="font-size:0.8rem; color:#94a3b8; cursor:pointer; font-weight:600; margin-bottom:0.5rem;">
                  Or paste CSV text manually
                </summary>
                <textarea id="rec-import-csv-text" class="form-control" rows="3" placeholder="Paste CSV text here including header row..." oninput="RecurringComponent.handleImportTextPaste(event)" style="font-family:monospace; font-size:0.75rem;"></textarea>
              </details>
            </div>

            <!-- Step 3: Live Preview -->
            <div id="rec-import-preview-area">
              <div style="padding:1.5rem; text-align:center; color:#94a3b8; background:rgba(255, 255, 255, 0.02); border:1px dashed rgba(255, 255, 255, 0.15); border-radius:var(--radius-md);">
                Upload a file or paste CSV text above to preview schedules before saving.
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" onclick="App.closeModal('recurring-import-modal')">Cancel</button>
            <button type="button" class="btn btn-primary" id="rec-import-confirm-btn" onclick="RecurringComponent.submitImport()" disabled>
              Confirm & Import (0 Schedules)
            </button>
          </div>
        </div>
      </div>
    `;

    document.getElementById("modal-container").innerHTML = modalHtml;
  }

  function downloadSampleTemplate() {
    let csvContent = IMPORT_CONFIG.headers.map(escapeCsvVal).join(",") + "\n";
    IMPORT_CONFIG.sample.forEach(row => {
      csvContent += row.map(escapeCsvVal).join(",") + "\n";
    });

    let blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    let link = document.createElement("a");
    let url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", IMPORT_CONFIG.filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    App.showToast(`Template downloaded: ${IMPORT_CONFIG.filename}`, "info");
  }

  function escapeCsvVal(val) {
    let s = String(val === undefined || val === null ? "" : val);
    if (s.includes(",") || s.includes('"') || s.includes("\n")) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function handleImportFileSelect(event) {
    let file = event.target.files && event.target.files[0];
    if (!file) return;

    let isExcel = file.name.endsWith(".xlsx") || file.name.endsWith(".xls");
    if (isExcel && window.XLSX) {
      let reader = new FileReader();
      reader.onload = function (e) {
        try {
          let data = new Uint8Array(e.target.result);
          let workbook = XLSX.read(data, { type: "array" });
          let sheetName = workbook.SheetNames[0];
          let rawJson = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "" });
          let normalized = rawJson.map(row => {
            let n = {};
            for (let k in row) n[String(k).trim().toLowerCase()] = String(row[k]);
            return n;
          });
          processParsedRows(normalized);
        } catch (err) {
          App.showToast("Failed to parse Excel file: " + err.message, "error");
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      let reader = new FileReader();
      reader.onload = function (e) {
        try {
          let rows = parseCsvText(e.target.result);
          processParsedRows(rows);
        } catch (err) {
          App.showToast("Failed to parse CSV file: " + err.message, "error");
        }
      };
      reader.readAsText(file);
    }
  }

  function handleImportTextPaste(event) {
    let text = event.target.value.trim();
    if (!text) {
      renderImportPreview([]);
      return;
    }
    let rows = parseCsvText(text);
    processParsedRows(rows);
  }

  function parseCsvText(text) {
    let lines = text.split(/\r\n|\n|\r/).filter(l => l.trim().length > 0);
    if (lines.length < 2) return [];

    let headers = parseCsvRow(lines[0]).map(h => h.trim().toLowerCase());
    let rows = [];

    for (let i = 1; i < lines.length; i++) {
      let values = parseCsvRow(lines[i]);
      if (!values || values.length === 0 || values.every(v => !v.trim())) continue;
      let obj = {};
      headers.forEach((h, idx) => {
        obj[h] = values[idx] !== undefined ? values[idx].trim() : "";
      });
      rows.push(obj);
    }
    return rows;
  }

  function parseCsvRow(rowStr) {
    let result = [];
    let insideQuotes = false;
    let entry = "";
    for (let i = 0; i < rowStr.length; i++) {
      let c = rowStr[i];
      if (c === '"') {
        if (insideQuotes && rowStr[i + 1] === '"') {
          entry += '"';
          i++;
        } else {
          insideQuotes = !insideQuotes;
        }
      } else if (c === ',' && !insideQuotes) {
        result.push(entry);
        entry = "";
      } else {
        entry += c;
      }
    }
    result.push(entry);
    return result;
  }

  function processParsedRows(rawRows) {
    let companies = (cachedData && cachedData.companies) || [];
    let vendors = (cachedData && cachedData.vendors) || [];
    let categories = (cachedData && cachedData.categories) || [];

    let validRows = [];

    for (let r of rawRows) {
      let billName = r["bill name"] || r["bill"] || r["obligation"] || r["name"] || "";
      if (!billName) continue;

      let compInput = r["company name"] || r["company"] || r["paying entity"] || "";
      let vendInput = r["vendor name"] || r["vendor"] || r["payee"] || "";
      let catInput = r["category name"] || r["category"] || r["expense head"] || "";
      let uniqueIdVal = r["unique id"] || r["uniqueid"] || r["schedule code"] || r["code"] || "";
      let acctEntityVal = r["accounting entity"] || r["entity"] || "";
      let acctLedgerVal = r["accounting ledger"] || r["ledger"] || "";
      let cityVal = r["city name"] || r["city"] || "";
      let workLocVal = r["work location"] || r["location"] || "";
      let amountVal = parseFloat(r["expected amount"] || r["amount"] || r["expected"] || 0) || 0;
      let freqVal = r["frequency"] || "Monthly";
      let genDayVal = parseInt(r["generation day"] || r["gen day"] || r["due day"] || r["day"] || 10, 10) || 10;
      let dueInVal = parseInt(r["due in days"] || r["due in"] || r["duein"] || 10, 10) || 10;
      let notesVal = r["notes"] || r["note"] || r["gl reference"] || "";

      // Match Company
      let compMatch = companies.find(c =>
        String(c.CompanyName || "").trim().toLowerCase() === compInput.trim().toLowerCase() ||
        String(c.Aliases || "").trim().toLowerCase().includes(compInput.trim().toLowerCase())
      );
      let companyId = compMatch ? compMatch.CompanyID : (companies[0] ? companies[0].CompanyID : "");
      let companyName = compMatch ? compMatch.CompanyName : (compInput || (companies[0] ? companies[0].CompanyName : ""));

      // Match Vendor
      let vendMatch = vendors.find(v =>
        String(v.VendorName || "").trim().toLowerCase() === vendInput.trim().toLowerCase() ||
        String(v.PayeeName || "").trim().toLowerCase() === vendInput.trim().toLowerCase() ||
        String(v.Aliases || "").trim().toLowerCase().includes(vendInput.trim().toLowerCase())
      );
      let vendorId = vendMatch ? vendMatch.VendorID : (vendors[0] ? vendors[0].VendorID : "");
      let vendorName = vendMatch ? vendMatch.VendorName : (vendInput || (vendors[0] ? vendors[0].VendorName : ""));

      // Match Category
      let catMatch = categories.find(c =>
        String(c.CategoryName || "").trim().toLowerCase() === catInput.trim().toLowerCase()
      );
      let categoryId = catMatch ? catMatch.CategoryID : (categories[0] ? categories[0].CategoryID : "");
      let categoryName = catMatch ? catMatch.CategoryName : (catInput || (categories[0] ? categories[0].CategoryName : ""));

      let scheduleObj = {
        BillName: billName,
        UniqueID: uniqueIdVal || ("SCH-" + Date.now().toString(36).toUpperCase()),
        CompanyID: companyId,
        CompanyName: companyName,
        VendorID: vendorId,
        VendorName: vendorName,
        CategoryID: categoryId,
        CategoryName: categoryName,
        AccountingEntity: acctEntityVal,
        AccountingLedger: acctLedgerVal,
        CityName: cityVal,
        WorkLocation: workLocVal,
        ExpectedAmount: amountVal,
        ExpectedAmountFormatted: "₹" + amountVal.toLocaleString("en-IN"),
        Frequency: ["Monthly", "Weekly", "Quarterly", "Yearly"].includes(freqVal) ? freqVal : "Monthly",
        DueRule: "GenerationPlusDays",
        GenerationDay: (genDayVal >= 1 && genDayVal <= 30) ? genDayVal : 10,
        DueInDays: (dueInVal >= 1 && dueInVal <= 28) ? dueInVal : 10,
        DueDay: ((genDayVal >= 1 && genDayVal <= 30) ? genDayVal : 10) + ((dueInVal >= 1 && dueInVal <= 28) ? dueInVal : 10),
        Currency: "INR",
        InvoiceDeadlineDays: 5,
        OwnerUserID: BillDeskAuth.getCurrentUser()?.userId || "",
        Notes: notesVal,
        IsActive: true
      };

      validRows.push(scheduleObj);
    }

    activeImportRows = validRows;
    renderImportPreview(validRows);
  }

  function renderImportPreview(rows) {
    let container = document.getElementById("rec-import-preview-area");
    let btn = document.getElementById("rec-import-confirm-btn");

    if (!container) return;

    if (!rows || rows.length === 0) {
      container.innerHTML = `
        <div style="padding:1.5rem; text-align:center; color:#94a3b8; background:rgba(255, 255, 255, 0.02); border:1px dashed rgba(255, 255, 255, 0.15); border-radius:var(--radius-md);">
          No valid schedules detected yet. Please upload a CSV/Excel file or paste CSV text above.
        </div>
      `;
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = `Confirm & Import (0 Schedules)`;
      }
      return;
    }

    let cols = IMPORT_CONFIG.previewCols || [];
    let previewHtml = `
      <div style="margin-bottom:0.75rem; display:flex; justify-content:space-between; align-items:center;">
        <span style="font-weight:700; color:#059669; font-size:0.9rem;">
          ✓ Found ${rows.length} valid recurring schedules ready to import:
        </span>
        <span style="font-size:0.75rem; color:var(--slate-500);">Showing up to 5 preview rows</span>
      </div>
      <div class="table-responsive" style="max-height:220px; overflow-y:auto; border:1px solid var(--slate-200); border-radius:var(--radius-md);">
        <table class="data-table" style="font-size:0.8rem;">
          <thead>
            <tr>
              ${cols.map(c => `<th>${c.label}</th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${rows.slice(0, 5).map(r => `
              <tr>
                ${cols.map(c => `<td><strong>${DashboardComponent.escapeHtml(String(r[c.key] || '-'))}</strong></td>`).join("")}
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;

    container.innerHTML = previewHtml;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `Confirm & Import ${rows.length} Schedules to Google Sheet`;
    }
  }

  async function submitImport() {
    let btn = document.getElementById("rec-import-confirm-btn");
    let origText = btn ? btn.innerHTML : "Confirm & Import";

    if (!activeImportRows || activeImportRows.length === 0) {
      App.showToast("No valid recurring schedules to import.", "warning");
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span style="display:inline-block; animation:spin 1s infinite linear; margin-right:6px;">⌛</span> Importing ${activeImportRows.length} schedules to Google Sheet...`;
    }

    try {
      let res = await BillDeskAPI.importMasters("RecurringSchedules", activeImportRows, BillDeskAuth.getCurrentUser()?.email);
      let count = (res && res.count) || activeImportRows.length;

      if (btn) btn.innerHTML = `✓ Imported ${count} schedules!`;
      App.showToast(`✓ Successfully imported ${count} recurring schedules to Google Sheet!`, "success");

      cachedData = await BillDeskAPI.getInitialData();
      setTimeout(() => {
        App.closeModal("recurring-import-modal");
        App.refreshCurrentView();
      }, 500);
    } catch (e) {
      App.showToast("Import failed: " + e.message, "error");
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origText;
      }
    }
  }

  function onDueRuleChange() {
    let rule = document.getElementById("sch-due-rule")?.value || "GenerationPlusDays";
    let modes = ["genplus", "fixedcal", "specific", "immediate", "monthend"];
    let target = "";
    if (rule === "GenerationPlusDays") target = "genplus";
    else if (rule === "FixedCalendarDay") target = "fixedcal";
    else if (rule === "SpecificDates") target = "specific";
    else if (rule === "ImmediateSameDay") target = "immediate";
    else if (rule === "MonthEnd") target = "monthend";

    modes.forEach(m => {
      let el = document.getElementById("sch-mode-" + m);
      if (el) el.style.display = (m === target) ? "" : "none";
    });

    let freqSelect = document.getElementById("sch-frequency");
    if (freqSelect && rule === "SpecificDates" && freqSelect.value !== "One-Time") {
      freqSelect.value = "One-Time";
    }

    updateDuePreview();
  }

  function updateDuePreview() {
    let rule = document.getElementById("sch-due-rule")?.value || "GenerationPlusDays";
    let amount = parseFloat(document.getElementById("sch-amount")?.value) || 0;
    let freq = document.getElementById("sch-frequency")?.value || "Monthly";
    let compSelect = document.getElementById("sch-company");
    let compName = compSelect && compSelect.selectedIndex > 0 ? compSelect.options[compSelect.selectedIndex].text : "Select company";

    let previewBannerText = "";
    let sidebarDueText = "";
    let sidebarGenText = "";
    let sidebarFreqSubText = "";

    if (rule === "FixedCalendarDay") {
      let genDay = parseInt(document.getElementById("sch-fixed-genday")?.value, 10) || 2;
      let timing = document.getElementById("sch-fixed-timing")?.value || "ThisMonth";
      let dueDayVal = document.getElementById("sch-fixed-dueday")?.value || "10";
      let dueDayLabel = dueDayVal === "last" ? "Last Day" : `Day ${dueDayVal}`;
      let timingLabel = timing === "NextMonth" ? "Next Month" : "This Month (Same)";

      previewBannerText = `Bill generates on Day ${genDay} → Due on ${dueDayLabel} of ${timingLabel}`;
      sidebarGenText = `Day ${genDay}`;
      sidebarDueText = `${dueDayLabel} (${timing === "NextMonth" ? "Next Mo" : "Same Mo"})`;
      sidebarFreqSubText = `per ${freq.toLowerCase()} • Gen Day ${genDay} → Due ${dueDayLabel} (${timing === "NextMonth" ? "Next Mo" : "Same"})`;

    } else if (rule === "SpecificDates") {
      let genDate = document.getElementById("sch-spec-gendate")?.value || "YYYY-MM-DD";
      let dueDate = document.getElementById("sch-spec-duedate")?.value || "YYYY-MM-DD";

      previewBannerText = `Single Cycle: Bill generates on ${genDate} → Payment Due on ${dueDate}`;
      sidebarGenText = genDate;
      sidebarDueText = dueDate;
      sidebarFreqSubText = `Single Cycle • ${genDate} → ${dueDate}`;

    } else if (rule === "ImmediateSameDay") {
      let genDay = parseInt(document.getElementById("sch-immed-genday")?.value, 10) || 1;

      previewBannerText = `Auto-Pay / Net 0: Bill generates on Day ${genDay} → Due immediately on SAME DAY`;
      sidebarGenText = `Day ${genDay}`;
      sidebarDueText = `Same Day (Net 0)`;
      sidebarFreqSubText = `per ${freq.toLowerCase()} • Day ${genDay} → Same Day (Instant)`;

    } else if (rule === "MonthEnd") {
      let dueDayVal = document.getElementById("sch-monthend-dueday")?.value || "10";
      let dueDayLabel = dueDayVal === "last" ? "Last Day" : `Day ${dueDayVal}`;

      previewBannerText = `Month-End: Bill generates on Month-End (28th–31st) → Due on ${dueDayLabel} of Next Month`;
      sidebarGenText = `Month-End`;
      sidebarDueText = `${dueDayLabel} (Next Mo)`;
      sidebarFreqSubText = `per ${freq.toLowerCase()} • Month-End → ${dueDayLabel} Next Mo`;

    } else {
      // GenerationPlusDays
      let genDay = parseInt(document.getElementById("sch-genday")?.value, 10) || 10;
      let dueIn = parseInt(document.getElementById("sch-duein")?.value, 10) || 10;
      let computedDue = genDay + dueIn;

      if (computedDue > 30) {
        let spillDays = computedDue - 30;
        previewBannerText = `Bill generates on Day ${genDay} → Due on Day ${spillDays} of Next Month (+${dueIn} days)`;
        sidebarDueText = `Day ${spillDays} (+${dueIn}d next mo)`;
      } else {
        previewBannerText = `Bill generates on Day ${genDay} → Due on Day ${computedDue} of the same month (+${dueIn} days)`;
        sidebarDueText = `Day ${computedDue} (+${dueIn}d)`;
      }
      sidebarGenText = `Day ${genDay}`;
      sidebarFreqSubText = `per ${freq.toLowerCase()} • Day ${genDay} → ${sidebarDueText}`;
    }

    let previewEl = document.getElementById("sch-due-preview-text");
    if (previewEl) previewEl.textContent = previewBannerText;

    // Sidebar Live Preview updates
    let prevAmountEl = document.getElementById("sch-prev-amount");
    if (prevAmountEl) prevAmountEl.textContent = "₹" + amount.toLocaleString("en-IN");

    let prevFreqSubEl = document.getElementById("sch-prev-freq-sub");
    if (prevFreqSubEl) prevFreqSubEl.textContent = sidebarFreqSubText;

    let prevGenEl = document.getElementById("sch-prev-gen");
    if (prevGenEl) prevGenEl.textContent = sidebarGenText;

    let prevDueEl = document.getElementById("sch-prev-due");
    if (prevDueEl) prevDueEl.textContent = sidebarDueText;

    let prevYearlyEl = document.getElementById("sch-prev-yearly");
    if (prevYearlyEl) {
      let multiplier = 12;
      if (freq === "Weekly") multiplier = 52;
      else if (freq === "Quarterly") multiplier = 4;
      else if (freq === "Yearly" || freq === "One-Time") multiplier = 1;
      prevYearlyEl.textContent = "₹" + (amount * multiplier).toLocaleString("en-IN");
    }

    let prevEntityEl = document.getElementById("sch-prev-entity");
    if (prevEntityEl) prevEntityEl.textContent = compName;

    // Sidebar Location & Ledger Live Updates
    let cityVal = document.getElementById("sch-city-name")?.value.trim() || "";
    let locVal = document.getElementById("sch-work-location")?.value || "";
    let ledgerVal = document.getElementById("sch-accounting-ledger")?.value.trim() || "";

    let prevLocEl = document.getElementById("sch-prev-loc");
    if (prevLocEl) {
      let combined = [cityVal, locVal].filter(Boolean).join(" • ");
      prevLocEl.textContent = combined || "Not set";
      prevLocEl.title = combined || "Not set";
    }

    let prevLedgerEl = document.getElementById("sch-prev-ledger");
    if (prevLedgerEl) {
      prevLedgerEl.textContent = ledgerVal || "Not set";
      prevLedgerEl.title = ledgerVal || "Not set";
    }
  }

  function generateUniqueId() {
    let input = document.getElementById("sch-unique-id");
    if (!input) return;
    let year = new Date().getFullYear();
    let rand = Math.floor(1000 + Math.random() * 9000);
    let cityInput = (document.getElementById("sch-city-name")?.value || "").trim().slice(0, 3).toUpperCase();
    let code = cityInput ? `REC-${cityInput}-${year}-${rand}` : `REC-${year}-${rand}`;
    input.value = code;
    updateDuePreview();
  }

  function handleCompanyChange() {
    let compSelect = document.getElementById("sch-company");
    let acctSelect = document.getElementById("sch-accounting-entity");
    if (compSelect && acctSelect) {
      let selectedText = (compSelect.options[compSelect.selectedIndex]?.text || "").trim();
      // Auto-sync Accounting Entity to match Paying Entity if not manually changed by user
      if (compSelect.value && (!acctSelect.value || acctSelect.dataset.userModified !== "true")) {
        for (let i = 0; i < acctSelect.options.length; i++) {
          if (acctSelect.options[i].value === selectedText || acctSelect.options[i].text.trim() === selectedText) {
            acctSelect.selectedIndex = i;
            break;
          }
        }
      }
    }
    updateDuePreview();
  }

  function handleAccountingEntityChange() {
    let acctSelect = document.getElementById("sch-accounting-entity");
    if (acctSelect) {
      acctSelect.dataset.userModified = "true";
    }
    updateDuePreview();
  }

  function handleLocationChange() {
    let locSelect = document.getElementById("sch-work-location");
    let cityInput = document.getElementById("sch-city-name");
    if (locSelect && cityInput) {
      let opt = locSelect.options[locSelect.selectedIndex];
      let cityFromLoc = opt ? opt.getAttribute("data-city") : "";
      if (cityFromLoc && !cityInput.value.trim()) {
        cityInput.value = cityFromLoc;
      }
    }
    updateDuePreview();
  }

  function onCityInputChange() {
    let cityInput = (document.getElementById("sch-city-name")?.value || "").toLowerCase().trim();
    let locSelect = document.getElementById("sch-work-location");
    if (locSelect && cityInput) {
      for (let i = 0; i < locSelect.options.length; i++) {
        let optCity = (locSelect.options[i].getAttribute("data-city") || "").toLowerCase().trim();
        if (optCity && optCity === cityInput && !locSelect.value) {
          locSelect.selectedIndex = i;
          break;
        }
      }
    }
    updateDuePreview();
  }

  function selectTimelineDay(day) {
    selectedDayFilter = (selectedDayFilter === day) ? null : day;
    currentPage = 1;
    let container = document.getElementById("view-container");
    if (container) {
      document.querySelectorAll(".rec-tbar-col").forEach(btn => {
        let d = parseInt(btn.getAttribute("data-day"), 10);
        btn.classList.toggle("active", selectedDayFilter === d);
      });
    }
    renderSchedulesContent();
  }

  function openDetailDrawer(scheduleId) {
    let s = (cachedData?.recurringSchedules || []).find(x => x.ScheduleID === scheduleId);
    if (!s) return;
    let comp = (cachedData.companies || []).find(c => c.CompanyID === s.CompanyID);
    let vend = (cachedData.vendors || []).find(v => v.VendorID === s.VendorID);
    let cat = (cachedData.categories || []).find(c => c.CategoryID === s.CategoryID);
    let host = document.getElementById("rec-drawer-host");
    if (!host) return;
    let canManage = BillDeskAuth.hasCapability("CanManageMasters");

    host.innerHTML = `
      <div class="rec-drawer-backdrop" onclick="if(event.target===this) RecurringComponent.closeDetailDrawer()">
        <aside class="rec-detail-drawer" role="dialog" aria-label="Schedule Details">
          <div class="rec-drawer-head">
            <div>
              <div style="font-size:0.7rem; font-weight:700; color:var(--accent); text-transform:uppercase; letter-spacing:0.06em;">Schedule Details</div>
              <h3 style="margin:0.2rem 0 0; color:#E8ECF4; font-size:1.1rem;">${DashboardComponent.escapeHtml(cleanText(s.BillName))}</h3>
            </div>
            <button type="button" class="modal-close-btn" onclick="RecurringComponent.closeDetailDrawer()">&times;</button>
          </div>
          <div class="rec-drawer-body">
            <div style="padding:0.9rem; border-radius:12px; background:#0E1424; border:1px solid rgba(232,236,244,0.08);">
              <div style="font-size:0.7rem; color:#94a3b8; text-transform:uppercase;">Expected Amount</div>
              <div class="tabular-nums" style="font-size:1.55rem; font-weight:800; color:#E8ECF4; margin-top:0.15rem;">${formatINR(s.ExpectedAmount)}</div>
            </div>
            <div class="rec-drawer-kv"><span>Schedule Code</span><strong>${DashboardComponent.escapeHtml(s.UniqueID || s.ScheduleID)}</strong></div>
            <div class="rec-drawer-kv"><span>Company</span><strong>${DashboardComponent.escapeHtml(cleanText(comp ? comp.CompanyName : "-"))}</strong></div>
            <div class="rec-drawer-kv"><span>Vendor</span><strong>${DashboardComponent.escapeHtml(cleanText(vend ? vend.VendorName : "-"))}</strong></div>
            <div class="rec-drawer-kv"><span>Category</span><strong>${DashboardComponent.escapeHtml(cleanText(cat ? cat.CategoryName : "-"))}</strong></div>
            <div class="rec-drawer-kv"><span>Frequency</span><strong>${DashboardComponent.escapeHtml(s.Frequency || "Monthly")}</strong></div>
            <div class="rec-drawer-kv"><span>Schedule Timing</span><div>${formatScheduleTiming(s)}</div></div>
            <div class="rec-drawer-kv"><span>Last Period</span><strong>${DashboardComponent.formatPeriod(s.LastGeneratedPeriod) || "None"}</strong></div>
            <div class="rec-drawer-kv"><span>City &amp; Location</span><strong>${DashboardComponent.escapeHtml(cleanText([s.CityName, s.WorkLocation].filter(Boolean).join(" • ") || "-"))}</strong></div>
            <div class="rec-drawer-kv"><span>Accounting Ledger</span><strong>${DashboardComponent.escapeHtml(s.AccountingLedger || "-")}</strong></div>
            <div class="rec-drawer-kv"><span>Status</span><strong>${s.IsActive !== false ? "Active" : "Paused"}</strong></div>
          </div>
          <div class="rec-drawer-foot">
            <button type="button" class="btn btn-primary" style="flex:1;" onclick="RecurringComponent.closeDetailDrawer(); RecurringComponent.generateCycle('${s.ScheduleID}')">Generate Cycle</button>
            ${canManage ? `<button type="button" class="btn btn-secondary" style="flex:1;" onclick="RecurringComponent.closeDetailDrawer(); RecurringComponent.openScheduleModal('${s.ScheduleID}')">Edit Schedule</button>` : ""}
          </div>
        </aside>
      </div>
    `;
  }

  function closeDetailDrawer() {
    let host = document.getElementById("rec-drawer-host");
    if (host) host.innerHTML = "";
  }

  return {
    render: render,
    selectTimelineDay: selectTimelineDay,
    openDetailDrawer: openDetailDrawer,
    closeDetailDrawer: closeDetailDrawer,
    autoGenerateDue: autoGenerateDue,
    filterTable: filterTable,
    clearSearch: clearSearch,
    applyQuickSearch: applyQuickSearch,
    toggleSearchHelp: toggleSearchHelp,
    setViewMode: setViewMode,
    setPageSize: setPageSize,
    goToPage: goToPage,
    openScheduleModal: openScheduleModal,
    saveSchedule: saveSchedule,
    generateCycle: generateCycle,
    generateUniqueId: generateUniqueId,
    handleCompanyChange: handleCompanyChange,
    handleAccountingEntityChange: handleAccountingEntityChange,
    handleLocationChange: handleLocationChange,
    onCityInputChange: onCityInputChange,
    openImportModal: openImportModal,
    downloadSampleTemplate: downloadSampleTemplate,
    handleImportFileSelect: handleImportFileSelect,
    handleImportTextPaste: handleImportTextPaste,
    submitImport: submitImport,
    onDueRuleChange: onDueRuleChange,
    updateDuePreview: updateDuePreview,
    formatScheduleTiming: formatScheduleTiming
  };
})();
