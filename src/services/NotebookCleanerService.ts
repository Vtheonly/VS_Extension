import * as path from 'path';

export interface NotebookCleanResult {
    content: string;
    modified: boolean;
    valid: boolean;
    cellsProcessed: number;
    outputsRemoved: number;
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

export class NotebookCleanerService {
    private static readonly VALID_CELL_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
    private static readonly KERNELSPEC_KEYS = ['name', 'display_name', 'language'] as const;
    private static readonly LANG_INFO_KEYS = ['name', 'version'] as const;

    public static isNotebookFile(filePath: string): boolean {
        return path.extname(filePath).toLowerCase() === '.ipynb';
    }

    /**
     * Strips outputs, execution counts, attachments, and cached metadata from a
     * Jupyter notebook (.ipynb), returning clean JSON text containing code and
     * markdown/raw cell sources only. Malformed or non-notebook inputs are
     * returned unchanged without throwing.
     */
    public static cleanNotebook(content: string): string {
        return NotebookCleanerService.cleanNotebookWithMeta(content).content;
    }

    public static cleanNotebookWithMeta(content: string): NotebookCleanResult {
        if (!content || !content.trim()) {
            return { content, modified: false, valid: false, cellsProcessed: 0, outputsRemoved: 0 };
        }

        const hasBom = content.charCodeAt(0) === 0xFEFF;
        const jsonText = hasBom ? content.slice(1) : content;

        let parsed: unknown;
        try {
            parsed = JSON.parse(jsonText);
        } catch {
            return { content, modified: false, valid: false, cellsProcessed: 0, outputsRemoved: 0 };
        }

        if (!NotebookCleanerService.isPlainObject(parsed)) {
            return { content, modified: false, valid: false, cellsProcessed: 0, outputsRemoved: 0 };
        }

        const hasCells = hasOwn(parsed, 'cells') && Array.isArray(parsed.cells);
        const hasWorksheets = hasOwn(parsed, 'worksheets') && Array.isArray(parsed.worksheets);
        if (!hasCells && !hasWorksheets) {
            return { content, modified: false, valid: false, cellsProcessed: 0, outputsRemoved: 0 };
        }

        const rawNbformat = hasOwn(parsed, 'nbformat') ? parsed.nbformat : undefined;
        const rawMinor = hasOwn(parsed, 'nbformat_minor') ? parsed.nbformat_minor : undefined;
        const nbformat =
            typeof rawNbformat === 'number' && Number.isInteger(rawNbformat) ? rawNbformat : 4;
        let nbformatMinor =
            typeof rawMinor === 'number' && Number.isInteger(rawMinor) ? rawMinor : 4;

        let cellsProcessed = 0;
        let outputsRemoved = 0;
        const cleaned: Record<string, unknown> = {};

        if (hasCells) {
            const rawCells = parsed.cells as unknown[];
            const seenIds = new Set<string>();
            let allV45IdsValid = nbformat === 4 && nbformatMinor >= 5;

            if (allV45IdsValid) {
                for (const rawCell of rawCells) {
                    if (!NotebookCleanerService.isPlainObject(rawCell)) {
                        allV45IdsValid = false;
                        break;
                    }
                    const idVal = hasOwn(rawCell, 'id') ? rawCell.id : undefined;
                    if (
                        typeof idVal !== 'string' ||
                        !NotebookCleanerService.VALID_CELL_ID_RE.test(idVal) ||
                        seenIds.has(idVal)
                    ) {
                        allV45IdsValid = false;
                        break;
                    }
                    seenIds.add(idVal);
                }
            }

            if (nbformat === 4 && nbformatMinor >= 5 && !allV45IdsValid) {
                nbformatMinor = 4;
            }

            const keepCellId = nbformat === 4 && nbformatMinor >= 5 && allV45IdsValid;
            const cleanedCells: Record<string, unknown>[] = [];

            for (const rawCell of rawCells) {
                if (!NotebookCleanerService.isPlainObject(rawCell)) {
                    continue;
                }
                const cellType =
                    hasOwn(rawCell, 'cell_type') && typeof rawCell.cell_type === 'string'
                        ? rawCell.cell_type
                        : 'code';
                if (hasOwn(rawCell, 'outputs') && Array.isArray(rawCell.outputs)) {
                    outputsRemoved += rawCell.outputs.length;
                }
                cleanedCells.push(NotebookCleanerService.cleanV4Cell(rawCell, cellType, keepCellId));
                cellsProcessed++;
            }

            if (rawCells.length > 0 && cleanedCells.length === 0) {
                return { content, modified: false, valid: false, cellsProcessed: 0, outputsRemoved: 0 };
            }

            cleaned.cells = cleanedCells;
        } else {
            const rawWorksheets = parsed.worksheets as unknown[];
            const cleanedWorksheets: Record<string, unknown>[] = [];

            for (const rawWs of rawWorksheets) {
                if (!NotebookCleanerService.isPlainObject(rawWs)) {
                    continue;
                }
                const wsCells: Record<string, unknown>[] = [];
                if (hasOwn(rawWs, 'cells') && Array.isArray(rawWs.cells)) {
                    for (const rawCell of rawWs.cells) {
                        if (!NotebookCleanerService.isPlainObject(rawCell)) {
                            continue;
                        }
                        if (hasOwn(rawCell, 'outputs') && Array.isArray(rawCell.outputs)) {
                            outputsRemoved += rawCell.outputs.length;
                        }
                        wsCells.push(NotebookCleanerService.cleanV3Cell(rawCell));
                        cellsProcessed++;
                    }
                }
                cleanedWorksheets.push({
                    cells: wsCells,
                    metadata: {},
                });
            }

            if (rawWorksheets.length > 0 && cleanedWorksheets.length === 0) {
                return { content, modified: false, valid: false, cellsProcessed: 0, outputsRemoved: 0 };
            }

            cleaned.worksheets = cleanedWorksheets;
        }

        const rawMeta = hasOwn(parsed, 'metadata') ? parsed.metadata : undefined;
        cleaned.metadata = NotebookCleanerService.cleanNotebookMetadata(rawMeta);
        cleaned.nbformat = nbformat;
        cleaned.nbformat_minor = nbformatMinor;

        const serialized = JSON.stringify(cleaned, null, 2);
        return {
            content: serialized,
            modified: serialized !== content,
            valid: true,
            cellsProcessed,
            outputsRemoved,
        };
    }

