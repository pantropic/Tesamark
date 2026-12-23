// Copyright (c) 2026 pantropic
// SPDX-License-Identifier: AGPL-3.0-only
// Commercial licensing: akkshay68@proton.me

const { app, BrowserWindow, ipcMain, nativeTheme } = require("electron");
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const outDir = path.resolve(__dirname, "..", "test-screenshots");
fs.mkdirSync(outDir, { recursive: true });

app.on("window-all-closed", () => {
  // Keep runner alive across Light/Dark and 100%/200% test windows
});

app.whenReady().then(async () => {
  try {
    ipcMain.handle("get-init", () => ({
      version: "1.2.0",
      settings: {
        outputMode: "origin",
        outputDir: path.join(app.getPath("downloads"), "Tesamark"),
        mode: "dual",
        model: "gemini-2.5-pro",
        strictVerify: true,
        saveReport: true,
        reduceTransparency: false,
        pythonPath: "",
      },
      hasApiKey: false,
      apiKey: "",
      detectedPython: "Auto-detected",
      platform: {
        isMac: process.platform === "darwin",
        shortcutKey: process.platform === "darwin" ? "Cmd" : "Ctrl",
        revealLabel: process.platform === "darwin" ? "Show in Finder" : "Show in File Explorer",
        deviceLabel: process.platform === "darwin" ? "this Mac" : "this PC",
        keyStoreLabel: process.platform === "darwin" ? "Keychain" : "Credential Manager",
      },
    }));
    ipcMain.handle("save-settings", (_e, s) => s);
    const configs = [
      { theme: "light", scale: 1, name: "light-100" },
      { theme: "dark", scale: 1, name: "dark-100" },
      { theme: "light", scale: 2, name: "light-200" },
      { theme: "dark", scale: 2, name: "dark-200" },
    ];

    for (const cfg of configs) {
      nativeTheme.themeSource = cfg.theme;
      const win = new BrowserWindow({
        width: 1060,
        height: 740,
        show: false,
        webPreferences: {
          preload: path.resolve(__dirname, "..", "dist-electron", "preload.js"),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          zoomFactor: cfg.scale,
        },
      });
      await win.loadFile(path.resolve(__dirname, "..", "dist-electron", "renderer", "index.html"));
      await new Promise((r) => setTimeout(r, 350));

      const metrics = await win.webContents.executeJavaScript(`(() => {
        const h = document.querySelector('.app-header');
        const cs = getComputedStyle(h);
        const sb = document.querySelector('.sidebar');
        return {
          headerHeight: Math.round(h.getBoundingClientRect().height),
          padLeft: parseInt(cs.paddingLeft, 10),
          padRight: parseInt(cs.paddingRight, 10),
          sidebarWidth: Math.round(sb.getBoundingClientRect().width),
          overflowX: document.documentElement.scrollWidth > window.innerWidth
        };
      })()`);

      assert.strictEqual(metrics.headerHeight, 52, `${cfg.name}: headerHeight != 52`);
      assert.strictEqual(metrics.padLeft, 80, `${cfg.name}: padLeft != 80`);
      assert.strictEqual(metrics.padRight, 144, `${cfg.name}: padRight != 144`);
      assert.strictEqual(metrics.sidebarWidth, 240, `${cfg.name}: sidebarWidth != 240`);
      assert.strictEqual(metrics.overflowX, false, `${cfg.name}: horizontal overflow`);

      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(outDir, `${cfg.name}-main.png`), img.toPNG());

      await win.webContents.executeJavaScript(`document.getElementById('tbSettings').click();`);
      await new Promise((r) => setTimeout(r, 350));
      const sheetImg = await win.webContents.capturePage();
      fs.writeFileSync(path.join(outDir, `${cfg.name}-settings.png`), sheetImg.toPNG());

      win.destroy();
    }
    app.exit(0);
  } catch (err) {
    console.error(err);
    app.exit(1);
  }
});
