"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getWebviewContent = getWebviewContent;
const elImtiyazProfile_1 = require("./core/elImtiyazProfile");
const lightMode_1 = require("./core/lightMode");
function getWebviewContent(webview, defaultWorkspacePath = '') {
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
        .tree-size { font-size: 11px; color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
        .tree-row { min-width: 260px; }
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
            <span class="version-pill">v${require("../package.json").version}</span>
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
                            <strong>Modes</strong>
                            <label class="row"><input type="checkbox" id="projectMode"> El-Imtiyaz</label>
                            <label class="row hidden" id="lightControls"><input type="checkbox" id="lightMode" disabled> <strong>Light Mode</strong></label>
                        </div>
                        <div id="lightHint" class="hidden">
                            <div style="color:var(--muted);font-size:12px">Light Mode keeps files in the lean profile that pass the El-Imtiyaz exclusions. Use Excluded to add files back. Selected files export in full.</div>
                            <details style="margin-top:6px">
                                <summary id="elImtiyazSummary" style="cursor:pointer">El-Imtiyaz exclusions</summary>
                                <div id="elImtiyazList" style="max-height:168px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:12px var(--vscode-editor-font-family,monospace)"></div>
                            </details>
                        </div>
                        <div id="sizeStats" aria-live="polite" style="font-size:12px"></div>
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
                                    <option value="light" selected>Strip functions over 25 lines</option>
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
        var fileSizes = Object.create(null);
        var previousSelection = null;
        var previousOptions = {};
        var leanProfile = new Set(${JSON.stringify([...elImtiyazProfile_1.elImtiyazProfile]).replace(/</g, '\\u003c')});
        var intersectSelection = ${lightMode_1.lightSelection.toString()};
        function chooseLightFiles(files, mode, selected, root) {
            return intersectSelection(files, mode, selected, root, leanProfile);
        }

        function formatBytes(n) {
            if (!Number.isFinite(n)) return 'Unknown';
            if (n < 1024) return n + ' B';
            return n < 1048576 ? (n / 1024).toFixed(2) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
        }

        var savedFilter = 'all';
        var elImtiyazMatches = [];
        function refreshExclusions() {
            if (!byId('projectMode').checked) return;
            var eligible = chooseLightFiles(currentFiles, 'el-imtiyaz', {}, currentScannedRoot);
            elImtiyazMatches = currentFiles.filter(function(f) { return !eligible[f]; });
            byId('elImtiyazList').textContent = elImtiyazMatches.map(function(f) {
                return formatBytes(fileSizes[f]) + '  ' + f;
            }).join('\\n') || 'No matching files in this scan.';
            updateExclusionCount();
        }

        function updateExclusionCount() {
            if (!byId('projectMode').checked) return;
            var excluded = elImtiyazMatches.filter(function(f) { return !selectionMap[f]; }).length;
            byId('elImtiyazSummary').textContent = 'El-Imtiyaz exclusions · ' + elImtiyazMatches.length + ' matches' +
                (previousSelection ? ' · ' + excluded + ' excluded' : '');
        }

        function syncProjectMode() {
            var elImtiyaz = byId('projectMode').checked;
            if (!elImtiyaz) setLightMode(false);
            else refreshExclusions();
            byId('lightControls').classList.toggle('hidden', !elImtiyaz);
            byId('lightHint').classList.toggle('hidden', !elImtiyaz);
            byId('lightMode').disabled = !elImtiyaz || !currentFiles.length;
        }

        function setLightMode(enabled) {
            if (enabled && (!byId('projectMode').checked || !currentFiles.length)) {
                byId('lightMode').checked = false;
                return;
            }
            if (enabled === Boolean(previousSelection)) return;
            if (enabled) {
                if (saveTimer) flushAutoSave();
                previousSelection = serializeSelection();
                savedFilter = activeFilterPill;
            }
            ['optPurify', 'optSkeletonize', 'optCleanNotebooks'].forEach(function(id) {
                var input = byId(id);
                if (enabled) previousOptions[id] = input.checked;
                input.checked = enabled ? false : previousOptions[id];
                input.disabled = enabled;
            });
            syncSubOptions();
            var next = enabled ? chooseLightFiles(currentFiles, 'el-imtiyaz', previousSelection, currentScannedRoot) : previousSelection;
            if (!enabled) previousSelection = null;
            byId('lightMode').checked = enabled;
            byId('btnSelectAll').textContent = enabled ? 'Select all incl. exclusions' : 'All';
            setFilterPill(enabled ? 'selected' : savedFilter, true);
            renderTree(currentFiles, next);
            if (enabled && !getSelectedFiles().length) {
                setFilterPill('excluded');
                showToast('No files remain selected. Check files or folders to include them.', 'warn');
            }
        }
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
            updateExclusionCount();
            var total = currentFiles.length;
            var bytes = 0, kept = 0, missing = 0;
            currentFiles.forEach(function(f) {
                if (!Number.isFinite(fileSizes[f])) { missing++; return; }
                bytes += fileSizes[f];
                if (selectionMap[f]) kept += fileSizes[f];
            });
            var sizes = byId('sizeStats');
            sizes.textContent = formatBytes(kept) + ' selected / ' + formatBytes(bytes) + ' scanned · ' +
                formatBytes(bytes-kept) + ' excluded' + (bytes ? ' (' + Math.round(100*(bytes-kept)/bytes) + '%)' : '') +
                (missing ? ' · ' + missing + ' unknown (omitted from totals)' : '');
            sizes.title = kept + ' / ' + bytes + ' source bytes before formatting';
            byId('lightMode').disabled = !total || !byId('projectMode').checked;
            var selected = 0;
            for (var i = 0; i < total; i++) {
                if (selectionMap[currentFiles[i]]) selected++;
            }
            var label = 'Selected: ' + selected + ' / ' + total + ' files';
            byId('treeStats').textContent = label;
            var hdr = byId('headerSelectedBadge');
            if (hdr) hdr.textContent = selected + ' / ' + total + ' selected · ' + formatBytes(kept);
        }

        function updateFolderCheckStates() {
            var counts = Object.create(null);
            for (var i = 0; i < currentFiles.length; i++) {
                var f = currentFiles[i];
                var isSel = Boolean(selectionMap[f]);
                var slash = f.lastIndexOf('/');
                while (slash !== -1) {
                    var dp = f.slice(0, slash);
                    if (!counts[dp]) counts[dp] = { total: 0, checked: 0, bytes: 0, kept: 0, missing: 0 };
                    if (Number.isFinite(fileSizes[f])) {
                        counts[dp].bytes += fileSizes[f];
                        if (isSel) counts[dp].kept += fileSizes[f];
                    } else counts[dp].missing++;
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
                var size = byId('size-' + fcb.getAttribute('data-fid'));
                size.textContent = formatBytes(c.kept) + ' / ' + formatBytes(c.bytes) + (c.missing ? ' + ?' : '');
                size.title = c.kept + ' selected / ' + c.bytes + ' scanned bytes · ' + c.missing + ' unknown';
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
                    '<span class="tree-size" id="size-', fid, '"></span>',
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
                    '<span class="tree-size" title="', Number.isFinite(fileSizes[f]) ? fileSizes[f] + ' bytes' : 'Unknown', '">', formatBytes(fileSizes[f]), '</span>',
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
            refreshExclusions();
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

        function setFilterPill(pill, deferRender) {
            activeFilterPill = pill;
            var pills = document.querySelectorAll('[data-pill]');
            for (var i = 0; i < pills.length; i++) {
                pills[i].classList.toggle('active', pills[i].getAttribute('data-pill') === pill);
            }
            if (!deferRender) applyTreeFilter();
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
            if (previousSelection) return;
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
            if (previousSelection) return;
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
            // The Selected view contains only checked files, even under mixed parents.
            var checked = previousSelection && activeFilterPill === 'selected' ? false : Boolean(folderCb.checked);
            var folderPath = folderCb.getAttribute('data-folder-path') || '';
            var prefix = folderPath === '' ? '' : folderPath + '/';
            for (var i = 0; i < currentFiles.length; i++) {
                var f = currentFiles[i];
                if (previousSelection && activeFilterPill === 'selected' && !selectionMap[f]) continue;
                if (folderPath === '' || f.indexOf(prefix) === 0) {
                    selectionMap[f] = checked;
                }
            }
            var cbs = document.querySelectorAll('.file-cb');
            for (var j = 0; j < cbs.length; j++) {
                var v = cbs[j].value;
                if (folderPath === '' || v.indexOf(prefix) === 0) cbs[j].checked = Boolean(selectionMap[v]);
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
            if (previousSelection && (!custom || Array.from(byId('selectionProfile').options).some(function(o) { return o.value === custom; }))) {
                showToast('Enter a new profile name to save this temporary selection.', 'warn');
                return;
            }
            var profile = custom || byId('selectionProfile').value || 'default';
            if (custom) input.value = '';
            vscode.postMessage({
                keepActive: Boolean(previousSelection),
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

        bind('projectMode', 'change', syncProjectMode);
        bind('lightMode', 'change', function () { setLightMode(this.checked); });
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
                    if (currentScannedRoot && currentScannedRoot !== msg.rootPath) {
                        byId('projectMode').checked = false;
                        syncProjectMode();
                    }
                    var keepLight = previousSelection && currentScannedRoot === msg.rootPath &&
                        (msg.activeProfile || 'default') === byId('selectionProfile').value;
                    if (!keepLight) setLightMode(false);
                    fileSizes = Object.assign(Object.create(null), msg.fileSizes);
                    currentScannedRoot = msg.rootPath;
                    currentFiles = msg.files || [];
                    updateWorkspaceBadge(msg.rootPath);
                    populateProfiles(msg.profiles, msg.activeProfile);
                    if (keepLight) {
                        var defaults = chooseLightFiles(currentFiles, 'el-imtiyaz', msg.savedSelection || {}, currentScannedRoot);
                        currentFiles.forEach(function(f) {
                            if (!Object.prototype.hasOwnProperty.call(selectionMap, f)) {
                                selectionMap[f] = defaults[f];
                                previousSelection[f] = !msg.savedSelection || msg.savedSelection[f] !== false;
                            }
                        });
                    }
                    renderTree(currentFiles, keepLight ? selectionMap : msg.savedSelection);
                    break;

                case 'profilesUpdated':
                    populateProfiles(msg.profiles, msg.activeProfile);
                    break;

                case 'selectionLoaded':
                    setLightMode(false);
                    fileSizes = Object.assign(Object.create(null), msg.fileSizes);
                    if (msg.files) currentFiles = msg.files;
                    renderTree(currentFiles, msg.selection);
                    showToast('Profile loaded.', 'ok');
                    break;

                case 'selectionSynced':
                    if (msg.rootPath !== currentScannedRoot) break;
                    var currentProf = byId('selectionProfile').value || 'default';
                    if (msg.profile && msg.profile !== currentProf) break;
                    Object.assign(fileSizes, msg.fileSizes);
                    var synced = msg.selection || {};
                    if (previousSelection) {
                        Object.assign(previousSelection, synced);
                        Object.keys(msg.fileSizes || {}).forEach(function(f) {
                            if (!currentFiles.includes(f) && synced[f]) currentFiles.push(f);
                            selectionMap[f] = Boolean(synced[f]);
                        });
                        renderTree(currentFiles, selectionMap);
                        break;
                    }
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
//# sourceMappingURL=webviewContent.js.map