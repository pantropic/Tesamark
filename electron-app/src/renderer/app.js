// Copyright (c) 2026 pantropic
// SPDX-License-Identifier: AGPL-3.0-only
// Commercial licensing: akkshay68@proton.me

(function () {
  const $ = (id) => document.getElementById(id);

  let state = {
    outputMode: "origin",
    outputDir: "",
    mode: "dual",
    model: "gemini-2.5-pro",
    strictVerify: true,
    saveReport: true,
    reduceTransparency: false,
    pythonPath: "",
  };

  // Batch queue items: { path, name, ext, dir, size, status, statusLabel, outputPath, previewText }
  let queue = [];
  let selectedPath = "";
  let batchOverrideDir = ""; // per-batch override when user clicks Change...
  let running = false;
  let shortcutKey = "Ctrl";
  let hasApiKey = false;
  let detectedPython = "";
  let dragCounter = 0;

  function renderIcons() {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
  }

  function iconForExt(ext) {
    const e = (ext || "").toUpperCase();
    if (e === "XLSX" || e === "XLSM" || e === "CSV" || e === "TSV") return "file-spreadsheet";
    if (["PNG", "JPG", "JPEG", "WEBP", "TIFF", "TIF", "BMP", "GIF"].includes(e)) return "image";
    if (e === "PDF") return "file-text";
    return "file";
  }

  function getUseOriginFolder() {
    if (batchOverrideDir) return false;
    return state.outputMode === "origin";
  }

  function getActiveOutputDir() {
    if (batchOverrideDir) return batchOverrideDir;
    return state.outputDir || "";
  }

  function updateExportBar() {
    const useOrigin = getUseOriginFolder();
    if (useOrigin) {
      if (queue.length > 0) {
        const dirs = Array.from(new Set(queue.map((q) => q.dir)));
        $("exportDestText").textContent =
          dirs.length === 1 ? `Origin folder (${dirs[0]})` : `Origin folders (${dirs.length} folders)`;
      } else {
        $("exportDestText").textContent = "Same as origin folder (Auto)";
      }
      $("resetOutputBtn").classList.add("hidden");
    } else if (batchOverrideDir) {
      $("exportDestText").textContent = batchOverrideDir;
      $("resetOutputBtn").classList.remove("hidden");
      $("resetOutputBtn").textContent = state.outputMode === "origin" ? "Use Origin" : "Use Default";
    } else {
      $("exportDestText").textContent = `Permanent: ${state.outputDir}`;
      $("resetOutputBtn").classList.add("hidden");
    }
  }

  function updateKeyUI(keyStr) {
    hasApiKey = Boolean((keyStr || "").trim());
    $("keyStatusDot").className = hasApiKey ? "status-dot ok" : "status-dot";
    $("sidebarKeyBtnLabel").textContent = hasApiKey ? "Update Key…" : "Add Key…";
  }

  function renderQueue() {
    const hasItems = queue.length > 0;
    $("dropEmpty").classList.toggle("hidden", hasItems);
    $("queueActive").classList.toggle("hidden", !hasItems);
    $("convertBtn").disabled = running || !hasItems;
    $("tbConvert").disabled = running || !hasItems;
    $("convertBtnLabel").textContent = queue.length > 1 ? `Convert All (${queue.length})` : "Convert";
    $("queueCountLabel").textContent = `${queue.length} ${queue.length === 1 ? "file" : "files"} queued`;

    const listEl = $("queueList");
    listEl.innerHTML = "";
    for (const item of queue) {
      const row = document.createElement("div");
      row.className = `queue-item${item.path === selectedPath ? " selected" : ""}`;
      row.setAttribute("role", "listitem");

      const iconBox = document.createElement("div");
      iconBox.className = "file-icon-box";
      const ic = document.createElement("i");
      ic.setAttribute("data-lucide", iconForExt(item.ext));
      iconBox.appendChild(ic);

      const meta = document.createElement("div");
      meta.className = "file-meta";
      const nameEl = document.createElement("div");
      nameEl.className = "file-name";
      nameEl.textContent = item.name;
      const dirEl = document.createElement("div");
      dirEl.className = "file-dir";
      dirEl.textContent = item.dir;
      meta.appendChild(nameEl);
      meta.appendChild(dirEl);

      const badge = document.createElement("span");
      badge.className = `status-badge ${item.status || ""}`;
      badge.textContent = item.statusLabel || item.ext || "Queued";

      const rmBtn = document.createElement("button");
      rmBtn.className = "icon-btn";
      rmBtn.title = "Remove from queue";
      rmBtn.disabled = running;
      const xIc = document.createElement("i");
      xIc.setAttribute("data-lucide", "x");
      rmBtn.appendChild(xIc);
      rmBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (running) return;
        queue = queue.filter((q) => q.path !== item.path);
        if (selectedPath === item.path) selectedPath = "";
        renderQueue();
        updateExportBar();
      });

      row.addEventListener("click", async () => {
        selectedPath = item.path;
        renderQueue();
        if (item.outputPath) {
          const text = await window.tesamark.readFileText(item.outputPath);
          if (text) {
            $("previewPane").textContent = text;
            switchTab("preview");
          }
        }
      });

      row.appendChild(iconBox);
      row.appendChild(meta);
      row.appendChild(badge);
      row.appendChild(rmBtn);
      listEl.appendChild(row);
    }

    renderIcons();
    updateExportBar();
  }

  function applyStateToUI() {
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
    $("modelDropdownBtn").disabled = !isDual;
    $("strictSwitch").disabled = !isDual;

    // Settings sheet state
    $("optOriginBtn").classList.toggle("active", state.outputMode === "origin");
    $("optPermBtn").classList.toggle("active", state.outputMode === "permanent");
    $("permOutputInput").value = state.outputDir || "";
    $("permFolderRow").classList.toggle("hidden", state.outputMode !== "permanent");
    $("pythonPathInput").value = state.pythonPath || (detectedPython ? `Auto: ${detectedPython}` : "Auto-detected");

    updateExportBar();
  }

  function switchTab(tabName) {
    document.querySelectorAll(".tab-btn").forEach((b) => {
      const active = b.dataset.tab === tabName;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    const isPreview = tabName === "preview";
    $("previewPane").classList.toggle("hidden", !isPreview);
    $("logPane").classList.toggle("hidden", isPreview);
  }

  async function addPathsToQueue(rawPaths) {
    if (!rawPaths || rawPaths.length === 0) return;
    const inspected = await window.tesamark.inspectPaths(rawPaths);
    if (!inspected || inspected.length === 0) {
      $("statusDot").className = "status-dot err";
      $("statusText").textContent = "No supported files found in selection.";
      return;
    }
    const existing = new Set(queue.map((q) => q.path));
    let added = 0;
    for (const item of inspected) {
      if (!existing.has(item.path)) {
        existing.add(item.path);
        queue.push({
          ...item,
          status: "",
          statusLabel: item.ext,
          outputPath: "",
        });
        added++;
      }
    }
    $("statusDot").className = "status-dot";
    $("statusText").textContent =
      added > 0 ? `Added ${added} ${added === 1 ? "file" : "files"}.` : "Files already in queue.";
    renderQueue();
  }

  async function persistSettings() {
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
    if (cmd === "pick-files") {
      const paths = await window.tesamark.pickFiles();
      await addPathsToQueue(paths);
    } else if (cmd === "pick-folder") {
      const folder = await window.tesamark.pickFolder();
      if (folder) await addPathsToQueue([folder]);
    } else if (cmd === "clear-queue") {
      if (running) return;
      queue = [];
      selectedPath = "";
      renderQueue();
      $("statusDot").className = "status-dot";
      $("statusText").textContent = "Queue cleared.";
    } else if (cmd === "reveal-output") {
      const selectedItem = queue.find((q) => q.path === selectedPath && q.outputPath);
      const firstDone = queue.find((q) => q.outputPath);
      let target = "";
      if (selectedItem) {
        target = selectedItem.outputPath;
      } else if (firstDone) {
        target = firstDone.outputPath;
      } else if (getUseOriginFolder() && queue.length > 0) {
        target = queue[0].dir;
      } else {
        target = getActiveOutputDir();
      }
      await window.tesamark.revealPath(target);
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
    if (queue.length === 0) {
      $("statusDot").className = "status-dot err";
      $("statusText").textContent = "Add or drop at least one file first.";
      return;
    }

    const apiKey = $("apiKeyInput").value.trim();
    if (state.mode === "dual" && !apiKey) {
      $("statusDot").className = "status-dot err";
      $("statusText").textContent = "Add a Gemini API key in Settings or choose an Offline mode.";
      openSettingsSheet();
      return;
    }

    await persistSettings();
    running = true;
    queue = queue.map((q) => ({ ...q, status: "", statusLabel: "Pending", outputPath: "" }));
    renderQueue();
    $("statusDot").className = "status-dot running";
    $("statusText").textContent = `Converting ${queue.length} ${queue.length === 1 ? "file" : "files"}…`;
    $("logPane").textContent = "";
    $("previewPane").textContent = "Converting…";

    const res = await window.tesamark.runConversion({
      targets: queue.map((q) => q.path),
      useOriginFolder: getUseOriginFolder(),
      outputDir: getActiveOutputDir(),
      mode: state.mode,
      model: state.model,
      apiKey,
      strictVerify: state.strictVerify,
      saveReport: state.saveReport,
      pythonPath: state.pythonPath,
    });

    running = false;
    renderQueue();
    $("statusDot").className = res.ok ? "status-dot ok" : "status-dot err";
    $("statusText").textContent = res.ok
      ? `Done! Converted ${res.results.length}/${queue.length} file(s).`
      : "Finished with errors. Check Conversion Log.";

    if (res.preview) {
      $("previewPane").textContent = res.preview;
      if (res.results.length > 0 && res.results[0].source_path) {
        selectedPath = res.results[0].source_path;
        renderQueue();
      }
      switchTab("preview");
    } else if (!res.ok) {
      $("previewPane").textContent = "Conversion failed. Check the Conversion Log tab for details.";
      switchTab("log");
    }
  }

  window.addEventListener("DOMContentLoaded", async () => {
    renderIcons();

    const init = await window.tesamark.getInit();
    if (init.version) $("versionPill").textContent = init.version;
    state = init.settings;
    detectedPython = init.detectedPython || "";
    $("apiKeyInput").value = init.apiKey || "";
    updateKeyUI(init.apiKey || "");

    shortcutKey = init.platform.shortcutKey;
    $("menuRevealLabel").textContent = init.platform.revealLabel;
    $("revealBtnLabel").textContent = init.platform.revealLabel;
    $("keyCardSub").textContent = `Stored in ${init.platform.keyStoreLabel} on ${init.platform.deviceLabel}.`;
    $("exportNote").textContent =
      `Exporting settings creates a single portable file that works on both Mac and Windows. ` +
      `API keys are excluded for security and remain stored in ${init.platform.keyStoreLabel} on ${init.platform.deviceLabel}.`;

    document.querySelectorAll(".shortcut[data-sc]").forEach((el) => {
      el.textContent = `${shortcutKey}+${el.dataset.sc}`;
    });

    applyStateToUI();
    renderQueue();

    window.tesamark.onLog((line) => {
      const pane = $("logPane");
      pane.textContent = pane.textContent ? `${pane.textContent}\n${line}` : line;
      pane.scrollTop = pane.scrollHeight;
    });

    window.tesamark.onEvent((evt) => {
      if (!evt || !evt.type) return;
      const match = queue.find((q) => q.path === evt.source_path || q.name === evt.file);
      if (!match) return;
      if (evt.type === "file_start") {
        match.status = "converting";
        match.statusLabel = `Converting (${evt.index}/${evt.total})…`;
        $("statusText").textContent = `Converting (${evt.index}/${evt.total}): ${evt.file}`;
      } else if (evt.type === "file_done") {
        match.status = "ok";
        const saved = typeof evt.saved_pct === "number" ? ` · -${evt.saved_pct}%` : "";
        match.statusLabel = `${evt.audit_status || "PASS"}${saved}`;
        match.outputPath = evt.output || "";
      } else if (evt.type === "file_error") {
        match.status = "err";
        match.statusLabel = "ERROR";
      }
      renderQueue();
    });

    window.tesamark.onMenuCommand((cmd) => {
      handleCommand(cmd);
    });
  });

  // Drag & drop across entire window
  window.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragCounter++;
    $("dropOverlay").classList.add("open");
    $("queuePanel").classList.add("drag-active");
  });
  window.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  window.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragCounter = Math.max(0, dragCounter - 1);
    if (dragCounter === 0) {
      $("dropOverlay").classList.remove("open");
      $("queuePanel").classList.remove("drag-active");
    }
  });
  window.addEventListener("drop", async (e) => {
    e.preventDefault();
    dragCounter = 0;
    $("dropOverlay").classList.remove("open");
    $("queuePanel").classList.remove("drag-active");
    if (running) return;
    const files = e.dataTransfer ? Array.from(e.dataTransfer.files) : [];
    const paths = files.map((f) => window.tesamark.getPathForFile(f)).filter(Boolean);
    await addPathsToQueue(paths);
  });

  // Buttons & toolbar
  $("tbPickFiles").addEventListener("click", () => handleCommand("pick-files"));
  $("pickFilesBtn").addEventListener("click", () => handleCommand("pick-files"));
  $("addMoreFilesBtn").addEventListener("click", () => handleCommand("pick-files"));
  $("tbPickFolder").addEventListener("click", () => handleCommand("pick-folder"));
  $("pickFolderBtn").addEventListener("click", () => handleCommand("pick-folder"));
  $("addMoreFolderBtn").addEventListener("click", () => handleCommand("pick-folder"));
  $("clearQueueBtn").addEventListener("click", () => handleCommand("clear-queue"));
  $("tbConvert").addEventListener("click", () => handleCommand("convert"));
  $("convertBtn").addEventListener("click", () => handleCommand("convert"));
  $("revealOutputBtn").addEventListener("click", () => handleCommand("reveal-output"));
  $("tbSettings").addEventListener("click", () => openSettingsSheet());
  $("sidebarKeyBtn").addEventListener("click", () => openSettingsSheet());

  $("overrideOutputBtn").addEventListener("click", async () => {
    const p = await window.tesamark.pickFolder();
    if (p) {
      batchOverrideDir = p;
      updateExportBar();
    }
  });
  $("resetOutputBtn").addEventListener("click", () => {
    batchOverrideDir = "";
    updateExportBar();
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

  // Settings Sheet Controls
  $("optOriginBtn").addEventListener("click", () => {
    state.outputMode = "origin";
    applyStateToUI();
  });
  $("optPermBtn").addEventListener("click", () => {
    state.outputMode = "permanent";
    applyStateToUI();
  });
  $("pickPermOutputBtn").addEventListener("click", async () => {
    const p = await window.tesamark.pickFolder();
    if (p) {
      state.outputDir = p;
      applyStateToUI();
    }
  });
  $("toggleKeyBtn").addEventListener("click", () => {
    const inp = $("apiKeyInput");
    const isHidden = inp.type === "password";
    inp.type = isHidden ? "text" : "password";
    $("toggleKeyBtn").textContent = isHidden ? "Hide" : "Show";
  });
  $("saveKeyBtn").addEventListener("click", async () => {
    const keyVal = $("apiKeyInput").value;
    await window.tesamark.saveApiKey(keyVal);
    updateKeyUI(keyVal);
    $("statusDot").className = "status-dot ok";
    $("statusText").textContent = "API key saved securely.";
  });
  $("pickPythonBtn").addEventListener("click", async () => {
    const p = await window.tesamark.pickPython();
    if (p) {
      state.pythonPath = p;
      applyStateToUI();
    }
  });
  $("clearPythonBtn").addEventListener("click", () => {
    state.pythonPath = "";
    applyStateToUI();
  });
  $("exportSettingsBtn").addEventListener("click", () => handleCommand("export-settings"));
  $("importSettingsBtn").addEventListener("click", () => handleCommand("import-settings"));
  $("settingsCancelBtn").addEventListener("click", async () => {
    const init = await window.tesamark.getInit();
    if (init.version) $("versionPill").textContent = init.version;
    state = init.settings;
    applyStateToUI();
    closeSettingsSheet();
  });
  $("settingsDoneBtn").addEventListener("click", async () => {
    batchOverrideDir = "";
    await persistSettings();
    closeSettingsSheet();
  });

  // Tabs & Copy
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  $("copyMdBtn").addEventListener("click", async () => {
    const text = $("previewPane").textContent || "";
    if (!text) return;
    await navigator.clipboard.writeText(text);
    $("statusText").textContent = "Markdown copied.";
  });

  // Keyboard shortcuts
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
      handleCommand("pick-files");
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
