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
exports.NotebookCleanerService = void 0;
const path = __importStar(require("path"));
function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
}
class NotebookCleanerService {
    static isNotebookFile(filePath) {
        return path.extname(filePath).toLowerCase() === '.ipynb';
    }
    /**
     * Strips outputs, execution counts, attachments, and cached metadata from a
     * Jupyter notebook (.ipynb), returning clean JSON text containing code and
     * markdown/raw cell sources only. Malformed or non-notebook inputs are
     * returned unchanged without throwing.
     */
    static cleanNotebook(content) {
        return NotebookCleanerService.cleanNotebookWithMeta(content).content;
    }
    static cleanNotebookWithMeta(content) {
        if (!content || !content.trim()) {
            return { content, modified: false, valid: false, cellsProcessed: 0, outputsRemoved: 0 };
        }
        const hasBom = content.charCodeAt(0) === 0xFEFF;
        const jsonText = hasBom ? content.slice(1) : content;
        let parsed;
        try {
            parsed = JSON.parse(jsonText);
        }
        catch {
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
        const nbformat = typeof rawNbformat === 'number' && Number.isInteger(rawNbformat) ? rawNbformat : 4;
        let nbformatMinor = typeof rawMinor === 'number' && Number.isInteger(rawMinor) ? rawMinor : 4;
        let cellsProcessed = 0;
        let outputsRemoved = 0;
        const cleaned = {};
        if (hasCells) {
            const rawCells = parsed.cells;
            const seenIds = new Set();
            let allV45IdsValid = nbformat === 4 && nbformatMinor >= 5;
            if (allV45IdsValid) {
                for (const rawCell of rawCells) {
                    if (!NotebookCleanerService.isPlainObject(rawCell)) {
                        allV45IdsValid = false;
                        break;
                    }
                    const idVal = hasOwn(rawCell, 'id') ? rawCell.id : undefined;
                    if (typeof idVal !== 'string' ||
                        !NotebookCleanerService.VALID_CELL_ID_RE.test(idVal) ||
                        seenIds.has(idVal)) {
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
            const cleanedCells = [];
            for (const rawCell of rawCells) {
                if (!NotebookCleanerService.isPlainObject(rawCell)) {
                    continue;
                }
                const cellType = hasOwn(rawCell, 'cell_type') && typeof rawCell.cell_type === 'string'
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
        }
        else {
            const rawWorksheets = parsed.worksheets;
            const cleanedWorksheets = [];
            for (const rawWs of rawWorksheets) {
                if (!NotebookCleanerService.isPlainObject(rawWs)) {
                    continue;
                }
                const wsCells = [];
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
    static cleanV4Cell(rawCell, cellType, keepId) {
        const out = { cell_type: cellType };
        if (keepId && hasOwn(rawCell, 'id') && typeof rawCell.id === 'string') {
            out.id = rawCell.id;
        }
        const rawSource = hasOwn(rawCell, 'source') ? rawCell.source : undefined;
        if (cellType === 'code') {
            out.execution_count = null;
            out.metadata = {};
            out.outputs = [];
            out.source = NotebookCleanerService.normalizeSource(rawSource);
        }
        else {
            out.metadata = {};
            out.source = NotebookCleanerService.normalizeSource(rawSource);
        }
        return out;
    }
    static cleanV3Cell(rawCell) {
        const cellType = hasOwn(rawCell, 'cell_type') && typeof rawCell.cell_type === 'string'
            ? rawCell.cell_type
            : 'code';
        const out = { cell_type: cellType };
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
        }
        else {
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
    static cleanNotebookMetadata(rawMeta) {
        const cleanMeta = {};
        if (!NotebookCleanerService.isPlainObject(rawMeta)) {
            return cleanMeta;
        }
        const ksRaw = hasOwn(rawMeta, 'kernelspec') ? rawMeta.kernelspec : undefined;
        if (NotebookCleanerService.isPlainObject(ksRaw)) {
            const ks = NotebookCleanerService.pickStringProps(ksRaw, NotebookCleanerService.KERNELSPEC_KEYS);
            if (Object.keys(ks).length > 0) {
                cleanMeta.kernelspec = ks;
            }
        }
        const liRaw = hasOwn(rawMeta, 'language_info') ? rawMeta.language_info : undefined;
        if (NotebookCleanerService.isPlainObject(liRaw)) {
            const li = NotebookCleanerService.pickStringProps(liRaw, NotebookCleanerService.LANG_INFO_KEYS);
            if (Object.keys(li).length > 0) {
                cleanMeta.language_info = li;
            }
        }
        return cleanMeta;
    }
    static pickStringProps(obj, allowedKeys) {
        const result = {};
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
    static normalizeSource(src) {
        if (typeof src === 'string') {
            return src;
        }
        if (Array.isArray(src)) {
            return src.filter((item) => typeof item === 'string');
        }
        return [];
    }
    static isPlainObject(val) {
        return val !== null && typeof val === 'object' && !Array.isArray(val);
    }
}
exports.NotebookCleanerService = NotebookCleanerService;
NotebookCleanerService.VALID_CELL_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
NotebookCleanerService.KERNELSPEC_KEYS = ['name', 'display_name', 'language'];
NotebookCleanerService.LANG_INFO_KEYS = ['name', 'version'];
//# sourceMappingURL=NotebookCleanerService.js.map