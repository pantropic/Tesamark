#!/usr/bin/env bash
set -euo pipefail

# Build VeriMark.app and VeriMark.dmg on macOS
# Requires Python 3.10+ and Xcode Command Line Tools (hdiutil)

python3 -m venv .venv_mac
source .venv_mac/bin/activate
pip install --upgrade pip
pip install docling google-genai tiktoken openpyxl python-docx pillow python-dotenv pywebview pyinstaller onnxruntime

pyinstaller --noconfirm --clean \
  --onedir --windowed \
  --name VeriMark \
  --hidden-import verimark \
  --add-data "ui:ui" \
  --collect-all webview \
  --collect-all docling \
  --collect-all docling_core \
  --collect-all docling_ibm_models \
  --collect-all docling_parse \
  --collect-all rapidocr \
  --collect-all onnxruntime \
  --collect-all tiktoken \
  --collect-all latex2mathml \
  --collect-all pylatexenc \
  --collect-all doclang \
  --hidden-import tiktoken_ext.openai_public \
  --hidden-import tiktoken_ext \
  verimark_gui.py

rm -rf dmg_staging VeriMark.dmg
mkdir -p dmg_staging
cp -R dist/VeriMark.app dmg_staging/
ln -s /Applications dmg_staging/Applications

hdiutil create -volname "VeriMark" -srcfolder dmg_staging -ov -format UDZO VeriMark.dmg
rm -rf dmg_staging

echo "Built VeriMark.dmg successfully!"
