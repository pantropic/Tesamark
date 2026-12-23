# Copyright (c) 2026 pantropic
# SPDX-License-Identifier: AGPL-3.0-only
# Commercial licensing: akkshay68@proton.me

import argparse
import csv
import json
import os
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import re
import tempfile
from collections import Counter
from pathlib import Path
from typing import Any

import openpyxl
import tiktoken
from dotenv import load_dotenv
from google import genai
from google.genai import types
from PIL import Image, ImageOps

# Load .env from current directory or script directory if present
load_dotenv()
load_dotenv(Path(__file__).resolve().parent / ".env")

ENCODER = tiktoken.get_encoding("cl100k_base")

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".tiff", ".tif", ".bmp", ".gif"}
PDF_EXTS = {".pdf"}
VISUAL_EXTS = IMAGE_EXTS | PDF_EXTS
CSV_EXTS = {".csv", ".tsv"}
PLAIN_TEXT_EXTS = {".txt", ".md", ".json", ".log", ".yaml", ".yml"}
DOCLING_OFFICE_EXTS = {".docx", ".xlsx", ".xlsm", ".pptx", ".html", ".htm", ".asciidoc", ".adoc"}
SUPPORTED_EXTS = VISUAL_EXTS | CSV_EXTS | PLAIN_TEXT_EXTS | DOCLING_OFFICE_EXTS

INLINE_IMAGE_MAX_BYTES = 18 * 1024 * 1024  # 18 MB safe inline threshold


def count_tokens(text: str) -> int:
    return len(ENCODER.encode(text))


def extract_numbers(text: str) -> Counter:
    """Extracts normalized numbers/amounts to verify zero data corruption."""
    raw_nums = re.findall(r"(?<![A-Za-z0-9_])-?(?:\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)%?(?![A-Za-z0-9_])", text)
    normalized = [n.replace(",", "") for n in raw_nums]
    return Counter(normalized)


def build_docling_converter():
    """Configures Docling with high-accuracy table structure recognition (lazy-imported)."""
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions, TableFormerMode
    from docling.document_converter import DocumentConverter, PdfFormatOption

    pdf_options = PdfPipelineOptions()
    pdf_options.do_ocr = True
    pdf_options.do_table_structure = True
    pdf_options.table_structure_options.mode = TableFormerMode.ACCURATE

    return DocumentConverter(
        format_options={
            InputFormat.PDF: PdfFormatOption(pipeline_options=pdf_options)
        }
    )


_LOW_RAM_OCR = None


def _get_low_ram_ocr():
    global _LOW_RAM_OCR
    if _LOW_RAM_OCR is None:
        from rapidocr import RapidOCR
        _LOW_RAM_OCR = RapidOCR()
    return _LOW_RAM_OCR


