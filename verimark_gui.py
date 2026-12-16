import os
import subprocess
import sys
import threading
from pathlib import Path
from tkinter import filedialog, messagebox

import customtkinter as ctk
from dotenv import load_dotenv, set_key

SUPPORTED_EXTS = {
    ".png", ".jpg", ".jpeg", ".webp", ".tiff", ".tif", ".bmp", ".gif",
    ".pdf", ".csv", ".tsv", ".txt", ".md", ".json", ".log", ".yaml", ".yml",
    ".docx", ".xlsx", ".pptx", ".html", ".htm", ".asciidoc", ".adoc",
}

USER_CONFIG_DIR = Path.home() / ".verimark"
USER_ENV_PATH = USER_CONFIG_DIR / ".env"

# Load API key from user config or local .env
load_dotenv(USER_ENV_PATH)
load_dotenv()


class VeriMarkApp(ctk.CTk):
    def __init__(self) -> None:
        super().__init__()

        ctk.set_appearance_mode("system")
        ctk.set_default_color_theme("blue")

        self.title("VeriMark — High-Precision AI File & Image Converter")
        self.geometry("920x720")
        self.minsize(780, 620)

        self._converter = None
        self._is_running = False
        self._last_output_file: Path | None = None

        self._build_ui()

    def _build_ui(self) -> None:
        self.grid_columnconfigure(0, weight=1)
        self.grid_rowconfigure(4, weight=1)

        # Header
        header = ctk.CTkFrame(self, fg_color="transparent")
        header.grid(row=0, column=0, padx=20, pady=(16, 8), sticky="ew")
        header.grid_columnconfigure(0, weight=1)

        ctk.CTkLabel(
            header,
            text="VeriMark",
            font=ctk.CTkFont(size=24, weight="bold"),
        ).grid(row=0, column=0, sticky="w")

        ctk.CTkLabel(
            header,
            text="Dual-Engine Docling + Gemini 2.5 Pro converter for Images, PDFs, Office Docs & CSVs",
            font=ctk.CTkFont(size=13),
            text_color=("gray40", "gray70"),
        ).grid(row=1, column=0, sticky="w")

        # File & Output selection
        io_frame = ctk.CTkFrame(self)
        io_frame.grid(row=1, column=0, padx=20, pady=8, sticky="ew")
        io_frame.grid_columnconfigure(1, weight=1)

        ctk.CTkLabel(io_frame, text="Input File / Folder:", width=130, anchor="w").grid(
            row=0, column=0, padx=(14, 8), pady=(12, 6), sticky="w"
        )
        self.input_var = ctk.StringVar()
        ctk.CTkEntry(
            io_frame,
            textvariable=self.input_var,
            placeholder_text="Select an image, PDF, Office doc, or folder...",
        ).grid(row=0, column=1, padx=4, pady=(12, 6), sticky="ew")

        btn_box = ctk.CTkFrame(io_frame, fg_color="transparent")
        btn_box.grid(row=0, column=2, padx=(4, 14), pady=(12, 6))
        ctk.CTkButton(btn_box, text="Pick File", width=90, command=self._pick_file).pack(
            side="left", padx=(0, 6)
        )
        ctk.CTkButton(btn_box, text="Pick Folder", width=95, command=self._pick_folder).pack(
            side="left"
        )

        ctk.CTkLabel(io_frame, text="Output Folder:", width=130, anchor="w").grid(
            row=1, column=0, padx=(14, 8), pady=(6, 12), sticky="w"
        )
        default_out = str(Path.home() / "Documents" / "VeriMark_Output")
        self.output_var = ctk.StringVar(value=default_out)
        ctk.CTkEntry(io_frame, textvariable=self.output_var).grid(
            row=1, column=1, padx=4, pady=(6, 12), sticky="ew"
        )

        out_btn_box = ctk.CTkFrame(io_frame, fg_color="transparent")
        out_btn_box.grid(row=1, column=2, padx=(4, 14), pady=(6, 12))
        ctk.CTkButton(out_btn_box, text="Browse", width=90, command=self._pick_output).pack(
            side="left", padx=(0, 6)
        )
        ctk.CTkButton(
            out_btn_box, text="Open Folder", width=95, command=self._open_output_folder
        ).pack(side="left")

        # Engine & API Key Settings
        cfg_frame = ctk.CTkFrame(self)
        cfg_frame.grid(row=2, column=0, padx=20, pady=8, sticky="ew")
        cfg_frame.grid_columnconfigure(1, weight=1)

        ctk.CTkLabel(cfg_frame, text="Engine Mode:", width=130, anchor="w").grid(
            row=0, column=0, padx=(14, 8), pady=(12, 6), sticky="w"
        )
        self.mode_var = ctk.StringVar(value="Dual-Engine (Docling + Gemini)")
        ctk.CTkSegmentedButton(
            cfg_frame,
            values=[
                "Dual-Engine (Docling + Gemini)",
                "Offline Local AI (Docling)",
                "Low-RAM Offline (Fast CPU)",
            ],
            variable=self.mode_var,
            command=self._on_mode_change,
        ).grid(row=0, column=1, columnspan=2, padx=(4, 14), pady=(12, 6), sticky="w")

        ctk.CTkLabel(cfg_frame, text="Gemini API Key:", width=130, anchor="w").grid(
            row=1, column=0, padx=(14, 8), pady=6, sticky="w"
        )
        self.api_key_var = ctk.StringVar(value=os.environ.get("GEMINI_API_KEY", ""))
        self.api_entry = ctk.CTkEntry(
            cfg_frame,
            textvariable=self.api_key_var,
            show="*",
            placeholder_text="Paste your GEMINI_API_KEY here (saved locally)",
        )
        self.api_entry.grid(row=1, column=1, padx=4, pady=6, sticky="ew")

        key_btns = ctk.CTkFrame(cfg_frame, fg_color="transparent")
        key_btns.grid(row=1, column=2, padx=(4, 14), pady=6)
        self._key_hidden = True
        self.toggle_key_btn = ctk.CTkButton(
            key_btns, text="Show", width=65, command=self._toggle_api_key
        )
        self.toggle_key_btn.pack(side="left", padx=(0, 6))
        ctk.CTkButton(key_btns, text="Save Key", width=85, command=self._save_api_key).pack(
            side="left"
        )

        opts_row = ctk.CTkFrame(cfg_frame, fg_color="transparent")
        opts_row.grid(row=2, column=0, columnspan=3, padx=14, pady=(6, 12), sticky="ew")

        ctk.CTkLabel(opts_row, text="Model:").pack(side="left", padx=(0, 6))
        self.model_var = ctk.StringVar(value="gemini-2.5-pro")
        ctk.CTkOptionMenu(
            opts_row,
            values=["gemini-2.5-pro", "gemini-2.5-flash", "gemini-3.8-flash"],
            variable=self.model_var,
            width=165,
        ).pack(side="left", padx=(0, 18))

        self.strict_var = ctk.BooleanVar(value=True)
        ctk.CTkCheckBox(
            opts_row, text="Strict Visual Verify", variable=self.strict_var
        ).pack(side="left", padx=(0, 18))

        self.report_var = ctk.BooleanVar(value=True)
        ctk.CTkCheckBox(
            opts_row, text="Save Audit Report (JSON)", variable=self.report_var
        ).pack(side="left")

        # Action Bar
        action_frame = ctk.CTkFrame(self, fg_color="transparent")
        action_frame.grid(row=3, column=0, padx=20, pady=8, sticky="ew")
        action_frame.grid_columnconfigure(1, weight=1)

        self.convert_btn = ctk.CTkButton(
            action_frame,
            text="Convert to Markdown",
            height=42,
            font=ctk.CTkFont(size=15, weight="bold"),
            command=self._start_conversion,
        )
        self.convert_btn.grid(row=0, column=0, padx=(0, 14), sticky="w")

        self.status_label = ctk.CTkLabel(
            action_frame, text="Ready.", anchor="w", text_color=("gray35", "gray75")
        )
        self.status_label.grid(row=0, column=1, sticky="ew")

        self.progress = ctk.CTkProgressBar(action_frame, mode="indeterminate")
        self.progress.grid(row=1, column=0, columnspan=2, pady=(8, 0), sticky="ew")
        self.progress.set(0)

        # Tabs for Log and Markdown Preview
        self.tabs = ctk.CTkTabview(self)
        self.tabs.grid(row=4, column=0, padx=20, pady=(4, 16), sticky="nsew")
        log_tab = self.tabs.add("Conversion Log")
        preview_tab = self.tabs.add("Markdown Preview")

        log_tab.grid_columnconfigure(0, weight=1)
        log_tab.grid_rowconfigure(0, weight=1)
        self.log_box = ctk.CTkTextbox(log_tab, font=ctk.CTkFont(family="Consolas", size=12))
        self.log_box.grid(row=0, column=0, sticky="nsew")

        preview_tab.grid_columnconfigure(0, weight=1)
        preview_tab.grid_rowconfigure(0, weight=1)
        self.preview_box = ctk.CTkTextbox(
            preview_tab, font=ctk.CTkFont(family="Consolas", size=12)
        )
        self.preview_box.grid(row=0, column=0, sticky="nsew")

    def _pick_file(self) -> None:
        exts = " ".join(f"*{e}" for e in sorted(SUPPORTED_EXTS))
        path = filedialog.askopenfilename(
            title="Select File to Convert",
            filetypes=[("Supported Files", exts), ("All Files", "*.*")],
        )
        if path:
            self.input_var.set(path)

    def _pick_folder(self) -> None:
        path = filedialog.askdirectory(title="Select Folder to Convert")
        if path:
            self.input_var.set(path)

    def _pick_output(self) -> None:
        path = filedialog.askdirectory(title="Select Output Folder")
        if path:
            self.output_var.set(path)

    def _open_output_folder(self) -> None:
        out_dir = Path(self.output_var.get().strip())
        out_dir.mkdir(parents=True, exist_ok=True)
        if sys.platform == "win32":
            os.startfile(out_dir)  # noqa: S606
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(out_dir)])
        else:
            subprocess.Popen(["xdg-open", str(out_dir)])

    def _toggle_api_key(self) -> None:
        self._key_hidden = not self._key_hidden
        self.api_entry.configure(show="*" if self._key_hidden else "")
        self.toggle_key_btn.configure(text="Show" if self._key_hidden else "Hide")

    def _save_api_key(self) -> None:
        key = self.api_key_var.get().strip()
        if not key:
            messagebox.showwarning("Empty Key", "Please enter a Gemini API key first.")
            return
        USER_CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        if not USER_ENV_PATH.exists():
            USER_ENV_PATH.touch()
        set_key(str(USER_ENV_PATH), "GEMINI_API_KEY", key)
        os.environ["GEMINI_API_KEY"] = key
        self._log(f"Saved GEMINI_API_KEY to {USER_ENV_PATH}")
        messagebox.showinfo("Saved", "Gemini API key saved locally.")

    def _on_mode_change(self, value: str) -> None:
        is_offline = "Offline" in value
        state = "disabled" if is_offline else "normal"
        self.api_entry.configure(state=state)

    def _log(self, msg: str) -> None:
        self.after(0, lambda: self._append_log(msg))

    def _append_log(self, msg: str) -> None:
        self.log_box.insert("end", msg + "\n")
        self.log_box.see("end")

    def _set_status(self, msg: str) -> None:
        self.after(0, lambda: self.status_label.configure(text=msg))

    def _start_conversion(self) -> None:
        if self._is_running:
            return

        target_str = self.input_var.get().strip()
        out_str = self.output_var.get().strip()
        if not target_str:
            messagebox.showwarning("Missing Input", "Please select an input file or folder.")
            return

        target = Path(target_str)
        if not target.exists():
            messagebox.showerror("Not Found", f"Input path does not exist:\n{target}")
            return

        mode = self.mode_var.get()
        low_ram = "Low-RAM" in mode
        local_only = ("Offline" in mode) or low_ram
        api_key = self.api_key_var.get().strip()
        if not local_only and not api_key:
            messagebox.showwarning(
                "API Key Required",
                "Enter your GEMINI_API_KEY or switch to an Offline mode.",
            )
            return

        self._is_running = True
        self.convert_btn.configure(state="disabled")
        self.progress.start()
        self.log_box.delete("1.0", "end")

        thread = threading.Thread(
            target=self._run_worker,
            args=(
                target,
                Path(out_str),
                api_key,
                self.model_var.get(),
                local_only,
                low_ram,
                self.strict_var.get(),
                self.report_var.get(),
            ),
            daemon=True,
        )
        thread.start()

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
        import json
        from verimark import build_docling_converter, process_file

        try:
            if not low_ram and self._converter is None:
                self._set_status("Loading Docling AI layout & table models...")
                self._log("Initializing Docling models (first run downloads models once)...")
                self._converter = build_docling_converter()
            elif low_ram:
                self._set_status("Running Low-RAM Offline engine (PyPDFium2 + RapidOCR ONNX)...")
                self._log("Using Low-RAM Offline mode (skips Docling/PyTorch)...")

            if target.is_file():
                files = [target]
            else:
                files = [
                    p
                    for p in sorted(target.rglob("*"))
                    if p.is_file() and p.suffix.lower() in SUPPORTED_EXTS
                ]

            if not files:
                self._log(f"No supported files found in {target}")
                self._set_status("No supported files found.")
                return

            used_outputs: set[Path] = set()
            reports = []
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
                    self._log(
                        f"[OK] {report['file']} -> {report['output']} | "
                        f"Tokens: {report['raw_tokens']} -> {report['final_tokens']} "
                        f"({report['saved_pct']}% saved) | Audit: {report['audit_status']}"
                    )
                except Exception as exc:
                    self._log(f"[ERROR] {f.name}: {exc}")

            if save_report and reports:
                output_dir.mkdir(parents=True, exist_ok=True)
                report_path = output_dir / "conversion_report.json"
                report_path.write_text(json.dumps(reports, indent=2), encoding="utf-8")
                self._log(f"Saved audit report to {report_path}")

            if last_md_path and last_md_path.exists():
                content = last_md_path.read_text(encoding="utf-8")
                self.after(0, lambda c=content: self._update_preview(c))

            self._set_status(f"Done! Converted {len(reports)}/{len(files)} file(s).")
        except Exception as exc:
            self._log(f"[FATAL] {exc}")
            self._set_status("Error during conversion.")
        finally:
            self.after(0, self._finish_ui)

    def _update_preview(self, content: str) -> None:
        self.preview_box.delete("1.0", "end")
        self.preview_box.insert("1.0", content)

    def _finish_ui(self) -> None:
        self._is_running = False
        self.progress.stop()
        self.progress.set(0)
        self.convert_btn.configure(state="normal")


if __name__ == "__main__":
    app = VeriMarkApp()
    app.mainloop()
