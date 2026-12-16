import json
import os
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

import webview
from dotenv import load_dotenv, set_key

SUPPORTED_EXTS = {
    ".png", ".jpg", ".jpeg", ".webp", ".tiff", ".tif", ".bmp", ".gif",
    ".pdf", ".csv", ".tsv", ".txt", ".md", ".json", ".log", ".yaml", ".yml",
    ".docx", ".xlsx", ".pptx", ".html", ".htm", ".asciidoc", ".adoc",
}

USER_CONFIG_DIR = Path.home() / ".tesamark"
USER_ENV_PATH = USER_CONFIG_DIR / ".env"

load_dotenv(USER_ENV_PATH)
load_dotenv()


def resolve_ui_path() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS) / "ui" / "index.html"
    return Path(__file__).resolve().parent / "ui" / "index.html"


class TesamarkApi:
    def __init__(self) -> None:
        self._window: webview.Window | None = None
        self._converter: Any = None
        self._lock = threading.Lock()
        self._running = False
        self._had_error = False
        self._status = "Ready."
        self._logs: list[str] = []
        self._preview: str | None = None

    def attach_window(self, window: webview.Window) -> None:
        self._window = window

    def get_initial_state(self) -> dict[str, str]:
        return {
            "default_output": str(Path.home() / "Documents" / "Tesamark_Output"),
            "api_key": os.environ.get("GEMINI_API_KEY", ""),
        }

    def pick_file(self) -> str:
        if not self._window:
            return ""
        exts = ";".join(f"*{e}" for e in sorted(SUPPORTED_EXTS))
        res = self._window.create_file_dialog(
            webview.FileDialog.OPEN,
            allow_multiple=False,
            file_types=(f"Supported Files ({exts})", "All Files (*.*)"),
        )
        return res[0] if res else ""

    def pick_folder(self) -> str:
        if not self._window:
            return ""
        res = self._window.create_file_dialog(webview.FileDialog.FOLDER)
        return res[0] if res else ""

    def pick_output(self) -> str:
        return self.pick_folder()

    def open_output_folder(self, folder: str) -> None:
        out_dir = Path(folder.strip() or (Path.home() / "Documents" / "Tesamark_Output"))
        out_dir.mkdir(parents=True, exist_ok=True)
        if sys.platform == "win32":
            os.startfile(out_dir)  # noqa: S606
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(out_dir)])
        else:
            subprocess.Popen(["xdg-open", str(out_dir)])

    def save_api_key(self, key: str) -> str:
        clean = key.strip()
        if not clean:
            return "API key is empty."
        USER_CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        if not USER_ENV_PATH.exists():
            USER_ENV_PATH.touch()
        set_key(str(USER_ENV_PATH), "GEMINI_API_KEY", clean)
        os.environ["GEMINI_API_KEY"] = clean
        return f"Saved GEMINI_API_KEY to {USER_ENV_PATH}"

    def start_conversion(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            if self._running:
                return {"ok": False, "error": "A conversion is already running."}

            target_str = str(payload.get("target", "")).strip()
            out_str = str(payload.get("output_dir", "")).strip()
            mode = str(payload.get("mode", "dual"))
            api_key = str(payload.get("api_key", "")).strip()
            model_name = str(payload.get("model", "gemini-2.5-pro")).strip()
            strict_verify = bool(payload.get("strict_verify", True))
            save_report = bool(payload.get("save_report", True))

            if not target_str:
                return {"ok": False, "error": "Please select an input file or folder."}
            target = Path(target_str)
            if not target.exists():
                return {"ok": False, "error": f"Path not found: {target}"}

            low_ram = mode == "lowram"
            local_only = mode in ("docling", "lowram")
            if not local_only and not api_key:
                return {
                    "ok": False,
                    "error": "Enter your GEMINI_API_KEY or switch to an Offline mode.",
                }

            self._running = True
            self._had_error = False
            self._status = "Starting..."
            self._logs = []
            self._preview = None

        thread = threading.Thread(
            target=self._run_worker,
            args=(
                target,
                Path(out_str or (Path.home() / "Documents" / "Tesamark_Output")),
                api_key,
                model_name,
                local_only,
                low_ram,
                strict_verify,
                save_report,
            ),
            daemon=True,
        )
        thread.start()
        return {"ok": True}

    def poll_status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "running": self._running,
                "had_error": self._had_error,
                "status": self._status,
                "logs": list(self._logs),
                "preview": self._preview,
            }

    def _append_log(self, msg: str) -> None:
        with self._lock:
            self._logs.append(msg)

    def _set_status(self, msg: str) -> None:
        with self._lock:
            self._status = msg

    def _run_worker(
        self,
        target: Path,
        output_dir: Path,
        api_key: str,
        model_name: str,
        local_only: bool,
        low_ram: bool,
        strict_verify: bool,
        save_report: bool,
    ) -> None:
        from tesamark import build_docling_converter, process_file

        try:
            if not low_ram and self._converter is None:
                self._set_status("Loading Docling AI layout & table models...")
                self._append_log("Initializing Docling models (first run downloads models once)...")
                self._converter = build_docling_converter()
            elif low_ram:
                self._set_status("Running Low-RAM Offline engine (PyPDFium2 + RapidOCR ONNX)...")
                self._append_log("Using Low-RAM Offline mode (skips Docling/PyTorch)...")

            files = (
                [target]
                if target.is_file()
                else [
                    p
                    for p in sorted(target.rglob("*"))
                    if p.is_file() and p.suffix.lower() in SUPPORTED_EXTS
                ]
            )

            if not files:
                self._append_log(f"No supported files found in {target}")
                self._set_status("No supported files found.")
                return

            used_outputs: set[Path] = set()
            reports: list[dict[str, Any]] = []
            last_md_path: Path | None = None

            for idx, f in enumerate(files, 1):
                self._set_status(f"Converting ({idx}/{len(files)}): {f.name}")
                try:
                    report = process_file(
                        input_path=f,
                        target_root=target,
                        output_dir=output_dir,
                        used_outputs=used_outputs,
                        converter=self._converter,
                        api_key=api_key,
                        model_name=model_name,
                        local_only=local_only,
                        strict_verify=strict_verify,
                        low_ram=low_ram,
                    )
                    reports.append(report)
                    last_md_path = Path(report["output"])
                    self._append_log(
                        f"[OK] {report['file']} -> {report['output']} | "
                        f"Tokens: {report['raw_tokens']} -> {report['final_tokens']} "
                        f"({report['saved_pct']}% saved) | Audit: {report['audit_status']}"
                    )
                except Exception as exc:
                    with self._lock:
                        self._had_error = True
                    self._append_log(f"[ERROR] {f.name}: {exc}")

            if save_report and reports:
                output_dir.mkdir(parents=True, exist_ok=True)
                report_path = output_dir / "conversion_report.json"
                report_path.write_text(json.dumps(reports, indent=2), encoding="utf-8")
                self._append_log(f"Saved audit report to {report_path}")

            if last_md_path and last_md_path.exists():
                content = last_md_path.read_text(encoding="utf-8")
                with self._lock:
                    self._preview = content

            self._set_status(f"Done! Converted {len(reports)}/{len(files)} file(s).")
        except Exception as exc:
            with self._lock:
                self._had_error = True
            self._append_log(f"[FATAL] {exc}")
            self._set_status("Error during conversion.")
        finally:
            with self._lock:
                self._running = False


if __name__ == "__main__":
    api = TesamarkApi()
    ui_file = resolve_ui_path()
    window = webview.create_window(
        "Tesamark",
        url=ui_file.as_uri(),
        js_api=api,
        width=1020,
        height=760,
        min_size=(840, 640),
    )
    api.attach_window(window)
    webview.start()
