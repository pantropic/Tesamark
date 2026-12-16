# Tesamark

High-precision Dual-Engine + Verification converter that turns PDFs, images (screenshots, receipts, charts, diagrams, photos), and Office/CSV documents into clean, token-dense Markdown.

## Architecture

1. **Engine A — Local Structural & OCR Parsing (`Docling` + deterministic parsers):**
   - PDFs: `TableFormerMode.ACCURATE` + RapidOCR.
   - Images (`.png`, `.jpg`, `.jpeg`, `.webp`, `.tiff`, `.bmp`, `.gif`): EXIF auto-rotation, alpha flattening, 2x Lanczos upscaling for small images, and Docling OCR/table analysis (with safe fallback for non-text photos/diagrams).
   - Spreadsheets & Text (`.csv`, `.tsv`, `.xlsx`, `.docx`, `.pptx`, `.txt`, `.md`, `.json`): Deterministic parsers + Docling structural extraction.
2. **Engine B — Multimodal Vision & Audit (`Gemini 2.5 Pro`):**
   - **Images:** Sends the preprocessed image alongside the local OCR draft to Gemini 2.5 Pro (`temperature=0.0`) for pixel-by-pixel verification, `## Visual Overview` scene/UI/layout comprehension, verbatim text/table transcription, chart data table extraction, and Mermaid diagram reconstruction.
   - **PDFs:** Uploads the PDF to Gemini 2.5 Pro, cross-checks every page against Docling's Markdown, fixes reading order and OCR typos, and automatically deletes the temporary remote upload afterward.
   - **Office/CSV:** Compacts grids and strips boilerplate while preserving every number, formula result, and entity verbatim.
3. **Automated Numeric Integrity Gate:**
   - Compares extracted numbers between the local source and final Markdown.
   - Automatically runs a targeted repair pass if a deterministic file (`.xlsx`, `.csv`, `.docx`, `.pptx`) drops or alters any figure.
   - Supports `--strict-verify` for a second-pass visual audit on images/PDFs whenever Gemini corrects local OCR numbers.

## Desktop App

- **Windows:** Run `electron-app\release\win-unpacked\Tesamark.exe` (no terminal required).
- **macOS:** Run `npm run dist:mac` inside `electron-app` on a Mac to build `Tesamark.dmg`.

## CLI Usage

1. Copy `.env.example` to `.env` and add your Gemini API key:
   ```env
   GEMINI_API_KEY=your_api_key_here
   ```
2. Run:
   ```bat
   tesamark.bat path\to\image_or_doc.png -o .\verified_md --strict-verify --report
   ```
   Or offline:
   ```bat
   tesamark.bat .\samples --local-only -o .\verified_md --report
   ```
