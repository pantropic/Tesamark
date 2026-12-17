// Copyright (c) 2026 pantropic
// SPDX-License-Identifier: AGPL-3.0-only
// Commercial licensing: akkshay68@proton.me

(function () {
  const $ = (id) => document.getElementById(id);

  let state = {
    outputDir: "",
    mode: "dual",
    model: "gemini-2.5-pro",
    strictVerify: true,
    saveReport: true,
    reduceTransparency: false,
  };
  let running = false;
  let shortcutKey = "Ctrl";

  function renderIcons() {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
  }

  function applyStateToUI() {
    $("outputPath").value = state.outputDir || "";
    $("modelLabel").textContent = state.model || "gemini-2.5-pro";
    $("strictSwitch").setAttribute("aria-checked", String(Boolean(state.strictVerify)));
    $("reportSwitch").setAttribute("aria-checked", String(Boolean(state.saveReport)));
    $("reduceTransSwitch").setAttribute("aria-checked", String(Boolean(state.reduceTransparency)));
    document.documentElement.classList.toggle("reduce-transparency", Boolean(state.reduceTransparency));

    document.querySelectorAll(".nav-item[data-mode]").forEach((btn) => {
      const active = btn.dataset.mode === state.mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    const isDual = state.mode === "dual";
    $("apiKeyInput").disabled = !isDual;
    $("modelDropdownBtn").disabled = !isDual;
    $("strictSwitch").disabled = !isDual;
  }

  async function persistSettings() {
    state.outputDir = $("outputPath").value.trim();
    state = await window.tesamark.saveSettings(state);
    applyStateToUI();
  }

  function closeMenus() {
    $("moreMenu").classList.remove("open");
    $("tbMore").setAttribute("aria-expanded", "false");
    $("modelMenu").classList.remove("open");
    $("modelDropdownBtn").setAttribute("aria-expanded", "false");
  }

  function openSettingsSheet() {
    closeMenus();
    $("settingsBackdrop").classList.add("open");
  }

  function closeSettingsSheet() {
    $("settingsBackdrop").classList.remove("open");
  }

  async function handleCommand(cmd) {
    closeMenus();
    if (cmd === "pick-file") {
      const p = await window.tesamark.pickFile();
      if (p) $("inputPath").value = p;
    } else if (cmd === "pick-folder") {
      const p = await window.tesamark.pickFolder();
      if (p) $("inputPath").value = p;
    } else if (cmd === "reveal-output") {
      await window.tesamark.revealOutput($("outputPath").value);
    } else if (cmd === "convert") {
      await startConversion();
    } else if (cmd === "open-settings") {
      openSettingsSheet();
    } else if (cmd === "export-settings") {
      const res = await window.tesamark.exportSettings(state);
      if (res.ok) $("statusText").textContent = "Settings exported (API key excluded).";
    } else if (cmd === "import-settings") {
      const res = await window.tesamark.importSettings();
      if (res.ok && res.settings) {
        state = res.settings;
        applyStateToUI();
        $("statusDot").className = "status-dot ok";
        $("statusText").textContent = "Settings imported.";
      } else if (res.error) {
        $("statusDot").className = "status-dot err";
        $("statusText").textContent = res.error;
      }
    }
  }

  async function startConversion() {
    if (running) return;
    const target = $("inputPath").value.trim();
    if (!target) {
      $("statusDot").className = "status-dot err";
      $("statusText").textContent = "Select an input file or folder first.";
      return;
    }
    const apiKey = $("apiKeyInput").value.trim();
    if (state.mode === "dual" && !apiKey) {
      $("statusDot").className = "status-dot err";
      $("statusText").textContent = "Enter a Gemini API key or choose an Offline mode.";
      return;
    }

    await persistSettings();
    running = true;
    $("convertBtn").disabled = true;
    $("tbConvert").disabled = true;
    $("statusDot").className = "status-dot running";
    $("statusText").textContent = "Converting…";
    $("logPane").textContent = "";
    $("previewPane").textContent = "";

    const res = await window.tesamark.runConversion({
      target,
      outputDir: state.outputDir,
      mode: state.mode,
      model: state.model,
      apiKey,
      strictVerify: state.strictVerify,
      saveReport: state.saveReport,
    });

    running = false;
    $("convertBtn").disabled = false;
    $("tbConvert").disabled = false;
    $("statusDot").className = res.ok ? "status-dot ok" : "status-dot err";
    $("statusText").textContent = res.ok ? "Done." : "Finished with errors.";
    if (res.preview) {
      $("previewPane").textContent = res.preview;
    }
  }

  window.addEventListener("DOMContentLoaded", async () => {
    renderIcons();

    const init = await window.tesamark.getInit();
    state = init.settings;
    $("apiKeyInput").value = init.apiKey || "";

    shortcutKey = init.platform.shortcutKey;
    $("menuRevealLabel").textContent = init.platform.revealLabel;
    $("revealBtnLabel").textContent = init.platform.revealLabel;
    $("deviceMeta").textContent =
      `Keys stored in ${init.platform.keyStoreLabel} on ${init.platform.deviceLabel}.`;
    $("exportNote").textContent =
      `Exporting settings creates a single portable file that works on both Mac and Windows. ` +
      `API keys are excluded for security and remain stored in ${init.platform.keyStoreLabel} on ${init.platform.deviceLabel}.`;

    document.querySelectorAll(".shortcut[data-sc]").forEach((el) => {
      el.textContent = `${shortcutKey}+${el.dataset.sc}`;
    });

    applyStateToUI();

    window.tesamark.onLog((line) => {
      const pane = $("logPane");
      pane.textContent = pane.textContent ? `${pane.textContent}\n${line}` : line;
      pane.scrollTop = pane.scrollHeight;
    });

    window.tesamark.onMenuCommand((cmd) => {
      handleCommand(cmd);
    });
  });

  // Toolbar & buttons
  $("tbPickFile").addEventListener("click", () => handleCommand("pick-file"));
  $("pickFileBtn").addEventListener("click", () => handleCommand("pick-file"));
  $("tbPickFolder").addEventListener("click", () => handleCommand("pick-folder"));
  $("pickFolderBtn").addEventListener("click", () => handleCommand("pick-folder"));
  $("tbConvert").addEventListener("click", () => handleCommand("convert"));
  $("convertBtn").addEventListener("click", () => handleCommand("convert"));
  $("revealOutputBtn").addEventListener("click", () => handleCommand("reveal-output"));
  $("tbSettings").addEventListener("click", () => openSettingsSheet());

  $("pickOutputBtn").addEventListener("click", async () => {
    const p = await window.tesamark.pickFolder();
    if (p) {
      $("outputPath").value = p;
      await persistSettings();
    }
  });

  $("toggleKeyBtn").addEventListener("click", () => {
    const inp = $("apiKeyInput");
    const isHidden = inp.type === "password";
    inp.type = isHidden ? "text" : "password";
    $("toggleKeyBtn").textContent = isHidden ? "Hide" : "Show";
  });

  $("saveKeyBtn").addEventListener("click", async () => {
    await window.tesamark.saveApiKey($("apiKeyInput").value);
    $("statusDot").className = "status-dot ok";
    $("statusText").textContent = "API key saved securely.";
  });

  // Engine mode selection
  document.querySelectorAll(".nav-item[data-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.mode = btn.dataset.mode;
      applyStateToUI();
      await persistSettings();
    });
  });

  // Custom model dropdown
  $("modelDropdownBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $("modelMenu").classList.toggle("open");
    $("modelDropdownBtn").setAttribute("aria-expanded", String(open));
    $("moreMenu").classList.remove("open");
  });
  document.querySelectorAll("#modelMenu .menu-item").forEach((item) => {
    item.addEventListener("click", async () => {
      state.model = item.dataset.model;
      closeMenus();
      applyStateToUI();
      await persistSettings();
    });
  });

  // Custom More menu
  $("tbMore").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $("moreMenu").classList.toggle("open");
    $("tbMore").setAttribute("aria-expanded", String(open));
    $("modelMenu").classList.remove("open");
  });
  document.querySelectorAll("#moreMenu .menu-item").forEach((item) => {
    item.addEventListener("click", () => handleCommand(item.dataset.cmd));
  });
  document.addEventListener("click", closeMenus);

  // Switches
  $("strictSwitch").addEventListener("click", async () => {
    state.strictVerify = !state.strictVerify;
    applyStateToUI();
    await persistSettings();
  });
  $("reportSwitch").addEventListener("click", async () => {
    state.saveReport = !state.saveReport;
    applyStateToUI();
    await persistSettings();
  });
  $("reduceTransSwitch").addEventListener("click", () => {
    state.reduceTransparency = !state.reduceTransparency;
    applyStateToUI();
  });

  // Settings Sheet
  $("exportSettingsBtn").addEventListener("click", () => handleCommand("export-settings"));
  $("importSettingsBtn").addEventListener("click", () => handleCommand("import-settings"));
  $("settingsCancelBtn").addEventListener("click", async () => {
    const init = await window.tesamark.getInit();
    state = init.settings;
    applyStateToUI();
    closeSettingsSheet();
  });
  $("settingsDoneBtn").addEventListener("click", async () => {
    await persistSettings();
    closeSettingsSheet();
  });

  // Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => {
        b.classList.remove("active");
        b.setAttribute("aria-selected", "false");
      });
      btn.classList.add("active");
      btn.setAttribute("aria-selected", "true");
      const isLog = btn.dataset.tab === "log";
      $("logPane").classList.toggle("hidden", !isLog);
      $("previewPane").classList.toggle("hidden", isLog);
    });
  });

  $("copyMdBtn").addEventListener("click", async () => {
    const text = $("previewPane").textContent || "";
    if (!text) return;
    await navigator.clipboard.writeText(text);
    $("statusText").textContent = "Markdown copied.";
  });

  // Keyboard shortcuts (Ctrl on Windows, Cmd on Mac)
  document.addEventListener("keydown", (e) => {
    const mod = shortcutKey === "Cmd" ? e.metaKey : e.ctrlKey;
    if (e.key === "Escape") {
      closeMenus();
      closeSettingsSheet();
      return;
    }
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === "o" && e.shiftKey) {
      e.preventDefault();
      handleCommand("pick-folder");
    } else if (k === "o") {
      e.preventDefault();
      handleCommand("pick-file");
    } else if (k === "enter") {
      e.preventDefault();
      handleCommand("convert");
    } else if (k === "r" && e.shiftKey) {
      e.preventDefault();
      handleCommand("reveal-output");
    } else if (k === ",") {
      e.preventDefault();
      openSettingsSheet();
    }
  });
})();
