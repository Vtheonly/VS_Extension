import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as vscode from 'vscode';
import { IExportPipeline, ExportTransformOptions } from '../core/interfaces';
import { PurificationService } from './PurificationService';
import { SkeletonizerService } from './SkeletonizerService';
import { NotebookCleanerService } from './NotebookCleanerService';
import { mapWithConcurrency } from '../core/concurrency';

export class ClassicExportPipeline implements IExportPipeline {
    public async execute(
        files: string[],
        rootPath: string,
        transformOpts?: ExportTransformOptions
    ): Promise<void> {
        let exportRelPaths = files.map(f => path.relative(rootPath, f).replace(/\\/g, '/'));

        // 1. Purify export bundle if enabled
        if (transformOpts?.purify) {
            const result = PurificationService.filterFilesForExport(exportRelPaths, {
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

        const basenameMap = new Map<string, string[]>();
        for (const rel of exportRelPaths) {
            const base = path.basename(rel);
            if (!basenameMap.has(base)) { basenameMap.set(base, []); }
            basenameMap.get(base)!.push(rel);
        }

        const projectStructureLines: string[] = [];

        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: "Exporting files...",
            cancellable: false
        }, async () => {
            const prepared = await mapWithConcurrency(exportRelPaths, 24, async (rel) => {
                const srcPath = path.join(rootPath, rel);
                try {
                    let content = await fs.promises.readFile(srcPath, 'utf8');
                    if (shouldCleanNotebooks && NotebookCleanerService.isNotebookFile(rel)) {
                        content = NotebookCleanerService.cleanNotebook(content);
                    }
                    return { rel, content, lineCount: SkeletonizerService.countLines(content), ok: true };
                } catch {
                    return { rel, content: '// [Error reading file]', lineCount: 0, ok: false };
                }
            });

            const preparedByRel = new Map<string, { content: string; lineCount: number; ok: boolean }>();
            const folderLineCounts = new Map<string, number>();
            for (const item of prepared) {
                preparedByRel.set(item.rel, item);
                if (item.ok && transformOpts?.skeletonize && transformOpts.skeletonMode === 'medium') {
                    const folder = path.dirname(item.rel);
                    folderLineCounts.set(folder, (folderLineCounts.get(folder) || 0) + item.lineCount);
                }
            }

            const writeTasks: { outPath: string; content: string }[] = [];
            for (const [basename, relPaths] of basenameMap.entries()) {
                for (const rel of relPaths) {
                    const entry = preparedByRel.get(rel)!;
                    let content = entry.content;
                    if (entry.ok && transformOpts?.skeletonize && transformOpts.skeletonMode !== 'none') {
                        const ext = path.extname(rel);
                        const folder = path.dirname(rel);
                        const shouldSkel = transformOpts.skeletonMode !== 'medium' || (folderLineCounts.get(folder) || 0) > 200;
                        if (shouldSkel) {
                            content = SkeletonizerService.skeletonizeCode(content, ext, transformOpts.skeletonMode);
                        }
                    }
                    const outFilename = relPaths.length > 1
                        ? rel.replace(/\//g, '_') + '.txt'
                        : basename + '.txt';
                    writeTasks.push({ outPath: path.join(dstDir, outFilename), content });
                    projectStructureLines.push(rel);
                }
            }

            await mapWithConcurrency(writeTasks, 24, async (task) => {
                await fs.promises.writeFile(task.outPath, task.content, 'utf8');
            });

            projectStructureLines.sort();
            await fs.promises.writeFile(
                path.join(dstDir, 'project_structure.txt'),
                projectStructureLines.join('\n'),
                'utf8'
            );
        });

        vscode.window.showInformationMessage(`Exported ${exportRelPaths.length} files -> ${dstDir}`);
        vscode.env.openExternal(vscode.Uri.file(dstDir));
    }
}