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
exports.FileScanner = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const concurrency_1 = require("../core/concurrency");
class FileScanner {
    constructor(allowedExtensions, allowedFilenames, excludeDirs) {
        this.allowedExtensions = allowedExtensions;
        this.allowedFilenames = allowedFilenames;
        this.excludeDirs = excludeDirs;
    }
    async scan(paths) {
        const results = [];
        for (const p of paths) {
            try {
                await this.traverse(p, results);
            }
            catch {
                // Fail-safe file access bounds handling
            }
        }
        results.sort();
        return results;
    }
    isDefaultIncluded(filePath, rootPath) {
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
    shouldIncludeFile(filePath) {
        const basename = path.basename(filePath);
        const ext = path.extname(filePath);
        if (this.allowedExtensions.has(ext)) {
            return true;
        }
        if (this.allowedFilenames.has(basename)) {
            return true;
        }
        if (basename.startsWith('.env')) {
            return true;
        }
        return false;
    }
    async traverse(currentPath, results) {
        let stat;
        try {
            stat = await fs.promises.stat(currentPath);
        }
        catch {
            return;
        }
        if (stat.isDirectory()) {
            if (this.excludeDirs.has(path.basename(currentPath))) {
                return;
            }
            await this.traverseDir(currentPath, results);
        }
        else if (stat.isFile() && this.shouldIncludeFile(currentPath)) {
            results.push(currentPath);
        }
    }
    async traverseDir(dirPath, results) {
        let entries;
        try {
            entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
        }
        catch {
            return;
        }
        const subdirs = [];
        for (const entry of entries) {
            const fullPath = path.join(dirPath, entry.name);
            if (entry.isDirectory()) {
                if (!this.excludeDirs.has(entry.name)) {
                    subdirs.push(fullPath);
                }
            }
            else if (entry.isFile()) {
                if (this.shouldIncludeFile(fullPath)) {
                    results.push(fullPath);
                }
            }
            else if (entry.isSymbolicLink()) {
                // Skip symlinked directories to avoid loops; safely allow symlinked files
                try {
                    const st = await fs.promises.stat(fullPath);
                    if (st.isFile() && this.shouldIncludeFile(fullPath)) {
                        results.push(fullPath);
                    }
                }
                catch {
                    // Ignore broken symlinks
                }
            }
        }
        if (subdirs.length > 0) {
            await (0, concurrency_1.mapWithConcurrency)(subdirs, 16, async (sub) => {
                await this.traverseDir(sub, results);
            });
        }
    }
}
exports.FileScanner = FileScanner;
//# sourceMappingURL=FileScanner.js.map