def extract_low_ram(input_path: Path) -> tuple[str, dict[str, Any]]:
    """
    Ultra-lightweight offline extraction for weak/low-RAM PCs (skips Docling/TableFormer).
    Uses RapidOCR for images/scanned PDFs, pypdfium2 for digital PDFs, and pure Python for Office/CSV.
    """
    ext = input_path.suffix.lower()
    meta: dict[str, Any] = {"engine": "low_ram_fast"}

    if ext in CSV_EXTS:
        return csv_to_markdown(input_path), meta

    if ext in PLAIN_TEXT_EXTS:
        return input_path.read_text(encoding="utf-8-sig", errors="replace"), meta

    if ext in (".xlsx", ".xlsm"):
        return xlsx_fallback_to_markdown(input_path), meta

    if ext == ".docx":
        import docx

        doc = docx.Document(str(input_path))
        parts: list[str] = []
        for p in doc.paragraphs:
            if p.text.strip():
                parts.append(p.text.strip())
        for table in doc.tables:
            rows = [[c.text.replace("\n", " ").strip() for c in row.cells] for row in table.rows]
            if rows:
                cols = max(len(r) for r in rows)
                padded = [r + [""] * (cols - len(r)) for r in rows]
                parts.append(
                    "| " + " | ".join(padded[0]) + " |\n"
                    + "| " + " | ".join(["---"] * cols) + " |\n"
                    + "\n".join("| " + " | ".join(r) + " |" for r in padded[1:])
                )
        return "\n\n".join(parts), meta

    if ext == ".pptx":
        from pptx import Presentation

        prs = Presentation(str(input_path))
        slides_md: list[str] = []
        for idx, slide in enumerate(prs.slides, 1):
            lines = [f"## Slide {idx}"]
            for shape in slide.shapes:
                if shape.has_text_frame and shape.text_frame.text.strip():
                    lines.append(shape.text_frame.text.strip())
            slides_md.append("\n\n".join(lines))
        return "\n\n".join(slides_md), meta

    if ext in IMAGE_EXTS:
        import numpy as np

        png_bytes, img_meta = preprocess_image(input_path)
        meta.update(img_meta)
        meta["png_bytes"] = png_bytes
        ocr = _get_low_ram_ocr()
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
            tmp.write(png_bytes)
            tmp_path = Path(tmp.name)
        try:
            with Image.open(tmp_path) as im:
                arr = np.array(im)
            res = ocr(arr)
            texts = list(res.txts) if getattr(res, "txts", None) else []
        finally:
            tmp_path.unlink(missing_ok=True)
        return ("\n".join(texts) if texts else "[No text detected by RapidOCR]"), meta

    if ext in PDF_EXTS:
        import numpy as np
        import pypdfium2 as pdfium

        pdf = pdfium.PdfDocument(str(input_path))
        pages_md: list[str] = []
        ocr = None
        for idx, page in enumerate(pdf, 1):
            textpage = page.get_textpage()
            text = textpage.get_text_range().strip()
            if len(text) < 25:
                if ocr is None:
                    ocr = _get_low_ram_ocr()
                bitmap = page.render(scale=150 / 72)
                pil_img = bitmap.to_pil()
                res = ocr(np.array(pil_img))
                ocr_lines = list(res.txts) if getattr(res, "txts", None) else []
                text = "\n".join(ocr_lines)
            if text:
                pages_md.append(f"## Page {idx}\n\n{text}")
        if not pages_md:
            return f"# {input_path.stem}\n\n[PDF has {len(pdf)} page(s); no extractable text detected]", meta
        return "\n\n".join(pages_md), meta

    return input_path.read_text(encoding="utf-8-sig", errors="replace"), meta


def deterministic_compact(md_text: str) -> str:
    """Removes token bloat while preserving 100% of structural meaning."""
    # Replace base64 image blobs with compact tags
    md_text = re.sub(r"!\[([^\]]*)\]\(data:image\/[^)]+\)", r"[Image: \1]", md_text)
    # Compact table padding on the same line only (preserve newlines between rows!)
    md_text = re.sub(r"\|[ \t]+", "| ", md_text)
    md_text = re.sub(r"[ \t]+\|", " |", md_text)
    md_text = re.sub(
        r"\|[ \t:-]+\|",
        lambda m: re.sub(r"-{3,}", "---", m.group(0).replace(" ", "").replace("\t", "")),
        md_text,
    )
    # Collapse excessive blank lines
    md_text = re.sub(r"\n{3,}", "\n\n", md_text)
    return md_text.strip()


