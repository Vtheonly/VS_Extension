"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.lightSelection = lightSelection;
// Self-contained so the dashboard can run the same rules without a host round trip.
function lightSelection(files) {
    const core = [
        /^(?:main|index)\.tsx?$/,
        /^app\/(?:app|app-shell|providers\/(?:repository|auth|sync)-provider)\.tsx$/,
        /^core\/rbac\/[^/]+\.ts$/,
        /^domain\/model\/(?:parent|student|payment|ledger|academic|pricing)\.ts$/,
        /^domain\/repository\/repository\.ts$/,
        /^infrastructure\/supabase\/repositories\/supabase-(?:auth-repository|shared-repositories)\.ts$/
    ];
    const paths = files.map(file => file.replace(/\\/g, '/').toLowerCase());
    const desktop = paths.some(p => /(?:^|\/)app\/providers\/repository-provider\.tsx$/.test(p)
        || /(?:^|\/)domain\/repository\/repository\.ts$/.test(p));
    return Object.fromEntries(files.map((file, i) => {
        const p = paths[i];
        const local = p.replace(/^(?:.*\/)?src\//, '');
        if (desktop)
            return [file, core.some(rule => rule.test(local))];
        // A source-only fallback for other projects and separately scanned subfolders.
        const source = /\.(?:[jt]sx?|py|java|go|rs|php|rb|cs|cpp|c|h|kt|swift|scala|sql)$/.test(p);
        const noise = /(?:^|\/)(?:out|coverage|vendor|generated|__tests__|tests?|docs|fixtures|mocks?|supabase-diagnostics|devtools|receipt-pdf|backup|export|offline|excel|onboarding|dashboards|settings|layout|timetable|workflow|identity|clubs|therapy|placement|promotion-cycles|analytics)(?:\/|$)/;
        return [file, source && !noise.test(p) && !/\.(?:min|test|spec|generated|d)\.[^/]+$/.test(p)];
    }));
}
//# sourceMappingURL=lightMode.js.map