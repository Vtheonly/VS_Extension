"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.MergeExportPipeline = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const vscode = __importStar(require("vscode"));
const PurificationService_1 = require("./PurificationService");
const SkeletonizerService_1 = require("./SkeletonizerService");
const NotebookCleanerService_1 = require("./NotebookCleanerService");
const concurrency_1 = require("../core/concurrency");
class MergeExportPipeline {
    async execute(absPaths, rootPath, mode, limitKB, transformOpts) {
        let relPaths = absPaths.map(p => path.relative(rootPath, p).replace(/\\/g, '/'));
        // 1. Purify export list if enabled
        if (transformOpts?.purify) {
            const result = PurificationService_1.PurificationService.filterFilesForExport(relPaths, {
                removeMarkdown: transformOpts.removeMarkdown,
                removeLockfiles: transformOpts.removeLockfiles,
                removeDumps: true,
            });
            relPaths = result.kept;
        }
        const shouldCleanNotebooks = transformOpts?.cleanNotebooks !== false;
        const projectName = path.basename(rootPath);
        const dateStr = new Date().toISOString().replace(/T/, ' ').replace(/\..+/, '');
        const timestamp = dateStr.replace(/[: ]/g, '-');
        const dstDir = path.join(os.homedir(), 'Downloads', `${projectName}_merged_${timestamp}`);
        if (!fs.existsSync(dstDir)) {
            fs.mkdirSync(dstDir, { recursive: true });
        }
        const fileContents = new Map();
        // Precompute folder line counts for medium mode
        const folderLineCounts = new Map();
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: "Reading & transforming export files...",
            cancellable: false
        }, async () => {
            const readResults = await (0, concurrency_1.mapWithConcurrency)(relPaths, 24, async (rel) => {
                try {
                    let content = await fs.promises.readFile(path.join(rootPath, rel), 'utf8');
                    if (shouldCleanNotebooks && NotebookCleanerService_1.NotebookCleanerService.isNotebookFile(rel)) {
                        content = NotebookCleanerService_1.NotebookCleanerService.cleanNotebook(content);
                    }
                    return { rel, content, lineCount: SkeletonizerService_1.SkeletonizerService.countLines(content), ok: true };
                }
                catch {
                    return { rel, content: '// [Error reading file]', lineCount: 0, ok: false };
                }
            });
            for (const item of readResults) {
                if (item.ok) {
                    const folder = path.dirname(item.rel);
                    folderLineCounts.set(folder, (folderLineCounts.get(folder) || 0) + item.lineCount);
                }
                fileContents.set(item.rel, item.content);
            }
            // Apply Skeletonizer on copy
            if (transformOpts?.skeletonize && transformOpts.skeletonMode !== 'none') {
                for (const [rel, content] of fileContents.entries()) {
                    const ext = path.extname(rel);
                    const folder = path.dirname(rel);
                    const shouldSkel = transformOpts.skeletonMode !== 'medium' || (folderLineCounts.get(folder) || 0) > 200;
                    if (shouldSkel) {
                        const transformed = SkeletonizerService_1.SkeletonizerService.skeletonizeCode(content, ext, transformOpts.skeletonMode);
                        fileContents.set(rel, transformed);
                    }
                }
            }
        });
        let groups;
        if (mode === 'nuclear') {
            groups = new Map([['(entire project)', relPaths]]);
        }
        else if (mode === 'multi') {
            groups = new Map([['(selected folders)', relPaths]]);
        }
        else {
            groups = this.groupByFolder(relPaths);
        }
        const limitBytes = limitKB * 1024;
        let totalOutputFiles = 0;
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: "Writing merged export bundle...",
            cancellable: false
        }, async () => {
            for (const [groupName, groupFiles] of groups.entries()) {
                const blocks = [];
                for (const rel of groupFiles) {
                    const content = fileContents.get(rel) || '';
                    const text = this.buildFileBlock(rel, content);
                    blocks.push({ relPath: rel, text, size: Buffer.byteLength(text, 'utf8') });
                }
                const parts = [[]];
                let currentPartSize = 0;
                for (const block of blocks) {
                    if (currentPartSize + block.size > limitBytes && parts[parts.length - 1].length > 0) {
                        parts.push([]);
                        currentPartSize = 0;
                    }
                    parts[parts.length - 1].push(block);
                    currentPartSize += block.size;
                }
                const totalParts = parts.length;
                const safeGroup = groupName.replace(/[^a-zA-Z0-9_\-.]/g, '_').replace(/_+/g, '_');
                for (let partIdx = 0; partIdx < totalParts; partIdx++) {
                    const partFiles = parts[partIdx];
                    const partRelPaths = partFiles.map(b => b.relPath);
                    const header = this.buildHeader(projectName, [groupName], partIdx + 1, totalParts, dateStr);
                    const treeDiagram = this.buildTreeDiagram(partRelPaths);
                    const fullContent = [
                        header,
                        '',
                        ' FOLDER STRUCTURE',
                        '-------------------',
                        treeDiagram,
                        '',
                        `This file contains the full source code of: ${groupName}`,
                        `Project root: ${rootPath}`,
                        `Total files in this part: ${partFiles.length}`,
                        '',
                        ...partFiles.map(b => b.text),
                        '',
                        `${'='.repeat(72)}`,
                        `End of merged export - ${groupName} - Part ${partIdx + 1} of ${totalParts}`,
                        `${'='.repeat(72)}`,
                    ].join('\n');
                    const fileName = totalParts > 1
                        ? `${safeGroup}_part_${partIdx + 1}.txt`
                        : `${safeGroup}.txt`;
                    await fs.promises.writeFile(path.join(dstDir, fileName), fullContent, 'utf8');
                    totalOutputFiles++;
                }
            }
        });
        vscode.window.showInformationMessage(`Merged ${relPaths.length} files into ${totalOutputFiles} output file(s) -> ${dstDir}`);
        vscode.env.openExternal(vscode.Uri.file(dstDir));
    }
    groupByFolder(relPaths) {
        const groups = new Map();
        for (const p of relPaths) {
            const parts = p.split('/');
            const folder = parts.length > 1 ? parts[0] : '.';
            if (!groups.has(folder)) {
                groups.set(folder, []);
            }
            groups.get(folder).push(p);
        }
        return groups;
    }
    buildHeader(projectName, sourcePaths, partNum, totalParts, dateStr) {
        const sourceLabel = sourcePaths.length === 1
            ? sourcePaths[0]
            : `${sourcePaths.length} paths (${sourcePaths.slice(0, 3).join(', ')}${sourcePaths.length > 3 ? '...' : ''})`;
        const partLabel = totalParts > 1 ? `Part ${partNum} of ${totalParts}` : 'Complete';
        const lines = [
            `+${'='.repeat(70)}+`,
            `|  MERGED CODE EXPORT${' '.repeat(51)}|`,
            `|  Project:  ${(projectName).padEnd(58)}|`,
            `|  Source:   ${(sourceLabel).padEnd(58)}|`,
            `|  Date:     ${(dateStr).padEnd(58)}|`,
            `|  Status:   ${(partLabel).padEnd(58)}|`,
            `+${'='.repeat(70)}+`,
        ];
        return lines.join('\n');
    }
    buildFileBlock(relPath, content) {
        const sep = '='.repeat(72);
        const lang = this.langHint(relPath);
        return [
            '',
            sep,
            ` FILE: ${relPath}`,
            `   Language: ${lang}`,
            sep,
            '',
            content,
        ].join('\n');
    }
    buildTreeDiagram(relativePaths) {
        const root = {};
        for (const p of relativePaths) {
            const parts = p.split('/');
            let cur = root;
            for (let i = 0; i < parts.length; i++) {
                const part = parts[i];
                if (i === parts.length - 1) {
                    cur[part] = null;
                }
                else {
                    if (!cur[part]) {
                        cur[part] = {};
                    }
                    cur = cur[part];
                }
            }
        }
        function render(node, prefix) {
            const lines = [];
            const entries = Object.keys(node).sort((a, b) => {
                const aDir = node[a] !== null;
                const bDir = node[b] !== null;
                if (aDir && !bDir) {
                    return -1;
                }
                if (!aDir && bDir) {
                    return 1;
                }
                return a.localeCompare(b);
            });
            entries.forEach((key, idx) => {
                const isLast = idx === entries.length - 1;
                const connector = isLast ? '\\-- ' : '|-- ';
                const child = node[key];
                if (child !== null) {
                    lines.push(`${prefix}${connector} ${key}/`);
                    const newPrefix = prefix + (isLast ? '    ' : '|   ');
                    lines.push(...render(child, newPrefix));
                }
                else {
                    lines.push(`${prefix}${connector}${key}`);
                }
            });
            return lines;
        }
        return render(root, '').join('\n');
    }
    langHint(filePath) {
        const map = {
            '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.jsx': 'jsx',
            '.py': 'python', '.java': 'java', '.c': 'c', '.cpp': 'cpp',
            '.h': 'c', '.hpp': 'cpp', '.cs': 'csharp', '.go': 'go',
            '.rs': 'rust', '.rb': 'ruby', '.php': 'php', '.swift': 'swift',
            '.kt': 'kotlin', '.scala': 'scala', '.sh': 'bash', '.bash': 'bash',
            '.zsh': 'zsh', '.html': 'html', '.htm': 'html', '.css': 'css',
            '.scss': 'scss', '.sass': 'sass', '.less': 'less', '.xml': 'xml',
            '.yaml': 'yaml', '.yml': 'yaml', '.toml': 'toml', '.json': 'json',
            '.md': 'markdown', '.sql': 'sql', '.r': 'r', '.R': 'r',
            '.lua': 'lua', '.tex': 'latex', '.ipynb': 'json',
        };
        return map[path.extname(filePath).toLowerCase()] || 'text';
    }
}
exports.MergeExportPipeline = MergeExportPipeline;
//# sourceMappingURL=MergeExportPipeline.js.map