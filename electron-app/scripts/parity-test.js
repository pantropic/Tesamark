// Copyright (c) 2026 pantropic
// SPDX-License-Identifier: AGPL-3.0-only
// Commercial licensing: akkshay68@proton.me

const assert = require("assert");
const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const repoRoot = path.resolve(root, "..");

// 1. Verify bundled fonts, licenses, and Lucide
const requiredAssets = [
  "dist-electron/renderer/assets/fonts/inter/LICENSE",
  "dist-electron/renderer/assets/fonts/inter/400.css",
  "dist-electron/renderer/assets/fonts/jetbrains-mono/LICENSE",
  "dist-electron/renderer/assets/fonts/jetbrains-mono/400.css",
  "dist-electron/renderer/assets/lucide/lucide.min.js",
  "dist-electron/renderer/assets/lucide/LICENSE",
];
for (const rel of requiredAssets) {
  const full = path.join(root, rel);
  assert(fs.existsSync(full), `Missing bundled asset: ${rel}`);
}
console.log("[PASS] Bundled Inter, JetBrains Mono, Lucide, and licenses verified.");

// 2. Verify sample conversion produces LF-only line endings
const sampleOut = path.join(repoRoot, "test_out_parity");
fs.rmSync(sampleOut, { recursive: true, force: true });
const pyExe = process.platform === "darwin"
  ? path.join(repoRoot, ".venv", "bin", "python")
  : path.join(repoRoot, ".venv", "Scripts", "python.exe");

execFileSync(pyExe, [path.join(repoRoot, "tesamark.py"), path.join(repoRoot, "samples"), "--low-ram", "-o", sampleOut], {
  cwd: repoRoot,
  stdio: "inherit",
});

for (const file of fs.readdirSync(sampleOut).filter((f) => f.endsWith(".md"))) {
  const buf = fs.readFileSync(path.join(sampleOut, file), "utf8");
  assert(!buf.includes("\r\n"), `CRLF found in ${file}; expected LF only.`);
}
fs.rmSync(sampleOut, { recursive: true, force: true });
console.log("[PASS] Sample conversion produces LF-only Markdown.");

// 3. Automated Electron layout + screenshot parity check (Light/Dark at 100% and 200%)
const electronBin = require("electron");
const testRunner = path.join(root, "scripts", "electron-parity-runner.js");
const res = spawnSync(electronBin, [testRunner], { cwd: root, stdio: "inherit" });
assert.strictEqual(res.status, 0, "Electron parity screenshot/layout check failed.");
console.log("[PASS] Electron parity screenshots & layout geometry checks passed.");
