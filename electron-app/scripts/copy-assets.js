// Copyright (c) 2026 pantropic
// SPDX-License-Identifier: AGPL-3.0-only
// Commercial licensing: akkshay68@proton.me

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const outRenderer = path.join(root, "dist-electron", "renderer");

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

// 1. Renderer HTML/CSS
copyDirSync(path.join(root, "src", "renderer"), outRenderer);

// 2. Inter font + LICENSE
const interDir = path.join(root, "node_modules", "@fontsource", "inter");
const interDest = path.join(outRenderer, "assets", "fonts", "inter");
copyDirSync(path.join(interDir, "files"), path.join(interDest, "files"));
for (const f of ["400.css", "500.css", "600.css", "700.css", "LICENSE"]) {
  const p = path.join(interDir, f);
  if (fs.existsSync(p)) copyFile(p, path.join(interDest, f));
}

// 3. JetBrains Mono font + LICENSE
const jbDir = path.join(root, "node_modules", "@fontsource", "jetbrains-mono");
const jbDest = path.join(outRenderer, "assets", "fonts", "jetbrains-mono");
copyDirSync(path.join(jbDir, "files"), path.join(jbDest, "files"));
for (const f of ["400.css", "500.css", "600.css", "LICENSE"]) {
  const p = path.join(jbDir, f);
  if (fs.existsSync(p)) copyFile(p, path.join(jbDest, f));
}

// 4. Lucide icons UMD + LICENSE
const lucideDir = path.join(root, "node_modules", "lucide");
const lucideDest = path.join(outRenderer, "assets", "lucide");
copyFile(path.join(lucideDir, "dist", "umd", "lucide.min.js"), path.join(lucideDest, "lucide.min.js"));
if (fs.existsSync(path.join(lucideDir, "LICENSE"))) {
  copyFile(path.join(lucideDir, "LICENSE"), path.join(lucideDest, "LICENSE"));
}

console.log("Copied renderer, Inter, JetBrains Mono, and Lucide assets.");
