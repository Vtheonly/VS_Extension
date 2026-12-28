import { promises as fs } from 'fs';
import * as path from 'path';
import { mapWithConcurrency } from '../core/concurrency';

export async function fileSizes(root: string, files: string[]) {
    const entries = await mapWithConcurrency(files, 24, async rel => {
        try {
            const info = await fs.stat(path.join(root, rel));
            return [rel, info.isFile() ? info.size : null] as const;
        } catch {
            // A file may disappear between readdir and stat.
            return [rel, null] as const;
        }
    });
    return Object.fromEntries(entries);
}