    private static cleanV4Cell(
        rawCell: Record<string, unknown>,
        cellType: string,
        keepId: boolean
    ): Record<string, unknown> {
        const out: Record<string, unknown> = { cell_type: cellType };

        if (keepId && hasOwn(rawCell, 'id') && typeof rawCell.id === 'string') {
            out.id = rawCell.id;
        }

        const rawSource = hasOwn(rawCell, 'source') ? rawCell.source : undefined;
        if (cellType === 'code') {
            out.execution_count = null;
            out.metadata = {};
            out.outputs = [];
            out.source = NotebookCleanerService.normalizeSource(rawSource);
        } else {
            out.metadata = {};
            out.source = NotebookCleanerService.normalizeSource(rawSource);
        }

        return out;
    }

    private static cleanV3Cell(rawCell: Record<string, unknown>): Record<string, unknown> {
        const cellType =
            hasOwn(rawCell, 'cell_type') && typeof rawCell.cell_type === 'string'
                ? rawCell.cell_type
                : 'code';
        const out: Record<string, unknown> = { cell_type: cellType };

        if (cellType === 'code') {
            const rawInput = hasOwn(rawCell, 'input')
                ? rawCell.input
                : hasOwn(rawCell, 'source')
                    ? rawCell.source
                    : undefined;
            const rawLang = hasOwn(rawCell, 'language') ? rawCell.language : undefined;
            out.collapsed = false;
            out.input = NotebookCleanerService.normalizeSource(rawInput);
            out.language = typeof rawLang === 'string' ? rawLang : 'python';
            out.metadata = {};
            out.outputs = [];
            out.prompt_number = null;
        } else {
            const rawLevel = hasOwn(rawCell, 'level') ? rawCell.level : undefined;
            if (cellType === 'heading' && typeof rawLevel === 'number') {
                out.level = rawLevel;
            }
            const rawSource = hasOwn(rawCell, 'source') ? rawCell.source : undefined;
            out.metadata = {};
            out.source = NotebookCleanerService.normalizeSource(rawSource);
        }

        return out;
    }

    private static cleanNotebookMetadata(rawMeta: unknown): Record<string, unknown> {
        const cleanMeta: Record<string, unknown> = {};
        if (!NotebookCleanerService.isPlainObject(rawMeta)) {
            return cleanMeta;
        }

        const ksRaw = hasOwn(rawMeta, 'kernelspec') ? rawMeta.kernelspec : undefined;
        if (NotebookCleanerService.isPlainObject(ksRaw)) {
            const ks = NotebookCleanerService.pickStringProps(
                ksRaw,
                NotebookCleanerService.KERNELSPEC_KEYS
            );
            if (Object.keys(ks).length > 0) {
                cleanMeta.kernelspec = ks;
            }
        }

        const liRaw = hasOwn(rawMeta, 'language_info') ? rawMeta.language_info : undefined;
        if (NotebookCleanerService.isPlainObject(liRaw)) {
            const li = NotebookCleanerService.pickStringProps(
                liRaw,
                NotebookCleanerService.LANG_INFO_KEYS
            );
            if (Object.keys(li).length > 0) {
                cleanMeta.language_info = li;
            }
        }

        return cleanMeta;
    }

    private static pickStringProps(
        obj: Record<string, unknown>,
        allowedKeys: readonly string[]
    ): Record<string, string> {
        const result: Record<string, string> = {};
        for (const key of allowedKeys) {
            if (hasOwn(obj, key)) {
                const val = obj[key];
                if (typeof val === 'string') {
                    result[key] = val;
                }
            }
        }
        return result;
    }

    private static normalizeSource(src: unknown): string | string[] {
        if (typeof src === 'string') {
            return src;
        }
        if (Array.isArray(src)) {
            return src.filter((item): item is string => typeof item === 'string');
        }
        return [];
    }

    private static isPlainObject(val: unknown): val is Record<string, unknown> {
        return val !== null && typeof val === 'object' && !Array.isArray(val);
    }
}
