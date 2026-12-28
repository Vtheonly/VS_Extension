"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.lightSelection = lightSelection;
// Embedded in the webview. Keep this function independent of module scope.
function lightSelection(files, mode, selected = {}, root = '') {
    const skip = [
        /^features\/settings\/(?:supabase-diagnostics|pricing|configuration)\//,
        /^features\/settings\/(?:pricing-tab|configuration-tab|theme-editor-modal|danger-zone-card|locked-features-tab|experimental-tab)\.tsx$/,
        /^shared\/(?:devtools|layout)\//,
        /^infrastructure\/(?:receipt-pdf|backup|export|offline|excel)\//,
        /^features\/personnel\/(?:onboarding|dashboards)\//,
        /^features\/academics\/(?:timetable|clubs|therapy|placement|promotion-cycles)\//,
        /^features\/workflow\//,
        /^domain\/(?:identity|calc\/(?:timetable|workflow))\//,
        /^features\/dashboard\/components\/analytics\/(?:[^/]+-cards?\.tsx|yoy-mock\.ts|info-tip\.tsx|card-header-actions\.tsx|inspector-export\.ts)$/,
        /^infrastructure\/supabase\/repositories\/supabase-(?:supplier|delivery|inventory|warehouse-task|purchase-request|leave-request|task|chat|shift-schedule|student-narrative|onboarding|calendar|notification|backup|releve)-repositor(?:y|ies)\.ts$/,
        /^(?:index\.css|vite-env\.d\.ts)$/
    ];
    const base = root.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
    return Object.fromEntries(files.map(file => {
        if (selected[file] === false)
            return [file, false];
        if (mode !== 'lmts')
            return [file, true];
        const relative = file.replace(/\\/g, '/').toLowerCase().replace(/^\.\//, '');
        const full = base + '/' + relative;
        const start = full.lastIndexOf('/src/');
        const local = start < 0 ? relative : full.slice(start + 5);
        // Keep environment files opt-in even when full-source transforms are disabled.
        const excluded = /(^|\/)\.env(?:\.|$)/.test(relative) || skip.some(rule => rule.test(local));
        return [file, !excluded];
    }));
}
//# sourceMappingURL=lightMode.js.map