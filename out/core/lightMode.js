"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.lightSelection = lightSelection;
// Embedded in the dashboard. Only an explicit LMTS choice activates these rules.
function lightSelection(files, mode, selected = {}, root = '') {
    const skip = [
        /\/supabase-diagnostics\//,
        /\/features\/settings\/(?:pricing\/|configuration\/|.*\.tsx$)/,
        /\/shared\/(?:devtools|layout)\//,
        /\/infrastructure\/(?:receipt-pdf|backup|export|offline|excel)\//,
        /\/features\/personnel\/(?:onboarding|dashboards)\//,
        /\/features\/academics\/(?:timetable|clubs|therapy|placement|promotion-cycles)\//,
        /\/features\/workflow\//,
        /\/domain\/(?:identity|calc\/(?:timetable|workflow))\//,
        /\/features\/dashboard\/components\/analytics\/(?:.*\.tsx|yoy-mock\.ts|inspector-export\.ts)$/,
        /\/infrastructure\/supabase\/repositories\/supabase-(?:supplier|delivery|inventory|warehouse-task|purchase-request|leave-request|task|chat|shift-schedule|student-narrative|onboarding|calendar|notification|backup|releve)-repositor(?:y|ies)\.ts$/,
        /\/src\/(?:index\.css|vite-env\.d\.ts)$/,
        /\/\.env(?:\.[^/]*)?$/
    ];
    const base = root.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
    return Object.fromEntries(files.map(file => {
        if (selected[file] === false)
            return [file, false];
        if (mode !== 'lmts')
            return [file, true];
        const relative = file.replace(/\\/g, '/').toLowerCase().replace(/^\.\//, '');
        const full = '/' + (base || 'src') + '/' + relative;
        return [file, !skip.some(rule => rule.test(full))];
    }));
}
//# sourceMappingURL=lightMode.js.map