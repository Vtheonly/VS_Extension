This single copy-paste command upgrades Smart Exporter to **`1.2.3`** inside an all-or-nothing WAL-backed transaction (isolated staging → `tsc` build → full Node/UI/XSS/perf/Python verification → live post-commit verification → auto-rollback on any failure), then packages `smart-exporter-1.2.3.vsix`, verifies the VSIX archive, and installs it into **VS Code Insiders**.

### What It Upgrades
- **Redesigned VS Code–native UI (`src/webviewContent.ts`):** Adapts automatically to any dark/light VS Code theme (`--vscode-*` variables), sticky header with live selected counter, responsive 2-column Export Hub (searchable explorer tree on the left, sticky controls & KPI preview cards on the right), modern pill toggle switches that cleanly disable child options when off, filter pills (`All`, `Selected`, `Excluded`, `.ipynb`), `Select Visible`, split-limit presets (`250`/`500`/`1000` KB), animated reduction progress bar + file-type breakdown table, toast notifications, and `Esc` to clear search.
- **Fixed previously unwired dashboard tabs:**
  - **Safe Renamer:** Renders live `renamePreviewData` table (`Original → Renamed`) + working **Execute Rename** button.
  - **Quiz Validator:** Renders `quizResults` cards with pass/fail badges, `TF`/`MC`/`Match` chips, and line-numbered errors/warnings.
  - **Emoji Purger:** Renders `emojiResults` summary KPIs and per-file modified table.
  - Hardened `safeDefaultPath` escaping (`JSON.stringify` + `\u003c`) and `escHtml()` everywhere (XSS-safe).
- **Real Performance Gains:**
  - Added `src/core/concurrency.ts` (`mapWithConcurrency`).
  - `FileScanner`: switched to `readdir({ withFileTypes: true })` + bounded concurrency (eliminates per-file `stat()` syscalls, skips symlink loops, deterministic sorted output).
  - `ClassicExportPipeline`, `MergeExportPipeline`, and `previewPipelineReduction`: single-pass reads (no double-reading files in `medium` mode) with bounded concurrency (24 workers).
  - Webview JS: **O(N × depth)** tree counts & `updateFolderCheckStates()` (replacing O(N × folders) scans), event delegation on `#treeRoot`, array-buffered rendering, debounced search (120ms), and debounced `autoSaveState` (250ms, flushed immediately on export/preview/save).

---

### Single Copy-Paste Bash Command