def preprocess_image(image_path: Path) -> tuple[bytes, dict[str, Any]]:
    """
    Loads an image, applies EXIF orientation so rotated photos are upright,
    and returns normalized PNG bytes plus image metadata.
    """
    with Image.open(image_path) as img:
        orig_format = img.format or image_path.suffix.lstrip(".").upper()
        transposed = ImageOps.exif_transpose(img)
        if transposed.mode not in ("RGB", "RGBA"):
            transposed = transposed.convert("RGB")
        elif transposed.mode == "RGBA":
            # Flatten alpha onto white background for clean OCR & vision reading
            bg = Image.new("RGB", transposed.size, (255, 255, 255))
            bg.paste(transposed, mask=transposed.split()[3])
            transposed = bg

        width, height = transposed.size
        # Upscale small images (< 1200px on shortest side) so local OCR reads small fonts cleanly
        if min(width, height) < 1200:
            scale = 2
            transposed = transposed.resize((width * scale, height * scale), Image.Resampling.LANCZOS)
            width, height = transposed.size

        buf = tempfile.SpooledTemporaryFile(max_size=INLINE_IMAGE_MAX_BYTES)
        transposed.save(buf, format="PNG")
        buf.seek(0)
        png_bytes = buf.read()

    meta = {
        "width": width,
        "height": height,
        "original_format": orig_format,
    }
    return png_bytes, meta


def csv_to_markdown(file_path: Path) -> str:
    """Deterministically converts CSV/TSV to a clean Markdown table."""
    delimiter = "\t" if file_path.suffix.lower() == ".tsv" else ","
    with file_path.open("r", encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f, delimiter=delimiter))

    if not rows:
        return ""

    max_cols = max(len(r) for r in rows)
    padded = [r + [""] * (max_cols - len(r)) for r in rows]

    def fmt_row(r: list[str]) -> str:
        escaped = [cell.replace("|", "\\|").replace("\n", " ").strip() for cell in r]
        return "| " + " | ".join(escaped) + " |"

    header = fmt_row(padded[0])
    sep = "| " + " | ".join(["---"] * max_cols) + " |"
    body = [fmt_row(r) for r in padded[1:]]
    return "\n".join([header, sep, *body])


def _read_xlsx_sheets(file_path: Path, data_only: bool) -> list[str]:
    wb = openpyxl.load_workbook(file_path, data_only=data_only, read_only=True)
    sections: list[str] = []
    try:
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            rows = [
                ["" if cell is None else str(cell) for cell in row]
                for row in ws.iter_rows(values_only=True)
            ]
            # Strip trailing completely empty rows and skip completely empty leading rows
            while rows and all(c.strip() == "" for c in rows[-1]):
                rows.pop()
            while rows and all(c.strip() == "" for c in rows[0]):
                rows.pop(0)
            if not rows:
                continue

            max_cols = max(len(r) for r in rows)
            if max_cols == 0:
                continue
            # Trim trailing completely empty columns
            while max_cols > 1 and all((r[max_cols - 1] if max_cols - 1 < len(r) else "").strip() == "" for r in rows):
                max_cols -= 1

            padded = [(r[:max_cols] + [""] * max(0, max_cols - len(r))) for r in rows]

            def fmt_row(r: list[str]) -> str:
                escaped = [c.replace("|", "\\|").replace("\r\n", " ").replace("\n", " ").strip() for c in r]
                return "| " + " | ".join(escaped) + " |"

            header = fmt_row(padded[0])
            sep = "| " + " | ".join(["---"] * max_cols) + " |"
            body = [fmt_row(r) for r in padded[1:]]
            sections.append(f"## Sheet: {sheet_name}\n\n" + "\n".join([header, sep, *body]))
    finally:
        wb.close()
    return sections


def xlsx_fallback_to_markdown(file_path: Path) -> str:
    """Deterministic openpyxl fallback for Excel workbooks (.xlsx/.xlsm)."""
    sections = _read_xlsx_sheets(file_path, data_only=True)
    if not sections:
        # Retry with data_only=False in case formulas had no cached evaluation values
        sections = _read_xlsx_sheets(file_path, data_only=False)
    if not sections:
        return f"# {file_path.stem}\n\n[Empty workbook: no populated cells found]"
    return "\n\n".join(sections)


