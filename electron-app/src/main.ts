// Copyright (c) 2026 pantropic
// SPDX-License-Identifier: AGPL-3.0-only
// Commercial licensing: akkshay68@proton.me

import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, safeStorage, shell } from "electron";
import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";

const isMac = process.platform === "darwin";

const SUPPORTED_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".tiff", ".tif", ".bmp", ".gif",
  ".pdf", ".csv", ".tsv", ".txt", ".md", ".json", ".log", ".yaml", ".yml",
  ".docx", ".xlsx", ".xlsm", ".pptx", ".html", ".htm", ".asciidoc", ".adoc",
]);

interface AppSettings {
  outputMode: "origin" | "permanent";
  outputDir: string;
  mode: "dual" | "docling" | "lowram";
  model: string;
  strictVerify: boolean;
  saveReport: boolean;
  reduceTransparency: boolean;
  pythonPath: string;
}

const DEFAULT_SETTINGS: AppSettings = {
  outputMode: "origin",
  outputDir: "",
  mode: "dual",
  model: "gemini-2.5-pro",
  strictVerify: true,
  saveReport: true,
  reduceTransparency: false,
  pythonPath: "",
};

let mainWindow: BrowserWindow | null = null;

function getSettingsPath(): string {
  return path.join(app.getPath("userData"), "settings.json");
}

function getSecretsPath(): string {
  return path.join(app.getPath("userData"), "api_key.enc");
}

function resolveOutputDir(rawDir?: string): string {
  const fallback = path.join(app.getPath("downloads"), "Tesamark");
  if (!rawDir || !rawDir.trim()) return fallback;
  const parent = path.dirname(rawDir);
  if (fs.existsSync(rawDir) || fs.existsSync(parent)) {
    return rawDir;
  }
  return fallback;
}

function sanitizeSettings(raw: Partial<AppSettings>): AppSettings {
  const mode = raw.mode === "docling" || raw.mode === "lowram" ? raw.mode : "dual";
  const outputMode = raw.outputMode === "permanent" ? "permanent" : "origin";
  const pythonPath =
    typeof raw.pythonPath === "string" && raw.pythonPath.trim() && fs.existsSync(raw.pythonPath.trim())
      ? raw.pythonPath.trim()
      : "";
  return {
    outputMode,
    outputDir: resolveOutputDir(typeof raw.outputDir === "string" ? raw.outputDir : undefined),
    mode,
    model: typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : DEFAULT_SETTINGS.model,
    strictVerify: typeof raw.strictVerify === "boolean" ? raw.strictVerify : DEFAULT_SETTINGS.strictVerify,
    saveReport: typeof raw.saveReport === "boolean" ? raw.saveReport : DEFAULT_SETTINGS.saveReport,
    reduceTransparency:
      typeof raw.reduceTransparency === "boolean" ? raw.reduceTransparency : DEFAULT_SETTINGS.reduceTransparency,
    pythonPath,
  };
}

function loadSettings(): AppSettings {
  try {
    const p = getSettingsPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, "utf8")) as Partial<AppSettings>;
      return sanitizeSettings(parsed);
    }
  } catch {
    // ignore corrupt settings and fall back
  }
  return sanitizeSettings({});
}

function saveSettings(settings: Partial<AppSettings>): AppSettings {
  const clean = sanitizeSettings(settings);
  fs.mkdirSync(path.dirname(getSettingsPath()), { recursive: true });
  fs.writeFileSync(getSettingsPath(), JSON.stringify(clean, null, 2) + "\n", "utf8");
  return clean;
}

function loadApiKey(): string {
  try {
    const p = getSecretsPath();
    if (fs.existsSync(p) && safeStorage.isEncryptionAvailable()) {
      const buf = fs.readFileSync(p);
      return safeStorage.decryptString(buf);
    }
  } catch {
    // ignore
  }
  return process.env.GEMINI_API_KEY || "";
}

function saveApiKey(key: string): void {
  const p = getSecretsPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  if (!key.trim()) {
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return;
  }
  if (safeStorage.isEncryptionAvailable()) {
    const enc = safeStorage.encryptString(key.trim());
    fs.writeFileSync(p, enc);
  }
}

