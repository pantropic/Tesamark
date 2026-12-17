// Copyright (c) 2026 pantropic
// SPDX-License-Identifier: AGPL-3.0-only
// Commercial licensing: akkshay68@proton.me

import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("tesamark", {
  getInit: () => ipcRenderer.invoke("get-init"),
  saveSettings: (settings: unknown) => ipcRenderer.invoke("save-settings", settings),
  saveApiKey: (key: string) => ipcRenderer.invoke("save-api-key", key),
  pickFile: () => ipcRenderer.invoke("pick-file"),
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  revealOutput: (folder: string) => ipcRenderer.invoke("reveal-output", folder),
  exportSettings: (current: unknown) => ipcRenderer.invoke("export-settings", current),
  importSettings: () => ipcRenderer.invoke("import-settings"),
  runConversion: (payload: unknown) => ipcRenderer.invoke("run-conversion", payload),
  onLog: (cb: (line: string) => void) => {
    const listener = (_e: unknown, line: string) => cb(line);
    ipcRenderer.on("conversion-log", listener);
    return () => ipcRenderer.removeListener("conversion-log", listener);
  },
  onMenuCommand: (cb: (cmd: string) => void) => {
    const listener = (_e: unknown, cmd: string) => cb(cmd);
    ipcRenderer.on("menu-command", listener);
    return () => ipcRenderer.removeListener("menu-command", listener);
  },
});
