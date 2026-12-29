"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.lightSelection = lightSelection;
const elImtiyazProfile_1 = require("./elImtiyazProfile");
// Embedded in the dashboard. Only an explicit El-Imtiyaz choice activates these rules.
function lightSelection(files, mode, selected = {}, root = '', profile = elImtiyazProfile_1.elImtiyazProfile) {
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
        if (mode !== 'el-imtiyaz')
            return [file, true];
        const relative = file.replace(/\\/g, '/').toLowerCase().replace(/^\.\//, '');
        const full = '/' + base + '/' + relative;
        const prefix = '/elimtiyaz-desktop/src/';
        const index = full.lastIndexOf(prefix);
        let key = relative;
        if (index >= 0)
            key = full.slice(index + prefix.length);
        else if (relative.startsWith('src/'))
            key = relative.slice(4);
        else if (base.includes('/src/'))
            key = full.slice(full.lastIndexOf('/src/') + 5);
        return [file, profile.has(key) && !skip.some(rule => rule.test('/src/' + key))];
    }));
}
//# sourceMappingURL=lightMode.js.map