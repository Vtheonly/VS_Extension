import * as fs from 'fs';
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
