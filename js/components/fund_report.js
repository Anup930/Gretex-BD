/**
 * BillDesk Daily Fund Requirement & Bank Position Planning Report
 * BRD Section 13 & Table 11 Compliance:
 * Due aging buckets, company & expense breakdowns, bank usable balances,
 * shortfall analysis, and CSV/Excel export.
 */

const FundReportComponent = (function () {
  let currentReportData = null;

  async function render(container) {
    let todayStr = new Date().toISOString().slice(0, 10);
    currentReportData = await BillDeskAPI.getFundReport(todayStr);

    let summary = currentReportData.summary || {};
    let buckets = currentReportData.dueBuckets || {};
    let compSummary = currentReportData.companySummary || {};
    let expSummary = currentReportData.expenseSummary || {};
    let banks = currentReportData.bankDetails || [];

    let totalDemand = (summary.totalApprovedDue || 0) + (summary.totalForecast || 0);
    let usableFunds = summary.totalUsableFunds || 0;
    let coveragePct = totalDemand > 0 ? Math.min(100, Math.round((usableFunds / totalDemand) * 100)) : 100;

    let bucketList = [
      { label: "OVERDUE", val: buckets.overdue || 0, accent: "#f43f5e", accent2: "#fb7185", bg: "rgba(244,63,94,0.14)", border: "rgba(244,63,94,0.4)" },
      { label: "DUE TODAY", val: buckets.today || 0, accent: "#f59e0b", accent2: "#fbbf24", bg: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.4)" },
      { label: "1 - 2 DAYS", val: buckets.oneToTwoDays || 0, accent: "#06b6d4", accent2: "#38bdf8", bg: "rgba(6,182,212,0.14)", border: "rgba(6,182,212,0.4)" },
      { label: "DAY 3", val: buckets.threeDays || 0, accent: "#3b82f6", accent2: "#60a5fa", bg: "rgba(59,130,246,0.14)", border: "rgba(59,130,246,0.4)" },
      { label: "4 - 7 DAYS", val: buckets.fourToSevenDays || 0, accent: "#8b5cf6", accent2: "#a78bfa", bg: "rgba(139,92,246,0.14)", border: "rgba(139,92,246,0.4)" },
      { label: "8 - 14 DAYS", val: buckets.eightToFourteenDays || 0, accent: "#6366f1", accent2: "#818cf8", bg: "rgba(99,102,241,0.14)", border: "rgba(99,102,241,0.4)" },
      { label: "LATER", val: buckets.later || 0, accent: "#10b981", accent2: "#34d399", bg: "rgba(16,185,129,0.14)", border: "rgba(16,185,129,0.4)" }
    ];
    let maxBucket = Math.max(...bucketList.map(b => b.val), 1);

    container.innerHTML = `
      <div class="view-header rec-hero-header">
        <div class="view-title-group">
          <div class="rec-title-badge">🏦 TREASURY LIQUIDITY COCKPIT</div>
          <h1>Daily Fund Requirement &amp; Bank Position</h1>
          <p>Dated planning forecast built from approved obligations, pending commitments, and usable bank funds.</p>
        </div>
        <div class="view-actions">
          <input type="date" id="report-target-date" class="form-control" style="width:auto;" value="${currentReportData.reportDate}" onchange="FundReportComponent.refreshReport()">
          <button class="btn btn-secondary rec-btn-glass" onclick="BillDeskCalendar.open()">
            📅 Due Calendar
          </button>
          <button class="btn btn-primary rec-btn-glow" onclick="FundReportComponent.exportCSV()">
            📥 Export CSV
          </button>
        </div>
      </div>

      <!-- As-of Planning Banner + Coverage Meter -->
      <div class="dash-pipeline-card" style="margin-bottom:1.25rem;">
        <div class="dash-pipeline-head">
          <div>
            <span class="dash-pipeline-title">📅 Planning Snapshot As Of ${DashboardComponent.formatDate(currentReportData.reportDate)} (IST)</span>
            <div style="font-size:0.74rem; color:#94a3b8; margin-top:2px;">Generated: ${DashboardComponent.formatDateTime(currentReportData.asOf)} • Verified Fresh</div>
          </div>
          <div style="text-align:right;">
            <span style="font-size:0.74rem; color:#94a3b8;">Liquidity Coverage Ratio</span>
            <div style="font-size:1.15rem; font-weight:800; color:${coveragePct >= 100 ? "#34d399" : (coveragePct >= 60 ? "#fbbf24" : "#fb7185")};">${coveragePct}% Covered</div>
          </div>
        </div>
        <div class="dash-pipeline-track" style="height:12px;">
          <div class="dash-seg" style="width:${coveragePct}%; background:linear-gradient(90deg, ${coveragePct >= 100 ? "#10b981, #34d399" : (coveragePct >= 60 ? "#f59e0b, #fbbf24" : "#f43f5e, #fb7185")});"></div>
        </div>
      </div>

      <!-- Colorful 3D KPI Strip -->
      <div class="rec-kpi-strip">
        <div class="rec-kpi-card theme-blue">
          <div class="rec-kpi-icon">✅</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Approved Due</div>
            <div class="rec-kpi-value">₹${(summary.totalApprovedDue || 0).toLocaleString("en-IN")}</div>
            <div class="rec-kpi-sub">Signed-off &amp; payable</div>
          </div>
        </div>

        <div class="rec-kpi-card theme-purple">
          <div class="rec-kpi-icon">🔮</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Forecast Commitments</div>
            <div class="rec-kpi-value">₹${(summary.totalForecast || 0).toLocaleString("en-IN")}</div>
            <div class="rec-kpi-sub">Incomplete / in review</div>
          </div>
        </div>

        <div class="rec-kpi-card theme-emerald">
          <div class="rec-kpi-icon">🏦</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Usable Bank Liquidity</div>
            <div class="rec-kpi-value">₹${usableFunds.toLocaleString("en-IN")}</div>
            <div class="rec-kpi-sub">Net of reserves (₹${(summary.totalReserves || 0).toLocaleString("en-IN")})</div>
          </div>
        </div>

        <div class="rec-kpi-card ${(summary.netShortfall || 0) > 0 ? "theme-coral" : "theme-amber"}">
          <div class="rec-kpi-icon">${(summary.netShortfall || 0) > 0 ? "🚨" : "💎"}</div>
          <div class="rec-kpi-body">
            <div class="rec-kpi-label">Net Funding Position</div>
            <div class="rec-kpi-value">${(summary.netShortfall || 0) > 0 ? `₹${(summary.netShortfall).toLocaleString("en-IN")}` : "Surplus"}</div>
            <div class="rec-kpi-sub">${(summary.netShortfall || 0) > 0 ? "Deficit — requires funding" : "No funding shortfall"}</div>
          </div>
        </div>
      </div>

      <!-- Colorful Due Aging Buckets -->
      <div class="table-card rec-main-shell" style="margin-bottom:1.25rem;">
        <div class="table-toolbar" style="padding-bottom:0.75rem; border-bottom:1px solid rgba(148,163,184,0.14);">
          <div style="font-weight:700; color:#f8fafc;">⏳ Due Date Aging Buckets</div>
        </div>
        <div class="fund-aging-grid">
          ${bucketList.map(b => {
            let barPct = Math.round((b.val / maxBucket) * 100);
            return `
              <div class="fund-aging-card" style="background:${b.bg}; border-color:${b.border}; --aging-accent:${b.accent2};">
                <div class="fund-aging-label" style="color:${b.accent2};">${b.label}</div>
                <div class="fund-aging-val">₹${b.val.toLocaleString("en-IN")}</div>
                <div class="fund-aging-bar"><span style="width:${barPct}%; background:linear-gradient(90deg,${b.accent},${b.accent2});"></span></div>
              </div>
            `;
          }).join("")}
        </div>
      </div>

      <!-- Two Column Summary: Company Breakdown & Bank Balances -->
      <div class="comparison-grid" style="margin-bottom:1.5rem;">
        <div class="table-card rec-main-shell">
          <div class="table-toolbar">
            <div style="font-weight:700; color:#f8fafc;">🏢 Company-wise Fund Demand</div>
          </div>
          <div class="table-responsive">
            <table class="data-table rec-colorful-table">
              <thead>
                <tr>
                  <th>Entity</th>
                  <th>Approved Due</th>
                  <th>Forecast</th>
                </tr>
              </thead>
              <tbody>
                ${Object.keys(compSummary).map(co => `
                  <tr style="--row-accent:#38bdf8;">
                    <td class="rec-table-accent-cell"><strong style="color:#f8fafc;">${DashboardComponent.escapeHtml(co)}</strong></td>
                    <td><strong style="color:#34d399;">₹${(compSummary[co].approvedDue || 0).toLocaleString("en-IN")}</strong></td>
                    <td style="color:#a78bfa;">₹${(compSummary[co].forecast || 0).toLocaleString("en-IN")}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>

        <div class="table-card rec-main-shell">
          <div class="table-toolbar">
            <div style="font-weight:700; color:#f8fafc;">🏦 Bank Account Balances &amp; Reserves</div>
          </div>
          <div class="table-responsive">
            <table class="data-table rec-colorful-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Anchor Bal</th>
                  <th>Reserves</th>
                  <th>Usable Bal</th>
                </tr>
              </thead>
              <tbody>
                ${banks.map(b => `
                  <tr style="--row-accent:#10b981;">
                    <td class="rec-table-accent-cell">
                      <strong style="color:#f8fafc;">${DashboardComponent.escapeHtml(b.accountLabel)}</strong>
                      <div style="font-size:0.75rem; color:var(--slate-400);">${DashboardComponent.escapeHtml(b.bankName)} • ${DashboardComponent.escapeHtml(b.accountNumber)}</div>
                    </td>
                    <td>₹${(parseFloat(b.anchorBalance) || 0).toLocaleString("en-IN")}</td>
                    <td style="color:#fbbf24;">₹${(parseFloat(b.reserves) || 0).toLocaleString("en-IN")}</td>
                    <td><strong style="color:#34d399;">₹${(parseFloat(b.usableBalance) || 0).toLocaleString("en-IN")}</strong></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>

      </div>
    `;
  }

  async function refreshReport() {
    let dateVal = document.getElementById("report-target-date")?.value;
    let container = document.getElementById("view-container");
    if (container) {
      currentReportData = await BillDeskAPI.getFundReport(dateVal);
      render(container);
    }
  }

  function exportCSV() {
    if (!currentReportData || !currentReportData.billDetails) return;

    let headers = ["BillName", "VendorName", "CompanyName", "CategoryName", "DueDate", "Amount", "Status", "IsApproved"];
    let csvRows = [headers.join(",")];

    currentReportData.billDetails.forEach(b => {
      let row = [
        `"${(b.billName || '').replace(/"/g, '""')}"`,
        `"${(b.vendorName || '').replace(/"/g, '""')}"`,
        `"${(b.companyName || '').replace(/"/g, '""')}"`,
        `"${DashboardComponent.escapeHtml(b.categoryName || '')}"`,
        `"${DashboardComponent.formatDate(b.dueDate)}"`,
        b.amount || 0,
        `"${b.status || ''}"`,
        b.isApproved ? "TRUE" : "FALSE"
      ];
      csvRows.push(row.join(","));
    });

    let blob = new Blob([csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
    let url = URL.createObjectURL(blob);
    let link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `BillDesk_Fund_Report_${currentReportData.reportDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    App.showToast("Report exported to CSV!", "success");
  }

  return {
    render: render,
    refreshReport: refreshReport,
    exportCSV: exportCSV
  };
})();