def extract_local_draft(
    input_path: Path,
    converter: Any,
    low_ram: bool = False,
) -> tuple[str, dict[str, Any]]:
    """
    Runs local structural/OCR extraction using Docling, Low-RAM RapidOCR, or deterministic parsers.
    Returns (raw_markdown, metadata).
    """
    if low_ram:
        return extract_low_ram(input_path)
    ext = input_path.suffix.lower()
    meta: dict[str, Any] = {"engine": "docling"}

    if ext in CSV_EXTS:
        meta["engine"] = "deterministic_csv"
        return csv_to_markdown(input_path), meta

    if ext in PLAIN_TEXT_EXTS:
        meta["engine"] = "deterministic_text"
        return input_path.read_text(encoding="utf-8-sig", errors="replace"), meta

    if ext in IMAGE_EXTS:
        png_bytes, img_meta = preprocess_image(input_path)
        meta.update(img_meta)
        meta["png_bytes"] = png_bytes
        # Run Docling on a normalized temporary PNG so EXIF rotation & WEBP/BMP work reliably
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
            tmp.write(png_bytes)
            tmp_path = Path(tmp.name)
        try:
            result = converter.convert(str(tmp_path))
            raw_md = result.document.export_to_markdown().strip()
        except Exception as e:
            meta["docling_warning"] = str(e)
            raw_md = ""
        finally:
            tmp_path.unlink(missing_ok=True)

        if not raw_md:
            # Fallback to direct RapidOCR ONNX if Docling layout/OCR returned empty
            low_ram_md, _ = extract_low_ram(input_path)
            if low_ram_md and not low_ram_md.startswith("[No text detected"):
                raw_md = low_ram_md
                meta["engine"] = "docling_with_rapidocr_fallback"
            else:
                raw_md = f"[No text detected by local OCR. Image dimensions: {img_meta['width']}x{img_meta['height']} ({img_meta['original_format']})]"
        return raw_md, meta

    if ext in (".xlsx", ".xlsm"):
        if ext == ".xlsx":
            try:
                result = converter.convert(str(input_path))
                raw_md = result.document.export_to_markdown()
                if raw_md.strip():
                    return raw_md, meta
            except Exception as e:
                meta["docling_warning"] = str(e)
        meta["engine"] = "deterministic_openpyxl"
        return xlsx_fallback_to_markdown(input_path), meta

    # PDF, DOCX, PPTX, HTML, etc. with automatic lightweight fallback if Docling fails
    try:
        result = converter.convert(str(input_path))
        raw_md = result.document.export_to_markdown()
        if raw_md.strip():
            return raw_md, meta
    except Exception as e:
        meta["docling_warning"] = str(e)

    fallback_md, fallback_meta = extract_low_ram(input_path)
    meta.update(fallback_meta)
    meta["engine"] = "docling_fallback_lowram"
    return fallback_md, meta