function findVenvPython(customPython?: string): string {
  if (customPython && fs.existsSync(customPython)) return customPython;
  if (process.env.TESAMARK_PYTHON && fs.existsSync(process.env.TESAMARK_PYTHON)) {
    return process.env.TESAMARK_PYTHON;
  }
  const relVenv = isMac ? path.join(".venv", "bin", "python") : path.join(".venv", "Scripts", "python.exe");
  const searchRoots = [
    path.resolve(__dirname, "..", ".."),
    path.dirname(process.execPath),
    path.resolve(path.dirname(process.execPath), ".."),
    path.resolve(path.dirname(process.execPath), "..", ".."),
    path.resolve(path.dirname(process.execPath), "..", "..", ".."),
    path.resolve(path.dirname(process.execPath), "..", "..", "..", ".."),
  ];
  for (const base of searchRoots) {
    const candidate = path.join(base, relVenv);
    if (fs.existsSync(candidate)) return candidate;
  }
  return isMac ? "python3" : "python";
}

function getBackendPaths(customPython?: string): { pythonExe: string; scriptPath: string; cwd: string } {
  const repoRoot = app.isPackaged
    ? path.join(process.resourcesPath, "backend")
    : path.resolve(__dirname, "..", "..");
  const scriptPath = path.join(repoRoot, "tesamark.py");
  const pythonExe = findVenvPython(customPython);
  return { pythonExe, scriptPath, cwd: repoRoot };
}

function collectInspectItems(inputPaths: string[]): Array<{
  path: string;
  name: string;
  ext: string;
  dir: string;
  size: number;
}> {
  const seen = new Set<string>();
  const out: Array<{ path: string; name: string; ext: string; dir: string; size: number }> = [];

  const pushFile = (fp: string) => {
    const resolved = path.resolve(fp);
    if (seen.has(resolved)) return;
    const ext = path.extname(resolved).toLowerCase();
    if (!SUPPORTED_EXTS.has(ext)) return;
    try {
      const st = fs.statSync(resolved);
      if (!st.isFile()) return;
      seen.add(resolved);
      out.push({
        path: resolved,
        name: path.basename(resolved),
        ext: ext.replace(".", "").toUpperCase(),
        dir: path.dirname(resolved),
        size: st.size,
      });
    } catch {
      // ignore inaccessible files
    }
  };

  const walkDir = (dirPath: string) => {
    try {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const ent of entries) {
        const full = path.join(dirPath, ent.name);
        if (ent.isDirectory()) {
          walkDir(full);
        } else if (ent.isFile()) {
          pushFile(full);
        }
      }
    } catch {
      // ignore unreadable directories
    }
  };

  for (const raw of inputPaths) {
    if (!raw) continue;
    try {
      const st = fs.statSync(raw);
      if (st.isDirectory()) walkDir(raw);
      else if (st.isFile()) pushFile(raw);
    } catch {
      // ignore missing path
    }
  }
  return out;
}

