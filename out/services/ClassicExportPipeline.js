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
exports.ClassicExportPipeline = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const vscode = __importStar(require("vscode"));
const PurificationService_1 = require("./PurificationService");
const SkeletonizerService_1 = require("./SkeletonizerService");
const NotebookCleanerService_1 = require("./NotebookCleanerService");
const concurrency_1 = require("../core/concurrency");
class ClassicExportPipeline {
    async execute(files, rootPath, transformOpts) {
        let exportRelPaths = files.map(f => path.relative(rootPath, f).replace(/\\/g, '/'));
        // 1. Purify export bundle if enabled
        if (transformOpts?.purify) {
            const result = PurificationService_1.PurificationService.filterFilesForExport(exportRelPaths, {
                removeMarkdown: transformOpts.removeMarkdown,
                removeLockfiles: transformOpts.removeLockfiles,
                removeDumps: true,
            });
            exportRelPaths = result.kept;
        }
        const shouldCleanNotebooks = transformOpts?.cleanNotebooks !== false;
        const homeDir = os.homedir();
        const projectName = path.basename(rootPath);
        const timestamp = new Date().toISOString()
            .replace(/T/, '_')
            .replace(/\..+/, '')
            .replace(/:/g, '-');
        const dstDir = path.join(homeDir, 'Downloads', `${projectName}_${timestamp}`);
        if (!fs.existsSync(dstDir)) {
            fs.mkdirSync(dstDir, { recursive: true });
        }
        const basenameMap = new Map();
        for (const rel of exportRelPaths) {
            const base = path.basename(rel);
            if (!basenameMap.has(base)) {
                basenameMap.set(base, []);
            }
            basenameMap.get(base).push(rel);
        }
        const projectStructureLines = [];
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: "Exporting files...",
            cancellable: false
        }, async () => {
            const prepared = await (0, concurrency_1.mapWithConcurrency)(exportRelPaths, 24, async (rel) => {
                const srcPath = path.join(rootPath, rel);
                try {
                    let content = await fs.promises.readFile(srcPath, 'utf8');
                    if (shouldCleanNotebooks && NotebookCleanerService_1.NotebookCleanerService.isNotebookFile(rel)) {
                        content = NotebookCleanerService_1.NotebookCleanerService.cleanNotebook(content);
                    }
                    return { rel, content, lineCount: SkeletonizerService_1.SkeletonizerService.countLines(content), ok: true };
                }
                catch {
                    return { rel, content: '// [Error reading file]', lineCount: 0, ok: false };
                }
            });
            const preparedByRel = new Map();
            const folderLineCounts = new Map();
            for (const item of prepared) {
                preparedByRel.set(item.rel, item);
                if (item.ok && transformOpts?.skeletonize && transformOpts.skeletonMode === 'medium') {
                    const folder = path.dirname(item.rel);
                    folderLineCounts.set(folder, (folderLineCounts.get(folder) || 0) + item.lineCount);
                }
            }
            const writeTasks = [];
            for (const [basename, relPaths] of basenameMap.entries()) {
                for (const rel of relPaths) {
                    const entry = preparedByRel.get(rel);
                    let content = entry.content;
                    if (entry.ok && transformOpts?.skeletonize && transformOpts.skeletonMode !== 'none') {
                        const ext = path.extname(rel);
                        const folder = path.dirname(rel);
                        const shouldSkel = transformOpts.skeletonMode !== 'medium' || (folderLineCounts.get(folder) || 0) > 200;
                        if (shouldSkel) {
                            content = SkeletonizerService_1.SkeletonizerService.skeletonizeCode(content, ext, transformOpts.skeletonMode);
                        }
                    }
                    const outFilename = relPaths.length > 1
                        ? rel.replace(/\//g, '_') + '.txt'
                        : basename + '.txt';
                    writeTasks.push({ outPath: path.join(dstDir, outFilename), content });
                    projectStructureLines.push(rel);
                }
            }
            await (0, concurrency_1.mapWithConcurrency)(writeTasks, 24, async (task) => {
                await fs.promises.writeFile(task.outPath, task.content, 'utf8');
            });
            projectStructureLines.sort();
            await fs.promises.writeFile(path.join(dstDir, 'project_structure.txt'), projectStructureLines.join('\n'), 'utf8');
        });
        vscode.window.showInformationMessage(`Exported ${exportRelPaths.length} files -> ${dstDir}`);
        vscode.env.openExternal(vscode.Uri.file(dstDir));
    }
}
exports.ClassicExportPipeline = ClassicExportPipeline;
//# sourceMappingURL=ClassicExportPipeline.js.map