```bash
set -euo pipefail
REPO="/home/mersel/Documents/Projects/VS_Extension"
SCRIPT="/tmp/upgrade_smart_exporter_123.py"
REPORT="/tmp/smartexport_123_report.json"

command -v python3 >/dev/null || { echo "ERROR: python3 not found"; exit 1; }
command -v node >/dev/null || { echo "ERROR: node not found"; exit 1; }
command -v vsce >/dev/null || { echo "ERROR: vsce not found"; exit 1; }
command -v code-insiders >/dev/null || { echo "ERROR: code-insiders not found"; exit 1; }

cat << 'PYEOF' > "$SCRIPT"
#!/usr/bin/env python3
"""
All-or-nothing WAL-backed transactional upgrade to Smart Exporter v1.2.3:
- Theme-aware responsive UI overhaul + wired Quiz / Renamer / Emoji panels
- Bounded-concurrency scanning & single-pass export/preview pipelines
- O(N * depth) tree rendering & selection updates + debounced search/autosave
"""

from __future__ import annotations

import atexit
import dataclasses
import hashlib
import json
import os
import platform
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import uuid
import zipfile
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

if os.name == "posix":
    import fcntl
else:
    import msvcrt

TXN_DIR_NAME = ".txn_smartexport"
WAL_FILENAME = "wal.json"
LOCK_FILENAME = "txn.lock"
BACKUP_DIR_NAME = "backup"
TEMP_PREFIX = ".smartexport_tmp_"
IGNORE_SCAN_DIRS = {".git", "node_modules", TXN_DIR_NAME}
STAGING_SKIP_SRC_DIRS = {".smartexport"}

ATOMICITY_DISCLOSURE = (
    "Standard POSIX/OS filesystems do not provide a single kernel syscall to atomically "
    "replace multiple independent files across src/, out/, and package.json simultaneously. "
    "This script uses isolated staging + verification, a checksummed WAL with SHA-256-verified "
    "pre-image backups fsync'd on the same filesystem, temp-file + chmod + fsync + os.replace + "
    "POSIX directory fsync per file, signal-deferred rollback, and crash recovery (--recover). "
    "During the brief multi-file commit window, an external reader ignoring the lock could "
    "transiently observe a mixed state until commit or crash recovery completes."
)


class TxnError(RuntimeError):
    pass


class PreconditionError(TxnError):
    pass


class PatchAnchorError(TxnError):
    pass


class DriftDetectedError(TxnError):
    pass


class VerificationError(TxnError):
    pass


class TransactionInterruptedError(TxnError):
    pass


class RecoveryError(TxnError):
    pass


# ---------------------------------------------------------------------------
# New / Upgraded Source Files
# ---------------------------------------------------------------------------

CONCURRENCY_REL = "src/core/concurrency.ts"
CONCURRENCY_TS = """export async function mapWithConcurrency<T, R>(
    items: T[],
    limit: number,
    fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
    if (items.length === 0) {
        return [];
    }
    const results = new Array<R>(items.length);
    const workers = Math.min(Math.max(1, limit), items.length);
    let nextIndex = 0;

    async function worker(): Promise<void> {
        while (nextIndex < items.length) {
            const idx = nextIndex++;
            results[idx] = await fn(items[idx], idx);
        }
    }

    await Promise.all(Array.from({ length: workers }, () => worker()));
    return results;
}
"""

FILE_SCANNER_REL = "src/services/FileScanner.ts"
FILE_SCANNER_NEW_TS = """import * as fs from 'fs';
import * as path from 'path';
import { IFileScanner } from '../core/interfaces';
import { mapWithConcurrency } from '../core/concurrency';

export class FileScanner implements IFileScanner {
    constructor(
        private readonly allowedExtensions: Set<string>,
        private readonly allowedFilenames: Set<string>,
        private readonly excludeDirs: Set<string>
    ) {}

    public async scan(paths: string[]): Promise<string[]> {
        const results: string[] = [];
        for (const p of paths) {
            try {
                await this.traverse(p, results);
            } catch {
                // Fail-safe file access bounds handling
            }
        }
        results.sort();
        return results;
    }

    public isDefaultIncluded(filePath: string, rootPath: string): boolean {
        const resolvedFile = path.resolve(filePath);
        const resolvedRoot = path.resolve(rootPath);
        const rel = path.relative(resolvedRoot, resolvedFile);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
            return false;
        }
        const parts = rel.split(path.sep);
        for (let i = 0; i < parts.length - 1; i++) {
            if (this.excludeDirs.has(parts[i])) {
                return false;
            }
        }
        return this.shouldIncludeFile(resolvedFile);
    }

    private shouldIncludeFile(filePath: string): boolean {
        const basename = path.basename(filePath);
        const ext = path.extname(filePath);
        if (this.allowedExtensions.has(ext)) { return true; }
        if (this.allowedFilenames.has(basename)) { return true; }
        if (basename.startsWith('.env')) { return true; }
        return false;
    }

    private async traverse(currentPath: string, results: string[]): Promise<void> {
        let stat: fs.Stats;
        try {
            stat = await fs.promises.stat(currentPath);
        } catch {
            return;
        }
        if (stat.isDirectory()) {
            if (this.excludeDirs.has(path.basename(currentPath))) { return; }
            await this.traverseDir(currentPath, results);
        } else if (stat.isFile() && this.shouldIncludeFile(currentPath)) {
            results.push(currentPath);
        }
    }

    private async traverseDir(dirPath: string, results: string[]): Promise<void> {
        let entries: fs.Dirent[];
        try {
            entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
        } catch {
            return;
        }
        const subdirs: string[] = [];
        for (const entry of entries) {
            const fullPath = path.join(dirPath, entry.name);
            if (entry.isDirectory()) {
                if (!this.excludeDirs.has(entry.name)) {
                    subdirs.push(fullPath);
                }
            } else if (entry.isFile()) {
                if (this.shouldIncludeFile(fullPath)) {
                    results.push(fullPath);
                }
            } else if (entry.isSymbolicLink()) {
                // Skip symlinked directories to avoid loops; safely allow symlinked files
                try {
                    const st = await fs.promises.stat(fullPath);
                    if (st.isFile() && this.shouldIncludeFile(fullPath)) {
                        results.push(fullPath);
                    }
                } catch {
                    // Ignore broken symlinks
                }
            }
        }
        if (subdirs.length > 0) {
            await mapWithConcurrency(subdirs, 16, async (sub) => {
                await this.traverseDir(sub, results);
            });
        }
    }
}
"""

WEBVIEW_REL = "src/webviewContent.ts"
WEBVIEW_NEW_TS = r"""import * as vscode from 'vscode';

export function getWebviewContent(webview: vscode.Webview, defaultWorkspacePath = ''): string {
    const cspSource = webview.cspSource;
    const safeDefaultPath = JSON.stringify(defaultWorkspacePath).replace(/</g, '\\u003c');

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} https: data:; style-src ${cspSource} 'unsafe-inline'; script-src ${cspSource} 'unsafe-inline';">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Smart Exporter &amp; Codebase Purifier</title>
    <style>
        :root {
            --bg: var(--vscode-editor-background, #1e1e1e);
            --surface: var(--vscode-sideBar-background, #252526);
            --surface-2: var(--vscode-editorWidget-background, #2b2b2e);
            --hover: var(--vscode-list-hoverBackground, #2f3136);
            --border: var(--vscode-panel-border, #3c3c42);
            --text: var(--vscode-foreground, #d4d4d4);
            --text-strong: var(--vscode-editor-foreground, #f3f3f3);
            --muted: var(--vscode-descriptionForeground, #9aa0a6);
            --accent: var(--vscode-button-background, #0078d4);
            --accent-hover: var(--vscode-button-hoverBackground, #1a88de);
            --accent-fg: var(--vscode-button-foreground, #ffffff);
            --accent-soft: rgba(0, 120, 212, 0.16);
            --input-bg: var(--vscode-input-background, #1b1b1c);
            --input-border: var(--vscode-input-border, #3e3e42);
            --success: #3fb984;
            --warning: #d7a64a;
            --danger: #f15a5a;
            --badge-bg: rgba(128, 128, 128, 0.18);
            --radius: 10px;
            --radius-sm: 6px;
        }

        * { box-sizing: border-box; margin: 0; padding: 0; }

        body {
            font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif);
            font-size: 13px;
            background: var(--bg);
            color: var(--text);
            display: flex;
            flex-direction: column;
            height: 100vh;
            overflow: hidden;
        }

        /* Header & Tabs */
        .app-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 10px 18px;
            background: var(--surface);
            border-bottom: 1px solid var(--border);
            flex-shrink: 0;
        }
        .brand {
            display: flex;
            align-items: center;
            gap: 10px;
            min-width: 0;
        }
        .brand-mark {
            width: 26px;
            height: 26px;
            border-radius: 7px;
            background: linear-gradient(135deg, var(--accent), #27b3a4);
            color: #fff;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-weight: 700;
            font-size: 12px;
            flex-shrink: 0;
        }
        .brand-title {
            font-size: 14px;
            font-weight: 600;
            color: var(--text-strong);
            white-space: nowrap;
        }
        .version-pill {
            font-size: 11px;
            font-weight: 600;
            padding: 2px 7px;
            border-radius: 999px;
            background: var(--accent-soft);
            color: var(--accent);
            border: 1px solid rgba(0, 120, 212, 0.35);
        }
        .header-stats {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-shrink: 0;
        }
        .stat-pill {
            font-size: 11px;
            font-weight: 600;
            padding: 3px 10px;
            border-radius: 999px;
            background: var(--badge-bg);
            color: var(--text-strong);
            border: 1px solid var(--border);
        }
        .stat-pill.ok { color: var(--success); border-color: rgba(63, 185, 132, 0.35); }

        .tab-bar {
            display: flex;
            gap: 2px;
            padding: 0 14px;
            background: var(--surface);
            border-bottom: 1px solid var(--border);
            overflow-x: auto;
            flex-shrink: 0;
            user-select: none;
        }
        .tab-button {
            padding: 9px 14px;
            background: transparent;
            border: none;
            border-bottom: 2px solid transparent;
            border-radius: 0;
            color: var(--muted);
            cursor: pointer;
            font-size: 12px;
            font-weight: 600;
            white-space: nowrap;
            transition: color 0.12s ease, border-color 0.12s ease;
        }
        .tab-button:hover { color: var(--text-strong); background: transparent; border-color: transparent; }
        .tab-button.active {
            color: var(--text-strong);
            border-bottom-color: var(--accent);
        }

        /* Content Shell */
        .tab-content-container {
            flex: 1;
            overflow-y: auto;
            padding: 16px 18px 24px;
        }
        .tab-panel { display: none; flex-direction: column; gap: 14px; min-height: 100%; }
        .tab-panel.active { display: flex; }

        .section-head {
            display: flex;
            flex-direction: column;
            gap: 3px;
        }
        .section-head h2 { font-size: 16px; font-weight: 600; color: var(--text-strong); }
        .section-head p { font-size: 12px; color: var(--muted); line-height: 1.45; }

        .card {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: var(--radius);
            padding: 14px;
        }
        .card-title {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            margin-bottom: 10px;
        }
        .card-title h3 {
            font-size: 12px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            color: var(--muted);
        }

        /* Export Hub Responsive Grid */
        .hub-grid {
            display: grid;
            grid-template-columns: minmax(0, 1fr) 365px;
            gap: 14px;
            align-items: start;
        }
        @media (max-width: 920px) {
            .hub-grid { grid-template-columns: minmax(0, 1fr); }
        }
        .hub-left, .hub-right {
            display: flex;
            flex-direction: column;
            gap: 14px;
            min-width: 0;
        }
        .form-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
            gap: 14px;
        }
        .form-group { display: flex; flex-direction: column; gap: 5px; }
        .form-group label { font-size: 11px; font-weight: 600; color: var(--muted); }

        input[type="text"], input[type="number"], select, textarea {
            background: var(--input-bg);
            border: 1px solid var(--input-border);
            border-radius: var(--radius-sm);
            color: var(--text-strong);
            padding: 7px 10px;
            font-size: 12px;
            outline: none;
            width: 100%;
            min-width: 0;
        }
        input:focus, select:focus, textarea:focus {
            border-color: var(--accent);
            box-shadow: 0 0 0 2px var(--accent-soft);
        }
        input:disabled, select:disabled { opacity: 0.48; cursor: not-allowed; }

        .row { display: flex; gap: 8px; align-items: center; }
        .row.wrap { flex-wrap: wrap; }
        .grow { flex: 1; min-width: 0; }

        button {
            background: var(--surface-2);
            border: 1px solid var(--border);
            color: var(--text-strong);
            padding: 6px 12px;
            cursor: pointer;
            border-radius: var(--radius-sm);
            font-size: 12px;
            font-weight: 500;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            user-select: none;
            white-space: nowrap;
            transition: background 0.12s ease, border-color 0.12s ease, opacity 0.12s ease;
        }
        button:hover:not(:disabled) { background: var(--hover); border-color: var(--muted); }
        button:disabled { opacity: 0.5; cursor: not-allowed; }
        button.primary {
            background: var(--accent);
            color: var(--accent-fg);
            border-color: transparent;
            font-weight: 600;
        }
        button.primary:hover:not(:disabled) { background: var(--accent-hover); }
        button.ghost { background: transparent; padding: 4px 8px; font-size: 11px; }
        button.chip {
            padding: 3px 9px;
            font-size: 11px;
            border-radius: 999px;
            background: var(--badge-bg);
            border-color: var(--border);
        }
        button.chip.active {
            background: var(--accent-soft);
            color: var(--accent);
            border-color: rgba(0, 120, 212, 0.45);
        }

        /* Toggle Switches */
        .switch-row {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 10px;
            cursor: pointer;
            padding: 4px 0;
        }
        .switch-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        .switch-copy strong { font-size: 12px; color: var(--text-strong); font-weight: 600; }
        .switch-copy span { font-size: 11px; color: var(--muted); line-height: 1.35; }
        .switch-input {
            position: relative;
            appearance: none;
            -webkit-appearance: none;
            width: 34px;
            height: 19px;
            border-radius: 999px;
            background: var(--badge-bg);
            border: 1px solid var(--border);
            cursor: pointer;
            flex-shrink: 0;
            margin-top: 2px;
            transition: background 0.15s ease, border-color 0.15s ease;
        }
        .switch-input::after {
            content: '';
            position: absolute;
            top: 2px;
            left: 2px;
            width: 13px;
            height: 13px;
            border-radius: 50%;
            background: var(--text-strong);
            transition: transform 0.15s ease;
        }
        .switch-input:checked {
            background: var(--accent);
            border-color: var(--accent);
        }
        .switch-input:checked::after {
            background: #fff;
            transform: translateX(15px);
        }
        .sub-options {
            margin-left: 12px;
            padding-left: 12px;
            border-left: 2px solid var(--border);
            display: flex;
            flex-direction: column;
            gap: 6px;
            transition: opacity 0.15s ease;
        }
        .sub-options.disabled { opacity: 0.45; }
        .check-line {
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 12px;
            color: var(--text);
            cursor: pointer;
        }
        .divider { border: none; border-top: 1px solid var(--border); margin: 8px 0; }

        /* Segmented Export Mode */
        .segmented {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 4px;
            padding: 3px;
            background: var(--input-bg);
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
        }
        .mode-card {
            border: none;
            background: transparent;
            color: var(--muted);
            padding: 6px 4px;
            border-radius: 4px;
            font-size: 11px;
            font-weight: 600;
            text-align: center;
            cursor: pointer;
        }
        .mode-card.selected {
            background: var(--accent-soft);
            color: var(--text-strong);
            box-shadow: inset 0 0 0 1px rgba(0, 120, 212, 0.45);
        }

        /* File Tree Explorer */
        .tree-card {
            display: flex;
            flex-direction: column;
            gap: 10px;
            min-height: 360px;
        }
        .search-wrap { position: relative; flex: 1; min-width: 160px; }
        .search-wrap input { padding-right: 28px; }
        .search-clear {
            position: absolute;
            right: 4px;
            top: 50%;
            transform: translateY(-50%);
            background: transparent;
            border: none;
            padding: 2px 6px;
            color: var(--muted);
            font-size: 13px;
        }
        .tree-scroll {
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
            background: var(--input-bg);
            padding: 8px;
            overflow-y: auto;
            max-height: 56vh;
            min-height: 220px;
        }
        .tree-node { list-style: none; margin: 0; padding: 0; }
        .tree-node ul {
            list-style: none;
            padding-left: 16px;
            margin-left: 7px;
            border-left: 1px dashed var(--border);
        }
        .folder-group.collapsed { display: none; }
        .tree-row {
            display: flex;
            align-items: center;
            gap: 6px;
            padding: 3px 6px;
            border-radius: 4px;
            cursor: pointer;
            user-select: none;
        }
        .tree-row:hover { background: var(--hover); }
        .chevron {
            width: 14px;
            height: 14px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 9px;
            color: var(--muted);
            transition: transform 0.12s ease;
            flex-shrink: 0;
        }
        .chevron.collapsed { transform: rotate(-90deg); }
        .node-name {
            font-family: var(--vscode-editor-font-family, ui-monospace, SFMono-Regular, Menlo, monospace);
            font-size: 12px;
            flex: 1;
            min-width: 0;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            color: var(--text-strong);
        }
        .ext-tag {
            font-size: 10px;
            font-weight: 600;
            padding: 1px 5px;
            border-radius: 4px;
            background: var(--badge-bg);
            color: var(--muted);
            flex-shrink: 0;
        }
        .ext-tag.ipynb { color: #e5993e; background: rgba(229, 153, 62, 0.15); }
        .ext-tag.ts, .ext-tag.tsx { color: #4da3ff; background: rgba(77, 163, 255, 0.14); }
        .ext-tag.py { color: #56c271; background: rgba(86, 194, 113, 0.14); }
        .ext-tag.md { color: #b48ead; background: rgba(180, 142, 173, 0.15); }
        .folder-badge {
            font-size: 10px;
            padding: 1px 6px;
            border-radius: 999px;
            background: var(--badge-bg);
            color: var(--muted);
            flex-shrink: 0;
        }
        .empty-state {
            padding: 36px 16px;
            text-align: center;
            color: var(--muted);
            font-size: 12px;
            line-height: 1.5;
        }

        /* KPI Report & Tables */
        .kpi-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
            gap: 8px;
            margin-bottom: 10px;
        }
        .kpi-box {
            background: var(--input-bg);
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
            padding: 9px 10px;
        }
        .kpi-label { font-size: 10px; text-transform: uppercase; color: var(--muted); letter-spacing: 0.04em; }
        .kpi-value { font-size: 16px; font-weight: 700; color: var(--text-strong); margin-top: 2px; }
        .kpi-value.ok { color: var(--success); }
        .kpi-value.warn { color: var(--warning); }
        .kpi-value.err { color: var(--danger); }

        .progress-track {
            width: 100%;
            height: 7px;
            border-radius: 999px;
            background: var(--badge-bg);
            overflow: hidden;
            margin: 6px 0 12px;
        }
        .progress-fill {
            height: 100%;
            background: linear-gradient(90deg, var(--accent), var(--success));
            border-radius: 999px;
            transition: width 0.25s ease;
        }

        .chip-row { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
        .meta-chip {
            font-size: 11px;
            padding: 2px 8px;
            border-radius: 999px;
            background: var(--badge-bg);
            color: var(--text);
        }
        .meta-chip.ok { color: var(--success); }
        .meta-chip.err { color: var(--danger); }
        .meta-chip.warn { color: var(--warning); }

        table.data-table {
            width: 100%;
            border-collapse: collapse;
            font-size: 12px;
        }
        table.data-table th, table.data-table td {
            padding: 6px 8px;
            border-bottom: 1px solid var(--border);
            text-align: left;
            vertical-align: top;
        }
        table.data-table th {
            font-size: 11px;
            color: var(--muted);
            font-weight: 600;
            background: var(--surface-2);
        }
        table.data-table td.num, table.data-table th.num { text-align: right; font-variant-numeric: tabular-nums; }
        table.data-table td.mono { font-family: var(--vscode-editor-font-family, monospace); word-break: break-all; }

        .quiz-item {
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
            padding: 10px 12px;
            background: var(--input-bg);
            margin-bottom: 8px;
        }
        .quiz-list { margin: 6px 0 0 18px; font-size: 11px; line-height: 1.5; }
        .quiz-list.err { color: var(--danger); }
        .quiz-list.warn { color: var(--warning); }

        /* Toast */
        #toastContainer {
            position: fixed;
            right: 16px;
            bottom: 16px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            z-index: 999;
            pointer-events: none;
        }
        .toast {
            background: var(--surface-2);
            border: 1px solid var(--border);
            border-left: 3px solid var(--accent);
            color: var(--text-strong);
            padding: 9px 14px;
            border-radius: var(--radius-sm);
            font-size: 12px;
            box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
            max-width: 340px;
        }
        .toast.ok { border-left-color: var(--success); }
        .toast.warn { border-left-color: var(--warning); }
        .toast.err { border-left-color: var(--danger); }
        .hidden { display: none !important; }
    </style>
</head>
<body>
    <header class="app-header">
        <div class="brand">
            <span class="brand-mark">SE</span>
            <span class="brand-title">Smart Exporter &amp; Codebase Purifier</span>
            <span class="version-pill">v1.2.3</span>
        </div>
        <div class="header-stats">
            <span id="headerWorkspaceBadge" class="stat-pill">No folder loaded</span>
            <span id="headerSelectedBadge" class="stat-pill ok">0 / 0 selected</span>
        </div>
    </header>

    <nav class="tab-bar" role="tablist">
        <button class="tab-button active" data-tab="export-tab" type="button">Export Hub</button>
        <button class="tab-button" data-tab="vault-tab" type="button">Vault Manager</button>
        <button class="tab-button" data-tab="tools-tab" type="button">Markdown &amp; Quizzes</button>
        <button class="tab-button" data-tab="rename-tab" type="button">Safe Renamer</button>
        <button class="tab-button" data-tab="purge-tab" type="button">Emoji Purger</button>
    </nav>

    <main class="tab-content-container">
        <!-- 1. EXPORT HUB -->
        <section id="export-tab" class="tab-panel active">
            <div class="hub-grid">
                <div class="hub-left">
                    <div class="card">
                        <div class="card-title">
                            <h3>Workspace &amp; Profile</h3>
                        </div>
                        <div class="row">
                            <input class="grow" type="text" id="exportWorkspacePath" placeholder="Choose project directory...">
                            <button type="button" class="primary" id="btnBrowseScan">Browse &amp; Scan</button>
                            <button type="button" id="btnRescan" title="Rescan current folder">Rescan</button>
                        </div>
                        <div id="stateControls" class="hidden" style="margin-top:10px; padding-top:10px; border-top:1px solid var(--border);">
                            <div class="row wrap">
                                <span style="font-size:11px; font-weight:600; color:var(--muted);">Profile</span>
                                <select id="selectionProfile" style="width:150px;">
                                    <option value="default">default</option>
                                </select>
                                <input class="grow" type="text" id="newProfileName" placeholder="Save current selection as new profile...">
                                <button type="button" id="btnSaveProfile">Save Profile</button>
                            </div>
                        </div>
                    </div>

                    <div id="treeContainer" class="card tree-card">
                        <div class="card-title" style="margin-bottom:0;">
                            <h3>Project Files</h3>
                            <span id="treeStats" style="font-size:12px; font-weight:600; color:var(--success);">Selected: 0 / 0 files</span>
                        </div>
                        <div class="row wrap">
                            <div class="search-wrap">
                                <input type="text" id="treeSearch" placeholder="Filter by filename or path... (Esc clears)">
                                <button type="button" class="search-clear" id="btnClearSearch" title="Clear filter">×</button>
                            </div>
                            <span id="matchBadge" class="stat-pill">0 shown</span>
                        </div>
                        <div class="row wrap">
                            <button type="button" class="chip active" data-pill="all">All</button>
                            <button type="button" class="chip" data-pill="selected">Selected</button>
                            <button type="button" class="chip" data-pill="excluded">Excluded</button>
                            <button type="button" class="chip" data-pill="ipynb">.ipynb</button>
                            <span class="grow"></span>
                            <button type="button" class="ghost" id="btnSelectAll">All</button>
                            <button type="button" class="ghost" id="btnSelectNone">None</button>
                            <button type="button" class="ghost" id="btnSelectVisible">Select Visible</button>
                            <button type="button" class="ghost" id="btnExpandAll">Expand</button>
                            <button type="button" class="ghost" id="btnCollapseAll">Collapse</button>
                        </div>
                        <div class="tree-scroll">
                            <div id="treeRoot">
                                <div class="empty-state">Select a workspace folder and click <strong>Browse &amp; Scan</strong> to explore and filter exportable files.</div>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="hub-right">
                    <div class="card" id="exportControls">
                        <div class="card-title">
                            <h3>Pipeline Processing</h3>
                        </div>

                        <label class="switch-row">
                            <div class="switch-copy">
                                <strong>Purify Export</strong>
                                <span>Exclude build dirs, bytecode, dumps &amp; .ipynb_checkpoints</span>
                            </div>
                            <input class="switch-input" type="checkbox" id="optPurify" checked>
                        </label>
                        <div id="purifySubOptions" class="sub-options">
                            <label class="check-line">
                                <input type="checkbox" id="optRemoveMarkdown" checked>
                                <span>Exclude non-source Markdown (keeps specs)</span>
                            </label>
                            <label class="check-line">
                                <input type="checkbox" id="optRemoveLockfiles" checked>
                                <span>Exclude package lockfiles</span>
                            </label>
                        </div>

                        <hr class="divider">

                        <label class="switch-row">
                            <div class="switch-copy">
                                <strong>Clean Notebooks (.ipynb)</strong>
                                <span>Strip outputs, counts &amp; cache; export code JSON as text</span>
                            </div>
                            <input class="switch-input" type="checkbox" id="optCleanNotebooks" checked>
                        </label>

                        <hr class="divider">

                        <label class="switch-row">
                            <div class="switch-copy">
                                <strong>Skeletonize Export</strong>
                                <span>Stub long function bodies &amp; SQL procedures</span>
                            </div>
                            <input class="switch-input" type="checkbox" id="optSkeletonize">
                        </label>
                        <div id="skelSubOptions" class="sub-options disabled">
                            <div class="form-group">
                                <label for="skelMode">Skeleton Level</label>
                                <select id="skelMode" disabled>
                                    <option value="light" selected>Light (Functions &gt; 25 lines)</option>
                                    <option value="medium">Medium (Folders &gt; 200 lines)</option>
                                    <option value="full">Full (All functions &amp; methods)</option>
                                </select>
                            </div>
                        </div>

                        <button type="button" id="btnPreviewReduction" style="width:100%; margin-top:12px;">Preview Reduction Stats</button>
                    </div>

                    <div class="card">
                        <div class="card-title">
                            <h3>Packaging &amp; Export</h3>
                        </div>
                        <div class="form-group" style="margin-bottom:10px;">
                            <label>Bundle Scheme</label>
                            <div class="segmented">
                                <div class="mode-card selected" data-mode="folder" id="mode-folder">Per Folder</div>
                                <div class="mode-card" data-mode="multi" id="mode-multi">Multi-Folder</div>
                                <div class="mode-card" data-mode="nuclear" id="mode-nuclear">Nuclear</div>
                            </div>
                        </div>
                        <div class="form-group" style="margin-bottom:12px;">
                            <label for="exportLimitKB">Max Split Limit (KB)</label>
                            <div class="row">
                                <input class="grow" type="number" id="exportLimitKB" value="500" min="10">
                                <button type="button" class="chip" data-limit="250">250</button>
                                <button type="button" class="chip" data-limit="500">500</button>
                                <button type="button" class="chip" data-limit="1000">1000</button>
                            </div>
                        </div>
                        <div class="row">
                            <button type="button" class="primary grow" id="btnClassicExport">Classic (.txt)</button>
                            <button type="button" class="primary grow" id="btnMergeExport">Merge Bundle</button>
                        </div>
                        <p style="font-size:11px; color:var(--muted); margin-top:8px;">Exports run on a copy in Downloads. Your workspace files are never modified.</p>
                    </div>
                </div>
            </div>

            <div class="card hidden" id="purifyReportCard">
                <div class="card-title">
                    <h3>Export Reduction Preview</h3>
                    <button type="button" class="ghost" id="btnDismissReport">Dismiss</button>
                </div>
                <div id="purifyReportContent"></div>
            </div>
        </section>

        <!-- 2. VAULT MANAGER -->
        <section id="vault-tab" class="tab-panel">
            <div class="section-head">
                <h2>Vault Splitter &amp; Merger</h2>
                <p>Split structured Markdown documents by chapter/section headers or merge into an existing vault folder.</p>
            </div>
            <div class="form-grid">
                <div class="card" style="display:flex; flex-direction:column; gap:10px;">
                    <div class="card-title" style="margin-bottom:0;"><h3>Vault Splitter</h3></div>
                    <div class="form-group">
                        <label for="splitSourceFile">Source Markdown File</label>
                        <div class="row">
                            <input class="grow" type="text" id="splitSourceFile" placeholder="Select .md file...">
                            <button type="button" id="btnPickSplitSrc">Browse</button>
                        </div>
                    </div>
                    <div class="form-group">
                        <label for="splitTargetFolder">Destination Folder</label>
                        <div class="row">
                            <input class="grow" type="text" id="splitTargetFolder" placeholder="Select output directory...">
                            <button type="button" id="btnPickSplitDest">Browse</button>
                        </div>
                    </div>
                    <button type="button" class="primary" id="btnSplitVault">Execute Vault Split</button>
                </div>

                <div class="card" style="display:flex; flex-direction:column; gap:10px;">
                    <div class="card-title" style="margin-bottom:0;"><h3>Vault Merger</h3></div>
                    <div class="form-group">
                        <label for="mergeSourceFile">Source Markdown File</label>
                        <div class="row">
                            <input class="grow" type="text" id="mergeSourceFile" placeholder="Select .md file...">
                            <button type="button" id="btnPickMergeSrc">Browse</button>
                        </div>
                    </div>
                    <div class="form-group">
                        <label for="mergeTargetFolder">Target Vault Directory</label>
                        <div class="row">
                            <input class="grow" type="text" id="mergeTargetFolder" placeholder="Select target workspace...">
                            <button type="button" id="btnPickMergeDest">Browse</button>
                        </div>
                    </div>
                    <div class="form-group">
                        <label for="mergeStrategy">Conflict Strategy</label>
                        <select id="mergeStrategy">
                            <option value="side_by_side">Side-by-Side (Append 'Vault 1')</option>
                            <option value="overwrite">Overwrite Target</option>
                            <option value="skip">Skip Conflicting</option>
                        </select>
                    </div>
                    <button type="button" class="primary" id="btnMergeVault">Execute Split &amp; Merge</button>
                </div>
            </div>
        </section>

        <!-- 3. MARKDOWN & QUIZZES -->
        <section id="tools-tab" class="tab-panel">
            <div class="section-head">
                <h2>Markdown Tools &amp; Quiz Validator</h2>
                <p>Reformat Mermaid diagram node labels or validate YAML frontmatter and quiz callout syntax.</p>
            </div>
            <div class="form-grid">
                <div class="card" style="display:flex; flex-direction:column; gap:10px;">
                    <div class="card-title" style="margin-bottom:0;"><h3>Mermaid Fixer</h3></div>
                    <div class="row">
                        <input class="grow" type="text" id="mermaidPath" placeholder="Select Markdown folder...">
                        <button type="button" id="btnPickMermaid">Browse</button>
                    </div>
                    <button type="button" class="primary" id="btnFixMermaid">Reformat Mermaid Syntax</button>
                </div>
                <div class="card" style="display:flex; flex-direction:column; gap:10px;">
                    <div class="card-title" style="margin-bottom:0;"><h3>Quiz Validator</h3></div>
                    <div class="row">
                        <input class="grow" type="text" id="quizPath" placeholder="Select quiz folder...">
                        <button type="button" id="btnPickQuiz">Browse</button>
                    </div>
                    <button type="button" class="primary" id="btnValidateQuizzes">Validate Questions</button>
                </div>
            </div>
            <div class="card hidden" id="quizResultsCard">
                <div class="card-title">
                    <h3>Validation Results</h3>
                    <span id="quizSummaryBadge" class="stat-pill"></span>
                </div>
                <div id="quizResultsContainer"></div>
            </div>
        </section>

        <!-- 4. SAFE RENAMER -->
        <section id="rename-tab" class="tab-panel">
            <div class="section-head">
                <h2>Safe Atomic Renamer</h2>
                <p>Two-phase temporary-name regex batch renamer with live preview before modifying any file.</p>
            </div>
            <div class="card" style="display:flex; flex-direction:column; gap:10px;">
                <div class="form-group">
                    <label for="renameDirectory">Target Folder</label>
                    <div class="row">
                        <input class="grow" type="text" id="renameDirectory" placeholder="Select folder to rename files in...">
                        <button type="button" id="btnPickRename">Browse</button>
                    </div>
                </div>
                <div class="form-grid">
                    <div class="form-group">
                        <label for="renamePattern">Regex Pattern</label>
                        <input type="text" id="renamePattern" placeholder="^Chapter (\d+) - (.*)\.md">
                    </div>
                    <div class="form-group">
                        <label for="renameFormat">Replacement Format</label>
                        <input type="text" id="renameFormat" placeholder="Ch {g1} - {g2}.md">
                    </div>
                </div>
                <div class="row">
                    <button type="button" class="primary" id="btnPreviewRename">Generate Live Preview</button>
                    <button type="button" id="btnExecuteRename" disabled>Execute Rename</button>
                </div>
            </div>
            <div class="card hidden" id="renamePreviewCard">
                <div class="card-title">
                    <h3>Rename Preview</h3>
                    <span id="renameCountBadge" class="stat-pill"></span>
                </div>
                <div id="renamePreviewBody"></div>
            </div>
        </section>

        <!-- 5. EMOJI PURGER -->
        <section id="purge-tab" class="tab-panel">
            <div class="section-head">
                <h2>Unicode Emoji Purger</h2>
                <p>Removes Unicode pictographs, flags, skin-tone modifiers, ZWJ sequences, and variation selectors from text files.</p>
            </div>
            <div class="card" style="display:flex; flex-direction:column; gap:10px;">
                <div class="form-group">
                    <label for="purgeTarget">Target Folder</label>
                    <div class="row">
                        <input class="grow" type="text" id="purgeTarget" placeholder="Select folder to scan &amp; purge...">
                        <button type="button" id="btnPickPurge">Browse</button>
                    </div>
                </div>
                <div class="row">
                    <button type="button" class="primary" id="btnRunPurge">Execute Emoji Purge</button>
                </div>
            </div>
            <div class="card hidden" id="emojiResultsCard">
                <div class="card-title">
                    <h3>Purge Summary</h3>
                </div>
                <div id="emojiResultsBody"></div>
            </div>
        </section>
    </main>

    <div id="toastContainer"></div>

    <script>
        var vscode = acquireVsCodeApi();
        var exportMode = 'folder';
        var currentScannedRoot = '';
        var currentFiles = [];
        var selectionMap = Object.create(null);
        var activeFilterPill = 'all';
        var saveTimer = null;
        var filterTimer = null;
        var previewTimer = null;
        var lastRenameMapping = {};
        var lastRenameDir = '';
        var folderIdCounter = 0;

        function byId(id) { return document.getElementById(id); }

        function escHtml(str) {
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function showToast(msg, kind) {
            var box = byId('toastContainer');
            if (!box || !box.appendChild) return;
            var el = document.createElement('div');
            el.className = 'toast ' + (kind || '');
            el.textContent = msg;
            box.appendChild(el);
            setTimeout(function () {
                if (el.parentNode) el.parentNode.removeChild(el);
            }, 3200);
        }

        function switchTab(tabId) {
            var panels = document.querySelectorAll('.tab-panel');
            for (var i = 0; i < panels.length; i++) {
                panels[i].classList.toggle('active', panels[i].id === tabId);
            }
            var btns = document.querySelectorAll('.tab-button');
            for (var j = 0; j < btns.length; j++) {
                btns[j].classList.toggle('active', btns[j].getAttribute('data-tab') === tabId);
            }
        }

        function setExportMode(mode) {
            exportMode = mode;
            var cards = document.querySelectorAll('.mode-card');
            for (var i = 0; i < cards.length; i++) {
                cards[i].classList.toggle('selected', cards[i].getAttribute('data-mode') === mode);
            }
        }

        function syncSubOptions() {
            var purifyOn = Boolean(byId('optPurify').checked);
            var purifyWrap = byId('purifySubOptions');
            if (purifyWrap && purifyWrap.classList) purifyWrap.classList.toggle('disabled', !purifyOn);
            var rmMd = byId('optRemoveMarkdown');
            var rmLock = byId('optRemoveLockfiles');
            if (rmMd) rmMd.disabled = !purifyOn;
            if (rmLock) rmLock.disabled = !purifyOn;

            var skelOn = Boolean(byId('optSkeletonize').checked);
            var skelWrap = byId('skelSubOptions');
            if (skelWrap && skelWrap.classList) skelWrap.classList.toggle('disabled', !skelOn);
            var skelMode = byId('skelMode');
            if (skelMode) skelMode.disabled = !skelOn;
        }

        function getTransformOptions() {
            var skelOn = Boolean(byId('optSkeletonize').checked);
            return {
                purify: Boolean(byId('optPurify').checked),
                removeMarkdown: Boolean(byId('optRemoveMarkdown').checked),
                removeLockfiles: Boolean(byId('optRemoveLockfiles').checked),
                skeletonize: skelOn,
                skeletonMode: skelOn ? byId('skelMode').value : 'none',
                cleanNotebooks: Boolean(byId('optCleanNotebooks').checked)
            };
        }

        function getSelectedFiles() {
            var out = [];
            for (var i = 0; i < currentFiles.length; i++) {
                if (selectionMap[currentFiles[i]]) out.push(currentFiles[i]);
            }
            return out;
        }

        function updateStats() {
            var total = currentFiles.length;
            var selected = 0;
            for (var i = 0; i < total; i++) {
                if (selectionMap[currentFiles[i]]) selected++;
            }
            var label = 'Selected: ' + selected + ' / ' + total + ' files';
            byId('treeStats').textContent = label;
            var hdr = byId('headerSelectedBadge');
            if (hdr) hdr.textContent = selected + ' / ' + total + ' selected';
        }

        function updateFolderCheckStates() {
            var counts = Object.create(null);
            for (var i = 0; i < currentFiles.length; i++) {
                var f = currentFiles[i];
                var isSel = Boolean(selectionMap[f]);
                var slash = f.lastIndexOf('/');
                while (slash !== -1) {
                    var dp = f.slice(0, slash);
                    if (!counts[dp]) counts[dp] = { total: 0, checked: 0 };
                    counts[dp].total++;
                    if (isSel) counts[dp].checked++;
                    slash = f.lastIndexOf('/', slash - 1);
                }
            }
            var fcbs = document.querySelectorAll('.folder-cb');
            for (var j = 0; j < fcbs.length; j++) {
                var fcb = fcbs[j];
                var p = fcb.getAttribute('data-folder-path') || '';
                var c = counts[p];
                if (!c || c.total === 0) continue;
                fcb.checked = c.checked === c.total;
                fcb.indeterminate = c.checked > 0 && c.checked < c.total;
                var badge = byId('badge-' + fcb.getAttribute('data-fid'));
                if (badge) badge.textContent = c.checked + '/' + c.total;
            }
        }

        function buildTree(files) {
            var root = { name: '', path: '', dirs: Object.create(null), files: [], totalFiles: 0, checkedFiles: 0 };
            for (var i = 0; i < files.length; i++) {
                var f = files[i];
                var isSel = Boolean(selectionMap[f]);
                var parts = f.split('/');
                var cur = root;
                cur.totalFiles++;
                if (isSel) cur.checkedFiles++;
                for (var j = 0; j < parts.length - 1; j++) {
                    var part = parts[j];
                    var dirPath = parts.slice(0, j + 1).join('/');
                    if (!cur.dirs[part]) {
                        cur.dirs[part] = { name: part, path: dirPath, dirs: Object.create(null), files: [], totalFiles: 0, checkedFiles: 0 };
                    }
                    cur = cur.dirs[part];
                    cur.totalFiles++;
                    if (isSel) cur.checkedFiles++;
                }
                cur.files.push(f);
            }
            return root;
        }

        function extClass(ext) {
            if (ext === 'ipynb') return 'ipynb';
            if (ext === 'ts' || ext === 'tsx') return 'ts';
            if (ext === 'py') return 'py';
            if (ext === 'md' || ext === 'markdown') return 'md';
            return '';
        }

        function renderTreeNode(node, parts) {
            parts.push('<ul class="tree-node">');
            var dirNames = Object.keys(node.dirs).sort();
            for (var i = 0; i < dirNames.length; i++) {
                var dName = dirNames[i];
                var dir = node.dirs[dName];
                var fid = 'folder-' + (folderIdCounter++);
                var allChk = dir.totalFiles > 0 && dir.checkedFiles === dir.totalFiles;
                var safePath = escHtml(dir.path);

                parts.push(
                    '<li class="folder-item" data-folder-path="', safePath, '">',
                    '<div class="tree-row">',
                    '<span class="chevron" id="ch-', fid, '" data-toggle-fid="', fid, '">&#9660;</span>',
                    '<input type="checkbox" class="folder-cb" data-fid="', fid, '" data-folder-path="', safePath, '"', allChk ? ' checked' : '', '>',
                    '<span class="node-name" data-toggle-fid="', fid, '">', escHtml(dName), '/</span>',
                    '<span class="folder-badge" id="badge-', fid, '">', dir.checkedFiles, '/', dir.totalFiles, '</span>',
                    '</div>',
                    '<div id="', fid, '" class="folder-group">'
                );
                renderTreeNode(dir, parts);
                parts.push('</div></li>');
            }

            node.files.sort();
            for (var j = 0; j < node.files.length; j++) {
                var f = node.files[j];
                var slash = f.lastIndexOf('/');
                var filename = slash === -1 ? f : f.slice(slash + 1);
                var dot = filename.lastIndexOf('.');
                var ext = dot === -1 ? '' : filename.slice(dot + 1).toLowerCase();
                var isChecked = Boolean(selectionMap[f]);
                var safeF = escHtml(f);

                parts.push(
                    '<li class="file-leaf" data-path="', escHtml(f.toLowerCase()), '" data-raw-path="', safeF, '">',
                    '<div class="tree-row" style="padding-left:20px;">',
                    '<input type="checkbox" class="file-cb" value="', safeF, '"', isChecked ? ' checked' : '', '>',
                    '<span class="node-name">', escHtml(filename), '</span>',
                    ext ? '<span class="ext-tag ' + extClass(ext) + '">' + escHtml(ext) + '</span>' : '',
                    '</div></li>'
                );
            }
            parts.push('</ul>');
        }

        function renderTree(files, savedSelection) {
            folderIdCounter = 0;
            selectionMap = Object.create(null);
            for (var i = 0; i < files.length; i++) {
                var f = files[i];
                selectionMap[f] = savedSelection && Object.prototype.hasOwnProperty.call(savedSelection, f)
                    ? Boolean(savedSelection[f])
                    : true;
            }
            var rootContainer = byId('treeRoot');
            if (files.length === 0) {
                rootContainer.innerHTML = '<div class="empty-state">No exportable files found in this folder.</div>';
            } else {
                var treeModel = buildTree(files);
                var parts = [];
                renderTreeNode(treeModel, parts);
                rootContainer.innerHTML = parts.join('');
            }
            var stateControls = byId('stateControls');
            if (stateControls && stateControls.classList) stateControls.classList.remove('hidden');
            updateFolderCheckStates();
            updateStats();
            applyTreeFilter();
        }

        function toggleFolder(fid) {
            var ul = byId(fid);
            var ch = byId('ch-' + fid);
            if (!ul || !ch) return;
            var nowCollapsed = ul.classList.toggle('collapsed');
            ch.classList.toggle('collapsed', nowCollapsed);
        }

        function toggleAllFolders(expand) {
            var chevrons = document.querySelectorAll('.chevron');
            for (var i = 0; i < chevrons.length; i++) {
                chevrons[i].classList.toggle('collapsed', !expand);
            }
            var groups = document.querySelectorAll('.folder-group');
            for (var j = 0; j < groups.length; j++) {
                groups[j].classList.toggle('collapsed', !expand);
            }
        }

        function applyTreeFilter() {
            var searchEl = byId('treeSearch');
            var q = searchEl ? String(searchEl.value || '').toLowerCase().trim() : '';
            var filtering = q !== '' || activeFilterPill !== 'all';
            var leaves = document.querySelectorAll('.file-leaf');
            var visibleDirs = Object.create(null);
            var shown = 0;

            for (var i = 0; i < leaves.length; i++) {
                var el = leaves[i];
                var lp = el.getAttribute('data-path') || '';
                var raw = el.getAttribute('data-raw-path') || lp;
                var matchText = !q || lp.indexOf(q) !== -1;
                var matchPill = true;
                if (activeFilterPill === 'selected') matchPill = Boolean(selectionMap[raw]);
                else if (activeFilterPill === 'excluded') matchPill = !selectionMap[raw];
                else if (activeFilterPill === 'ipynb') matchPill = lp.slice(-6) === '.ipynb';

                var show = matchText && matchPill;
                el.style.display = show ? '' : 'none';
                if (show) {
                    shown++;
                    var slash = raw.lastIndexOf('/');
                    while (slash !== -1) {
                        visibleDirs[raw.slice(0, slash)] = true;
                        slash = raw.lastIndexOf('/', slash - 1);
                    }
                }
            }

            var folders = document.querySelectorAll('.folder-item');
            for (var j = 0; j < folders.length; j++) {
                var fe = folders[j];
                var fp = fe.getAttribute('data-folder-path') || '';
                fe.style.display = (!filtering || visibleDirs[fp]) ? '' : 'none';
            }
            if (filtering) toggleAllFolders(true);

            var badge = byId('matchBadge');
            if (badge) badge.textContent = shown + ' shown';
        }

        function scheduleFilter() {
            if (filterTimer) clearTimeout(filterTimer);
            filterTimer = setTimeout(applyTreeFilter, 120);
        }

        function setFilterPill(pill) {
            activeFilterPill = pill;
            var pills = document.querySelectorAll('[data-pill]');
            for (var i = 0; i < pills.length; i++) {
                pills[i].classList.toggle('active', pills[i].getAttribute('data-pill') === pill);
            }
            applyTreeFilter();
        }

        function serializeSelection() {
            var copy = {};
            for (var i = 0; i < currentFiles.length; i++) {
                var f = currentFiles[i];
                copy[f] = Boolean(selectionMap[f]);
            }
            return copy;
        }

        function flushAutoSave() {
            if (saveTimer) {
                clearTimeout(saveTimer);
                saveTimer = null;
            }
            if (!currentScannedRoot) return;
            var profile = (byId('selectionProfile').value || 'default');
            vscode.postMessage({
                command: 'saveSelectionState',
                rootPath: currentScannedRoot,
                selectionMap: serializeSelection(),
                profile: profile
            });
        }

        function scheduleAutoSave() {
            if (!currentScannedRoot) return;
            if (saveTimer) clearTimeout(saveTimer);
            saveTimer = setTimeout(flushAutoSave, 250);
        }

        function selectAll(checked) {
            for (var i = 0; i < currentFiles.length; i++) {
                selectionMap[currentFiles[i]] = checked;
            }
            var cbs = document.querySelectorAll('.file-cb');
            for (var j = 0; j < cbs.length; j++) cbs[j].checked = checked;
            updateFolderCheckStates();
            updateStats();
            if (activeFilterPill === 'selected' || activeFilterPill === 'excluded') applyTreeFilter();
            scheduleAutoSave();
        }

        function selectVisible(checked) {
            var leaves = document.querySelectorAll('.file-leaf');
            var touched = 0;
            for (var i = 0; i < leaves.length; i++) {
                if (leaves[i].style.display === 'none') continue;
                var raw = leaves[i].getAttribute('data-raw-path');
                if (raw) {
                    selectionMap[raw] = checked;
                    touched++;
                }
            }
            var cbs = document.querySelectorAll('.file-cb');
            for (var j = 0; j < cbs.length; j++) {
                cbs[j].checked = Boolean(selectionMap[cbs[j].value]);
            }
            updateFolderCheckStates();
            updateStats();
            if (activeFilterPill === 'selected' || activeFilterPill === 'excluded') applyTreeFilter();
            scheduleAutoSave();
            showToast((checked ? 'Selected ' : 'Excluded ') + touched + ' visible file(s).', 'ok');
        }

        function onFolderCheck(folderCb) {
            var checked = Boolean(folderCb.checked);
            var folderPath = folderCb.getAttribute('data-folder-path') || '';
            var prefix = folderPath === '' ? '' : folderPath + '/';
            for (var i = 0; i < currentFiles.length; i++) {
                var f = currentFiles[i];
                if (folderPath === '' || f.indexOf(prefix) === 0) {
                    selectionMap[f] = checked;
                }
            }
            var cbs = document.querySelectorAll('.file-cb');
            for (var j = 0; j < cbs.length; j++) {
                var v = cbs[j].value;
                if (folderPath === '' || v.indexOf(prefix) === 0) cbs[j].checked = checked;
            }
            updateFolderCheckStates();
            updateStats();
            if (activeFilterPill === 'selected' || activeFilterPill === 'excluded') applyTreeFilter();
            scheduleAutoSave();
        }

        function onFileCheck(fileCb) {
            selectionMap[fileCb.value] = Boolean(fileCb.checked);
            updateFolderCheckStates();
            updateStats();
            if (activeFilterPill === 'selected' || activeFilterPill === 'excluded') applyTreeFilter();
            scheduleAutoSave();
        }

        function populateProfiles(profiles, active) {
            var sel = byId('selectionProfile');
            if (!sel) return;
            sel.innerHTML = '';
            var list = profiles && profiles.length ? profiles : ['default'];
            for (var i = 0; i < list.length; i++) {
                var opt = document.createElement('option');
                opt.value = list[i];
                opt.textContent = list[i];
                sel.appendChild(opt);
            }
            if (active) sel.value = active;
        }

        function updateWorkspaceBadge(rootPath) {
            var badge = byId('headerWorkspaceBadge');
            if (!badge) return;
            if (!rootPath) {
                badge.textContent = 'No folder loaded';
                return;
            }
            var clean = String(rootPath).replace(/[\\/]+$/, '');
            var parts = clean.split(/[\\/]/);
            badge.textContent = parts[parts.length - 1] || clean;
        }

        function setPreviewBusy(busy) {
            var btn = byId('btnPreviewReduction');
            if (!btn) return;
            btn.disabled = busy;
            btn.textContent = busy ? 'Analyzing...' : 'Preview Reduction Stats';
            if (previewTimer) {
                clearTimeout(previewTimer);
                previewTimer = null;
            }
            if (busy) {
                previewTimer = setTimeout(function () { setPreviewBusy(false); }, 15000);
            }
        }

        function renderPreviewReport(r) {
            setPreviewBusy(false);
            var card = byId('purifyReportCard');
            var body = byId('purifyReportContent');
            if (card && card.classList) card.classList.remove('hidden');

            var pct = Math.max(0, Math.min(100, Number(r.reductionPercentage) || 0));
            var parts = [
                '<div class="kpi-grid">',
                '<div class="kpi-box"><div class="kpi-label">Lines Before</div><div class="kpi-value">', Number(r.totalLinesBefore).toLocaleString(), '</div></div>',
                '<div class="kpi-box"><div class="kpi-label">Lines After</div><div class="kpi-value">', Number(r.totalLinesAfter).toLocaleString(), '</div></div>',
                '<div class="kpi-box"><div class="kpi-label">Lines Saved</div><div class="kpi-value ok">', Number(r.linesRemoved).toLocaleString(), '</div></div>',
                '<div class="kpi-box"><div class="kpi-label">Reduction</div><div class="kpi-value ok">', pct.toFixed(1), '%</div></div>',
                '</div>',
                '<div class="progress-track"><div class="progress-fill" style="width:', pct, '%;"></div></div>',
                '<div class="chip-row">',
                '<span class="meta-chip">Mode: ', escHtml(String(r.mode || 'none').toUpperCase()), '</span>',
                '<span class="meta-chip">Scanned: ', Number(r.filesScanned), '</span>',
                '<span class="meta-chip ok">Transformed: ', Number(r.filesSkeletonized), '</span>',
                '<span class="meta-chip">Unchanged: ', Number(r.filesUnchanged), '</span>',
                '<span class="meta-chip warn">Excluded: ', Number(r.filesRemoved), '</span>',
                '<span class="meta-chip">Markdown Excluded: ', Number(r.markdownRemoved), '</span>',
                '</div>',
                '<table class="data-table"><thead><tr><th>File Type</th><th class="num">Files</th><th class="num">Before</th><th class="num">After</th><th class="num">Delta</th></tr></thead><tbody>'
            ];

            var entries = Object.keys(r.typeStats || {}).sort(function (a, b) {
                return (r.typeStats[b].before - r.typeStats[b].after) - (r.typeStats[a].before - r.typeStats[a].after);
            });
            for (var i = 0; i < entries.length; i++) {
                var k = entries[i];
                var v = r.typeStats[k];
                var red = v.before > 0 ? (((v.before - v.after) / v.before) * 100).toFixed(1) : '0.0';
                parts.push(
                    '<tr><td>', escHtml(k), '</td>',
                    '<td class="num">', v.files, '</td>',
                    '<td class="num">', Number(v.before).toLocaleString(), '</td>',
                    '<td class="num">', Number(v.after).toLocaleString(), '</td>',
                    '<td class="num" style="color:var(--success);">-' , red, '%</td></tr>'
                );
            }
            parts.push('</tbody></table>');
            body.innerHTML = parts.join('');
            showToast('Reduction preview updated (-' + pct.toFixed(1) + '%).', 'ok');
        }

        function renderQuizResults(reports) {
            var card = byId('quizResultsCard');
            var body = byId('quizResultsContainer');
            var badge = byId('quizSummaryBadge');
            if (card && card.classList) card.classList.remove('hidden');

            var list = reports || [];
            var validCount = 0;
            for (var i = 0; i < list.length; i++) {
                if (list[i].isValid) validCount++;
            }
            if (badge) {
                badge.textContent = validCount + ' / ' + list.length + ' valid';
                badge.className = 'stat-pill ' + (validCount === list.length ? 'ok' : '');
            }
            if (list.length === 0) {
                body.innerHTML = '<div class="empty-state">No Markdown quiz files found in the selected path.</div>';
                return;
            }
            var parts = [];
            for (var j = 0; j < list.length; j++) {
                var r = list[j];
                var st = r.stats || { true_false: 0, multiple_choice: 0, matching: 0 };
                parts.push(
                    '<div class="quiz-item">',
                    '<div class="row wrap">',
                    '<strong style="color:var(--text-strong);">', escHtml(r.filepath), '</strong>',
                    '<span class="meta-chip ', r.isValid ? 'ok' : 'err', '">', r.isValid ? 'VALID' : 'INVALID', '</span>',
                    '<span class="grow"></span>',
                    '<span class="meta-chip">TF: ', st.true_false, '</span>',
                    '<span class="meta-chip">MC: ', st.multiple_choice, '</span>',
                    '<span class="meta-chip">Match: ', st.matching, '</span>',
                    '</div>'
                );
                if (r.errors && r.errors.length) {
                    parts.push('<ul class="quiz-list err">');
                    for (var e = 0; e < r.errors.length; e++) {
                        parts.push('<li>Line ', escHtml(r.errors[e][0]), ': ', escHtml(r.errors[e][1]), '</li>');
                    }
                    parts.push('</ul>');
                }
                if (r.warnings && r.warnings.length) {
                    parts.push('<ul class="quiz-list warn">');
                    for (var w = 0; w < r.warnings.length; w++) {
                        parts.push('<li>Line ', escHtml(r.warnings[w][0]), ': ', escHtml(r.warnings[w][1]), '</li>');
                    }
                    parts.push('</ul>');
                }
                parts.push('</div>');
            }
            body.innerHTML = parts.join('');
            showToast('Validated ' + list.length + ' quiz file(s).', validCount === list.length ? 'ok' : 'warn');
        }

        function renderRenamePreview(mapping) {
            lastRenameMapping = mapping || {};
            lastRenameDir = byId('renameDirectory').value;
            var keys = Object.keys(lastRenameMapping).sort();
            var card = byId('renamePreviewCard');
            var body = byId('renamePreviewBody');
            var badge = byId('renameCountBadge');
            var execBtn = byId('btnExecuteRename');
            if (card && card.classList) card.classList.remove('hidden');
            if (badge) badge.textContent = keys.length + ' match(es)';
            if (execBtn) execBtn.disabled = keys.length === 0;

            if (keys.length === 0) {
                body.innerHTML = '<div class="empty-state">No filenames matched your regex pattern.</div>';
                showToast('No files matched rename regex.', 'warn');
                return;
            }
            var parts = ['<table class="data-table"><thead><tr><th>Current Name</th><th>New Name</th></tr></thead><tbody>'];
            for (var i = 0; i < keys.length; i++) {
                parts.push(
                    '<tr><td class="mono">', escHtml(keys[i]), '</td>',
                    '<td class="mono" style="color:var(--success);">', escHtml(lastRenameMapping[keys[i]]), '</td></tr>'
                );
            }
            parts.push('</tbody></table>');
            body.innerHTML = parts.join('');
            showToast('Preview ready for ' + keys.length + ' file(s).', 'ok');
        }

        function renderEmojiResults(summary) {
            var card = byId('emojiResultsCard');
            var body = byId('emojiResultsBody');
            if (card && card.classList) card.classList.remove('hidden');
            if (!summary) {
                body.innerHTML = '<div class="empty-state">No emoji purge summary returned.</div>';
                return;
            }
            var parts = [
                '<div class="kpi-grid">',
                '<div class="kpi-box"><div class="kpi-label">Files Scanned</div><div class="kpi-value">', Number(summary.filesScanned || 0), '</div></div>',
                '<div class="kpi-box"><div class="kpi-label">Files Modified</div><div class="kpi-value warn">', Number(summary.filesModified || 0), '</div></div>',
                '<div class="kpi-box"><div class="kpi-label">Emojis Removed</div><div class="kpi-value ok">', Number(summary.totalEmojisRemoved || 0), '</div></div>',
                '</div>'
            ];
            var rows = (summary.results || []).filter(function (x) { return x.emojiCount > 0 || !x.success; });
            if (rows.length > 0) {
                parts.push('<table class="data-table"><thead><tr><th>File</th><th class="num">Removed</th><th>Status</th></tr></thead><tbody>');
                for (var i = 0; i < rows.length; i++) {
                    var item = rows[i];
                    parts.push(
                        '<tr><td class="mono">', escHtml(item.relPath), '</td>',
                        '<td class="num">', Number(item.emojiCount || 0), '</td>',
                        '<td>', item.success ? '<span class="meta-chip ok">Cleaned</span>' : '<span class="meta-chip err">' + escHtml(item.error || 'Error') + '</span>', '</td></tr>'
                    );
                }
                parts.push('</tbody></table>');
            } else {
                parts.push('<p style="color:var(--muted); font-size:12px;">All scanned files were already clean.</p>');
            }
            body.innerHTML = parts.join('');
            showToast('Removed ' + Number(summary.totalEmojisRemoved || 0) + ' emoji character(s).', 'ok');
        }

        function triggerClassicExport() {
            flushAutoSave();
            var selected = getSelectedFiles();
            if (selected.length === 0) {
                showToast('Select at least one file to export.', 'warn');
                return;
            }
            vscode.postMessage({
                command: 'classicExport',
                rootPath: currentScannedRoot,
                files: selected,
                transformOpts: getTransformOptions()
            });
        }

        function triggerMergeExport() {
            flushAutoSave();
            var selected = getSelectedFiles();
            if (selected.length === 0) {
                showToast('Select at least one file to merge.', 'warn');
                return;
            }
            var limit = parseInt(byId('exportLimitKB').value, 10) || 500;
            vscode.postMessage({
                command: 'mergeExport',
                rootPath: currentScannedRoot,
                files: selected,
                mode: exportMode,
                limitKB: Math.max(10, limit),
                transformOpts: getTransformOptions()
            });
        }

        function triggerPreviewReduction() {
            flushAutoSave();
            var selected = getSelectedFiles();
            if (selected.length === 0) {
                showToast('Select at least one file to preview.', 'warn');
                return;
            }
            setPreviewBusy(true);
            vscode.postMessage({
                command: 'previewPipelineReduction',
                rootPath: currentScannedRoot,
                files: selected,
                transformOpts: getTransformOptions()
            });
        }

        function triggerExecuteRename() {
            var count = Object.keys(lastRenameMapping || {}).length;
            if (!lastRenameDir || count === 0) {
                showToast('Generate a rename preview first.', 'warn');
                return;
            }
            vscode.postMessage({
                command: 'executeRename',
                targetDir: lastRenameDir,
                mapping: lastRenameMapping
            });
            byId('btnExecuteRename').disabled = true;
            showToast('Executed atomic rename for ' + count + ' file(s).', 'ok');
        }

        function pickFolder(targetId, triggerScan) {
            vscode.postMessage({ command: 'selectFolder', targetId: targetId, triggerScan: Boolean(triggerScan) });
        }

        function pickFile(targetId, filters) {
            vscode.postMessage({ command: 'selectFile', targetId: targetId, filters: filters || null });
        }

        function bind(id, ev, fn) {
            var el = byId(id);
            if (el && el.addEventListener) el.addEventListener(ev, fn);
        }

        // Wire UI events cleanly without inline handlers
        var tabButtons = document.querySelectorAll('.tab-button');
        for (var t = 0; t < tabButtons.length; t++) {
            (function (btn) {
                btn.addEventListener('click', function () {
                    switchTab(btn.getAttribute('data-tab'));
                });
            })(tabButtons[t]);
        }

        var modeCards = document.querySelectorAll('.mode-card');
        for (var m = 0; m < modeCards.length; m++) {
            (function (card) {
                card.addEventListener('click', function () {
                    setExportMode(card.getAttribute('data-mode'));
                });
            })(modeCards[m]);
        }

        var limitChips = document.querySelectorAll('[data-limit]');
        for (var lc = 0; lc < limitChips.length; lc++) {
            (function (chip) {
                chip.addEventListener('click', function () {
                    byId('exportLimitKB').value = chip.getAttribute('data-limit');
                });
            })(limitChips[lc]);
        }

        var pillButtons = document.querySelectorAll('[data-pill]');
        for (var pb = 0; pb < pillButtons.length; pb++) {
            (function (pill) {
                pill.addEventListener('click', function () {
                    setFilterPill(pill.getAttribute('data-pill'));
                });
            })(pillButtons[pb]);
        }

        // Delegated tree events (huge speedup on large repos)
        bind('treeRoot', 'click', function (e) {
            var target = e.target;
            while (target && target !== byId('treeRoot')) {
                var fid = target.getAttribute && target.getAttribute('data-toggle-fid');
                if (fid) {
                    toggleFolder(fid);
                    return;
                }
                target = target.parentNode;
            }
        });
        bind('treeRoot', 'change', function (e) {
            var target = e.target;
            if (!target || !target.classList) return;
            if (target.classList.contains('file-cb')) onFileCheck(target);
            else if (target.classList.contains('folder-cb')) onFolderCheck(target);
        });

        bind('btnBrowseScan', 'click', function () { pickFolder('exportWorkspacePath', true); });
        bind('btnRescan', 'click', function () {
            var p = byId('exportWorkspacePath').value.trim();
            if (!p) { showToast('Choose a workspace folder first.', 'warn'); return; }
            vscode.postMessage({ command: 'scanDirectory', path: p });
        });
        bind('selectionProfile', 'change', function () {
            if (!currentScannedRoot) return;
            vscode.postMessage({ command: 'loadSelectionState', rootPath: currentScannedRoot, profile: byId('selectionProfile').value || 'default' });
        });
        bind('btnSaveProfile', 'click', function () {
            if (!currentScannedRoot) { showToast('Scan a folder first.', 'warn'); return; }
            if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
            var input = byId('newProfileName');
            var custom = String(input.value || '').trim();
            var profile = custom || byId('selectionProfile').value || 'default';
            if (custom) input.value = '';
            vscode.postMessage({
                command: 'saveSelectionState',
                rootPath: currentScannedRoot,
                selectionMap: serializeSelection(),
                profile: profile
            });
            showToast('Saved profile "' + profile + '".', 'ok');
        });

        bind('treeSearch', 'input', scheduleFilter);
        bind('treeSearch', 'keydown', function (e) {
            if (e.key === 'Escape') {
                byId('treeSearch').value = '';
                applyTreeFilter();
            }
        });
        bind('btnClearSearch', 'click', function () {
            byId('treeSearch').value = '';
            applyTreeFilter();
        });
        bind('btnSelectAll', 'click', function () { selectAll(true); });
        bind('btnSelectNone', 'click', function () { selectAll(false); });
        bind('btnSelectVisible', 'click', function () { selectVisible(true); });
        bind('btnExpandAll', 'click', function () { toggleAllFolders(true); });
        bind('btnCollapseAll', 'click', function () { toggleAllFolders(false); });

        bind('optPurify', 'change', syncSubOptions);
        bind('optSkeletonize', 'change', syncSubOptions);
        bind('btnPreviewReduction', 'click', triggerPreviewReduction);
        bind('btnClassicExport', 'click', triggerClassicExport);
        bind('btnMergeExport', 'click', triggerMergeExport);
        bind('btnDismissReport', 'click', function () {
            byId('purifyReportCard').classList.add('hidden');
        });

        bind('btnPickSplitSrc', 'click', function () { pickFile('splitSourceFile', { Markdown: ['md', 'markdown'] }); });
        bind('btnPickSplitDest', 'click', function () { pickFolder('splitTargetFolder', false); });
        bind('btnSplitVault', 'click', function () {
            var src = byId('splitSourceFile').value.trim();
            var dest = byId('splitTargetFolder').value.trim();
            if (!src || !dest) { showToast('Select both source file and target folder.', 'warn'); return; }
            vscode.postMessage({ command: 'splitVault', src: src, dest: dest });
        });

        bind('btnPickMergeSrc', 'click', function () { pickFile('mergeSourceFile', { Markdown: ['md', 'markdown'] }); });
        bind('btnPickMergeDest', 'click', function () { pickFolder('mergeTargetFolder', false); });
        bind('btnMergeVault', 'click', function () {
            var src = byId('mergeSourceFile').value.trim();
            var dest = byId('mergeTargetFolder').value.trim();
            if (!src || !dest) { showToast('Select both source file and target vault folder.', 'warn'); return; }
            vscode.postMessage({ command: 'mergeVault', src: src, dest: dest, strategy: byId('mergeStrategy').value });
        });

        bind('btnPickMermaid', 'click', function () { pickFolder('mermaidPath', false); });
        bind('btnFixMermaid', 'click', function () {
            var p = byId('mermaidPath').value.trim();
            if (!p) { showToast('Select a folder first.', 'warn'); return; }
            vscode.postMessage({ command: 'fixMermaid', path: p });
        });
        bind('btnPickQuiz', 'click', function () { pickFolder('quizPath', false); });
        bind('btnValidateQuizzes', 'click', function () {
            var p = byId('quizPath').value.trim();
            if (!p) { showToast('Select a folder first.', 'warn'); return; }
            vscode.postMessage({ command: 'validateQuizzes', path: p });
        });

        bind('btnPickRename', 'click', function () { pickFolder('renameDirectory', false); });
        bind('btnPreviewRename', 'click', function () {
            var dir = byId('renameDirectory').value.trim();
            var pat = byId('renamePattern').value;
            var fmt = byId('renameFormat').value;
            if (!dir || !pat) { showToast('Provide both target folder and regex pattern.', 'warn'); return; }
            vscode.postMessage({ command: 'previewRename', targetDir: dir, pattern: pat, format: fmt });
        });
        bind('btnExecuteRename', 'click', triggerExecuteRename);
        bind('renamePattern', 'keydown', function (e) {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') byId('btnPreviewRename').click();
        });

        bind('btnPickPurge', 'click', function () { pickFolder('purgeTarget', false); });
        bind('btnRunPurge', 'click', function () {
            var p = byId('purgeTarget').value.trim();
            if (!p) { showToast('Select a target path first.', 'warn'); return; }
            vscode.postMessage({ command: 'purgeEmojis', path: p });
        });

        window.addEventListener('message', function (event) {
            var msg = event.data || {};
            switch (msg.command) {
                case 'pathSelected':
                    if (byId(msg.targetId)) byId(msg.targetId).value = msg.path;
                    if (msg.triggerScan) {
                        vscode.postMessage({ command: 'scanDirectory', path: msg.path });
                    }
                    break;

                case 'scanCompleted':
                    currentScannedRoot = msg.rootPath;
                    currentFiles = msg.files || [];
                    updateWorkspaceBadge(msg.rootPath);
                    populateProfiles(msg.profiles, msg.activeProfile);
                    renderTree(currentFiles, msg.savedSelection);
                    break;

                case 'profilesUpdated':
                    populateProfiles(msg.profiles, msg.activeProfile);
                    break;

                case 'selectionLoaded':
                    if (msg.files) currentFiles = msg.files;
                    renderTree(currentFiles, msg.selection);
                    showToast('Profile loaded.', 'ok');
                    break;

                case 'selectionSynced':
                    if (msg.rootPath !== currentScannedRoot) break;
                    var currentProf = byId('selectionProfile').value || 'default';
                    if (msg.profile && msg.profile !== currentProf) break;
                    var synced = msg.selection || {};
                    var currentSet = Object.create(null);
                    for (var i = 0; i < currentFiles.length; i++) currentSet[currentFiles[i]] = true;
                    var addedNew = false;
                    var syncedKeys = Object.keys(synced);
                    for (var s = 0; s < syncedKeys.length; s++) {
                        var rel = syncedKeys[s];
                        if (synced[rel] === true && !currentSet[rel]) {
                            currentFiles.push(rel);
                            currentSet[rel] = true;
                            addedNew = true;
                        }
                    }
                    if (addedNew) {
                        currentFiles.sort();
                        renderTree(currentFiles, synced);
                    } else {
                        for (var f = 0; f < currentFiles.length; f++) {
                            var fp = currentFiles[f];
                            selectionMap[fp] = Object.prototype.hasOwnProperty.call(synced, fp) ? Boolean(synced[fp]) : true;
                        }
                        var cbs = document.querySelectorAll('.file-cb');
                        for (var c = 0; c < cbs.length; c++) {
                            cbs[c].checked = Boolean(selectionMap[cbs[c].value]);
                        }
                        updateFolderCheckStates();
                        updateStats();
                        if (activeFilterPill === 'selected' || activeFilterPill === 'excluded') applyTreeFilter();
                    }
                    break;

                case 'pipelinePreviewReport':
                    renderPreviewReport(msg.report || {});
                    break;

                case 'quizResults':
                    renderQuizResults(msg.reports || []);
                    break;

                case 'renamePreviewData':
                    renderRenamePreview(msg.mapping || {});
                    break;

                case 'emojiResults':
                    renderEmojiResults(msg.summary);
                    break;
            }
        });

        // Initial bootstrap
        syncSubOptions();
        var initialPath = ${safeDefaultPath};
        if (initialPath) {
            byId('exportWorkspacePath').value = initialPath;
            updateWorkspaceBadge(initialPath);
            vscode.postMessage({ command: 'initWorkspace', path: initialPath });
        }
    </script>
</body>
</html>`;
}
"""


# ---------------------------------------------------------------------------
# Anchor-Verified Patches (against v1.2.2 state)
# ---------------------------------------------------------------------------

@dataclasses.dataclass(frozen=True)
class Replacement:
    label: str
    old: str
    new: str


PATCHES: Dict[str, List[Replacement]] = {
    "package.json": [
        Replacement(
            label="bump version 1.2.2 -> 1.2.3",
            old='"version": "1.2.2"',
            new='"version": "1.2.3"',
        ),
    ],
    "src/services/ClassicExportPipeline.ts": [
        Replacement(
            label="import mapWithConcurrency",
            old="import { NotebookCleanerService } from './NotebookCleanerService';",
            new=(
                "import { NotebookCleanerService } from './NotebookCleanerService';\n"
                "import { mapWithConcurrency } from '../core/concurrency';"
            ),
        ),
        Replacement(
            label="single-pass bounded-concurrency read/transform/write in ClassicExportPipeline",
            old=(
                "        // Compute folder lines if MEDIUM mode is selected\n"
                "        const folderLineCounts = new Map<string, number>();\n"
                "        if (transformOpts?.skeletonize && transformOpts.skeletonMode === 'medium') {\n"
                "            for (const rel of exportRelPaths) {\n"
                "                const folder = path.dirname(rel);\n"
                "                try {\n"
                "                    let src = await fs.promises.readFile(path.join(rootPath, rel), 'utf8');\n"
                "                    if (shouldCleanNotebooks && NotebookCleanerService.isNotebookFile(rel)) {\n"
                "                        src = NotebookCleanerService.cleanNotebook(src);\n"
                "                    }\n"
                "                    folderLineCounts.set(folder, (folderLineCounts.get(folder) || 0) + SkeletonizerService.countLines(src));\n"
                "                } catch {}\n"
                "            }\n"
                "        }\n\n"
                "        const projectStructureLines: string[] = [];\n\n"
                "        await vscode.window.withProgress({\n"
                "            location: vscode.ProgressLocation.Notification,\n"
                '            title: "Exporting files...",\n'
                "            cancellable: false\n"
                "        }, async () => {\n"
                "            for (const [basename, relPaths] of basenameMap.entries()) {\n"
                "                for (const rel of relPaths) {\n"
                "                    const srcPath = path.join(rootPath, rel);\n"
                "                    let content = '';\n"
                "                    try {\n"
                "                        content = await fs.promises.readFile(srcPath, 'utf8');\n"
                "                        if (shouldCleanNotebooks && NotebookCleanerService.isNotebookFile(rel)) {\n"
                "                            content = NotebookCleanerService.cleanNotebook(content);\n"
                "                        }\n"
                "                    } catch {\n"
                "                        content = '// [Error reading file]';\n"
                "                    }\n\n"
                "                    // Apply Skeletonization on the exported copy\n"
                "                    if (transformOpts?.skeletonize && transformOpts.skeletonMode !== 'none') {\n"
                "                        const ext = path.extname(rel);\n"
                "                        const folder = path.dirname(rel);\n"
                "                        const shouldSkel = transformOpts.skeletonMode !== 'medium' || (folderLineCounts.get(folder) || 0) > 200;\n"
                "                        if (shouldSkel) {\n"
                "                            content = SkeletonizerService.skeletonizeCode(content, ext, transformOpts.skeletonMode);\n"
                "                        }\n"
                "                    }\n\n"
                "                    let outFilename = basename + '.txt';\n"
                "                    if (relPaths.length > 1) {\n"
                "                        outFilename = rel.replace(/\\//g, '_') + '.txt';\n"
                "                    }\n\n"
                "                    await fs.promises.writeFile(path.join(dstDir, outFilename), content, 'utf8');\n"
                "                    projectStructureLines.push(rel);\n"
                "                }\n"
                "            }\n\n"
                "            await fs.promises.writeFile(\n"
                "                path.join(dstDir, 'project_structure.txt'),\n"
                "                projectStructureLines.join('\\n'),\n"
                "                'utf8'\n"
                "            );\n"
                "        });"
            ),
            new=(
                "        const projectStructureLines: string[] = [];\n\n"
                "        await vscode.window.withProgress({\n"
                "            location: vscode.ProgressLocation.Notification,\n"
                '            title: "Exporting files...",\n'
                "            cancellable: false\n"
                "        }, async () => {\n"
                "            const prepared = await mapWithConcurrency(exportRelPaths, 24, async (rel) => {\n"
                "                const srcPath = path.join(rootPath, rel);\n"
                "                try {\n"
                "                    let content = await fs.promises.readFile(srcPath, 'utf8');\n"
                "                    if (shouldCleanNotebooks && NotebookCleanerService.isNotebookFile(rel)) {\n"
                "                        content = NotebookCleanerService.cleanNotebook(content);\n"
                "                    }\n"
                "                    return { rel, content, lineCount: SkeletonizerService.countLines(content), ok: true };\n"
                "                } catch {\n"
                "                    return { rel, content: '// [Error reading file]', lineCount: 0, ok: false };\n"
                "                }\n"
                "            });\n\n"
                "            const preparedByRel = new Map<string, { content: string; lineCount: number; ok: boolean }>();\n"
                "            const folderLineCounts = new Map<string, number>();\n"
                "            for (const item of prepared) {\n"
                "                preparedByRel.set(item.rel, item);\n"
                "                if (item.ok && transformOpts?.skeletonize && transformOpts.skeletonMode === 'medium') {\n"
                "                    const folder = path.dirname(item.rel);\n"
                "                    folderLineCounts.set(folder, (folderLineCounts.get(folder) || 0) + item.lineCount);\n"
                "                }\n"
                "            }\n\n"
                "            const writeTasks: { outPath: string; content: string }[] = [];\n"
                "            for (const [basename, relPaths] of basenameMap.entries()) {\n"
                "                for (const rel of relPaths) {\n"
                "                    const entry = preparedByRel.get(rel)!;\n"
                "                    let content = entry.content;\n"
                "                    if (entry.ok && transformOpts?.skeletonize && transformOpts.skeletonMode !== 'none') {\n"
                "                        const ext = path.extname(rel);\n"
                "                        const folder = path.dirname(rel);\n"
                "                        const shouldSkel = transformOpts.skeletonMode !== 'medium' || (folderLineCounts.get(folder) || 0) > 200;\n"
                "                        if (shouldSkel) {\n"
                "                            content = SkeletonizerService.skeletonizeCode(content, ext, transformOpts.skeletonMode);\n"
                "                        }\n"
                "                    }\n"
                "                    const outFilename = relPaths.length > 1\n"
                "                        ? rel.replace(/\\//g, '_') + '.txt'\n"
                "                        : basename + '.txt';\n"
                "                    writeTasks.push({ outPath: path.join(dstDir, outFilename), content });\n"
                "                    projectStructureLines.push(rel);\n"
                "                }\n"
                "            }\n\n"
                "            await mapWithConcurrency(writeTasks, 24, async (task) => {\n"
                "                await fs.promises.writeFile(task.outPath, task.content, 'utf8');\n"
                "            });\n\n"
                "            projectStructureLines.sort();\n"
                "            await fs.promises.writeFile(\n"
                "                path.join(dstDir, 'project_structure.txt'),\n"
                "                projectStructureLines.join('\\n'),\n"
                "                'utf8'\n"
                "            );\n"
                "        });"
            ),
        ),
    ],
    "src/services/MergeExportPipeline.ts": [
        Replacement(
            label="import mapWithConcurrency",
            old="import { NotebookCleanerService } from './NotebookCleanerService';",
            new=(
                "import { NotebookCleanerService } from './NotebookCleanerService';\n"
                "import { mapWithConcurrency } from '../core/concurrency';"
            ),
        ),
        Replacement(
            label="bounded-concurrency read & clean in MergeExportPipeline",
            old=(
                "            for (const rel of relPaths) {\n"
                "                try {\n"
                "                    let content = await fs.promises.readFile(path.join(rootPath, rel), 'utf8');\n"
                "                    if (shouldCleanNotebooks && NotebookCleanerService.isNotebookFile(rel)) {\n"
                "                        content = NotebookCleanerService.cleanNotebook(content);\n"
                "                    }\n"
                "                    const folder = path.dirname(rel);\n"
                "                    folderLineCounts.set(folder, (folderLineCounts.get(folder) || 0) + SkeletonizerService.countLines(content));\n"
                "                    fileContents.set(rel, content);\n"
                "                } catch {\n"
                "                    fileContents.set(rel, '// [Error reading file]');\n"
                "                }\n"
                "            }"
            ),
            new=(
                "            const readResults = await mapWithConcurrency(relPaths, 24, async (rel) => {\n"
                "                try {\n"
                "                    let content = await fs.promises.readFile(path.join(rootPath, rel), 'utf8');\n"
                "                    if (shouldCleanNotebooks && NotebookCleanerService.isNotebookFile(rel)) {\n"
                "                        content = NotebookCleanerService.cleanNotebook(content);\n"
                "                    }\n"
                "                    return { rel, content, lineCount: SkeletonizerService.countLines(content), ok: true };\n"
                "                } catch {\n"
                "                    return { rel, content: '// [Error reading file]', lineCount: 0, ok: false };\n"
                "                }\n"
                "            });\n"
                "            for (const item of readResults) {\n"
                "                if (item.ok) {\n"
                "                    const folder = path.dirname(item.rel);\n"
                "                    folderLineCounts.set(folder, (folderLineCounts.get(folder) || 0) + item.lineCount);\n"
                "                }\n"
                "                fileContents.set(item.rel, item.content);\n"
                "            }"
            ),
        ),
    ],
    "src/extension.ts": [
        Replacement(
            label="import mapWithConcurrency",
            old="import { NotebookCleanerService } from './services/NotebookCleanerService';",
            new=(
                "import { NotebookCleanerService } from './services/NotebookCleanerService';\n"
                "import { mapWithConcurrency } from './core/concurrency';"
            ),
        ),
        Replacement(
            label="parallelize excluded file line counting in previewPipelineReduction",
            old=(
                "                            for (const rem of filterRes.removed) {\n"
                "                                try {\n"
                "                                    const src = await fs.promises.readFile(path.join(rootPath, rem), 'utf8');\n"
                "                                    excludedLines += SkeletonizerService.countLines(src);\n"
                "                                    if (rem.endsWith('.md')) mdExcluded++;\n"
                "                                } catch {}\n"
                "                            }"
            ),
            new=(
                "                            const remStats = await mapWithConcurrency(filterRes.removed, 24, async (rem) => {\n"
                "                                try {\n"
                "                                    const src = await fs.promises.readFile(path.join(rootPath, rem), 'utf8');\n"
                "                                    return { lines: SkeletonizerService.countLines(src), isMd: rem.endsWith('.md') };\n"
                "                                } catch {\n"
                "                                    return { lines: 0, isMd: false };\n"
                "                                }\n"
                "                            });\n"
                "                            for (const s of remStats) {\n"
                "                                excludedLines += s.lines;\n"
                "                                if (s.isMd) mdExcluded++;\n"
                "                            }"
            ),
        ),
        Replacement(
            label="single-pass bounded-concurrency previewPipelineReduction",
            old=(
                "                        const metrics: FileMetric[] = [];\n"
                "                        const folderLineCounts = new Map<string, number>();\n\n"
                "                        for (const rel of relFiles) {\n"
                "                            try {\n"
                "                                let src = await fs.promises.readFile(path.join(rootPath, rel), 'utf8');\n"
                "                                if (shouldCleanNotebooks && NotebookCleanerService.isNotebookFile(rel)) {\n"
                "                                    src = NotebookCleanerService.cleanNotebook(src);\n"
                "                                }\n"
                "                                const folder = path.dirname(rel);\n"
                "                                folderLineCounts.set(folder, (folderLineCounts.get(folder) || 0) + SkeletonizerService.countLines(src));\n"
                "                            } catch {}\n"
                "                        }\n\n"
                "                        for (const rel of relFiles) {\n"
                "                            try {\n"
                "                                const src = await fs.promises.readFile(path.join(rootPath, rel), 'utf8');\n"
                "                                const linesBefore = SkeletonizerService.countLines(src);\n"
                "                                const bytesBefore = Buffer.byteLength(src, 'utf8');\n"
                "                                const ext = path.extname(rel);\n"
                "                                const folder = path.dirname(rel);\n\n"
                "                                let transformed = src;\n"
                "                                if (shouldCleanNotebooks && NotebookCleanerService.isNotebookFile(rel)) {\n"
                "                                    transformed = NotebookCleanerService.cleanNotebook(transformed);\n"
                "                                }\n"
                "                                if (tOpts.skeletonize && skeletonMode !== 'none') {\n"
                "                                    const shouldSkel = skeletonMode !== 'medium' || (folderLineCounts.get(folder) || 0) > 200;\n"
                "                                    if (shouldSkel) {\n"
                "                                        transformed = SkeletonizerService.skeletonizeCode(transformed, ext, skeletonMode);\n"
                "                                    }\n"
                "                                }\n\n"
                "                                const linesAfter = SkeletonizerService.countLines(transformed);\n"
                "                                const bytesAfter = Buffer.byteLength(transformed, 'utf8');\n\n"
                "                                metrics.push({\n"
                "                                    relPath: rel,\n"
                "                                    linesBefore,\n"
                "                                    linesAfter,\n"
                "                                    bytesBefore,\n"
                "                                    bytesAfter,\n"
                "                                    modified: transformed !== src\n"
                "                                });\n"
                "                            } catch {}\n"
                "                        }"
            ),
            new=(
                "                        const metrics: FileMetric[] = [];\n"
                "                        const folderLineCounts = new Map<string, number>();\n\n"
                "                        const loadedFiles = await mapWithConcurrency(relFiles, 24, async (rel) => {\n"
                "                            try {\n"
                "                                const src = await fs.promises.readFile(path.join(rootPath, rel), 'utf8');\n"
                "                                const cleaned = (shouldCleanNotebooks && NotebookCleanerService.isNotebookFile(rel))\n"
                "                                    ? NotebookCleanerService.cleanNotebook(src)\n"
                "                                    : src;\n"
                "                                return {\n"
                "                                    rel,\n"
                "                                    src,\n"
                "                                    cleaned,\n"
                "                                    cleanedLines: SkeletonizerService.countLines(cleaned),\n"
                "                                    ok: true\n"
                "                                };\n"
                "                            } catch {\n"
                "                                return { rel, src: '', cleaned: '', cleanedLines: 0, ok: false };\n"
                "                            }\n"
                "                        });\n\n"
                "                        for (const item of loadedFiles) {\n"
                "                            if (!item.ok) continue;\n"
                "                            const folder = path.dirname(item.rel);\n"
                "                            folderLineCounts.set(folder, (folderLineCounts.get(folder) || 0) + item.cleanedLines);\n"
                "                        }\n\n"
                "                        for (const item of loadedFiles) {\n"
                "                            if (!item.ok) continue;\n"
                "                            const linesBefore = SkeletonizerService.countLines(item.src);\n"
                "                            const bytesBefore = Buffer.byteLength(item.src, 'utf8');\n"
                "                            const ext = path.extname(item.rel);\n"
                "                            const folder = path.dirname(item.rel);\n\n"
                "                            let transformed = item.cleaned;\n"
                "                            if (tOpts.skeletonize && skeletonMode !== 'none') {\n"
                "                                const shouldSkel = skeletonMode !== 'medium' || (folderLineCounts.get(folder) || 0) > 200;\n"
                "                                if (shouldSkel) {\n"
                "                                    transformed = SkeletonizerService.skeletonizeCode(transformed, ext, skeletonMode);\n"
                "                                }\n"
                "                            }\n\n"
                "                            const linesAfter = SkeletonizerService.countLines(transformed);\n"
                "                            const bytesAfter = Buffer.byteLength(transformed, 'utf8');\n\n"
                "                            metrics.push({\n"
                "                                relPath: item.rel,\n"
                "                                linesBefore,\n"
                "                                linesAfter,\n"
                "                                bytesBefore,\n"
                "                                bytesAfter,\n"
                "                                modified: transformed !== item.src\n"
                "                            });\n"
                "                        }"
            ),
        ),
    ],
}

WHOLE_FILE_UPGRADES = {
    FILE_SCANNER_REL: (
        "private async traverse(currentPath: string, results: string[]): Promise<void>",
        "private async traverseDir(dirPath: string, results: string[]): Promise<void>",
        FILE_SCANNER_NEW_TS,
    ),
    WEBVIEW_REL: (
        'id="optCleanNotebooks" checked',
        "version-pill\">v1.2.3",
        WEBVIEW_NEW_TS,
    ),
}


# ---------------------------------------------------------------------------
# Comprehensive Node.js verification harness (UI + perf + regressions + XSS)
# ---------------------------------------------------------------------------

NODE_TEST_SCRIPT = r"""
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const crypto = require('crypto');
const Module = require('module');