function buildMacMenu(): void {
  if (!isMac) {
    Menu.setApplicationMenu(null);
    return;
  }
  const sendCmd = (cmd: string) => {
    mainWindow?.webContents.send("menu-command", cmd);
  };
  const template: Electron.MenuItemConstructorOptions[] = [
    { role: "appMenu" },
    {
      label: "File",
      submenu: [
        { label: "Add Files…", accelerator: "CmdOrCtrl+O", click: () => sendCmd("pick-files") },
        { label: "Add Folder…", accelerator: "CmdOrCtrl+Shift+O", click: () => sendCmd("pick-folder") },
        { label: "Clear Queue", click: () => sendCmd("clear-queue") },
        { type: "separator" },
        { label: "Convert All", accelerator: "CmdOrCtrl+Enter", click: () => sendCmd("convert") },
        { label: "Show in Finder", accelerator: "CmdOrCtrl+Shift+R", click: () => sendCmd("reveal-output") },
        { type: "separator" },
        { role: "close" },
      ],
    },
    { role: "editMenu" },
    {
      label: "Settings",
      submenu: [
        { label: "General Settings…", accelerator: "CmdOrCtrl+,", click: () => sendCmd("open-settings") },
        { label: "Export Settings…", click: () => sendCmd("export-settings") },
        { label: "Import Settings…", click: () => sendCmd("import-settings") },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(): void {
  const dark = nativeTheme.shouldUseDarkColors;

  mainWindow = new BrowserWindow({
    width: 1060,
    height: 740,
    minWidth: 860,
    minHeight: 620,
    backgroundColor: dark ? "#1C1C1E" : "#FFFFFF",
    titleBarStyle: "hidden",
    ...(isMac
      ? { trafficLightPosition: { x: 16, y: 18 } }
      : {
          titleBarOverlay: {
            color: "#00000000",
            symbolColor: dark ? "#F2F2F7" : "#1C1C1E",
            height: 52,
          },
        }),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  buildMacMenu();

  nativeTheme.on("updated", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isDark = nativeTheme.shouldUseDarkColors;
    mainWindow.setBackgroundColor(isDark ? "#1C1C1E" : "#FFFFFF");
    if (!isMac) {
      mainWindow.setTitleBarOverlay({
        color: "#00000000",
        symbolColor: isDark ? "#F2F2F7" : "#1C1C1E",
        height: 52,
      });
    }
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (!isMac) app.quit();
});

// IPC Handlers
ipcMain.handle("get-init", () => {
  const settings = loadSettings();
  const apiKey = loadApiKey();
  const detectedPython = findVenvPython(settings.pythonPath);
  return {
    version: app.getVersion(),
    settings,
    hasApiKey: Boolean(apiKey),
    apiKey,
    detectedPython,
    platform: {
      isMac,
      shortcutKey: isMac ? "Cmd" : "Ctrl",
      revealLabel: isMac ? "Show in Finder" : "Show in File Explorer",
      deviceLabel: isMac ? "this Mac" : "this PC",
      keyStoreLabel: isMac ? "Keychain" : "Credential Manager",
    },
  };
});

ipcMain.handle("save-settings", (_e, next: Partial<AppSettings>) => {
  return saveSettings(next);
});

ipcMain.handle("save-api-key", (_e, key: string) => {
  saveApiKey(key);
  return { ok: true };
});

ipcMain.handle("pick-files", async () => {
  if (!mainWindow) return [];
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ["openFile", "multiSelections"],
    filters: [
      {
        name: "Documents & Images",
        extensions: [
          "png", "jpg", "jpeg", "webp", "tiff", "tif", "bmp", "gif",
          "pdf", "csv", "tsv", "txt", "md", "json", "docx", "xlsx", "xlsm", "pptx",
        ],
      },
      { name: "All Files", extensions: ["*"] },
    ],
  });
  return res.canceled ? [] : res.filePaths;
});

ipcMain.handle("pick-folder", async () => {
  if (!mainWindow) return "";
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory", "createDirectory"],
  });
  return res.canceled ? "" : res.filePaths[0] || "";
});

ipcMain.handle("pick-python", async () => {
  if (!mainWindow) return "";
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ["openFile"],
    filters: isMac
      ? [{ name: "Python Executable", extensions: ["*"] }]
      : [{ name: "Python Executable", extensions: ["exe"] }],
  });
  return res.canceled ? "" : res.filePaths[0] || "";
});

ipcMain.handle("inspect-paths", (_e, rawPaths: string[]) => {
  return collectInspectItems(Array.isArray(rawPaths) ? rawPaths : []);
});

ipcMain.handle("read-file-text", (_e, filePath: string) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return "";
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
});

ipcMain.handle("reveal-path", async (_e, targetPath: string) => {
  if (!targetPath || !targetPath.trim()) {
    const fallback = resolveOutputDir();
    fs.mkdirSync(fallback, { recursive: true });
    await shell.openPath(fallback);
    return;
  }
  const clean = targetPath.trim();
  if (fs.existsSync(clean)) {
    const st = fs.statSync(clean);
    if (st.isFile()) {
      shell.showItemInFolder(clean);
      return;
    }
    await shell.openPath(clean);
    return;
  }
  const fallback = resolveOutputDir(clean);
  fs.mkdirSync(fallback, { recursive: true });
  await shell.openPath(fallback);
});

