"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mapWithConcurrency = mapWithConcurrency;
async function mapWithConcurrency(items, limit, fn) {
    if (items.length === 0) {
        return [];
    }
    const results = new Array(items.length);
    const workers = Math.min(Math.max(1, limit), items.length);
    let nextIndex = 0;
    async function worker() {
        while (nextIndex < items.length) {
            const idx = nextIndex++;
            results[idx] = await fn(items[idx], idx);
        }
    }
    await Promise.all(Array.from({ length: workers }, () => worker()));
    return results;
}
//# sourceMappingURL=concurrency.js.map