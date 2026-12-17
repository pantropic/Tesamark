# Tesamark

High-precision Dual-Engine & Offline document/image-to-Markdown converter with a unified **Electron + TypeScript** desktop app for Windows and macOS.

## Features

- **Dual-Engine AI:** Combines local neural layout & table recognition (`Docling` + `TableFormer`) with multimodal **Gemini** cross-verification (`temperature=0.0`) and an automated numeric integrity audit gate.
- **Offline Docling Mode:** Full local neural layout, table reconstruction, and OCR (`Docling` + `RapidOCR`) with zero cloud calls after initial model caching.
- **Low-RAM Offline Mode (`--low-ram`):** Lightweight CPU-only engine (`PyPDFium2` + `RapidOCR` ONNX + deterministic `openpyxl`/`python-docx`/`csv`) for low-RAM or GPU-less PCs.
- **Cross-Platform Desktop UI:** Identical layout, tokens, bundled `Inter` & `JetBrains Mono` fonts, `Lucide` icons, **Reduce transparency** accessibility mode, portable **Export/Import Settings…**, and consistent **LF (`\n`)** Markdown output on both Windows and macOS.

## Project Structure

```text
tesamark/
├── tesamark.py                 # Core CLI & conversion engine
├── tesamark.bat                # Windows CLI launcher
├── build_mac.sh                # macOS build-from-source script (.dmg)
├── requirements.txt            # Python backend dependencies
├── samples/                    # Sample test files (PNG, CSV, XLSX)
├── electron-app/               # Cross-platform Electron + TypeScript app
│   ├── src/main.ts             # Secure Electron main process & IPC
│   ├── src/preload.ts          # Context-isolated preload bridge
│   ├── src/renderer/           # Shared HTML/CSS/JS UI
│   └── scripts/                # Asset bundler & parity test suite
├── .github/workflows/ci.yml    # GitHub Actions CI workflow
└── LICENSE                     # AGPL-3.0-only License
```

## Setup

### 1. Python Backend (Python 3.10–3.12)
```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS:   source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Electron Desktop App
```bash
cd electron-app
npm install
npm start
```

### 3. Parity Tests & Packaging
```bash
cd electron-app
npm run test:parity   # Verify bundled assets, LF line endings, & UI layout
npm run dist:win      # Build Windows NSIS installer (release/Tesamark Setup 1.0.0.exe)
```

### 4. macOS (Build from Source)
> Prebuilt macOS `.dmg` downloads will follow soon on the [Releases](https://github.com/pantropic/tesamark/releases) page. In the meantime, you can build the Mac app directly from source:

**Prerequisites:** macOS, Python 3.10–3.12, Node.js 20+, and Xcode Command Line Tools (`xcode-select --install`).

```bash
git clone https://github.com/pantropic/tesamark.git
cd tesamark
chmod +x build_mac.sh
./build_mac.sh
```

This sets up `.venv`, installs dependencies, runs parity checks, and outputs `Tesamark-1.0.0.dmg` (or `-arm64.dmg`) inside `electron-app/release/`.

## CLI Usage

```bash
# Dual-Engine (requires GEMINI_API_KEY in environment or .env)
python tesamark.py ./samples -o ./verified_md --strict-verify --report

# Offline Docling
python tesamark.py ./samples --local-only -o ./verified_md

# Low-RAM Offline (Fast CPU)
python tesamark.py ./samples --low-ram -o ./verified_md
```

## License

Copyright (c) 2026 pantropic

Versions of Tesamark after 1.0.0 are licensed under the GNU Affero General Public License v3.0 only (AGPL-3.0-only). See [LICENSE](LICENSE). Version 1.0.0 was released under the MIT License.

**Closed-source use:** if you can't or don't want to comply with the AGPL, contact akkshay68@proton.me for a commercial license.

Files you convert with Tesamark, and the Markdown it produces, are not covered by this license.

Third-party libraries and AI models have their own licenses. See [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).