def strip_wrapping_fences(text: str) -> str:
    """Removes accidental outer ```markdown ... ``` wrappers if the model emits them."""
    stripped = text.strip()
    match = re.match(r"^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$", stripped, re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return stripped


def pro_verify_and_optimize(
    file_path: Path,
    draft_md: str,
    api_key: str,
    model_name: str,
    meta: dict[str, Any],
) -> str:
    """
    Uses Gemini (default 2.5 Pro) at temperature=0.0 to:
    - For Images: Perform full multimodal comprehension (scene/UI/diagram/chart + 100% verbatim OCR/table check).
    - For PDFs: Cross-check actual PDF pages against Docling's Markdown cell-by-cell.
    - For Office/CSV/Text: Optimize structure while preserving every number and entity verbatim.
    """
    client = genai.Client(api_key=api_key)
    ext = file_path.suffix.lower()

    system_instruction = (
        "You are a precision multimodal document-and-image-to-Markdown compiler for downstream AI agents. "
        "Your highest priority is 100% factual, visual, and numerical accuracy: never guess, round, extrapolate, or invent data. "
        "Your second priority is completeness combined with token efficiency: capture everything meaningful in the input "
        "using dense, clean Markdown without decorative filler, repeated headers/footers, or padded table whitespace."
    )

    uploaded_file = None
    try:
        if ext in IMAGE_EXTS:
            png_bytes: bytes | None = meta.get("png_bytes")
            if png_bytes and len(png_bytes) <= INLINE_IMAGE_MAX_BYTES:
                media_part = types.Part.from_bytes(data=png_bytes, mime_type="image/png")
            else:
                uploaded_file = client.files.upload(file=str(file_path))
                media_part = uploaded_file

            prompt = (
                "Inspect the attached image pixel-by-pixel and compare it against the local OCR draft below.\n"
                "Produce a complete, 100% accurate Markdown representation that captures EVERYTHING in the image:\n"
                "1. **Visual & Contextual Understanding:** If the image is a photo, UI screenshot, diagram, chart, scene, or mixed visual, "
                "include a concise `## Visual Overview` describing exactly what is shown (subjects, UI state, layout, highlighted items, spatial relationships, colors/badges that convey meaning). "
                "Do not invent details that are not clearly visible. (If it is purely a scanned text page/table, you may omit the overview or keep it to 1 line.)\n"
                "2. **100% Verbatim Text & Table Transcription:** Transcribe EVERY visible word, number, currency symbol, date, code, email, URL, label, badge, and footnote verbatim. "
                "Fix any OCR mistakes in the draft (e.g., `8` vs `B`, `0` vs `O`, `1` vs `l`, shifted table columns, merged cells, missing decimal points).\n"
                "3. **Charts, Graphs & Diagrams:** If there is a chart/graph, extract all titles, axis labels, units, legends, and data points into a Markdown table (mark any visually read/estimated values with `~`). "
                "If there is a flowchart, architecture diagram, or hierarchy, represent it with a `mermaid` block or structured nested list preserving every node, arrow, and label.\n"
                "4. **Output Format:** Output ONLY the final verified Markdown, with no intro/outro chatter or outer ```markdown``` fence.\n\n"
                f"LOCAL OCR DRAFT:\n{draft_md}"
            )
            contents: list[Any] = [media_part, prompt]

        elif ext in PDF_EXTS:
            uploaded_file = client.files.upload(file=str(file_path))
            prompt = (
                "Cross-examine the attached original PDF pages against the Docling draft Markdown below.\n"
                "1. Fix any misread characters, shifted table columns, merged cells, or wrong multi-column reading order.\n"
                "2. Ensure every number, currency amount, date, code, email, and proper noun matches the original PDF verbatim.\n"
                "3. If any page contains charts, diagrams, or important figures, summarize their exact labels and data in Markdown.\n"
                "4. Remove repetitive page headers, footers, watermarks, and excessive whitespace to save tokens.\n"
                "5. Output ONLY the final verified Markdown, with no explanations or outer ```markdown``` fence.\n\n"
                f"DRAFT MARKDOWN:\n{draft_md}"
            )
            contents = [uploaded_file, prompt]

        else:
            prompt = (
                "Optimize the following deterministically extracted document into clean, token-dense Markdown for an AI agent.\n"
                "1. Preserve EVERY number, formula result, entity name, date, URL, and fact verbatim.\n"
                "2. Keep or convert grids into compact Markdown tables (`| col1 | col2 |`).\n"
                "3. Strip empty rows, redundant boilerplate, and navigation noise.\n"
                "4. Output ONLY the final Markdown, with no intro, outro, or outer ```markdown``` fence.\n\n"
                f"EXTRACTED CONTENT:\n{draft_md}"
            )
            contents = [prompt]

        response = client.models.generate_content(
            model=model_name,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                temperature=0.0,
            ),
        )
        result_text = strip_wrapping_fences(response.text or "")
        if not result_text.strip():
            finish_reason = None
            if getattr(response, "candidates", None):
                finish_reason = getattr(response.candidates[0], "finish_reason", None)
            raise RuntimeError(
                f"Gemini ({model_name}) returned empty output (finish_reason={finish_reason}). "
                "Try switching model (e.g. gemini-2.5-flash) or check API quota/safety filters."
            )
        return result_text
    finally:
        if uploaded_file is not None:
            try:
                client.files.delete(name=uploaded_file.name)
            except Exception:
                pass