const targetRoot = process.argv[2];
const artifactDir = process.argv[3];

const results = [];
let activeMockHome = artifactDir;
const originalHomedir = os.homedir;
const originalLoad = Module._load;

const registeredCommands = new Map();
const statusBarItem = { text: '', tooltip: '', command: '', show() {}, hide() {}, dispose() {} };
let activeTextEditor = undefined;
let workspaceFolders = [];
let editorChangeListener = undefined;
let lastWebviewMessageHandler = undefined;
let postedWebviewMessages = [];
let webviewDisposeListener = undefined;
const errorMessages = [];
const noopDisposable = { dispose() {} };

const mockVscode = {
    StatusBarAlignment: { Left: 1, Right: 2 },
    ViewColumn: { One: 1 },
    ProgressLocation: { Notification: 15 },
    Uri: {
        file(p) { return { fsPath: p, path: p, scheme: 'file' }; },
        joinPath(base, ...segs) { const j = path.join(base.fsPath, ...segs); return { fsPath: j, path: j, scheme: base.scheme || 'file' }; }
    },
    window: {
        get activeTextEditor() { return activeTextEditor; },
        set activeTextEditor(v) { activeTextEditor = v; },
        createStatusBarItem() { return statusBarItem; },
        onDidChangeActiveTextEditor(cb) { editorChangeListener = cb; return noopDisposable; },
        createWebviewPanel() {
            postedWebviewMessages = [];
            return {
                reveal() {},
                dispose() { if (webviewDisposeListener) { const fn = webviewDisposeListener; webviewDisposeListener = undefined; fn(); } },
                onDidDispose(cb) { webviewDisposeListener = cb; return noopDisposable; },
                webview: {
                    cspSource: 'vscode-webview:',
                    html: '',
                    onDidReceiveMessage(cb) { lastWebviewMessageHandler = cb; return noopDisposable; },
                    postMessage(msg) { postedWebviewMessages.push(msg); return Promise.resolve(true); }
                }
            };
        },
        withProgress(_opts, task) { return Promise.resolve().then(() => task()); },
        showInformationMessage() { return Promise.resolve(undefined); },
        showErrorMessage(msg) { errorMessages.push(msg); return Promise.resolve(undefined); },
        showQuickPick() { return Promise.resolve(undefined); },
        showInputBox() { return Promise.resolve(undefined); },
        showOpenDialog() { return Promise.resolve(undefined); }
    },
    workspace: {
        get workspaceFolders() { return workspaceFolders; },
        set workspaceFolders(v) { workspaceFolders = v; },
        getWorkspaceFolder(uri) {
            const target = path.resolve(uri.fsPath);
            for (const f of workspaceFolders) {
                const root = path.resolve(f.uri.fsPath);
                const rel = path.relative(root, target);
                if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return f;
            }
            return undefined;
        },
        createFileSystemWatcher() { return { onDidChange() { return noopDisposable; }, onDidCreate() { return noopDisposable; }, onDidDelete() { return noopDisposable; }, dispose() {} }; },
        onDidSaveTextDocument() { return noopDisposable; }
    },
    commands: {
        registerCommand(id, fn) { registeredCommands.set(id, fn); return noopDisposable; },
        executeCommand() { return Promise.resolve(undefined); }
    },
    env: { openExternal() { return Promise.resolve(true); } }
};