ipcMain.handle("export-settings", async (_e, current: AppSettings) => {
  if (!mainWindow) return { ok: false };
  const res = await dialog.showSaveDialog(mainWindow, {
    title: "Export Settings",
    defaultPath: "tesamark-settings.json",
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (res.canceled || !res.filePath) return { ok: false };
  const clean = sanitizeSettings(current);
  const exportObj = {
    version: 2,
    note: "API keys are excluded for security.",
    settings: clean,
  };
  fs.writeFileSync(res.filePath, JSON.stringify(exportObj, null, 2) + "\n", "utf8");
  return { ok: true, path: res.filePath };
});

ipcMain.handle("import-settings", async () => {
  if (!mainWindow) return { ok: false };
  const res = await dialog.showOpenDialog(mainWindow, {
    title: "Import Settings",
    properties: ["openFile"],
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (res.canceled || !res.filePaths[0]) return { ok: false };
  try {
    const raw = JSON.parse(fs.readFileSync(res.filePaths[0], "utf8"));
    const incoming = (raw.settings || raw) as Partial<AppSettings>;
    const merged = saveSettings({ ...loadSettings(), ...sanitizeSettings(incoming) });
    return { ok: true, settings: merged };
  } catch {
    return { ok: false, error: "Invalid settings JSON file." };
  }
});

ipcMain.handle(
  "run-conversion",
  async (
    _e,
    payload: {
      targets: string[];
      useOriginFolder: boolean;
      outputDir: string;
      mode: "dual" | "docling" | "lowram";
      model: string;
      apiKey: string;
      strictVerify: boolean;
      saveReport: boolean;
      pythonPath?: string;
    }
  ) => {
    const settings = loadSettings();
    const { pythonExe, scriptPath, cwd } = getBackendPaths(payload.pythonPath || settings.pythonPath);
    const outDir = resolveOutputDir(payload.outputDir || settings.outputDir);
    if (!payload.useOriginFolder) {
      fs.mkdirSync(outDir, { recursive: true });
    }

    const args = [scriptPath, ...payload.targets, "--json-events"];
    if (payload.useOriginFolder) {
      args.push("--same-dir");
    } else {
      args.push("-o", outDir);
    }

    if (payload.mode === "lowram") {
      args.push("--low-ram");
    } else if (payload.mode === "docling") {
      args.push("--local-only");
    } else {
      args.push("--model", payload.model || "gemini-2.5-pro");
      if (payload.strictVerify) args.push("--strict-verify");
    }
    if (payload.saveReport) args.push("--report");

    const env = { ...process.env };
    if (payload.apiKey) env.GEMINI_API_KEY = payload.apiKey;

    return await new Promise<{
      ok: boolean;
      logs: string[];
      results: Array<Record<string, unknown>>;
      firstOutputPath: string;
      preview: string;
      code: number | null;
    }>((resolve) => {
      const logs: string[] = [];
      const results: Array<Record<string, unknown>> = [];
      let stdoutBuf = "";
      let stderrBuf = "";

      const child = spawn(pythonExe, args, { cwd, env });

      const processLine = (line: string) => {
        if (!line.trim()) return;
        if (line.startsWith("TESAMARK_EVENT:")) {
          try {
            const evt = JSON.parse(line.slice("TESAMARK_EVENT:".length));
            if (evt.type === "file_done") results.push(evt);
            mainWindow?.webContents.send("conversion-event", evt);
          } catch {
            // ignore malformed JSON event
          }
          return;
        }
        logs.push(line);
        mainWindow?.webContents.send("conversion-log", line);
      };

      const flushBuffer = (chunk: Buffer, isErr: boolean) => {
        const text = chunk.toString("utf8");
        if (isErr) {
          stderrBuf += text;
          const parts = stderrBuf.split(/\r?\n/);
          stderrBuf = parts.pop() || "";
          parts.forEach(processLine);
        } else {
          stdoutBuf += text;
          const parts = stdoutBuf.split(/\r?\n/);
          stdoutBuf = parts.pop() || "";
          parts.forEach(processLine);
        }
      };

      child.stdout.on("data", (c: Buffer) => flushBuffer(c, false));
      child.stderr.on("data", (c: Buffer) => flushBuffer(c, true));

      child.on("error", (err) => {
        const msg = `[ERROR] Failed to launch Python backend (${pythonExe}): ${err.message}`;
        logs.push(msg);
        mainWindow?.webContents.send("conversion-log", msg);
        resolve({ ok: false, logs, results, firstOutputPath: "", preview: "", code: -1 });
      });

      child.on("close", (code) => {
        if (stdoutBuf.trim()) processLine(stdoutBuf);
        if (stderrBuf.trim()) processLine(stderrBuf);

        let firstOutputPath = "";
        let preview = "";
        if (results.length > 0 && typeof results[0].output === "string") {
          firstOutputPath = results[0].output;
          try {
            if (fs.existsSync(firstOutputPath)) {
              preview = fs.readFileSync(firstOutputPath, "utf8");
            }
          } catch {
            // ignore
          }
        }
        resolve({ ok: code === 0, logs, results, firstOutputPath, preview, code });
      });
    });
  }
);