def repair_deterministic_numbers(
    draft_md: str,
    final_md: str,
    missing_nums: list[str],
    added_nums: list[str],
    api_key: str,
    model_name: str,
) -> str:
    """
    For non-OCR deterministic files (XLSX/CSV/DOCX), asks Gemini to fix any
    dropped or hallucinated numbers detected by the audit gate.
    """
    client = genai.Client(api_key=api_key)
    prompt = (
        "Your previous Markdown optimization had a numeric integrity mismatch against the deterministic source.\n"
        f"- Numbers missing from your output: {missing_nums[:20]}\n"
        f"- Numbers added/altered in your output: {added_nums[:20]}\n\n"
        "Fix the Markdown so EVERY number in the source appears verbatim with zero omissions, rounding, or alterations.\n"
        "Output ONLY the corrected Markdown.\n\n"
        f"SOURCE EXTRACT:\n{draft_md}\n\n"
        f"PREVIOUS OUTPUT:\n{final_md}"
    )
    response = client.models.generate_content(
        model=model_name,
        contents=[prompt],
        config=types.GenerateContentConfig(temperature=0.0),
    )
    return strip_wrapping_fences(response.text or "")


def strict_verify_visual_numbers(
    file_path: Path,
    final_md: str,
    missing_nums: list[str],
    added_nums: list[str],
    api_key: str,
    model_name: str,
    meta: dict[str, Any],
) -> str:
    """
    Optional second-pass check on visual files when final numbers differ from Docling OCR.
    Confirms against the actual image/PDF whether every number in final_md is 100% accurate.
    """
    client = genai.Client(api_key=api_key)
    ext = file_path.suffix.lower()
    uploaded_file = None
    try:
        if ext in IMAGE_EXTS and meta.get("png_bytes") and len(meta["png_bytes"]) <= INLINE_IMAGE_MAX_BYTES:
            media_part: Any = types.Part.from_bytes(data=meta["png_bytes"], mime_type="image/png")
        else:
            uploaded_file = client.files.upload(file=str(file_path))
            media_part = uploaded_file

        prompt = (
            "Perform a strict numeric and text audit of the Markdown below against the attached original visual document.\n"
            f"Local OCR differed on these tokens: removed={missing_nums[:15]}, added={added_nums[:15]}.\n"
            "Verify every single number, currency amount, date, and proper noun against the image/PDF itself.\n"
            "If everything in the Markdown matches the visual original 100%, return the Markdown unchanged. "
            "Otherwise, return the corrected Markdown. Output ONLY Markdown."
            f"\n\nMARKDOWN TO AUDIT:\n{final_md}"
        )
        response = client.models.generate_content(
            model=model_name,
            contents=[media_part, prompt],
            config=types.GenerateContentConfig(temperature=0.0),
        )
        return strip_wrapping_fences(response.text or "")
    finally:
        if uploaded_file is not None:
            try:
                client.files.delete(name=uploaded_file.name)
            except Exception:
                pass


def resolve_output_path(
    input_path: Path,
    target_root: Path,
    output_dir: Path,
    used_outputs: set[Path],
    same_dir: bool = False,
) -> Path:
    """Computes collision-free output .md path in origin folder or target output_dir."""
    if same_dir:
        candidate_dir = input_path.parent
    elif target_root.is_file():
        candidate_dir = output_dir
    else:
        rel_parent = input_path.parent.relative_to(target_root)
        candidate_dir = output_dir / rel_parent

    candidate = candidate_dir / f"{input_path.stem}.md"
    if candidate in used_outputs:
        ext_tag = input_path.suffix.lstrip(".").lower() or "file"
        candidate = candidate_dir / f"{input_path.stem}_{ext_tag}.md"
        counter = 2
        while candidate in used_outputs:
            candidate = candidate_dir / f"{input_path.stem}_{ext_tag}_{counter}.md"
            counter += 1
    used_outputs.add(candidate)
    return candidate


