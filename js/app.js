/**
 * BillDesk Core Application Controller
 * Handles SPA navigation, views, modal state, toast alerts,
 * user switcher, and capability-based navigation gating.
 */

const App = (function () {
  let currentView = "dashboard";

  const VIEWS = {
    dashboard: DashboardComponent,
    recurring: RecurringComponent,
    operator: OperatorComponent,
    approval: ApprovalComponent,
    payment: PaymentComponent,
    reports: ReportsComponent,
    era_ai: EraAiComponent,
    fund_report: FundReportComponent,
    admin: AdminComponent,
    audit: AuditComponent
  };

  const VIEW_TITLES = {
    dashboard: "Home Dashboard",
    recurring: "Recurring Register",
    operator: "Operator Tasks",
    approval: "Approval Workbench",
    payment: "Payment Queue",
    reports: "Reports",
    era_ai: "Era AI Copilot",
    fund_report: "Daily Fund Report",
    admin: "Masters & Access",
    audit: "Audit Trail & Search"
  };

  function initTheme() {
    let saved = "dark";
    try { saved = localStorage.getItem("billdesk_theme") || "dark"; } catch (e) {}
    applyTheme(saved === "light" ? "light" : "dark");
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    let sun = document.getElementById("theme-icon-sun");
    let moon = document.getElementById("theme-icon-moon");
    if (sun) sun.style.display = theme === "dark" ? "" : "none";
    if (moon) moon.style.display = theme === "light" ? "" : "none";
  }

  function toggleTheme() {
    let cur = document.documentElement.getAttribute("data-theme") || "dark";
    let next = cur === "dark" ? "light" : "dark";
    applyTheme(next);
    try { localStorage.setItem("billdesk_theme", next); } catch (e) {}
  }

  function initSidebarState() {
    let saved = null;
    try { saved = localStorage.getItem("billdesk_sidebar_collapsed"); } catch (e) {}
    // Default minimized (collapsed) unless explicitly maximized by user
    if (saved === "false") {
      document.body.classList.remove("sidebar-collapsed");
    } else {
      document.body.classList.add("sidebar-collapsed");
    }
  }

  function toggleSidebar() {
    let isCollapsed = document.body.classList.toggle("sidebar-collapsed");
    try {
      localStorage.setItem("billdesk_sidebar_collapsed", isCollapsed ? "true" : "false");
    } catch (e) {}
  }

  async function init() {
    initTheme();
    initSidebarState();
    updateUserInfo();
    updateEnvIndicator();
    bindNavEvents();

    // Check authentication
    if (!BillDeskAuth.isAuthenticated()) {
      showLoginScreen();
    } else {
      hideLoginScreen();
      updateSidebarVisibility();

      // Show immediate loader in #view-container so refresh is NEVER a blank screen
      let bootContainer = document.getElementById("view-container");
      if (bootContainer) {
        bootContainer.innerHTML = getSmartLoadingHtml("Loading your workspace...");
      }

      // Initialize encrypted data engine for existing session (page refresh / F5)
      let user = BillDeskAuth.getCurrentUser();
      if (user && typeof CryptoStore !== "undefined") {
        await CryptoStore.init({ email: user.email, userId: user.userId });
      }
      if (typeof BillDeskDataStore !== "undefined") {
        await BillDeskDataStore.init();
      }
      
      // Restore active view on browser refresh (F5) or direct hash link
      let hashView = (location.hash || "").replace(/^#\/?/, "").trim();
      let savedView = "";
      try {
        savedView = localStorage.getItem("billdesk_active_view") || "";
      } catch (e) {}

      let targetView = (hashView && VIEWS[hashView]) ? hashView : ((savedView && VIEWS[savedView]) ? savedView : "");
      if (targetView && VIEWS[targetView]) {
        navigateTo(targetView);
      } else {
        navigateToDefaultView();
      }
      startSyncCountdown();
      if (typeof BillDeskNotifications !== "undefined") BillDeskNotifications.refresh();
    }

    // Subscribe to DataStore sync events for UI indicators
    if (typeof BillDeskDataStore !== "undefined") {
      BillDeskDataStore.subscribe(function (event, payload) {
        let dot = document.getElementById("env-status-dot");
        let label = document.getElementById("env-status-label");
        if (event === "sync_start") {
          updateSyncCountdownDisplay("Syncing...");
          if (dot) dot.style.backgroundColor = "#f59e0b";
          if (label) label.textContent = "Syncing...";
        } else if (event === "sync_success") {
          resetSyncCountdown();
          if (typeof BillDeskNotifications !== "undefined") BillDeskNotifications.refresh();
          if (dot) dot.style.backgroundColor = "#10b981";
          if (label) label.textContent = "Live Backend";
          if (payload && !payload.silent) {
            showToast("✓ Data synced from Google Sheets (" + (payload.count || 0) + " records)", "success");
          } else if (payload && payload.silent && VIEWS[currentView]) {
            // Silently refresh current view with freshly synced data
            let container = document.getElementById("view-container");
            if (container) VIEWS[currentView].render(container);
          }
        } else if (event === "sync_error") {
          resetSyncCountdown();
          if (dot) dot.style.backgroundColor = "#ef4444";
          if (label) label.textContent = "Sync Error";
          if (payload && !payload.silent) {
            showToast("⚠ Sync failed: " + (payload.error || "Unknown error"), "error");
          }
          // Reset indicator after 3 seconds
          setTimeout(function () {
            if (dot) dot.style.backgroundColor = "#10b981";
            if (label) label.textContent = "Live Backend";
          }, 3000);
        }
      });
    }

    // Listen for hashchange (e.g. browser back/forward or direct hash navigation)
    window.addEventListener("hashchange", () => {
      if (BillDeskAuth.isAuthenticated()) {
        let hashView = (location.hash || "").replace(/^#\/?/, "").trim();
        if (hashView && VIEWS[hashView] && hashView !== currentView) {
          navigateTo(hashView);
        }
      }
    });

    // Listen for auth state changes
    window.addEventListener("billdesk-auth-changed", () => {
      updateUserInfo();
      if (!BillDeskAuth.isAuthenticated()) {
        stopSyncCountdown();
        showLoginScreen();
      } else {
        startSyncCountdown();
        hideLoginScreen();
        updateSidebarVisibility();
        refreshCurrentView();
      }
    });
  }

  // =========================================================================
  // BACKEND AUTO-SYNC COUNTDOWN ENGINE (3 MINUTES)
  // =========================================================================
  const SYNC_INTERVAL_SEC = 180; // 3 minutes
  let syncRemainingSec = SYNC_INTERVAL_SEC;
  let syncCountdownInterval = null;

  function startSyncCountdown() {
    if (syncCountdownInterval) clearInterval(syncCountdownInterval);
    syncRemainingSec = SYNC_INTERVAL_SEC;
    updateSyncCountdownDisplay();

    syncCountdownInterval = setInterval(async () => {
      if (!BillDeskAuth.isAuthenticated()) {
        return;
      }

      // If data store is already syncing, pause countdown tick
      if (typeof BillDeskDataStore !== "undefined" && BillDeskDataStore.isSyncing) {
        return;
      }

      syncRemainingSec--;

      if (syncRemainingSec <= 0) {
        syncRemainingSec = SYNC_INTERVAL_SEC;
        updateSyncCountdownDisplay("Syncing...");
        if (typeof BillDeskDataStore !== "undefined") {
          await BillDeskDataStore.syncFromCloud(true);
        }
      } else {
        updateSyncCountdownDisplay();
      }
    }, 1000);
  }

  function stopSyncCountdown() {
    if (syncCountdownInterval) {
      clearInterval(syncCountdownInterval);
      syncCountdownInterval = null;
    }
  }

  function resetSyncCountdown() {
    syncRemainingSec = SYNC_INTERVAL_SEC;
    updateSyncCountdownDisplay();
  }

  function updateSyncCountdownDisplay(overrideText) {
    let text = overrideText;
    if (!text) {
      let m = Math.floor(syncRemainingSec / 60);
      let s = syncRemainingSec % 60;
      text = String(m).padStart(2, '0') + ":" + String(s).padStart(2, '0');
    }

    document.querySelectorAll(".sync-countdown-val").forEach(el => {
      el.textContent = text;
    });

    let dots = document.querySelectorAll(".sync-live-dot");
    dots.forEach(dot => {
      if (overrideText === "Syncing...") {
        dot.classList.add("syncing");
      } else {
        dot.classList.remove("syncing");
      }
    });
  }

  function showLoginScreen() {
    let screen = document.getElementById("login-screen");
    let appContainer = document.getElementById("app-container");
    let headerControls = document.querySelector(".header-controls");
    let card = document.getElementById("login-card-element");
    let verifyModal = document.getElementById("cyber-verify-modal");
    if (verifyModal) verifyModal.style.display = "none";
    if (card) {
      card.classList.remove("login-card-exit", "shake-error");
    }
    resetLoginBtnState();
    if (screen) screen.style.display = "flex";
    if (appContainer) appContainer.style.display = "none";
    if (headerControls) headerControls.style.display = "none";
  }

  function hideLoginScreen() {
    let screen = document.getElementById("login-screen");
    let appContainer = document.getElementById("app-container");
    let headerControls = document.querySelector(".header-controls");
    let verifyModal = document.getElementById("cyber-verify-modal");
    if (verifyModal) verifyModal.style.display = "none";
    if (screen) screen.style.display = "none";
    if (appContainer) appContainer.style.display = "flex";
    if (headerControls) headerControls.style.display = "flex";
  }

  // Toggle password visibility with icon feedback
  function togglePasswordVisibility() {
    let pwdInput = document.getElementById("login-password");
    let iconShow = document.getElementById("pwd-icon-show");
    let iconHide = document.getElementById("pwd-icon-hide");
    if (!pwdInput) return;

    if (pwdInput.type === "password") {
      pwdInput.type = "text";
      if (iconShow) iconShow.style.display = "none";
      if (iconHide) iconHide.style.display = "block";
    } else {
      pwdInput.type = "password";
      if (iconShow) iconShow.style.display = "block";
      if (iconHide) iconHide.style.display = "none";
    }
    pwdInput.focus();
  }

  // Quick fill demo credentials with micro-pulse feedback
  function fillLogin(email, password) {
    let emailInput = document.getElementById("login-email");
    let pwdInput = document.getElementById("login-password");
    let errAlert = document.getElementById("login-error-alert");
    let card = document.getElementById("login-card-element");

    if (emailInput) {
      emailInput.value = email;
      emailInput.classList.add("input-pulse");
      setTimeout(() => emailInput.classList.remove("input-pulse"), 450);
    }
    if (pwdInput) {
      pwdInput.value = password;
      pwdInput.classList.add("input-pulse");
      setTimeout(() => pwdInput.classList.remove("input-pulse"), 450);
    }
    if (errAlert) errAlert.style.display = "none";
    if (card) card.classList.remove("shake-error");
  }

  // Reset login button to initial state
  function resetLoginBtnState() {
    let submitBtn = document.getElementById("login-submit-btn");
    let spinner = document.getElementById("login-btn-spinner");
    let icon = document.getElementById("login-btn-icon");
    let text = document.getElementById("login-btn-text");

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.classList.remove("btn-loading", "btn-success");
    }
    if (spinner) spinner.style.display = "none";
    if (icon) {
      icon.style.display = "inline-flex";
      icon.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path>
          <polyline points="10 17 15 12 10 7"></polyline>
          <line x1="15" y1="12" x2="3" y2="12"></line>
        </svg>
      `;
    }
    if (text) text.textContent = "Login";
  }

  // Handle login submit with Biometric Fingerprint Scan & Verification HUD
  async function handleLoginSubmit(event) {
    if (event) event.preventDefault();
    let emailInput = document.getElementById("login-email");
    let pwdInput = document.getElementById("login-password");
    let submitBtn = document.getElementById("login-submit-btn");
    let spinner = document.getElementById("login-btn-spinner");
    let text = document.getElementById("login-btn-text");
    let errAlert = document.getElementById("login-error-alert");
    let card = document.getElementById("login-card-element");

    // Verification modal elements
    let verifyModal = document.getElementById("cyber-verify-modal");
    let scannerBox = document.getElementById("encryption-loader-box") || document.getElementById("fingerprint-scanner-box");
    let threeBodyLoader = document.getElementById("verify-three-body");
    let resultBadge = document.getElementById("scanner-result-badge");
    let badgeSuccess = document.getElementById("badge-icon-success");
    let badgeError = document.getElementById("badge-icon-error");
    let statusTitle = document.getElementById("verify-status-title");
    let statusDesc = document.getElementById("verify-status-desc");
    let progressFill = document.getElementById("verify-progress-fill");

    let email = emailInput ? emailInput.value.trim() : "";
    let password = pwdInput ? pwdInput.value : "";

    // Trigger haptic shake if fields are missing
    if (!email || !password) {
      if (card) {
        card.classList.remove("shake-error");
        void card.offsetWidth; // Force CSS reflow
        card.classList.add("shake-error");
      }
      if (errAlert) {
        errAlert.textContent = "Please enter both work email and password.";
        errAlert.style.display = "block";
      }
      if (!email && emailInput) emailInput.focus();
      else if (!password && pwdInput) pwdInput.focus();
      return;
    }

    // Set button state
    if (submitBtn) submitBtn.disabled = true;
    if (spinner) spinner.style.display = "inline-flex";
    if (text) text.textContent = "Verifying...";
    if (errAlert) errAlert.style.display = "none";
    if (card) card.classList.remove("shake-error");

    // Launch Encryption Verification HUD
    if (verifyModal) {
      verifyModal.style.display = "flex";
    }
    if (scannerBox) {
      scannerBox.classList.remove("scanner-approved", "scanner-denied");
    }
    if (threeBodyLoader) {
      threeBodyLoader.classList.remove("loader-approved", "loader-denied");
    }
    if (resultBadge) resultBadge.style.display = "none";
    if (badgeSuccess) badgeSuccess.style.display = "none";
    if (badgeError) badgeError.style.display = "none";

    if (statusTitle) {
      statusTitle.className = "verify-status-title";
      statusTitle.textContent = "Verifying Your Credentials...";
    }
    if (statusDesc) {
      statusDesc.textContent = "Validating with 256-bit encryption & security keys";
    }
    if (progressFill) {
      progressFill.className = "verify-progress-fill";
      progressFill.style.width = "0%";
      setTimeout(() => {
        if (progressFill) progressFill.style.width = "65%";
      }, 50);
    }

    // Minimum verification scan time (1100ms) for high-tech visual feedback
    const startTime = Date.now();
    const minScanDuration = 1100;

    try {
      let res = await BillDeskAuth.login(email, password);
      
      // Ensure smooth scan visual duration
      const elapsed = Date.now() - startTime;
      if (elapsed < minScanDuration) {
        await new Promise(r => setTimeout(r, minScanDuration - elapsed));
      }

      if (res && res.success) {
        // SUCCESS STATE (Green Orbital Particles + Approved Checkmark)
        if (threeBodyLoader) threeBodyLoader.classList.add("loader-approved");
        if (scannerBox) scannerBox.classList.add("scanner-approved");
        if (resultBadge) resultBadge.style.display = "flex";
        if (resultBadge) resultBadge.className = "scanner-result-badge badge-success";
        if (badgeSuccess) badgeSuccess.style.display = "block";
        if (badgeError) badgeError.style.display = "none";

        if (statusTitle) {
          statusTitle.className = "verify-status-title text-approved";
          statusTitle.textContent = "Verified with Encryption • Access Granted";
        }
        if (statusDesc) {
          statusDesc.textContent = `Welcome back, ${res.user.displayName || "User"}! Launching Dashboard...`;
        }
        if (progressFill) {
          progressFill.className = "verify-progress-fill fill-approved";
          progressFill.style.width = "100%";
        }

        // Wait 850ms so user sees the approved animation before navigating
        setTimeout(() => {
          if (verifyModal) verifyModal.style.display = "none";
          if (threeBodyLoader) threeBodyLoader.classList.remove("loader-approved", "loader-denied");
          hideLoginScreen();
          updateUserInfo();
          updateSidebarVisibility();
          showToast(`Welcome back, ${res.user.displayName || "User"}!`, "success");
          navigateToDefaultView();
          resetLoginBtnState();
        }, 850);

      } else {
        // ERROR / ACCESS DENIED STATE (Red Orbital Particles + Denied 'X')
        if (threeBodyLoader) threeBodyLoader.classList.add("loader-denied");
        if (scannerBox) scannerBox.classList.add("scanner-denied");
        if (resultBadge) resultBadge.style.display = "flex";
        if (resultBadge) resultBadge.className = "scanner-result-badge badge-error";
        if (badgeSuccess) badgeSuccess.style.display = "none";
        if (badgeError) badgeError.style.display = "block";

        if (statusTitle) {
          statusTitle.className = "verify-status-title text-denied";
          statusTitle.textContent = "Verification Failed";
        }
        if (statusDesc) {
          statusDesc.textContent = (res && res.error) || "Invalid credentials. Identity could not be verified.";
        }
        if (progressFill) {
          progressFill.className = "verify-progress-fill fill-denied";
          progressFill.style.width = "100%";
        }

        // Wait 1300ms so user sees the denied feedback, then return to login card
        setTimeout(() => {
          if (verifyModal) verifyModal.style.display = "none";
          if (threeBodyLoader) threeBodyLoader.classList.remove("loader-approved", "loader-denied");
          resetLoginBtnState();
          if (card) {
            card.classList.remove("shake-error");
            void card.offsetWidth; // Force CSS reflow
            card.classList.add("shake-error");
          }
          if (errAlert) {
            errAlert.textContent = (res && res.error) || "Access denied. Invalid credentials or user not registered.";
            errAlert.style.display = "block";
          }
          if (pwdInput) pwdInput.focus();
        }, 1300);
      }

    } catch (err) {
      // CONNECTION / NETWORK ERROR STATE
      if (scannerBox) scannerBox.classList.add("scanner-denied");
      if (resultBadge) resultBadge.style.display = "flex";
      if (resultBadge) resultBadge.className = "scanner-result-badge badge-error";
      if (badgeSuccess) badgeSuccess.style.display = "none";
      if (badgeError) badgeError.style.display = "block";

      if (statusTitle) {
        statusTitle.className = "verify-status-title text-denied";
        statusTitle.textContent = "Connection Error";
      }
      if (statusDesc) {
        statusDesc.textContent = err.message || "Failed to reach authentication service.";
      }
      if (progressFill) {
        progressFill.className = "verify-progress-fill fill-denied";
        progressFill.style.width = "100%";
      }

      setTimeout(() => {
        if (verifyModal) verifyModal.style.display = "none";
        resetLoginBtnState();
        if (card) {
          card.classList.remove("shake-error");
          void card.offsetWidth;
          card.classList.add("shake-error");
        }
        if (errAlert) {
          errAlert.textContent = "Connection error: " + err.message;
          errAlert.style.display = "block";
        }
      }, 1300);
    }
  }

  function navigateToDefaultView() {
    let user = BillDeskAuth.getCurrentUser();
    if (!user) {
      showLoginScreen();
      return;
    }

    // Direct user to most relevant workspace view based on role
    if (user.isSuperAdmin) {
      navigateTo("dashboard");
    } else if (BillDeskAuth.hasCapability("CanEnterBills")) {
      navigateTo("operator");
    } else if (BillDeskAuth.hasCapability("CanApproveBills")) {
      navigateTo("approval");
    } else if (BillDeskAuth.hasCapability("CanInitiatePayments") || BillDeskAuth.hasCapability("CanConfirmPayments")) {
      navigateTo("payment");
    } else if (BillDeskAuth.hasCapability("CanViewFinance")) {
      navigateTo("fund_report");
    } else {
      navigateTo("dashboard");
    }
  }

  function updateSidebarVisibility() {
    let user = BillDeskAuth.getCurrentUser();
    if (!user) return;

    let items = document.querySelectorAll(".nav-item[data-capability]");
    items.forEach(item => {
      let caps = item.getAttribute("data-capability").split(",");
      let allowed = user.isSuperAdmin;
      if (!allowed) {
        for (let cap of caps) {
          if (BillDeskAuth.hasCapability(cap.trim())) {
            allowed = true;
            break;
          }
        }
      }
      item.style.display = allowed ? "" : "none";
    });

    // Check section header visibility
    let opsItems = document.querySelectorAll("#nav-group-ops + .nav-menu .nav-item");
    let hasVisibleOps = false;
    opsItems.forEach(el => { if (el.style.display !== "none") hasVisibleOps = true; });
    let opsTitle = document.getElementById("nav-group-ops");
    if (opsTitle) opsTitle.style.display = hasVisibleOps ? "" : "none";

    let adminItems = document.querySelectorAll("#nav-group-admin + .nav-menu .nav-item");
    let hasVisibleAdmin = false;
    adminItems.forEach(el => { if (el.style.display !== "none") hasVisibleAdmin = true; });
    let adminTitle = document.getElementById("nav-group-admin");
    if (adminTitle) adminTitle.style.display = hasVisibleAdmin ? "" : "none";
  }

  function bindNavEvents() {
    document.querySelectorAll(".nav-link[data-view]").forEach(link => {
      link.addEventListener("click", (e) => {
        e.preventDefault();
        let targetView = link.getAttribute("data-view");
        navigateTo(targetView);
      });
    });
  }

  async function navigateTo(viewName) {
    if (!BillDeskAuth.isAuthenticated()) {
      showLoginScreen();
      return;
    }

    if (!VIEWS[viewName]) viewName = "dashboard";

    // Capability check for gated views (Rule R-01 Default Deny)
    let user = BillDeskAuth.getCurrentUser();
    let isSuper = user && (user.isSuperAdmin === true || String(user.isSuperAdmin).toLowerCase() === "true");

    if (!isSuper) {
      if (viewName === "admin" && !BillDeskAuth.hasCapability("CanManageUsers") && !BillDeskAuth.hasCapability("CanManageMasters")) {
        showToast("Access Denied: Administration requires management capabilities.", "warning");
        navigateToDefaultView();
        return;
      }
      if (viewName === "operator" && !BillDeskAuth.hasCapability("CanEnterBills")) {
        showToast("Access Denied: Operator workbench requires Bill Entry capability.", "warning");
        navigateToDefaultView();
        return;
      }
      if (viewName === "approval" && !BillDeskAuth.hasCapability("CanApproveBills")) {
        showToast("Access Denied: Approval workbench requires Bill Approval capability.", "warning");
        navigateToDefaultView();
        return;
      }
      if (viewName === "payment" && !BillDeskAuth.hasCapability("CanInitiatePayments") && !BillDeskAuth.hasCapability("CanConfirmPayments")) {
        showToast("Access Denied: Payment workbench requires payment permissions.", "warning");
        navigateToDefaultView();
        return;
      }
      if (viewName === "recurring" && !BillDeskAuth.hasCapability("CanManageMasters")) {
        showToast("Access Denied: Recurring Schedules require Master management capability.", "warning");
        navigateToDefaultView();
        return;
      }
      if (viewName === "reports" && !BillDeskAuth.hasCapability("CanViewReports") && !BillDeskAuth.hasCapability("CanViewFinance")) {
        showToast("Access Denied: Reports Hub requires Finance/Reports capability.", "warning");
        navigateToDefaultView();
        return;
      }
      if (viewName === "fund_report" && !BillDeskAuth.hasCapability("CanViewReports") && !BillDeskAuth.hasCapability("CanViewFinance")) {
        showToast("Access Denied: Fund Requirement Report requires Finance/Reports capability.", "warning");
        navigateToDefaultView();
        return;
      }
      if (viewName === "audit" && !BillDeskAuth.hasCapability("CanViewReports")) {
        showToast("Access Denied: Audit log requires report viewing capability.", "warning");
        navigateToDefaultView();
        return;
      }
    }

    currentView = viewName;
    let titleEl = document.getElementById("header-page-title");
    if (titleEl) titleEl.textContent = VIEW_TITLES[viewName] || "BillDesk";
    try {
      localStorage.setItem("billdesk_active_view", viewName);
      if ((location.hash || "").replace(/^#\/?/, "") !== viewName) {
        history.replaceState(null, "", "#" + viewName);
      }
    } catch (e) {}

    // Update active class in sidebar
    document.querySelectorAll(".nav-link").forEach(link => {
      if (link.getAttribute("data-view") === viewName) {
        link.classList.add("active");
      } else {
        link.classList.remove("active");
      }
    });

    // Render component immediately when DataStore is ready (no artificial 1s blank delay)
    let container = document.getElementById("view-container");
    if (container) {
      let hasStore = typeof BillDeskDataStore !== "undefined" && BillDeskDataStore.isLoaded;
      if (!hasStore) {
        container.innerHTML = getSmartLoadingHtml("Loading view...");
      }
      try {
        if (currentView === viewName) {
          await VIEWS[viewName].render(container);
        }
      } catch (err) {
        console.error("View render error (" + viewName + "):", err);
        container.innerHTML = `
          <div class="rec-empty-state" style="margin:2rem auto; max-width:520px;">
            <div class="rec-empty-icon">⚠️</div>
            <h3>Unable to load view</h3>
            <p>${DashboardComponent.escapeHtml(err.message || "Unexpected error")}</p>
            <button class="btn btn-primary" style="margin-top:0.75rem;" onclick="App.refreshCurrentView()">🔄 Retry</button>
          </div>
        `;
      }
    }
  }

  function getSmartLoadingHtml(label = "") {
    return `
      <div class="smart-loading-container" style="flex-direction:column; gap:1rem;">
        <div class="loader"></div>
        ${label ? `<div style="font-size:0.82rem; color:#94a3b8; font-weight:600;">${label}</div>` : ""}
      </div>
    `;
  }

  async function refreshCurrentView() {
    let container = document.getElementById("view-container");
    if (container && VIEWS[currentView]) {
      container.innerHTML = getSmartLoadingHtml("Refreshing...");
      await VIEWS[currentView].render(container);
    }
  }

  function updateUserInfo() {
    let user = BillDeskAuth.getCurrentUser();
    let nameElems = [document.getElementById("sidebar-user-name"), document.getElementById("header-user-name")];
    let roleElems = [document.getElementById("sidebar-user-role"), document.getElementById("header-user-role")];
    let avatarElems = [document.getElementById("sidebar-user-avatar"), document.getElementById("header-user-avatar")];

    let dispName = user ? (user.displayName || "User") : "Sign In";
    let dispRole = user ? (user.roleName || (user.isSuperAdmin ? "SuperAdmin" : "User")) : "Default Deny";
    let dispInitial = (dispName || "U").charAt(0).toUpperCase();

    nameElems.forEach(el => { if (el) el.textContent = dispName; });
    roleElems.forEach(el => { if (el) el.textContent = dispRole; });
    avatarElems.forEach(el => { if (el) el.textContent = dispInitial; });
  }

  function updateEnvIndicator() {
    let mode = BillDeskAPI.getMode();
    let dot = document.getElementById("env-status-dot");
    let label = document.getElementById("env-status-label");

    if (dot && label) {
      if (mode === "live") {
        dot.className = "status-dot";
        label.textContent = "Live • Synced • AES-256";
      } else {
        dot.className = "status-dot offline";
        label.textContent = "Local • Cached • AES-256";
      }
    }
  }

  function toggleEnvMode() {
    let current = BillDeskAPI.getMode();
    let next = (current === "live") ? "local" : "live";
    BillDeskAPI.setMode(next);
    updateEnvIndicator();
    showToast(`Switched backend to: ${next === "live" ? "Live Google Apps Script" : "Local Pilot Storage"}`, "info");
    refreshCurrentView();
  }

  function openUserSwitcherModal() {
    let currentUser = BillDeskAuth.getCurrentUser();
    let modalHtml = `
      <div class="modal-backdrop active" id="user-modal">
        <div class="modal-dialog">
          <div class="modal-header">
            <div class="modal-title">Switch Active Role / User</div>
            <button class="modal-close-btn" onclick="App.closeModal('user-modal')">&times;</button>
          </div>
          <div class="modal-body">
            <p style="font-size:0.85rem; color:var(--slate-600); margin-bottom:1rem;">
              Test different roles and verify capability restrictions, rule R-01 (default deny), and rule R-07 (independent confirmation maker-checker):
            </p>

            <div style="display:flex; flex-direction:column; gap:0.5rem;">
              <button class="btn btn-secondary" style="justify-content:flex-start; text-align:left;" onclick="App.switchTestUser('admin')">
                <div>
                  <strong>Super Admin (admin@gretex.com)</strong>
                  <div style="font-size:0.75rem; color:var(--slate-500);">Full configuration, users, masters, overrides (Protected)</div>
                </div>
              </button>

              <button class="btn btn-secondary" style="justify-content:flex-start; text-align:left;" onclick="App.switchTestUser('operator')">
                <div>
                  <strong>Entry Operator (operator1@gretex.com)</strong>
                  <div style="font-size:0.75rem; color:var(--slate-500);">Bill entry, invoice upload, variance check, submit for approval</div>
                </div>
              </button>

              <button class="btn btn-secondary" style="justify-content:flex-start; text-align:left;" onclick="App.switchTestUser('approver')">
                <div>
                  <strong>Approver (approver1@gretex.com)</strong>
                  <div style="font-size:0.75rem; color:var(--slate-500);">Document review, last 3 payments comparison, Approve/Return/Reject</div>
                </div>
              </button>

              <button class="btn btn-secondary" style="justify-content:flex-start; text-align:left;" onclick="App.switchTestUser('maker')">
                <div>
                  <strong>Payment Initiator / Maker (maker1@gretex.com)</strong>
                  <div style="font-size:0.75rem; color:var(--slate-500);">Initiate payment with UTR reference and receipt proof</div>
                </div>
              </button>

              <button class="btn btn-secondary" style="justify-content:flex-start; text-align:left;" onclick="App.switchTestUser('checker')">
                <div>
                  <strong>Payment Confirmer / Checker (checker2@gretex.com)</strong>
                  <div style="font-size:0.75rem; color:var(--slate-500);">Independent confirmation of payments initiated by other users (R-07)</div>
                </div>
              </button>

              <button class="btn btn-secondary" style="justify-content:flex-start; text-align:left;" onclick="App.switchTestUser('finance')">
                <div>
                  <strong>Finance Lead (finance@gretex.com)</strong>
                  <div style="font-size:0.75rem; color:var(--slate-500);">Daily fund requirement reporting, bank anchors, shortfall planning</div>
                </div>
              </button>
            </div>

            <div class="modal-footer" style="margin: 1.5rem -1.5rem -1.5rem -1.5rem;">
              <button class="btn btn-secondary" onclick="App.closeModal('user-modal')">Cancel</button>
              <button class="btn btn-danger" onclick="App.logoutUser()">Sign Out</button>
            </div>
          </div>
        </div>
      </div>
    `;

    document.getElementById("modal-container").innerHTML = modalHtml;
  }

  function switchTestUser(roleType) {
    let testUsers = {
      admin: {
        userId: "c4b71fd0-0dfd-4d8e-848b-daa616496dd8",
        email: "admin@gretex.com",
        displayName: "Super Admin",
        isSuperAdmin: true,
        roleName: "SuperAdmin",
        capabilities: {
          CanManageUsers: true,
          CanManageMasters: true,
          CanEnterBills: true,
          CanApproveBills: true,
          CanInitiatePayments: true,
          CanConfirmPayments: true,
          CanViewFinance: true,
          CanViewReports: true,
          CanManageConfig: true
        }
      },
      operator: {
        userId: "user-op-1",
        email: "operator1@gretex.com",
        displayName: "Ramesh Sharma (Operator)",
        isSuperAdmin: false,
        roleName: "EntryOperator",
        capabilities: {
          CanEnterBills: true
        }
      },
      approver: {
        userId: "user-appr-1",
        email: "approver1@gretex.com",
        displayName: "Sunil Verma (Approver)",
        isSuperAdmin: false,
        roleName: "Approver",
        capabilities: {
          CanApproveBills: true,
          CanViewReports: true
        }
      },
      maker: {
        userId: "user-pay-1",
        email: "maker1@gretex.com",
        displayName: "Priya Nair (Payment Initiator)",
        isSuperAdmin: false,
        roleName: "PaymentInitiator",
        capabilities: {
          CanInitiatePayments: true
        }
      },
      checker: {
        userId: "user-pay-2",
        email: "checker2@gretex.com",
        displayName: "Anil Kapoor (Payment Confirmer)",
        isSuperAdmin: false,
        roleName: "PaymentConfirmer",
        capabilities: {
          CanConfirmPayments: true
        }
      },
      finance: {
        userId: "user-fin-1",
        email: "finance@gretex.com",
        displayName: "Alok Gupta (Finance Lead)",
        isSuperAdmin: false,
        roleName: "FinanceUser",
        capabilities: {
          CanViewFinance: true,
          CanViewReports: true
        }
      }
    };

    let target = testUsers[roleType];
    if (target) {
      BillDeskAuth.switchUser(target);
      closeModal("user-modal");
      showToast(`Switched active user to: ${target.displayName}`, "success");
      navigateTo("dashboard");
    }
  }

  function logoutUser() {
    stopSyncCountdown();
    try {
      localStorage.removeItem("billdesk_active_view");
      history.replaceState(null, "", window.location.pathname);
    } catch (e) {}
    BillDeskAuth.logout();
    closeModal("user-modal");
    showToast("Signed out", "info");
    navigateTo("dashboard");
  }

  function closeModal(modalId) {
    let modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.remove("active");
      setTimeout(() => {
        if (modal.parentElement) modal.parentElement.innerHTML = "";
      }, 200);
    }
  }

  function showToast(message, type = "info") {
    let container = document.getElementById("toast-container");
    if (!container) return;

    let toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.innerHTML = `
      <div>${DashboardComponent.escapeHtml(message)}</div>
    `;

    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateX(100%)";
      toast.style.transition = "all 0.3s ease";
      setTimeout(() => toast.remove(), 300);
    }, 4000);
  }

    return {
    init: init,
    toggleTheme: toggleTheme,
    toggleSidebar: toggleSidebar,
    navigateTo: navigateTo,
    refreshCurrentView: refreshCurrentView,
    updateUserInfo: updateUserInfo,
    updateEnvIndicator: updateEnvIndicator,
    toggleEnvMode: toggleEnvMode,
    openUserSwitcherModal: openUserSwitcherModal,
    switchTestUser: switchTestUser,
    handleLoginSubmit: handleLoginSubmit,
    togglePasswordVisibility: togglePasswordVisibility,
    fillLogin: fillLogin,
    logoutUser: logoutUser,
    closeModal: closeModal,
    showToast: showToast
  };
})();

// Shared Smart UI Engine (Smart Operator Search, 3D Card Hover Tilt/Spotlight, Pagination)
const BillDeskSmartUI = (function () {
  function parseNumber(raw) {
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

  function parseQuery(raw, fieldAliases = {}, defaultNumField = "amount") {
    let input = (raw || "").trim();
    let conditions = [];
    let textTokens = [];
    if (!input) return { conditions, textTokens };

    let resolveField = (f) => {
      if (!f) return "auto";
      let k = f.toLowerCase();
      return fieldAliases[k] || k;
    };

    let consumed = input;
    let rangeRe = /(?:([a-zA-Z]+)\s*[:=]?\s*)?([₹\d.,]+[kKmMlL]?(?:akh|ac|r)?)\s*\.\.\s*([₹\d.,]+[kKmMlL]?(?:akh|ac|r)?)/g;
    consumed = consumed.replace(rangeRe, (full, fieldRaw, minRaw, maxRaw) => {
      let minV = parseNumber(minRaw);
      let maxV = parseNumber(maxRaw);
      if (!isNaN(minV) && !isNaN(maxV)) {
        let field = fieldRaw ? resolveField(fieldRaw) : defaultNumField;
        if (field === "auto") field = defaultNumField;
        conditions.push({ type: "range", field, min: Math.min(minV, maxV), max: Math.max(minV, maxV), label: `${field} ${minRaw}..${maxRaw}` });
        return " ";
      }
      return full;
    });

    let opRe = /(?:([a-zA-Z]+)\s+)?(>=|<=|<>|!=|>|<|=)\s*("[^"]+"|[^\s,;]+)/g;
    consumed = consumed.replace(opRe, (full, fieldRaw, op, valRaw) => {
      let cleanVal = valRaw.replace(/^"|"$/g, "").trim();
      if (!cleanVal) return " ";
      let field = fieldRaw ? resolveField(fieldRaw) : "auto";
      let numVal = parseNumber(cleanVal);
      let isNum = !isNaN(numVal);
      if (field === "auto") field = isNum ? defaultNumField : "any";
      let dispVal = (isNum && field === defaultNumField) ? "₹" + numVal.toLocaleString("en-IN") : cleanVal;
      conditions.push({
        type: "cmp",
        field,
        op,
        rawVal: cleanVal.toLowerCase(),
        numVal,
        isNum,
        label: `${field !== "any" ? field + " " : ""}${op} ${dispVal}`
      });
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

  function matchesQuery(parsed, numFields, textFields, allText) {
    let lowerAll = (allText || "").toLowerCase();
    for (let cond of parsed.conditions) {
      if (cond.type === "range") {
        let val = numFields[cond.field];
        if (val === undefined || val < cond.min || val > cond.max) return false;
        continue;
      }
      if (cond.isNum && numFields[cond.field] !== undefined) {
        if (!compareNumbers(numFields[cond.field], cond.op, cond.numVal)) return false;
        continue;
      }
      let targetStr = cond.field !== "any" && textFields[cond.field] !== undefined
        ? String(textFields[cond.field] || "").toLowerCase()
        : lowerAll;

      if (cond.op === "<>" || cond.op === "!=") {
        if (targetStr.includes(cond.rawVal)) return false;
      } else if (cond.op === "=") {
        let candidates = cond.field !== "any" && textFields[cond.field] !== undefined
          ? [targetStr]
          : Object.values(textFields).filter(Boolean).map(v => String(v).toLowerCase());
        let matchedExact = candidates.some(x => x === cond.rawVal) || targetStr.split(/\s+/).includes(cond.rawVal);
        if (!matchedExact) return false;
      }
    }
    for (let tok of parsed.textTokens) {
      if (!lowerAll.includes(tok)) return false;
    }
    return true;
  }

  function bindCardHover(containerId) {
    let grid = document.getElementById(containerId);
    if (!grid || grid.dataset.hoverBound === "true") return;
    grid.dataset.hoverBound = "true";

    grid.addEventListener("mousemove", function (e) {
      let card = e.target.closest(".rec-3d-card");
      if (!card) return;
      let rect = card.getBoundingClientRect();
      let x = e.clientX - rect.left;
      let y = e.clientY - rect.top;
      card.style.setProperty("--mouse-x", ((x / rect.width) * 100).toFixed(1) + "%");
      card.style.setProperty("--mouse-y", ((y / rect.height) * 100).toFixed(1) + "%");
      card.style.setProperty("--tilt-x", ((0.5 - (y / rect.height)) * 8).toFixed(2) + "deg");
      card.style.setProperty("--tilt-y", (((x / rect.width) - 0.5) * 10).toFixed(2) + "deg");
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

  function renderPagination(barId, total, currentPage, totalPages, pageSize, onPageFnName) {
    let bar = document.getElementById(barId);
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
        <button type="button" class="rec-page-btn" ${currentPage <= 1 ? "disabled" : ""} onclick="${onPageFnName}(${currentPage - 1})">‹ Prev</button>
        ${pages.map(p => p === "..."
          ? `<span class="rec-page-ellipsis">…</span>`
          : `<button type="button" class="rec-page-btn ${p === currentPage ? "active" : ""}" onclick="${onPageFnName}(${p})">${p}</button>`
        ).join("")}
        <button type="button" class="rec-page-btn" ${currentPage >= totalPages ? "disabled" : ""} onclick="${onPageFnName}(${currentPage + 1})">Next ›</button>
      </div>
    `;
  }

  function renderMetaPills(metaId, total, startIdx, endIdx, viewMode, parsed, unitLabel) {
    let metaEl = document.getElementById(metaId);
    if (!metaEl) return;
    let activeBadges = [
      ...parsed.conditions.map(c => `<span class="rec-parsed-pill is-op">⚡ ${DashboardComponent.escapeHtml(c.label)}</span>`),
      ...parsed.textTokens.map(t => `<span class="rec-parsed-pill is-txt">🔎 "${DashboardComponent.escapeHtml(t)}"</span>`)
    ].join("");
    if (total === 0) {
      metaEl.innerHTML = `<div class="rec-meta-left"><span class="rec-meta-pill">0 ${unitLabel} matched</span>${activeBadges}</div>`;
    } else {
      metaEl.innerHTML = `
        <div class="rec-meta-left">
          <span class="rec-meta-pill">Showing <strong>${startIdx + 1}–${endIdx}</strong> of <strong>${total}</strong> ${unitLabel}</span>
          ${activeBadges}
        </div>
        <span class="rec-meta-hint">${viewMode === "card" ? "Card View" : "Compact Table"}</span>
      `;
    }
  }

  return {
    parseQuery,
    matchesQuery,
    bindCardHover,
    renderPagination,
    renderMetaPills
  };
})();

// Global Cmd+K Command Palette
const BillDeskCommandPalette = (function () {
  let activeIndex = 0;
  let currentItems = [];

  const NAV_ITEMS = [
    { group: "Navigate", icon: "🏠", title: "Home Dashboard", sub: "3D Command Cockpit & Pipeline", action: () => App.navigateTo("dashboard") },
    { group: "Navigate", icon: "🔄", title: "Recurring Register", sub: "Master schedules & cycle rules", action: () => App.navigateTo("recurring") },
    { group: "Navigate", icon: "📝", title: "Operator Tasks", sub: "Bill entries & invoice uploads", action: () => App.navigateTo("operator") },
    { group: "Navigate", icon: "🛡️", title: "Approval Workbench", sub: "Review & approve pending bills", action: () => App.navigateTo("approval") },
    { group: "Navigate", icon: "💳", title: "Payment Queue", sub: "Maker-Checker & bank payouts", action: () => App.navigateTo("payment") },
    { group: "Navigate", icon: "📊", title: "Reports", sub: "12 Executive Reports & Excel/Deck", action: () => App.navigateTo("reports") },
    { group: "Navigate", icon: "✨", title: "Era AI Copilot", sub: "Ask Gemini about treasury & spend", action: () => App.navigateTo("era_ai") },
    { group: "Navigate", icon: "🏦", title: "Daily Fund Report", sub: "Liquidity, aging & shortfall plan", action: () => App.navigateTo("fund_report") },
    { group: "Navigate", icon: "⚙️", title: "Masters & Access", sub: "Users, roles, companies, banks", action: () => App.navigateTo("admin") },
    { group: "Navigate", icon: "📜", title: "Audit Trail & Search", sub: "Immutable system activity logs", action: () => App.navigateTo("audit") },
    { group: "Quick Action", icon: "📅", title: "Open Payment Due Calendar", sub: "Monthly due dates & outflow heatmap", action: () => BillDeskCalendar.open() },
    { group: "Quick Action", icon: "🔄", title: "Force Cloud Sync", sub: "Sync live Google Sheets data now", action: () => BillDeskDataStore.forceSync() }
  ];

  function open() {
    if (!BillDeskAuth.isAuthenticated()) return;
    let bd = document.getElementById("cmd-palette-backdrop");
    let inp = document.getElementById("cmd-palette-input");
    if (!bd || !inp) return;
    bd.style.display = "flex";
    inp.value = "";
    activeIndex = 0;
    search("");
    setTimeout(() => inp.focus(), 20);
  }

  function close() {
    let bd = document.getElementById("cmd-palette-backdrop");
    if (bd) bd.style.display = "none";
  }

  function search(raw) {
    let q = (raw || "").toLowerCase().trim();
    let results = [];

    // Natural-language intent detection (English + Hinglish)
    let wantsGenerate = /\b(generate|create|banao|karo|cycle|run|new)\b/.test(q);
    let wantsEdit = /\b(edit|update|modify|change|badlo)\b/.test(q);
    let wantsPay = /\b(pay|payment|utr|confirm)\b/.test(q);
    let wantsApprove = /\b(approve|review|check)\b/.test(q);

    // Extract entity/bill keywords by stripping common command filler words
    let entityTokens = q
      .replace(/\b(bill|bills|schedule|generate|create|banao|karo|ka|ki|ke|ko|se|me|edit|update|modify|open|show|dikhao|pay|payment|approve|review|please|plz)\b/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    let entityQuery = entityTokens.join(" ");

    // 1. Natural-language Schedule Commands (highest priority when user types e.g. "Airtel bill generate karo")
    if (q && typeof BillDeskDataStore !== "undefined" && BillDeskDataStore.isLoaded) {
      let data = BillDeskDataStore.getData();
      let schedules = data.recurringSchedules || [];
      let cycles = data.billCycles || [];

      if (entityQuery) {
        let matchedSchedules = schedules.filter(s => {
          let hay = [s.BillName, s.UniqueID, s.CityName, s.AccountingLedger].filter(Boolean).join(" ").toLowerCase();
          return entityTokens.every(tok => hay.includes(tok));
        });

        matchedSchedules.slice(0, 5).forEach(s => {
          let amt = "₹" + (parseFloat(s.ExpectedAmount) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          if (wantsEdit) {
            results.push({
              group: "Command",
              icon: "✏️",
              title: `Edit Schedule: ${s.BillName}`,
              sub: `${amt} • ${s.Frequency} • ${s.UniqueID || s.ScheduleID}`,
              action: () => { App.navigateTo("recurring"); setTimeout(() => RecurringComponent.openScheduleModal(s.ScheduleID), 80); }
            });
          } else {
            results.push({
              group: wantsGenerate ? "Run Action" : "Generate Cycle",
              icon: "⚡",
              title: `Generate Bill Cycle: ${s.BillName}`,
              sub: `${amt} • ${s.Frequency} • Click/Enter to generate cycle now`,
              action: () => RecurringComponent.generateCycle(s.ScheduleID)
            });
            results.push({
              group: "Schedule",
              icon: "📋",
              title: `Inspect / Edit: ${s.BillName}`,
              sub: `${amt} • Open details drawer`,
              action: () => { App.navigateTo("recurring"); setTimeout(() => RecurringComponent.openDetailDrawer(s.ScheduleID), 80); }
            });
          }
        });

        let matchedCycles = cycles.filter(c => {
          let hay = [c.BillName, c.VendorName, c.CompanyName, c.Status].filter(Boolean).join(" ").toLowerCase();
          return entityTokens.every(tok => hay.includes(tok));
        });

        matchedCycles.slice(0, 5).forEach(c => {
          let amt = "₹" + (parseFloat(c.NetPayable) || parseFloat(c.ActualAmount) || parseFloat(c.ExpectedAmount) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          let verb = wantsPay ? "Pay" : (wantsApprove ? "Review" : "Open");
          results.push({
            group: "Bill Cycle",
            icon: "🧾",
            title: `${verb}: ${c.BillName} — ${amt}`,
            sub: `${c.VendorName || ""} • ${c.Status} • Due ${DashboardComponent.formatDate(c.DueDate)}`,
            action: () => {
              if (c.Status === "Incomplete" || c.Status === "ReadyForSubmission" || c.Status === "Returned") OperatorComponent.openBillModal(c.BillCycleID);
              else if (c.Status === "PendingApproval") App.navigateTo("approval");
              else if (c.Status === "Approved" || c.Status === "PartiallyPaid") PaymentComponent.openPayModal(c.BillCycleID);
              else App.navigateTo("dashboard");
            }
          });
        });
      }
    }

    // 2. Pages & Quick Actions
    NAV_ITEMS.forEach(item => {
      if (!q || (item.title + " " + item.sub + " " + item.group).toLowerCase().includes(q) || (entityQuery && item.title.toLowerCase().includes(entityQuery))) {
        results.push(item);
      }
    });

    currentItems = results.slice(0, 14);
    activeIndex = 0;
    renderResults();
  }

  function renderResults() {
    let box = document.getElementById("cmd-palette-results");
    if (!box) return;
    if (currentItems.length === 0) {
      box.innerHTML = `<div style="padding:1.5rem; text-align:center; color:#64748b;">No matching commands, bills, or schedules.</div>`;
      return;
    }
    box.innerHTML = currentItems.map((item, idx) => `
      <button type="button" class="cmd-result-item ${idx === activeIndex ? "active" : ""}" onclick="BillDeskCommandPalette.run(${idx})">
        <span class="cmd-item-icon">${item.icon}</span>
        <div class="cmd-item-body">
          <div class="cmd-item-title">${DashboardComponent.escapeHtml(item.title)}</div>
          <div class="cmd-item-sub">${DashboardComponent.escapeHtml(item.sub)}</div>
        </div>
        <span class="cmd-item-group">${DashboardComponent.escapeHtml(item.group)}</span>
      </button>
    `).join("");
  }

  function run(idx) {
    let item = currentItems[idx];
    close();
    if (item && typeof item.action === "function") item.action();
  }

  document.addEventListener("keydown", function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      let bd = document.getElementById("cmd-palette-backdrop");
      if (bd && bd.style.display === "flex") close();
      else open();
      return;
    }
    let bd = document.getElementById("cmd-palette-backdrop");
    if (!bd || bd.style.display !== "flex") return;

    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (currentItems.length) { activeIndex = (activeIndex + 1) % currentItems.length; renderResults(); }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (currentItems.length) { activeIndex = (activeIndex - 1 + currentItems.length) % currentItems.length; renderResults(); }
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(activeIndex);
    }
  });

  return { open, close, search, run };
})();

// Live Actionable Notification Bell
const BillDeskNotifications = (function () {
  function getAlerts() {
    if (typeof BillDeskDataStore === "undefined" || !BillDeskDataStore.isLoaded) return [];
    let data = BillDeskDataStore.getData();
    let cycles = data.billCycles || [];
    let attempts = data.paymentAttempts || [];
    let todayStr = new Date().toISOString().slice(0, 10);

    let overdue = cycles.filter(c => c.DueDate && c.DueDate < todayStr && c.Status !== "Paid" && c.Status !== "Rejected");
    let returned = cycles.filter(c => c.Status === "Returned");
    let pendingAppr = cycles.filter(c => c.Status === "PendingApproval");
    let pendingConf = attempts.filter(a => a.ConfirmationState === "PendingConfirmation");
    let incomplete = cycles.filter(c => c.Status === "Incomplete");

    let alerts = [];
    if (overdue.length > 0) alerts.push({ icon: "🔥", color: "#fb7185", title: `${overdue.length} Overdue Bills`, desc: "Past due date & unpaid — immediate action needed", view: "dashboard" });
    if (returned.length > 0) alerts.push({ icon: "↩️", color: "#f43f5e", title: `${returned.length} Returned by Approver`, desc: "Needs correction & resubmission in Operator Tasks", view: "operator" });
    if (pendingConf.length > 0) alerts.push({ icon: "🔐", color: "#fbbf24", title: `${pendingConf.length} Pending R-07 Confirmations`, desc: "Maker-Checker verification awaiting checker", view: "payment" });
    if (pendingAppr.length > 0) alerts.push({ icon: "🛡️", color: "#a78bfa", title: `${pendingAppr.length} Bills Awaiting Approval`, desc: "Ready in Approval Workbench", view: "approval" });
    if (incomplete.length > 0) alerts.push({ icon: "📝", color: "#38bdf8", title: `${incomplete.length} Incomplete Operator Entries`, desc: "Awaiting actual amount & invoice upload", view: "operator" });
    return alerts;
  }

  function refresh() {
    let badge = document.getElementById("hdr-notif-badge");
    let alerts = getAlerts();
    if (badge) {
      badge.textContent = alerts.length;
      badge.style.display = alerts.length > 0 ? "inline-flex" : "none";
    }
  }

  function toggle() {
    let dd = document.getElementById("hdr-notif-dropdown");
    if (!dd) return;
    if (dd.style.display === "block") {
      dd.style.display = "none";
      return;
    }
    let alerts = getAlerts();
    dd.innerHTML = `
      <div class="notif-dd-head">
        <span>🔔 Actionable Alerts</span>
        <span class="badge badge-pending">${alerts.length}</span>
      </div>
      <div class="notif-dd-list">
        ${alerts.length === 0
          ? `<div style="padding:1.25rem; text-align:center; color:#94a3b8; font-size:0.78rem;">🎉 All caught up! No urgent alerts.</div>`
          : alerts.map(a => `
              <button type="button" class="notif-dd-item" onclick="BillDeskNotifications.go('${a.view}')">
                <span class="notif-dd-icon">${a.icon}</span>
                <div>
                  <div class="notif-dd-title" style="color:${a.color};">${DashboardComponent.escapeHtml(a.title)}</div>
                  <div class="notif-dd-desc">${DashboardComponent.escapeHtml(a.desc)}</div>
                </div>
              </button>
            `).join("")
        }
      </div>
    `;
    dd.style.display = "block";
  }

  function go(view) {
    let dd = document.getElementById("hdr-notif-dropdown");
    if (dd) dd.style.display = "none";
    App.navigateTo(view);
  }

  document.addEventListener("click", function (e) {
    let wrap = document.getElementById("hdr-notif-wrap");
    let dd = document.getElementById("hdr-notif-dropdown");
    if (wrap && dd && dd.style.display === "block" && !wrap.contains(e.target)) {
      dd.style.display = "none";
    }
  });

  return { refresh, toggle, go };
})();

// Interactive Monthly Payment Due Calendar Heatmap
const BillDeskCalendar = (function () {
  let currentMonthOffset = 0;

  function open(offset = 0) {
    currentMonthOffset = offset;
    let mc = document.getElementById("modal-container");
    if (!mc) return;
    let now = new Date();
    let targetDate = new Date(now.getFullYear(), now.getMonth() + currentMonthOffset, 1);
    let year = targetDate.getFullYear();
    let month = targetDate.getMonth();
    let monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    let firstDay = new Date(year, month, 1).getDay();
    let daysInMonth = new Date(year, month + 1, 0).getDate();
    let todayStr = now.toISOString().slice(0, 10);

    let cycles = (typeof BillDeskDataStore !== "undefined" && BillDeskDataStore.isLoaded) ? (BillDeskDataStore.getData().billCycles || []) : [];
    let byDay = {};
    cycles.forEach(c => {
      if (!c.DueDate) return;
      let d = String(c.DueDate).slice(0, 10);
      if (!byDay[d]) byDay[d] = [];
      byDay[d].push(c);
    });

    let cells = [];
    for (let i = 0; i < firstDay; i++) cells.push(`<div class="cal-cell is-empty"></div>`);
    for (let d = 1; d <= daysInMonth; d++) {
      let key = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      let list = byDay[key] || [];
      let totalAmt = list.reduce((s, c) => s + (parseFloat(c.NetPayable) || parseFloat(c.ActualAmount) || parseFloat(c.ExpectedAmount) || 0), 0);
      let hasOverdue = list.some(c => key < todayStr && c.Status !== "Paid" && c.Status !== "Rejected");
      let allPaid = list.length > 0 && list.every(c => c.Status === "Paid");
      let cls = list.length === 0 ? "" : (hasOverdue ? "has-overdue" : (allPaid ? "has-paid" : "has-due"));
      let isToday = key === todayStr ? "is-today" : "";

      cells.push(`
        <button type="button" class="cal-cell ${cls} ${isToday}" onclick="BillDeskCalendar.selectDay('${key}')">
          <div class="cal-day-num">${d}</div>
          ${list.length > 0 ? `
            <div class="cal-day-count">${list.length} bill${list.length > 1 ? "s" : ""}</div>
            <div class="cal-day-amt">₹${totalAmt >= 1000 ? (totalAmt / 1000).toFixed(1) + "k" : totalAmt}</div>
          ` : ""}
        </button>
      `);
    }

    mc.innerHTML = `
      <div class="modal-backdrop active" id="calendar-modal" onclick="if(event.target===this) App.closeModal('calendar-modal')">
        <div class="modal-dialog modal-lg" style="max-width:860px;">
          <div class="modal-header" style="background:linear-gradient(135deg,#0f172a,#1e1b4b); border-bottom:1px solid rgba(56,189,248,0.25);">
            <div>
              <div class="modal-title" style="color:#ffffff;">📅 Payment Due Calendar Heatmap</div>
              <div style="font-size:0.78rem; color:#94a3b8;">Click any highlighted date to inspect due bills &amp; jump to action.</div>
            </div>
            <div style="display:flex; align-items:center; gap:0.5rem;">
              <button type="button" class="btn btn-sm btn-secondary" onclick="BillDeskCalendar.open(${currentMonthOffset - 1})">‹</button>
              <strong style="color:#38bdf8; min-width:130px; text-align:center;">${monthNames[month]} ${year}</strong>
              <button type="button" class="btn btn-sm btn-secondary" onclick="BillDeskCalendar.open(${currentMonthOffset + 1})">›</button>
              <button type="button" class="modal-close-btn" onclick="App.closeModal('calendar-modal')">&times;</button>
            </div>
          </div>
          <div class="modal-body" style="padding:1.25rem;">
            <div class="cal-weekdays">
              <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
            </div>
            <div class="cal-grid">${cells.join("")}</div>
            <div id="cal-day-detail" class="cal-day-detail">Click a date with bills to see details.</div>
          </div>
        </div>
      </div>
    `;
  }

  function selectDay(dateKey) {
    let box = document.getElementById("cal-day-detail");
    if (!box) return;
    let cycles = (typeof BillDeskDataStore !== "undefined" && BillDeskDataStore.isLoaded) ? (BillDeskDataStore.getData().billCycles || []) : [];
    let list = cycles.filter(c => String(c.DueDate || "").slice(0, 10) === dateKey);
    if (list.length === 0) {
      box.innerHTML = `<span style="color:#94a3b8;">No bills due on ${DashboardComponent.formatDate(dateKey)}.</span>`;
      return;
    }
    box.innerHTML = `
      <div style="font-weight:700; color:#38bdf8; margin-bottom:0.5rem;">Due on ${DashboardComponent.formatDate(dateKey)} (${list.length} bills)</div>
      <div style="display:flex; flex-direction:column; gap:0.4rem;">
        ${list.map(c => {
          let amt = (parseFloat(c.NetPayable) || parseFloat(c.ActualAmount) || parseFloat(c.ExpectedAmount) || 0).toLocaleString("en-IN");
          return `
            <div class="cal-detail-row">
              <div><strong>${DashboardComponent.escapeHtml(c.BillName)}</strong> <span style="color:#94a3b8; font-size:0.75rem;">• ${DashboardComponent.escapeHtml(c.CompanyName || "")}</span></div>
              <div style="display:flex; align-items:center; gap:0.5rem;">
                <strong style="color:#34d399;">₹${amt}</strong>
                ${DashboardComponent.renderStatusBadge(c.Status)}
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  return { open, selectDay };
})();

// Launch application on DOM ready
document.addEventListener("DOMContentLoaded", () => {
  App.init();
});