Module._load = function (request, parent, isMain) {
    if (request === 'vscode') return mockVscode;
    return originalLoad.call(this, request, parent, isMain);
};
os.homedir = () => activeMockHome;

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function makeSubdir(name) { const d = path.join(artifactDir, name); fs.mkdirSync(d, { recursive: true }); return d; }
function findSingleChildDir(parentDir) {
    const entries = fs.readdirSync(parentDir, { withFileTypes: true }).filter(e => e.isDirectory());
    assert.strictEqual(entries.length, 1);
    return path.join(parentDir, entries[0].name);
}

async function runTest(name, fn) {
    const t0 = Date.now();
    try {
        await fn();
        results.push({ name, passed: true, durationMs: Date.now() - t0, error: null });
    } catch (err) {
        results.push({ name, passed: false, durationMs: Date.now() - t0, error: String(err && err.stack ? err.stack : err) });
    }
}

function makeMockElement(id) {
    const cls = new Set();
    const attrs = {};
    const listeners = {};
    return {
        id,
        value: '',
        checked: false,
        indeterminate: false,
        disabled: false,
        textContent: '',
        innerHTML: '',
        style: {},
        children: [],
        parentNode: null,
        classList: {
            add(c) { cls.add(c); },
            remove(c) { cls.delete(c); },
            contains(c) { return cls.has(c); },
            toggle(c, force) {
                if (force === undefined) {
                    if (cls.has(c)) { cls.delete(c); return false; }
                    cls.add(c); return true;
                }
                if (force) cls.add(c); else cls.delete(c);
                return Boolean(force);
            }
        },
        setAttribute(k, v) { attrs[k] = String(v); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
        addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
        click() { (listeners.click || []).forEach(fn => fn({ target: this })); },
        appendChild(ch) { ch.parentNode = this; this.children.push(ch); return ch; },
        removeChild(ch) { const idx = this.children.indexOf(ch); if (idx !== -1) this.children.splice(idx, 1); ch.parentNode = null; }
    };
}

(async () => {
    try {
        const outDir = path.join(targetRoot, 'out');
        const { mapWithConcurrency } = require(path.join(outDir, 'core', 'concurrency.js'));
        const { FileScanner } = require(path.join(outDir, 'services', 'FileScanner.js'));
        const { NotebookCleanerService } = require(path.join(outDir, 'services', 'NotebookCleanerService.js'));
        const { PurificationService } = require(path.join(outDir, 'services', 'PurificationService.js'));
        const { SkeletonizerService } = require(path.join(outDir, 'services', 'SkeletonizerService.js'));
        const { ClassicExportPipeline } = require(path.join(outDir, 'services', 'ClassicExportPipeline.js'));
        const { MergeExportPipeline } = require(path.join(outDir, 'services', 'MergeExportPipeline.js'));
        const { getWebviewContent } = require(path.join(outDir, 'webviewContent.js'));
        const { getMergeWebviewContent } = require(path.join(outDir, 'mergeWebviewContent.js'));
        const { VaultSplitter } = require(path.join(outDir, 'services', 'VaultSplitter.js'));
        const { VaultMerger } = require(path.join(outDir, 'services', 'VaultMerger.js'));
        const { MermaidFixer } = require(path.join(outDir, 'services', 'MermaidFixer.js'));
        const { QuizValidator } = require(path.join(outDir, 'services', 'QuizValidator.js'));
        const { FileRenamer } = require(path.join(outDir, 'services', 'FileRenamer.js'));
        const { SelectionStateManager } = require(path.join(outDir, 'services', 'SelectionStateManager.js'));
        const { EmojiPurgeService } = require(path.join(outDir, 'emojiPurgeService.js'));
        const extension = require(path.join(outDir, 'extension.js'));

        await runTest('mapWithConcurrency preserves order, caps workers, propagates errors', async () => {
            assert.deepStrictEqual(await mapWithConcurrency([], 4, async x => x), []);
            let active = 0;
            let peak = 0;
            const input = Array.from({ length: 30 }, (_, i) => i);
            const out = await mapWithConcurrency(input, 5, async (n) => {
                active++;
                if (active > peak) peak = active;
                await new Promise(r => setTimeout(r, (30 - n) % 4));
                active--;
                return n * 10;
            });
            assert.ok(peak <= 5, `Peak concurrency ${peak} exceeded limit 5`);
            assert.deepStrictEqual(out, input.map(n => n * 10));
            let threw = false;
            try {
                await mapWithConcurrency([1, 2, 3], 2, async x => { if (x === 2) throw new Error('boom'); return x; });
            } catch (e) {
                threw = /boom/.test(String(e));
            }
            assert.strictEqual(threw, true);
        });

        await runTest('FileScanner withFileTypes is deterministic, excludes checkpoints, ignores symlink loops/broken links', async () => {
            const d = makeSubdir('scan_ws');
            fs.mkdirSync(path.join(d, 'src', 'nested'), { recursive: true });
            fs.mkdirSync(path.join(d, '.ipynb_checkpoints'), { recursive: true });
            fs.writeFileSync(path.join(d, 'b.ts'), 'export const b = 1;\n');
            fs.writeFileSync(path.join(d, 'a.ipynb'), '{"cells":[],"metadata":{},"nbformat":4,"nbformat_minor":4}');
            fs.writeFileSync(path.join(d, 'src', 'nested', 'c.py'), 'print(1)\n');
            fs.writeFileSync(path.join(d, '.ipynb_checkpoints', 'a-checkpoint.ipynb'), '{}');
            try {
                fs.symlinkSync(d, path.join(d, 'src', 'loop_link'), 'dir');
                fs.symlinkSync(path.join(d, 'does_not_exist.ts'), path.join(d, 'broken.ts'));
            } catch {}

            const scanner = new FileScanner(new Set(['.ts', '.py', '.ipynb']), new Set(['README']), new Set(['.git', '.ipynb_checkpoints']));
            const found = (await scanner.scan([d])).map(p => path.relative(d, p).replace(/\\/g, '/'));
            assert.deepStrictEqual(found, ['a.ipynb', 'b.ts', 'src/nested/c.py']);
        });

        const BASE64_SENTINEL = 'iVBORw0KGgoAAAANSUhEUgAAFAKE_' + 'Z'.repeat(1024);
        const PIP_SENTINEL = 'Collecting numpy==2.2.0 cached log 12345';
        const rawNb = JSON.stringify({
            cells: [
                { cell_type: 'code', execution_count: 3, metadata: { colab: { height: 200 } }, outputs: [{ output_type: 'stream', name: 'stdout', text: [PIP_SENTINEL + '\n'] }, { output_type: 'display_data', data: { 'image/png': BASE64_SENTINEL }, metadata: {} }], source: ['!pip install numpy\n', 'import numpy as np\n'] }
            ],
            metadata: { widgets: { x: 1 }, kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' } },
            nbformat: 4,
            nbformat_minor: 4
        }, null, 2);

        await runTest('NotebookCleanerService + PurificationService + SkeletonizerService remain rock solid', () => {
            const clean = NotebookCleanerService.cleanNotebook(rawNb);
            assert.ok(!clean.includes(BASE64_SENTINEL) && !clean.includes(PIP_SENTINEL));
            assert.ok(clean.includes('!pip install numpy'));
            const parsed = JSON.parse(clean);
            assert.strictEqual(parsed.cells[0].execution_count, null);
            assert.deepStrictEqual(parsed.cells[0].outputs, []);
            assert.strictEqual(NotebookCleanerService.cleanNotebook(clean), clean);
            const pur = PurificationService.filterFilesForExport(['nb.ipynb', 'sub/.ipynb_checkpoints/x.ipynb', 'a.ts', 'a.js', 'prices.md', 'README.md']);
            assert.deepStrictEqual(pur.kept.sort(), ['a.ts', 'nb.ipynb', 'prices.md']);
            assert.strictEqual(SkeletonizerService.skeletonizeCode(clean, '.ipynb', 'full'), clean);
        });

        // Concurrent 50-file export + medium-mode single-pass verification
        const wsExport = makeSubdir('export_ws');
        fs.mkdirSync(path.join(wsExport, 'mixed'), { recursive: true });
        fs.mkdirSync(path.join(wsExport, 'bulk'), { recursive: true });
        fs.mkdirSync(path.join(wsExport, 'mixed', '.ipynb_checkpoints'), { recursive: true });
        const bigOutNb = JSON.stringify({
            cells: [{ cell_type: 'code', execution_count: 1, metadata: {}, outputs: [{ output_type: 'stream', name: 'stdout', text: Array.from({ length: 350 }, (_, i) => `row ${i}\n`) }], source: ['print("hi")\n'] }],
            metadata: {}, nbformat: 4, nbformat_minor: 4
        }, null, 2);
        const helperTs = 'export function compute(x: number): number {\n' + Array.from({ length: 35 }, (_, i) => `  const v${i} = x + ${i};`).join('\n') + '\n  return v34;\n}\n';
        fs.writeFileSync(path.join(wsExport, 'mixed', 'big.ipynb'), bigOutNb, 'utf8');
        fs.writeFileSync(path.join(wsExport, 'mixed', 'helper.ts'), helperTs, 'utf8');
        fs.writeFileSync(path.join(wsExport, 'mixed', '.ipynb_checkpoints', 'big-checkpoint.ipynb'), bigOutNb, 'utf8');
        const allRels = ['mixed/big.ipynb', 'mixed/helper.ts', 'mixed/.ipynb_checkpoints/big-checkpoint.ipynb'];
        for (let i = 0; i < 48; i++) {
            const rel = `bulk/mod_${String(i).padStart(2, '0')}.ts`;
            fs.writeFileSync(path.join(wsExport, rel), `export const val${i} = ${i};\n`, 'utf8');
            allRels.push(rel);
        }
        const rawNbHash = sha256(fs.readFileSync(path.join(wsExport, 'mixed', 'big.ipynb')));
        const allAbs = allRels.map(r => path.join(wsExport, r));

        activeMockHome = makeSubdir('home_classic_clean');
        await new ClassicExportPipeline().execute(allAbs, wsExport, {
            purify: true, removeMarkdown: true, removeLockfiles: true,
            skeletonize: true, skeletonMode: 'medium', cleanNotebooks: true
        });
        const classicCleanDir = findSingleChildDir(path.join(activeMockHome, 'Downloads'));

        activeMockHome = makeSubdir('home_classic_raw');
        await new ClassicExportPipeline().execute(allAbs, wsExport, {
            purify: true, removeMarkdown: true, removeLockfiles: true,
            skeletonize: true, skeletonMode: 'medium', cleanNotebooks: false
        });
        const classicRawDir = findSingleChildDir(path.join(activeMockHome, 'Downloads'));

        activeMockHome = makeSubdir('home_merge');
        await new MergeExportPipeline().execute(allAbs, wsExport, 'nuclear', 500, {
            purify: true, removeMarkdown: true, removeLockfiles: true,
            skeletonize: false, skeletonMode: 'none', cleanNotebooks: true
        });
        const mergeDir = findSingleChildDir(path.join(activeMockHome, 'Downloads'));

        await runTest('ClassicExportPipeline & MergeExportPipeline handle 50 files, single-pass medium mode & notebook cleaning', () => {
            const structClean = fs.readFileSync(path.join(classicCleanDir, 'project_structure.txt'), 'utf8').split('\n');
            assert.strictEqual(structClean.length, 50);
            assert.ok(!structClean.some(l => l.includes('.ipynb_checkpoints')));
            assert.ok(!fs.readFileSync(path.join(classicCleanDir, 'helper.ts.txt'), 'utf8').includes('Implementation omitted'));
            assert.ok(fs.readFileSync(path.join(classicRawDir, 'helper.ts.txt'), 'utf8').includes('Implementation omitted'));
            const bigClean = JSON.parse(fs.readFileSync(path.join(classicCleanDir, 'big.ipynb.txt'), 'utf8'));
            assert.deepStrictEqual(bigClean.cells[0].outputs, []);
            assert.strictEqual(sha256(fs.readFileSync(path.join(wsExport, 'mixed', 'big.ipynb'))), rawNbHash);

            const mergedAll = fs.readdirSync(mergeDir).filter(f => f.endsWith('.txt')).map(f => fs.readFileSync(path.join(mergeDir, f), 'utf8')).join('\n');
            assert.ok(mergedAll.includes('FILE: mixed/big.ipynb\n   Language: json'));
            assert.ok(!mergedAll.includes('row 250'));
            assert.ok(!mergedAll.includes('big-checkpoint.ipynb'));
        });

        await runTest('webviewContent v1.2.3 UI: XSS safety, all handlers wired, O(N) 1000-file tree perf', () => {
            const evilPath = 'C:\\proj\\a"</script><script>alert(1)</script>';
            const html = getWebviewContent({ cspSource: 'vscode-webview:' }, evilPath);
            assert.strictEqual(getMergeWebviewContent({ cspSource: 'vscode-webview:' }, evilPath), html);
            assert.ok(!html.includes('</script><script>alert(1)'), 'initialPath breakout not escaped');
            assert.ok(html.includes('v1.2.3'));
            for (const reqId of [
                'optPurify', 'optRemoveMarkdown', 'optRemoveLockfiles', 'optSkeletonize', 'skelMode',
                'optCleanNotebooks', 'treeRoot', 'treeSearch', 'matchBadge', 'quizResultsCard',
                'quizResultsContainer', 'renamePreviewCard', 'renamePreviewBody', 'btnExecuteRename',
                'emojiResultsCard', 'emojiResultsBody', 'purifyReportCard', 'purifyReportContent',
                'toastContainer', 'btnPreviewReduction', 'headerSelectedBadge'
            ]) {
                assert.ok(html.includes(`id="${reqId}"`), `Missing DOM id="${reqId}"`);
            }

            const match = html.match(/<script>([\s\S]*?)<\/script>/);
            assert.ok(match, 'Inline script tag missing');
            new vm.Script(match[1], { filename: 'webview.v123.js' });

            const els = {};
            for (const id of [
                'exportWorkspacePath', 'stateControls', 'selectionProfile', 'newProfileName',
                'treeStats', 'headerSelectedBadge', 'headerWorkspaceBadge', 'treeSearch', 'matchBadge',
                'treeRoot', 'optPurify', 'purifySubOptions', 'optRemoveMarkdown', 'optRemoveLockfiles',
                'optCleanNotebooks', 'optSkeletonize', 'skelSubOptions', 'skelMode', 'btnPreviewReduction',
                'exportLimitKB', 'purifyReportCard', 'purifyReportContent', 'quizResultsCard',
                'quizSummaryBadge', 'quizResultsContainer', 'renameDirectory', 'renamePattern',
                'renameFormat', 'btnExecuteRename', 'renamePreviewCard', 'renameCountBadge',
                'renamePreviewBody', 'emojiResultsCard', 'emojiResultsBody', 'toastContainer'
            ]) {
                els[id] = makeMockElement(id);
            }
            els.optPurify.checked = true;
            els.optRemoveMarkdown.checked = true;
            els.optRemoveLockfiles.checked = true;
            els.optCleanNotebooks.checked = true;
            els.optSkeletonize.checked = false;
            els.skelMode.value = 'light';
            els.selectionProfile.value = 'default';
            els.exportLimitKB.value = '500';
            els.renameDirectory.value = '/tmp/rename';

            const posted = [];
            let msgListener = null;
            const folderCbs = [0, 1, 2].map(i => {
                const el = makeMockElement('fcb-' + i);
                el.setAttribute('data-fid', 'folder-' + i);
                el.setAttribute('data-folder-path', i === 0 ? 'dir0' : (i === 1 ? 'dir1' : 'dir0/sub'));
                return el;
            });
            const badgeMap = {
                'badge-folder-0': makeMockElement('badge-folder-0'),
                'badge-folder-1': makeMockElement('badge-folder-1'),
                'badge-folder-2': makeMockElement('badge-folder-2')
            };

            const sandbox = {
                acquireVsCodeApi: () => ({ postMessage: m => posted.push(m) }),
                document: {
                    getElementById: id => els[id] || badgeMap[id] || makeMockElement(id),
                    createElement: tag => makeMockElement(tag),
                    querySelectorAll: sel => sel === '.folder-cb' ? folderCbs : []
                },
                window: { addEventListener: (ev, fn) => { if (ev === 'message') msgListener = fn; } },
                setTimeout: fn => { fn(); return 1; },
                clearTimeout: () => {},
                console
            };
            vm.runInNewContext(match[1], sandbox);

            assert.strictEqual(sandbox.getTransformOptions().cleanNotebooks, true);
            els.optCleanNotebooks.checked = false;
            assert.strictEqual(sandbox.getTransformOptions().cleanNotebooks, false);
            els.optCleanNotebooks.checked = true;

            els.optPurify.checked = false;
            sandbox.syncSubOptions();
            assert.strictEqual(els.optRemoveMarkdown.disabled, true);
            assert.strictEqual(els.optRemoveLockfiles.disabled, true);
            assert.strictEqual(els.skelMode.disabled, true);
            els.optSkeletonize.checked = true;
            sandbox.syncSubOptions();
            assert.strictEqual(els.skelMode.disabled, false);

            // O(N) 1000-file tree benchmark + exact badge check
            const many = [];
            for (let i = 0; i < 500; i++) many.push(`dir0/sub/f_${i}.ts`);
            for (let i = 0; i < 500; i++) many.push(`dir1/nb_${i}.ipynb`);
            const saved = { 'dir0/sub/f_0.ts': false };
            const tStart = Date.now();
            sandbox.renderTree(many, saved);
            const elapsed = Date.now() - tStart;
            assert.ok(elapsed < 500, `1000-file renderTree took too long: ${elapsed}ms`);
            assert.strictEqual(badgeMap['badge-folder-0'].textContent, '499/500');
            assert.strictEqual(badgeMap['badge-folder-2'].textContent, '499/500');
            assert.strictEqual(badgeMap['badge-folder-1'].textContent, '500/500');
            assert.strictEqual(folderCbs[0].indeterminate, true);
            assert.strictEqual(folderCbs[1].checked, true);
            assert.strictEqual(els.headerSelectedBadge.textContent, '999 / 1000 selected');

            // Verify all newly wired message handlers + XSS escaping
            const xss = '<img src=x onerror=alert(1)>';
            msgListener({ data: { command: 'pipelinePreviewReport', report: { mode: 'medium', totalLinesBefore: 1000, totalLinesAfter: 200, linesRemoved: 800, reductionPercentage: 80, filesScanned: 10, filesSkeletonized: 4, filesUnchanged: 5, filesRemoved: 1, markdownRemoved: 0, typeStats: { 'Jupyter Notebook (.ipynb)': { files: 2, before: 900, after: 100 } } } } });
            assert.ok(els.purifyReportContent.innerHTML.includes('80.0%'));
            assert.strictEqual(els.btnPreviewReduction.disabled, false);

            msgListener({ data: { command: 'quizResults', reports: [{ filepath: xss, isValid: false, errors: [[3, xss]], warnings: [], stats: { true_false: 1, multiple_choice: 0, matching: 0 } }] } });
            assert.ok(els.quizResultsContainer.innerHTML.includes('INVALID'));
            assert.ok(!els.quizResultsContainer.innerHTML.includes('<img src=x'));

            msgListener({ data: { command: 'renamePreviewData', mapping: { 'old.md': xss } } });
            assert.ok(els.renamePreviewBody.innerHTML.includes('&lt;img'));
            assert.strictEqual(els.btnExecuteRename.disabled, false);
            sandbox.triggerExecuteRename();
            assert.ok(posted.some(m => m.command === 'executeRename' && m.targetDir === '/tmp/rename'));

            msgListener({ data: { command: 'emojiResults', summary: { filesScanned: 5, filesModified: 1, totalEmojisRemoved: 3, results: [{ relPath: xss, emojiCount: 3, success: true }] } } });
            assert.ok(els.emojiResultsBody.innerHTML.includes('&lt;img'));
            assert.ok(els.emojiResultsBody.innerHTML.includes('Cleaned'));
        });

        await runTest('extension.ts activates cleanly and single-pass previewPipelineReduction matches semantics', async () => {
            const wsStore = new Map();
            const ctx = {
                subscriptions: [],
                extensionUri: mockVscode.Uri.file(targetRoot),
                workspaceState: {
                    get: (k, def) => (wsStore.has(k) ? wsStore.get(k) : def),
                    update: async (k, v) => { wsStore.set(k, v); }
                }
            };
            workspaceFolders = [{ uri: mockVscode.Uri.file(wsExport), name: 'export_ws', index: 0 }];
            extension.activate(ctx);
            await registeredCommands.get('smart-exporter.exportFiles')();

            postedWebviewMessages = [];
            await lastWebviewMessageHandler({ command: 'initWorkspace', path: wsExport });
            const scanMsg = postedWebviewMessages.find(m => m.command === 'scanCompleted');
            assert.strictEqual(scanMsg.files.length, 50);
            assert.ok(!scanMsg.files.some(f => f.includes('.ipynb_checkpoints')));

            postedWebviewMessages = [];
            await lastWebviewMessageHandler({
                command: 'previewPipelineReduction',
                rootPath: wsExport,
                files: allRels,
                transformOpts: { purify: true, removeMarkdown: true, removeLockfiles: true, skeletonize: true, skeletonMode: 'medium', cleanNotebooks: true }
            });
            const rep = postedWebviewMessages.find(m => m.command === 'pipelinePreviewReport').report;
            assert.strictEqual(rep.filesRemoved, 1);
            assert.ok(rep.typeStats['Jupyter Notebook (.ipynb)'].before > rep.typeStats['Jupyter Notebook (.ipynb)'].after);
            assert.strictEqual(rep.typeStats['TypeScript (.ts)'].before, rep.typeStats['TypeScript (.ts)'].after);

            extension.deactivate();
            assert.strictEqual(errorMessages.length, 0);
        });

        await runTest('Existing services smoke checks (zero regressions)', async () => {
            assert.ok(new VaultSplitter().parse('# Chapter 1. A\nx\n## 1. B\ny', [
                { type: 'chapter', pattern: '^#\\s+Chapter\\s+(\\d+)\\.\\s*(.*)', folder_format: 'Chapter {g1}. {g2}', file_format: '00 Introduction.md' },
                { type: 'section', pattern: '^##\\s+(\\d+)\\.\\s*(.*)', folder_format: '', file_format: '{g1}. {g2}.md' }
            ]).length >= 2);
            const vmDir = makeSubdir('vm');
            assert.strictEqual(await new VaultMerger().merge([{ folder: '', filename: 'a.md', content: 'hi' }], vmDir, 'overwrite'), 1);
            assert.ok(new MermaidFixer().transform('```mermaid\ngraph TD\nA[1. Go]\n```').includes('A["1: Go"]'));
            const qf = path.join(makeSubdir('qz'), 'q.md');
            fs.writeFileSync(qf, '---\nsources:\n  - [[X]]\n---\n\n> [!question] Ok?\n>> [!success]- Answer\n>> True\n');
            assert.strictEqual((await new QuizValidator().validateFile(qf)).isValid, true);
            assert.strictEqual(new FileRenamer().generateRegexMapping(['Ch 1 - A.md'], '^Ch (\\d+) - (.*)\\.md$', '{g1}-{g2}.md')['Ch 1 - A.md'], '1-A.md');
            const smDir = makeSubdir('sm');
            const sm = new SelectionStateManager();
            await sm.saveSelection(smDir, { 'x.ts': true }, 'default');
            assert.strictEqual((await sm.toggleFile(smDir, 'x.ts', true, 'default')).included, false);
            assert.strictEqual(EmojiPurgeService.removeEmojis('ok 🚀'), 'ok ');
        });

        fs.writeFileSync(path.join(artifactDir, 'py_manifest.json'), JSON.stringify({
            classicCleanDir,
            mergeDir
        }), 'utf8');
    } catch (err) {
        results.push({ name: '__fatal__', passed: false, durationMs: 0, error: String(err && err.stack ? err.stack : err) });
    } finally {
        Module._load = originalLoad;
        os.homedir = originalHomedir;
    }

    console.log('__TEST_RESULTS_JSON_START__');
    console.log(JSON.stringify(results));
    console.log('__TEST_RESULTS_JSON_END__');
    process.exit(results.some(r => !r.passed) ? 1 : 0);
})();
"""


# ---------------------------------------------------------------------------
# Durability / WAL / Locking Helpers
# ---------------------------------------------------------------------------

def utc_now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def fsync_dir(dir_path: Path) -> None:
    if os.name != "posix":
        return
    fd = os.open(str(dir_path), os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic_write_bytes(target: Path, data: bytes, tx_id: str, mode: Optional[int] = None) -> None:
    tmp_path = target.parent / f"{TEMP_PREFIX}{tx_id}_{uuid.uuid4().hex[:8]}"
    try:
        fd = os.open(str(tmp_path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp_path, 0o644 if mode is None else mode)
        os.replace(tmp_path, target)
        fsync_dir(target.parent)
    except Exception:
        try:
            if tmp_path.exists() or os.path.islink(tmp_path):
                tmp_path.unlink()
                fsync_dir(target.parent)
        except OSError:
            pass
        raise


def detect_eol(text: str) -> str:
    crlf = text.count("\r\n")
    return "\r\n" if crlf > (text.count("\n") - crlf) else "\n"


def norm_lf(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def nearest_existing_dir(p: Path) -> Path:
    cur = p
    while not cur.exists():
        if cur.parent == cur:
            break
        cur = cur.parent
    return cur if cur.is_dir() else cur.parent


def assert_safe_target(root: Path, rel_path: str) -> None:
    rel = Path(rel_path)
    if rel.is_absolute() or ".." in rel.parts:
        raise PreconditionError(f"Unsafe target path: {rel_path}")
    cur = root
    for part in rel.parts:
        cur = cur / part
        if os.path.islink(cur):
            raise PreconditionError(f"Symlink component rejected: {cur}")
    if os.path.commonpath([os.path.realpath(str(root)), os.path.realpath(str(root / rel))]) != os.path.realpath(str(root)):
        raise PreconditionError(f"Target escapes repo root: {rel_path}")


def safe_rmtree(path: Path, symlinks: Optional[List[Path]] = None) -> None:
    for sl in symlinks or []:
        try:
            if os.path.islink(sl):
                os.unlink(sl)
        except OSError:
            pass
    if path.exists():
        shutil.rmtree(path)


class SafeFileLock:
    def __init__(self, txn_dir: Path) -> None:
        self.lock_path = txn_dir / LOCK_FILENAME
        self.txn_dir = txn_dir
        self._fd: Optional[int] = None

    def acquire(self) -> None:
        for _ in range(5):
            self.txn_dir.mkdir(parents=True, exist_ok=True)
            fd = os.open(str(self.lock_path), os.O_RDWR | os.O_CREAT, 0o600)
            try:
                if os.name == "posix":
                    try:
                        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    except BlockingIOError as exc:
                        raise PreconditionError(f"Lock held: {self.lock_path}") from exc
                    try:
                        sp, sf = os.stat(self.lock_path), os.fstat(fd)
                    except FileNotFoundError:
                        os.close(fd)
                        continue
                    if sp.st_ino != sf.st_ino or sp.st_dev != sf.st_dev:
                        os.close(fd)
                        continue
                else:
                    try:
                        os.lseek(fd, 0, os.SEEK_SET)
                        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                    except OSError as exc:
                        raise PreconditionError(f"Lock held: {self.lock_path}") from exc
                self._fd = fd
                return
            except Exception:
                try:
                    os.close(fd)
                except OSError:
                    pass
                raise
        raise PreconditionError(f"Could not acquire lock: {self.lock_path}")

    def release(self, unlink: bool = False) -> None:
        if self._fd is None:
            return
        try:
            if os.name == "posix":
                fcntl.flock(self._fd, fcntl.LOCK_UN)
            else:
                os.lseek(self._fd, 0, os.SEEK_SET)
                msvcrt.locking(self._fd, msvcrt.LK_UNLCK, 1)
        except OSError:
            pass
        try:
            os.close(self._fd)
        except OSError:
            pass
        self._fd = None
        if unlink:
            try:
                if self.lock_path.exists():
                    self.lock_path.unlink()
            except OSError:
                pass


def wal_checksum(payload: Dict[str, Any]) -> str:
    clean = {k: v for k, v in payload.items() if k != "wal_checksum"}
    return sha256_bytes(json.dumps(clean, sort_keys=True, separators=(",", ":")).encode("utf-8"))


def write_wal(wal_path: Path, payload: Dict[str, Any], tx_id: str) -> None:
    d = dict(payload)
    d["updated_at"] = utc_now()
    d["wal_checksum"] = wal_checksum(d)
    atomic_write_bytes(wal_path, json.dumps(d, indent=2, sort_keys=True).encode("utf-8"), tx_id, mode=0o600)


def read_wal(wal_path: Path) -> Dict[str, Any]:
    data = json.loads(wal_path.read_text(encoding="utf-8"))
    if data.get("wal_checksum") != wal_checksum(data):
        raise RecoveryError(f"WAL checksum mismatch: {wal_path}")
    return data


def capture_manifest(repo_root: Path, exclude: Optional[set] = None) -> Dict[str, Dict[str, Any]]:
    ex = exclude or set()
    m: Dict[str, Dict[str, Any]] = {}
    for dp, dns, fns in os.walk(repo_root, followlinks=False):
        dns[:] = sorted(d for d in dns if d not in IGNORE_SCAN_DIRS and not os.path.islink(os.path.join(dp, d)))
        for fn in sorted(fns):
            if fn.startswith(TEMP_PREFIX):
                continue
            full = Path(dp) / fn
            if os.path.islink(full):
                continue
            rel = full.relative_to(repo_root).as_posix()
            if rel in ex:
                continue
            st = full.stat()
            m[rel] = {"sha256": sha256_file(full), "mode": st.st_mode & 0o7777}
    return m


def diff_manifest(a: Dict[str, Dict[str, Any]], b: Dict[str, Dict[str, Any]]) -> List[str]:
    out: List[str] = []
    for k in sorted(set(a) | set(b)):
        if k not in a:
            out.append(f"new: {k}")
        elif k not in b:
            out.append(f"deleted: {k}")
        elif a[k] != b[k]:
            out.append(f"changed: {k}")
    return out


def remove_txn_dir(txn_dir: Path, lock: SafeFileLock) -> None:
    for name in (WAL_FILENAME, BACKUP_DIR_NAME):
        p = txn_dir / name
        if p.is_dir():
            shutil.rmtree(p)
        elif p.exists() or os.path.islink(p):
            p.unlink()
    lock.release(unlink=True)
    try:
        if txn_dir.exists() and not any(txn_dir.iterdir()):
            txn_dir.rmdir()
            fsync_dir(txn_dir.parent)
    except OSError:
        pass


_active_tx: Optional["TxManager"] = None
_in_recovery = False


def _sig_handler(signum: int, _frame: Any) -> None:
    if _in_recovery:
        return
    raise TransactionInterruptedError(f"Interrupted by signal {signum}")


def _atexit_guard() -> None:
    if _active_tx is not None and _active_tx.in_flight:
        try:
            _active_tx.rollback("atexit safety guard")
        except Exception as exc:
            print(f"[FATAL] atexit rollback failed: {exc}", file=sys.stderr)


atexit.register(_atexit_guard)


def rollback_wal(repo_root: Path, txn_dir: Path, wal: Dict[str, Any], reason: str) -> None:
    global _in_recovery
    prev = _in_recovery
    _in_recovery = True
    try:
        wal["state"] = "ROLLING_BACK"
        wal["reason"] = reason
        write_wal(txn_dir / WAL_FILENAME, wal, wal["tx_id"])
        backup_dir = txn_dir / BACKUP_DIR_NAME

        for e in wal["entries"]:
            if e["pre"]["exists"]:
                blob = backup_dir / e["backup_name"]
                if not blob.exists() or sha256_file(blob) != e["pre"]["sha256"]:
                    raise RecoveryError(f"Invalid backup blob for {e['rel_path']}")

        for e in wal["entries"]:
            rel = e["rel_path"]
            assert_safe_target(repo_root, rel)
            t = repo_root / rel
            if e["pre"]["exists"]:
                if t.exists() and sha256_file(t) == e["pre"]["sha256"]:
                    os.chmod(t, e["pre"]["mode"])
                    continue
                data = (backup_dir / e["backup_name"]).read_bytes()
                t.parent.mkdir(parents=True, exist_ok=True)
                atomic_write_bytes(t, data, wal["tx_id"], mode=e["pre"]["mode"])
            elif t.exists() or os.path.islink(t):
                if os.path.islink(t) or sha256_file(t) != e["post"]["sha256"]:
                    raise RecoveryError(f"Refusing to delete unexpected content at {rel}")
                t.unlink()
                fsync_dir(t.parent)

        # Clean orphan temps
        prefix = f"{TEMP_PREFIX}{wal['tx_id']}_"
        for parent in {repo_root / Path(e["rel_path"]).parent for e in wal["entries"]} | {txn_dir}:
            if parent.exists():
                for child in list(parent.iterdir()):
                    if child.name.startswith(prefix) and not child.is_dir():
                        child.unlink()
                fsync_dir(parent)

        for drel in sorted(wal.get("created_dirs", []), key=lambda x: len(Path(x).parts), reverse=True):
            d = repo_root / drel
            if d.exists() and d.is_dir() and not any(d.iterdir()):
                d.rmdir()
                fsync_dir(d.parent)

        for e in wal["entries"]:
            t = repo_root / e["rel_path"]
            if e["pre"]["exists"]:
                if not t.exists() or sha256_file(t) != e["pre"]["sha256"]:
                    raise RecoveryError(f"Rollback hash check failed: {e['rel_path']}")
            elif t.exists() or os.path.islink(t):
                raise RecoveryError(f"Rollback removal check failed: {e['rel_path']}")

        wal["state"] = "ROLLED_BACK"
        write_wal(txn_dir / WAL_FILENAME, wal, wal["tx_id"])
    finally:
        _in_recovery = prev


def recover_if_needed(repo_root: Path) -> str:
    txn_dir = repo_root / TXN_DIR_NAME
    if not txn_dir.exists():
        return "NONE"
    wal_path = txn_dir / WAL_FILENAME
    if not wal_path.exists():
        bdir = txn_dir / BACKUP_DIR_NAME
        if bdir.exists() and any(bdir.iterdir()):
            raise RecoveryError(f"Backup dir exists without WAL: {bdir}")
        lock = SafeFileLock(txn_dir)
        lock.acquire()
        remove_txn_dir(txn_dir, lock)
        return "CLEANED"
    lock = SafeFileLock(txn_dir)
    lock.acquire()
    keep = False
    try:
        wal = read_wal(wal_path)
        st = wal["state"]
        if st in ("COMMITTING", "VERIFYING", "ROLLING_BACK"):
            try:
                rollback_wal(repo_root, txn_dir, wal, f"crash recovery from {st}")
            except Exception:
                keep = True
                raise
            return "ROLLED_BACK"
        if st == "COMMITTED":
            for e in wal["entries"]:
                t = repo_root / e["rel_path"]
                if not t.exists() or sha256_file(t) != e["post"]["sha256"]:
                    keep = True
                    raise RecoveryError(f"COMMITTED WAL post-image mismatch: {e['rel_path']}")
            return "FINALIZED_COMMIT"
        return "CLEANED"
    finally:
        if keep:
            lock.release(unlink=False)
        else:
            remove_txn_dir(txn_dir, lock)


class TxManager:
    def __init__(self, repo_root: Path, tx_id: str) -> None:
        self.repo_root = repo_root
        self.tx_id = tx_id
        self.txn_dir = repo_root / TXN_DIR_NAME
        self.wal_path = self.txn_dir / WAL_FILENAME
        self.backup_dir = self.txn_dir / BACKUP_DIR_NAME
        self.lock = SafeFileLock(self.txn_dir)
        self.wal: Optional[Dict[str, Any]] = None
        self.in_flight = False
        self._keep = False

    def prepare(self, planned: Dict[str, bytes]) -> Tuple[List[str], List[str]]:
        rels = sorted(planned.keys())
        for r in rels:
            assert_safe_target(self.repo_root, r)
        self.lock.acquire()
        if self.wal_path.exists():
            self._keep = True
            self.lock.release(unlink=False)
            raise PreconditionError("Existing WAL present; run --recover first.")
        wal_dev = os.stat(self.txn_dir).st_dev
        for r in rels:
            if os.stat(nearest_existing_dir(self.repo_root / r)).st_dev != wal_dev:
                raise PreconditionError(f"Cross-filesystem target rejected: {r}")
        need = max(10 * 1024 * 1024, 4 * sum(len(v) for v in planned.values()))
        if shutil.disk_usage(self.txn_dir).free < need:
            raise PreconditionError("Insufficient free disk space for WAL backup + commit.")

        self.backup_dir.mkdir(parents=True, exist_ok=True)
        entries: List[Dict[str, Any]] = []
        mod: List[str] = []
        cre: List[str] = []
        for idx, r in enumerate(rels):
            t = self.repo_root / r
            pb = planned[r]
            if t.exists():
                if not t.is_file():
                    raise PreconditionError(f"Target not a regular file: {r}")
                pre_b = t.read_bytes()
                pre_h = sha256_bytes(pre_b)
                bname = f"{idx:04d}.bak"
                atomic_write_bytes(self.backup_dir / bname, pre_b, self.tx_id, mode=0o600)
                if sha256_file(self.backup_dir / bname) != pre_h:
                    raise TxnError(f"Backup hash mismatch: {r}")
                pre = {"exists": True, "sha256": pre_h, "mode": t.stat().st_mode & 0o7777}
                mod.append(r)
            else:
                bname = None
                pre = {"exists": False, "sha256": None, "mode": 0o644}
                cre.append(r)
            entries.append({"rel_path": r, "backup_name": bname, "pre": pre, "post": {"sha256": sha256_bytes(pb), "mode": pre["mode"]}})
        fsync_dir(self.backup_dir)
        self.wal = {"tx_id": self.tx_id, "state": "PREPARED", "created_dirs": [], "entries": entries}
        write_wal(self.wal_path, self.wal, self.tx_id)
        return mod, cre

    def commit(self, planned: Dict[str, bytes]) -> None:
        assert self.wal is not None
        for e in self.wal["entries"]:
            t = self.repo_root / e["rel_path"]
            if e["pre"]["exists"]:
                if not t.exists() or os.path.islink(t) or sha256_file(t) != e["pre"]["sha256"]:
                    raise DriftDetectedError(f"Concurrent edit detected on {e['rel_path']}")
            elif t.exists() or os.path.islink(t):
                raise DriftDetectedError(f"External file created at {e['rel_path']}")

        created_dirs: List[str] = []
        seen = set()
        for e in self.wal["entries"]:
            cur = Path(e["rel_path"]).parent
            chain: List[Path] = []
            while str(cur) not in ("", ".") and not (self.repo_root / cur).exists():
                chain.append(cur)
                cur = cur.parent
            for d in reversed(chain):
                pd = d.as_posix()
                if pd not in seen:
                    seen.add(pd)
                    created_dirs.append(pd)
        self.wal["created_dirs"] = created_dirs
        self.wal["state"] = "COMMITTING"
        self.in_flight = True
        write_wal(self.wal_path, self.wal, self.tx_id)

        for pd in created_dirs:
            d = self.repo_root / pd
            d.mkdir(parents=True, exist_ok=True)
            fsync_dir(d.parent)
        for e in self.wal["entries"]:
            t = self.repo_root / e["rel_path"]
            atomic_write_bytes(t, planned[e["rel_path"]], self.tx_id, mode=e["post"]["mode"])
            if sha256_file(t) != e["post"]["sha256"]:
                raise VerificationError(f"Post-write checksum mismatch on {e['rel_path']}")

        self.wal["state"] = "VERIFYING"
        write_wal(self.wal_path, self.wal, self.tx_id)

    def mark_committed(self) -> None:
        assert self.wal is not None
        self.wal["state"] = "COMMITTED"
        write_wal(self.wal_path, self.wal, self.tx_id)
        self.in_flight = False

    def rollback(self, reason: str) -> None:
        if self.wal is None or self.wal["state"] == "PREPARED":
            self.in_flight = False
            return
        try:
            rollback_wal(self.repo_root, self.txn_dir, self.wal, reason)
            self.in_flight = False
        except Exception:
            self._keep = True
            raise

    def close(self) -> None:
        if self._keep:
            self.lock.release(unlink=False)
        elif self.txn_dir.exists():
            remove_txn_dir(self.txn_dir, self.lock)
        else:
            self.lock.release(unlink=False)


# ---------------------------------------------------------------------------
# Patching, Staging, Verification
# ---------------------------------------------------------------------------

def check_state(repo_root: Path) -> Tuple[str, Dict[str, str]]:
    details: Dict[str, str] = {}
    cp = repo_root / CONCURRENCY_REL
    if not cp.exists():
        details[CONCURRENCY_REL] = "UNPATCHED"
    elif norm_lf(cp.read_text(encoding="utf-8")) == norm_lf(CONCURRENCY_TS):
        details[CONCURRENCY_REL] = "PATCHED"
    else:
        details[CONCURRENCY_REL] = "CONFLICTED"

    for rel, (old_marker, new_marker, new_text) in WHOLE_FILE_UPGRADES.items():
        p = repo_root / rel
        if not p.exists():
            details[rel] = "CONFLICTED (missing)"
            continue
        cur = norm_lf(p.read_text(encoding="utf-8"))
        if cur == norm_lf(new_text):
            details[rel] = "PATCHED"
        elif old_marker in cur and new_marker not in cur:
            details[rel] = "UNPATCHED"
        else:
            details[rel] = "CONFLICTED (unexpected version)"

    for rel, rules in PATCHES.items():
        p = repo_root / rel
        if not p.exists():
            details[rel] = "CONFLICTED (missing)"
            continue
        cur = norm_lf(p.read_text(encoding="utf-8"))
        st = []
        for r in rules:
            nc, oc = cur.count(r.new), cur.count(r.old)
            if nc == 1:
                st.append("PATCHED")
            elif oc == 1 and nc == 0:
                st.append("UNPATCHED")
            else:
                st.append(f"CONFLICTED ({r.label}: old={oc}, new={nc})")
        sset = set(st)
        details[rel] = next(iter(sset)) if len(sset) == 1 else "; ".join(st)

    vals = set(details.values())
    if vals == {"UNPATCHED"}:
        return "UNPATCHED", details
    if vals == {"PATCHED"}:
        return "PATCHED", details
    return "CONFLICTED", details


def apply_to_staging(stage_dir: Path) -> List[str]:
    touched: List[str] = []
    cp = stage_dir / CONCURRENCY_REL
    cp.parent.mkdir(parents=True, exist_ok=True)
    cp.write_text(CONCURRENCY_TS, encoding="utf-8", newline="\n")
    touched.append(CONCURRENCY_REL)

    for rel, (old_marker, new_marker, new_text) in WHOLE_FILE_UPGRADES.items():
        p = stage_dir / rel
        cur = norm_lf(p.read_text(encoding="utf-8"))
        if old_marker not in cur or new_marker in cur:
            raise PatchAnchorError(f"Expected v1.2.2 anchor missing in {rel}")
        p.write_text(new_text, encoding="utf-8", newline="\n")
        touched.append(rel)

    for rel, rules in PATCHES.items():
        p = stage_dir / rel
        raw = p.read_text(encoding="utf-8")
        eol = detect_eol(raw)
        txt = norm_lf(raw)
        for r in rules:
            if txt.count(r.old) != 1 or txt.count(r.new) != 0:
                raise PatchAnchorError(f"Anchor mismatch in {rel}: {r.label}")
            txt = txt.replace(r.old, r.new, 1)
        p.write_bytes((txt.replace("\n", eol) if eol != "\n" else txt).encode("utf-8"))
        touched.append(rel)
    return touched


def verify_target(target_root: Path, node_bin: str, prefix: str) -> List[Dict[str, Any]]:
    art = Path(tempfile.mkdtemp(prefix="se123_ver_"))
    try:
        hp = art / "verify.js"
        hp.write_text(NODE_TEST_SCRIPT, encoding="utf-8")
        proc = subprocess.run([node_bin, str(hp), str(target_root), str(art)], capture_output=True, text=True, timeout=120)
        s_tag, e_tag = "__TEST_RESULTS_JSON_START__", "__TEST_RESULTS_JSON_END__"
        if s_tag not in proc.stdout or e_tag not in proc.stdout:
            return [{"name": f"{prefix}node harness", "passed": False, "error": proc.stdout + "\n" + proc.stderr}]
        cases = json.loads(proc.stdout.split(s_tag, 1)[1].split(e_tag, 1)[0].strip())
        out = [{"name": prefix + c["name"], "passed": bool(c["passed"]), "durationMs": c.get("durationMs", 0), "error": c.get("error")} for c in cases]

        mp = art / "py_manifest.json"
        if not mp.exists():
            out.append({"name": f"{prefix}python independent JSON audit", "passed": False, "error": "missing manifest"})
            return out
        m = json.loads(mp.read_text(encoding="utf-8"))
        nb_clean = json.loads((Path(m["classicCleanDir"]) / "big.ipynb.txt").read_text(encoding="utf-8"))
        assert nb_clean["cells"][0]["outputs"] == [] and nb_clean["cells"][0]["execution_count"] is None
        merged = "\n".join(p.read_text(encoding="utf-8") for p in Path(m["mergeDir"]).glob("*.txt"))
        assert "FILE: mixed/big.ipynb\n   Language: json" in merged and "row 250" not in merged
        out.append({"name": f"{prefix}python independent JSON & merge audit", "passed": True, "durationMs": 0, "error": None})
        return out
    finally:
        safe_rmtree(art)


def execute_tx(repo_root: Path, before_commit: Optional[Callable[[Path], None]] = None, after_commit: Optional[Callable[[Path], None]] = None) -> Tuple[int, Dict[str, Any]]:
    global _active_tx
    tx_id = f"tx123_{time.strftime('%Y%m%d_%H%M%S', time.gmtime())}_{uuid.uuid4().hex[:6]}"
    rep: Dict[str, Any] = {
        "tx_id": tx_id,
        "repo_root": str(repo_root),
        "status": "FAILED",
        "started_at": utc_now(),
        "modified_files": [],
        "created_files": [],
        "unrelated_unchanged": 0,
        "tests": [],
        "errors": [],
        "atomicity_disclosure": ATOMICITY_DISCLOSURE,
    }
    stage_dir: Optional[Path] = None
    symlinks: List[Path] = []
    tx: Optional[TxManager] = None

    prev_int, prev_term = signal.getsignal(signal.SIGINT), signal.getsignal(signal.SIGTERM)
    signal.signal(signal.SIGINT, _sig_handler)
    signal.signal(signal.SIGTERM, _sig_handler)
    try:
        recover_if_needed(repo_root)
        node_bin = shutil.which("node")
        tsc_js = repo_root / "node_modules" / "typescript" / "bin" / "tsc"
        if not node_bin or not tsc_js.exists():
            raise PreconditionError("Missing node or repo-local TypeScript compiler.")

        state, details = check_state(repo_root)
        if state == "PATCHED":
            rep["status"] = "ALREADY_PATCHED"
            return 0, rep
        if state == "CONFLICTED":
            rep["status"] = "ABORTED"
            rep["errors"].append(json.dumps(details, indent=2))
            return 1, rep

        stage_dir = Path(tempfile.mkdtemp(prefix="se123_stage_"))
        for fn in ("package.json", "package-lock.json", "tsconfig.json"):
            if (repo_root / fn).exists():
                shutil.copy2(repo_root / fn, stage_dir / fn)
        shutil.copytree(repo_root / "src", stage_dir / "src", ignore=lambda _d, ns: [n for n in ns if n in STAGING_SKIP_SRC_DIRS])
        nm_dst = stage_dir / "node_modules"
        try:
            os.symlink(str(repo_root / "node_modules"), str(nm_dst), target_is_directory=True)
            symlinks.append(nm_dst)
        except OSError:
            shutil.copytree(repo_root / "node_modules", nm_dst)

        touched = apply_to_staging(stage_dir)
        t0 = time.time()
        cp = subprocess.run([node_bin, str(tsc_js), "-p", "./"], cwd=str(stage_dir), capture_output=True, text=True, timeout=120)
        rep["tests"].append({"name": "tsc -p ./", "passed": cp.returncode == 0, "durationMs": int((time.time() - t0) * 1000), "error": (cp.stdout + cp.stderr).strip() or None})
        if cp.returncode != 0:
            raise VerificationError("TypeScript compile failed in staging.")

        stage_tests = verify_target(stage_dir, node_bin, "[staging] ")
        rep["tests"].extend(stage_tests)
        if any(not t["passed"] for t in stage_tests):
            raise VerificationError("Staging verification failed.")

        planned: Dict[str, bytes] = {r: (stage_dir / r).read_bytes() for r in touched}
        for comp in sorted((stage_dir / "out").rglob("*")):
            if comp.is_file():
                rel = comp.relative_to(stage_dir).as_posix()
                nb = comp.read_bytes()
                lp = repo_root / rel
                if not lp.exists() or lp.read_bytes() != nb:
                    planned[rel] = nb

        target_set = set(planned.keys())
        unrelated_before = capture_manifest(repo_root, exclude=target_set)
        rep["unrelated_unchanged"] = len(unrelated_before)

        tx = TxManager(repo_root, tx_id)
        _active_tx = tx
        mod, cre = tx.prepare(planned)
        rep["modified_files"], rep["created_files"] = mod, cre

        if before_commit:
            before_commit(repo_root)
        tx.commit(planned)
        if after_commit:
            after_commit(repo_root)

        unrelated_after = capture_manifest(repo_root, exclude=target_set)
        udiffs = diff_manifest(unrelated_before, unrelated_after)
        if udiffs:
            raise VerificationError(f"Unrelated files altered: {udiffs}")

        live_tests = verify_target(repo_root, node_bin, "[live] ")
        rep["tests"].extend(live_tests)
        if any(not t["passed"] for t in live_tests):
            raise VerificationError("Live verification failed.")

        for r, b in planned.items():
            if sha256_file(repo_root / r) != sha256_bytes(b):
                raise VerificationError(f"Final checksum mismatch: {r}")

        tx.mark_committed()
        rep["status"] = "COMMITTED"
        return 0, rep
    except Exception as exc:
        rep["errors"].append(str(exc))
        if tx is not None:
            was_live = tx.in_flight
            try:
                tx.rollback(str(exc))
                rep["status"] = "ROLLED_BACK" if was_live else "ABORTED"
            except Exception as rexc:
                rep["errors"].append(f"Rollback error: {rexc}")
                rep["status"] = "FAILED"
                return 2, rep
        else:
            rep["status"] = "ABORTED"
        return 1, rep
    finally:
        if tx is not None:
            tx.close()
        _active_tx = None
        if stage_dir is not None:
            safe_rmtree(stage_dir, symlinks)
        signal.signal(signal.SIGINT, prev_int)
        signal.signal(signal.SIGTERM, prev_term)
        rep["finished_at"] = utc_now()


def run_self_test(real_repo: Path) -> int:
    print("Running v1.2.3 transactional engine self-test on disposable repo copies...")
    tmp = Path(tempfile.mkdtemp(prefix="se123_st_"))
    try:
        def clone(name: str) -> Tuple[Path, List[Path]]:
            d = tmp / name
            shutil.copytree(real_repo, d, ignore=lambda _p, ns: [n for n in ns if n in IGNORE_SCAN_DIRS])
            sl: List[Path] = []
            try:
                os.symlink(str(real_repo / "node_modules"), str(d / "node_modules"), target_is_directory=True)
                sl.append(d / "node_modules")
            except OSError:
                shutil.copytree(real_repo / "node_modules", d / "node_modules")
            return d, sl

        r1, s1 = clone("happy")
        try:
            c1, rep1 = execute_tx(r1)
            assert c1 == 0 and rep1["status"] == "COMMITTED", rep1["errors"]
            c2, rep2 = execute_tx(r1)
            assert c2 == 0 and rep2["status"] == "ALREADY_PATCHED"
            print("  [PASS] happy-path commit + idempotency")
        finally:
            safe_rmtree(r1, s1)

        r2, s2 = clone("rollback")
        try:
            before = capture_manifest(r2)
            c3, rep3 = execute_tx(r2, after_commit=lambda _p: (_ for _ in ()).throw(VerificationError("injected")))
            assert c3 == 1 and rep3["status"] == "ROLLED_BACK"
            assert not diff_manifest(before, capture_manifest(r2))
            assert not (r2 / TXN_DIR_NAME).exists()
            print("  [PASS] post-commit failure -> exact byte-for-byte rollback")
        finally:
            safe_rmtree(r2, s2)

        r3, s3 = clone("crash")
        try:
            before = capture_manifest(r3)
            ftx = TxManager(r3, "tx_crash123")
            pl = {"package.json": b'{"broken":true}', CONCURRENCY_REL: b"// partial\n"}
            ftx.prepare(pl)
            ftx.commit(pl)
            (r3 / "src" / "core" / f"{TEMP_PREFIX}tx_crash123_orp").write_bytes(b"orp")
            ftx.lock.release(unlink=False)
            assert recover_if_needed(r3) == "ROLLED_BACK"
            assert not diff_manifest(before, capture_manifest(r3))
            assert not (r3 / TXN_DIR_NAME).exists()
            print("  [PASS] simulated mid-commit crash -> WAL recovery")
        finally:
            safe_rmtree(r3, s3)

        r4, s4 = clone("drift")
        try:
            pkg = r4 / "package.json"
            expected = pkg.read_bytes() + b"\n"
            c4, rep4 = execute_tx(r4, before_commit=lambda _p: pkg.write_bytes(expected))
            assert c4 == 1 and rep4["status"] == "ABORTED"
            assert pkg.read_bytes() == expected
            assert not (r4 / CONCURRENCY_REL).exists()
            print("  [PASS] concurrent drift -> aborted without clobbering user edit")
        finally:
            safe_rmtree(r4, s4)

        return 0
    finally:
        safe_rmtree(tmp)


def verify_vsix(vsix_path: Path) -> None:
    assert vsix_path.exists() and vsix_path.stat().st_size > 0, f"VSIX missing: {vsix_path}"
    with zipfile.ZipFile(vsix_path, "r") as zf:
        names = set(zf.namelist())
        for must in (
            "extension/package.json",
            "extension/out/core/concurrency.js",
            "extension/out/services/NotebookCleanerService.js",
            "extension/out/services/FileScanner.js",
            "extension/out/webviewContent.js",
            "extension/out/extension.js",
        ):
            assert must in names, f"Missing inside VSIX: {must}"
        pkg = json.loads(zf.read("extension/package.json").decode("utf-8"))
        assert pkg["version"] == "1.2.3", f"Expected VSIX version 1.2.3, got {pkg['version']}"
    print(f"[PASS] VSIX verified: {vsix_path.name} ({len(names)} entries, version 1.2.3)")


def print_summary(rep: Dict[str, Any]) -> None:
    passed = sum(1 for t in rep["tests"] if t["passed"])
    failed = sum(1 for t in rep["tests"] if not t["passed"])
    print("=" * 72)
    print(f"SMART EXPORTER v1.2.3 TRANSACTION REPORT [{rep['status']}]")
    print("=" * 72)
    print(f"TX ID: {rep['tx_id']}  |  Tests: {passed} passed, {failed} failed")
    print(f"Modified: {len(rep['modified_files'])}  |  Created: {len(rep['created_files'])}  |  Unrelated unchanged: {rep['unrelated_unchanged']}")
    for t in rep["tests"]:
        print(f"  [{'PASS' if t['passed'] else 'FAIL'}] {t['name']} ({t.get('durationMs', 0)}ms)")
        if t.get("error"):
            print("        " + t["error"].splitlines()[0])
    for e in rep["errors"]:
        print(f"  ! {e}")
    print(f"\nDisclosure: {rep['atomicity_disclosure']}")
    print("=" * 72)


if __name__ == "__main__":
    mode = sys.argv[1]
    repo = Path(sys.argv[2]).resolve()
    if mode == "self-test":
        sys.exit(run_self_test(repo))
    if mode == "apply":
        code, report = execute_tx(repo)
        print_summary(report)
        if len(sys.argv) > 3:
            Path(sys.argv[3]).write_text(json.dumps(report, indent=2), encoding="utf-8")
        sys.exit(code)
    if mode == "verify-vsix":
        verify_vsix(Path(sys.argv[2]).resolve())
        sys.exit(0)
    if mode == "recover":
        print("Recovery status:", recover_if_needed(repo))
        sys.exit(0)
    raise SystemExit(f"Unknown mode: {mode}")
PYEOF

python3 "$SCRIPT" self-test "$REPO" && \
python3 "$SCRIPT" apply "$REPO" "$REPORT" && \
cd "$REPO" && \
printf 'y\n' | npm run package && \
python3 "$SCRIPT" verify-vsix "$REPO/smart-exporter-1.2.3.vsix" && \
code-insiders --install-extension "$REPO/smart-exporter-1.2.3.vsix" --force && \
rm -f "$SCRIPT" && \
echo "DONE: Smart Exporter v1.2.3 built, verified, packaged, and installed in VS Code Insiders. Reload window (Ctrl+Shift+P -> Developer: Reload Window)."
```

If anything fails during staging or live verification, the script automatically restores your repo to its exact `1.2.2` state (including `package.json` and `out/`) and exits non-zero before packaging or installing anything. If killed mid-commit with `SIGKILL`, recover cleanly with:

```bash
python3 /tmp/upgrade_smart_exporter_123.py recover /home/mersel/Documents/Projects/VS_Extension
```