def process_file(
    input_path: Path,
    target_root: Path,
    output_dir: Path,
    used_outputs: set[Path],
    converter: Any,
    api_key: str,
    model_name: str,
    local_only: bool = False,
    strict_verify: bool = False,
    low_ram: bool = False,
    same_dir: bool = False,
) -> dict[str, Any]:
    raw_draft_md, meta = extract_local_draft(input_path, converter, low_ram=low_ram)
    compact_md = deterministic_compact(raw_draft_md)
    raw_tokens = count_tokens(raw_draft_md)

    is_visual = input_path.suffix.lower() in VISUAL_EXTS

    if not local_only:
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY is not set. Add it to .env, export it, or run with --local-only.")
        final_md = pro_verify_and_optimize(input_path, compact_md, api_key, model_name, meta)
    else:
        final_md = compact_md

    # Automated numeric integrity audit
    source_nums = extract_numbers(compact_md)
    final_nums = extract_numbers(final_md)
    missing_nums = list((source_nums - final_nums).elements())
    added_nums = list((final_nums - source_nums).elements())

    # Auto-repair deterministic files if LLM dropped or altered any number
    if not local_only and not is_visual and (missing_nums or added_nums):
        final_md = repair_deterministic_numbers(
            compact_md, final_md, missing_nums, added_nums, api_key, model_name
        )
        final_nums = extract_numbers(final_md)
        missing_nums = list((source_nums - final_nums).elements())
        added_nums = list((final_nums - source_nums).elements())

    # Optional strict second-pass visual audit when Gemini modified OCR numbers
    if not local_only and is_visual and strict_verify and (missing_nums or added_nums):
        final_md = strict_verify_visual_numbers(
            input_path, final_md, missing_nums, added_nums, api_key, model_name, meta
        )
        final_nums = extract_numbers(final_md)
        missing_nums = list((source_nums - final_nums).elements())
        added_nums = list((final_nums - source_nums).elements())

    if not final_md.strip():
        raise RuntimeError("Conversion produced empty Markdown output.")

    final_tokens = count_tokens(final_md)
    saved_pct = round((1 - (final_tokens / max(1, raw_tokens))) * 100, 1)

    out_file = resolve_output_path(
        input_path, target_root, output_dir, used_outputs, same_dir=same_dir
    )
    out_file.parent.mkdir(parents=True, exist_ok=True)
    with out_file.open("w", encoding="utf-8", newline="\n") as f:
        f.write(final_md)

    if not missing_nums and not added_nums:
        audit_status = "PASS"
    elif is_visual and not local_only:
        audit_status = "VISUAL_CORRECTED"
    else:
        audit_status = "CHECK_NUMBERS"

    return {
        "file": input_path.name,
        "source_path": str(input_path),
        "output": str(out_file),
        "engine": meta.get("engine", "docling"),
        "mode": "local_only" if local_only else model_name,
        "raw_tokens": raw_tokens,
        "final_tokens": final_tokens,
        "saved_pct": saved_pct,
        "audit_status": audit_status,
        "missing_numbers": missing_nums[:10],
        "added_numbers": added_nums[:10],
    }


def _emit_event(enabled: bool, payload: dict[str, Any]) -> None:
    if enabled:
        print(f"TESAMARK_EVENT:{json.dumps(payload)}", flush=True)


def _collect_targets(raw_targets: list[str]) -> list[tuple[Path, Path]]:
    seen: set[Path] = set()
    items: list[tuple[Path, Path]] = []
    for raw in raw_targets:
        t = Path(raw)
        if not t.exists():
            raise FileNotFoundError(f"Target not found: {t}")
        if t.is_file():
            resolved = t.resolve()
            if resolved not in seen:
                seen.add(resolved)
                items.append((t, t))
        else:
            for p in sorted(t.rglob("*")):
                if p.is_file() and p.suffix.lower() in SUPPORTED_EXTS:
                    resolved = p.resolve()
                    if resolved not in seen:
                        seen.add(resolved)
                        items.append((p, t))
    return items


