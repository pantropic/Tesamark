#!/usr/bin/env bash
# Copyright (c) 2026 pantropic
# SPDX-License-Identifier: AGPL-3.0-only
# Commercial licensing: akkshay68@proton.me

set -euo pipefail

# Build Tesamark.dmg for macOS from source
# Prerequisites: macOS, Python 3.10–3.12, Node.js 20+, and Xcode Command Line Tools

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

echo "1/4 Setting up Python virtual environment..."
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt

echo "2/4 Installing Electron dependencies..."
cd "$ROOT_DIR/electron-app"
npm ci

echo "3/4 Running parity checks..."
npm run build
npm run test:parity

echo "4/4 Packaging macOS .dmg..."
npm run dist:mac

echo "Done! Find your installer in: $ROOT_DIR/electron-app/release/"
