// Copyright (c) 2026 pantropic
// SPDX-License-Identifier: AGPL-3.0-only
// Commercial licensing: akkshay68@proton.me

import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("tesamark", {
  getInit: () => ipcRenderer.invoke("get-init"),
  saveSettings: (settings: unknown) => ipcRenderer.invoke("save-settings", settings),
  saveApiKey: (key: string) => ipcRenderer.invoke("save-api-key", key),
  pickFiles: () => ipcRenderer.invoke("pick-files"),
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  pickPython: () => ipcRenderer.invoke("pick-python"),
  inspectPaths: (paths: string[]) => ipcRenderer.invoke("inspect-paths", paths),
  readFileText: (filePath: string) => ipcRenderer.invoke("read-file-text", filePath),
  revealPath: (targetPath: string) => ipcRenderer.invoke("reveal-path", targetPath),
  exportSettings: (current: unknown) => ipcRenderer.invoke("export-settings", current),
  importSettings: () => ipcRenderer.invoke("import-settings"),
  runConversion: (payload: unknown) => ipcRenderer.invoke("run-conversion", payload),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  onLog: (cb: (line: string) => void) => {
    const listener = (_e: unknown, line: string) => cb(line);
    ipcRenderer.on("conversion-log", listener);
    return () => ipcRenderer.removeListener("conversion-log", listener);
  },
  onEvent: (cb: (evt: unknown) => void) => {
    const listener = (_e: unknown, evt: unknown) => cb(evt);
    ipcRenderer.on("conversion-event", listener);
    return () => ipcRenderer.removeListener("conversion-event", listener);
  },
  onMenuCommand: (cb: (cmd: string) => void) => {
    const listener = (_e: unknown, cmd: string) => cb(cmd);
    ipcRenderer.on("menu-command", listener);
    return () => ipcRenderer.removeListener("menu-command", listener);
  },
});