def main() -> None:
    parser = argparse.ArgumentParser(
        description="High-accuracy AI file & image-to-Markdown converter with multimodal cross-checking and number auditing."
    )
    parser.add_argument("targets", nargs="+", help="One or more file or directory paths")
    parser.add_argument("-o", "--out", default="./verified_md", help="Output folder")
    parser.add_argument("--same-dir", action="store_true", help="Save each .md next to its source file in the origin folder")
    parser.add_argument("--local-only", action="store_true", help="Run local Docling/deterministic parsers without Gemini API")
    parser.add_argument("--low-ram", action="store_true", help="Lightweight offline mode for weak/low-RAM PCs (skips Docling/TableFormer)")
    parser.add_argument("--model", default="gemini-2.5-pro", help="Gemini model name (default: gemini-2.5-pro)")
    parser.add_argument("--strict-verify", action="store_true", help="Run a second-pass visual audit when Gemini corrects OCR numbers")
    parser.add_argument("--report", action="store_true", help="Write conversion_report.json in the output folder")
    parser.add_argument("--json-events", action="store_true", help="Print structured TESAMARK_EVENT JSON lines")
    args = parser.parse_args()

    items = _collect_targets(args.targets)
    output_dir = Path(args.out)
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()

    if not items:
        print("No supported files found in the selected targets.", flush=True)
        return

    if args.low_ram:
        print("Running in Low-RAM Offline mode (PyPDFium2 + RapidOCR)...", flush=True)
        converter = None
    else:
        print("Initializing Docling layout & table models...", flush=True)
        converter = build_docling_converter()

    used_outputs: set[Path] = set()
    reports: list[dict[str, Any]] = []
    had_error = False
    total = len(items)

    for idx, (f, root) in enumerate(items, 1):
        _emit_event(args.json_events, {
            "type": "file_start",
            "source_path": str(f),
            "file": f.name,
            "index": idx,
            "total": total,
        })
        try:
            report = process_file(
                input_path=f,
                target_root=root,
                output_dir=output_dir,
                used_outputs=used_outputs,
                converter=converter,
                api_key=api_key,
                model_name=args.model,
                local_only=args.local_only or args.low_ram,
                strict_verify=args.strict_verify,
                low_ram=args.low_ram,
                same_dir=args.same_dir,
            )
            reports.append(report)
            _emit_event(args.json_events, {"type": "file_done", **report})

            if report["audit_status"] == "PASS":
                audit_msg = "PASS"
            elif report["audit_status"] == "VISUAL_CORRECTED":
                audit_msg = f"VISUAL_CORRECTED (-{report['missing_numbers']} +{report['added_numbers']})"
            else:
                audit_msg = f"CHECK_NUMBERS (-{report['missing_numbers']} +{report['added_numbers']})"

            print(
                f"[OK] {report['file']} -> {report['output']} | "
                f"Tokens: {report['raw_tokens']} -> {report['final_tokens']} ({report['saved_pct']}% saved) | "
                f"Audit: {audit_msg}",
                flush=True,
            )
        except Exception as e:
            had_error = True
            _emit_event(args.json_events, {
                "type": "file_error",
                "source_path": str(f),
                "file": f.name,
                "error": str(e),
            })
            print(f"[ERROR] {f.name}: {e}", flush=True)

    if args.report and reports:
        report_dir = Path(reports[0]["output"]).parent if args.same_dir else output_dir
        report_dir.mkdir(parents=True, exist_ok=True)
        report_path = report_dir / "conversion_report.json"
        with report_path.open("w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(reports, indent=2))
        print(f"Saved audit report to {report_path}", flush=True)

    if had_error:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
