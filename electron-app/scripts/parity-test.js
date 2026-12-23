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

// 2. Verify multi-target batch conversion (origin --same-dir + LF-only Markdown)
const sampleWork = path.join(repoRoot, "test_out_parity_src");
fs.rmSync(sampleWork, { recursive: true, force: true });
fs.mkdirSync(sampleWork, { recursive: true });
for (const name of fs.readdirSync(path.join(repoRoot, "samples"))) {
  fs.copyFileSync(path.join(repoRoot, "samples", name), path.join(sampleWork, name));
}
const pyExe = process.platform === "darwin"
  ? path.join(repoRoot, ".venv", "bin", "python")
  : path.join(repoRoot, ".venv", "Scripts", "python.exe");

// Generate a multi-page PDF + multi-sheet Excel in the temp batch to verify PDF + Excel batching
execFileSync(
  pyExe,
  [
    "-c",
    [
      "from pathlib import Path",
      "from PIL import Image",
      "import openpyxl",
      "d = Path(r'" + sampleWork.replace(/\\/g, "\\\\") + "')",
      "im = Image.open(d / 'invoice_sample.png').convert('RGB')",
      "im.save(d / 'invoice_copy.pdf', 'PDF', save_all=True, append_images=[im])",
      "wb = openpyxl.Workbook()",
      "ws1 = wb.active; ws1.title = 'Summary'; ws1.append(['Metric', 'Value']); ws1.append(['Revenue', 95000])",
      "ws2 = wb.create_sheet('Formulas'); ws2.append(['A', 'B']); ws2.append([10, '=A2*2'])",
      "wb.save(d / 'multi_sheet.xlsx')",
    ].join("; "),
  ],
  { cwd: repoRoot, stdio: "inherit" }
);

const batchFiles = [
  path.join(sampleWork, "budget.xlsx"),
  path.join(sampleWork, "multi_sheet.xlsx"),
  path.join(sampleWork, "invoice_copy.pdf"),
  path.join(sampleWork, "invoice_sample.png"),
  path.join(sampleWork, "metrics.csv"),
];

execFileSync(
  pyExe,
  [path.join(repoRoot, "tesamark.py"), ...batchFiles, "--low-ram", "--same-dir", "--json-events"],
  { cwd: repoRoot, stdio: "inherit" }
);

const mdFiles = fs.readdirSync(sampleWork).filter((f) => f.endsWith(".md"));
assert.strictEqual(mdFiles.length, batchFiles.length, `Expected ${batchFiles.length} .md files in origin folder, got ${mdFiles.length}`);
for (const file of mdFiles) {
  const buf = fs.readFileSync(path.join(sampleWork, file), "utf8");
  assert(buf.trim().length > 0, `Empty Markdown output in ${file}`);
  assert(!buf.includes("\r\n"), `CRLF found in ${file}; expected LF only.`);
}
fs.rmSync(sampleWork, { recursive: true, force: true });
console.log("[PASS] Multi-file PDF/Excel/CSV/Image batch conversion to origin folder produces LF-only Markdown.");

// 3. Automated Electron layout + screenshot parity check (Light/Dark at 100% and 200%)
const electronBin = require("electron");
const testRunner = path.join(root, "scripts", "electron-parity-runner.js");
const res = spawnSync(electronBin, [testRunner], { cwd: root, stdio: "inherit" });
assert.strictEqual(res.status, 0, "Electron parity screenshot/layout check failed.");
console.log("[PASS] Electron parity screenshots & layout geometry checks passed.");
