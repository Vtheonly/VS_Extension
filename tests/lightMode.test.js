const test = require('node:test');
const assert = require('node:assert/strict');
const {lightSelection} = require('../out/core/lightMode');
const {elImtiyazProfile} = require('../out/core/elImtiyazProfile');
const {fileSizes} = require('../out/services/FileSizes');
const {getWebviewContent} = require('../out/webviewContent');

test('El-Imtiyaz exclusions work from repository, application and src roots', () => {
    const keep = ['app/app.tsx','app/providers/repository-provider.tsx','domain/model/student.ts',
        'domain/repository/repository.ts','core/rbac/session.ts','domain/calc/payment/payment-conflict.ts',
        'features/new-feature/unknown.tsx','tests/ledger.ts','notes.md','schema.sql',
        'features/dashboard/components/analytics/analytics-derivations.ts',
        'infrastructure/supabase/repositories/supabase-shared-repositories.ts'];
    const drop = ['features/settings/supabase-diagnostics/test.ts','domain/calc/timetable/solver.ts',
        'infrastructure/excel/reports.ts','features/dashboard/components/analytics/test-card.tsx',
        'infrastructure/supabase/repositories/supabase-inventory-repository.ts','index.css','.env',
        'shared/devtools/form.ts','shared/layout/page-tabs.tsx','domain/identity/test.ts',
        'features/academics/placement/a.ts','features/workflow/edit.ts','features/personnel/onboarding/ui.tsx',
        'infrastructure/backup/save.ts','infrastructure/receipt-pdf/page.ts','infrastructure/offline/a.ts',
        'infrastructure/export/x.ts','features/settings/pricing/t.ts','vite-env.d.ts'];
    for (const prefix of ['', 'src/', 'elimtiyaz-desktop/src/', 'elimtiyaz-desktop\\src\\']) {
        const result = lightSelection([...keep,...drop].map(p=>prefix+p), "el-imtiyaz", {}, "", new Set([...keep,...drop]));
        assert.deepEqual(Object.keys(result).filter(p=>result[p]),keep.map(p=>prefix+p));
        assert.equal(Object.keys(result).length,keep.length+drop.length);
    }
});

test('Standard never applies project exclusions and El-Imtiyaz respects earlier choices', () => {
    const files = ['domain/calc/workflow/a.ts','custom.ts','readme.md'];
    const previous = {'custom.ts':false};
    assert.deepEqual(Object.values(lightSelection(files,'standard',previous)), [true,false,true]);
    assert.deepEqual(Object.values(lightSelection(files,'el-imtiyaz',previous)), [false,false,false]);
    assert.deepEqual(previous, {'custom.ts':false});
});

test('subfolder scans match using the source root without excluding similar names', () => {
    const result = lightSelection(['backup/a.ts','backup-extra/a.ts'],'el-imtiyaz',{},'/project/src/infrastructure',new Set(['infrastructure/backup/a.ts','infrastructure/backup-extra/a.ts']));
    assert.deepEqual(Object.values(result),[false,true]);
});

test('size is measured in bytes and unavailable paths stay unknown', async () => {
    const sizes = await fileSizes(__dirname,['lightMode.test.js','missing.test.js']);
    assert.equal(sizes['lightMode.test.js'],require('fs').readFileSync(__filename).length);
    assert.equal(sizes['missing.test.js'],null);
});

test('compiled dashboard embeds executable preset and valid JavaScript', () => {
    const html = getWebviewContent({cspSource:"'self'"});
    assert.ok(html.includes('class="version-pill">v' + require("../package.json").version + "</span>"));
    const script = html.split('<script>')[1].split('</script>')[0];
    new Function(script);
    assert.ok(script.includes(lightSelection.toString()));
});

test('El-Imtiyaz applies all supplied quick exclusions under arbitrary prefixes only on request', () => {
    const paths = [
        'supabase-diagnostics/probe.ts','shared/devtools/a.ts','infrastructure/receipt-pdf/a.ts',
        'infrastructure/backup/a.ts','infrastructure/export/a.ts','infrastructure/offline/a.ts',
        ...['reporters','validators','schemas'].map(d=>'infrastructure/excel/import-engine/'+d+'/a.ts'),
        ...['full-export','data-export','reports'].map(f=>'infrastructure/excel/'+f+'.ts'),
        'features/personnel/onboarding/a.ts','features/personnel/dashboards/a.ts',
        'features/dashboard/components/analytics/aging-card.tsx','features/dashboard/components/analytics/yoy-mock.ts',
        'features/academics/clubs/a.ts','features/academics/therapy/a.ts','features/workflow/a.ts',
        'domain/calc/workflow/a.ts','domain/identity/a.ts','domain/calc/timetable/a.ts',
        'features/academics/timetable/a.ts','src/index.css','src/vite-env.d.ts'
    ].map(f=>'nested/workspace/'+f);
    assert.ok(Object.values(lightSelection(paths,'standard')).every(Boolean));
    assert.ok(!Object.values(lightSelection(paths,'el-imtiyaz',{},'',new Set(paths))).some(Boolean));
});

test('El-Imtiyaz keeps analytics logic and excludes the UI and named Supabase repositories', () => {
    const keep = ['analytics-derivations','executive-statistics','operational-query-engine','data-inspector-lineage']
        .map(name=>'features/dashboard/components/analytics/'+name+'.ts');
    const drop = ['features/settings/general-tab.tsx','features/dashboard/components/analytics/inspector-export.ts',
        'features/dashboard/components/analytics/info-tip.tsx','features/dashboard/components/analytics/card-header-actions.tsx',
        'features/academics/promotion-cycles/page.tsx','infrastructure/excel/import-engine/er-matcher.ts',
        'infrastructure/supabase/repositories/supabase-shift-schedule-repositories.ts'];
    const result = lightSelection([...keep,...drop],'el-imtiyaz',{},'C:\\school\\elimtiyaz-desktop\\src',new Set([...keep,...drop]));
    assert.deepEqual(Object.keys(result).filter(f=>result[f]),keep);
});

test('El-Imtiyaz intersects the lean profile with exclusions across scan roots', () => {
    const paths = [...elImtiyazProfile];
    assert.equal(paths.length,558);
    for (const [root,prefix] of [['/repo','elimtiyaz-desktop/src/'],['/repo/elimtiyaz-desktop','src/'],
        ['/repo/elimtiyaz-desktop/src',''],['C:\\repo','elimtiyaz-desktop\\src\\']]) {
        const result = lightSelection([...paths,'tests/new.ts'].map(p=>prefix+p),'el-imtiyaz',{},root);
        assert.equal(Object.values(result).filter(Boolean).length,301);
        assert.equal(result[prefix+'app/app.tsx'],true);
        assert.equal(result[prefix+'tests/new.ts'],false);
        assert.equal(result[prefix+'domain/calc/timetable/academic-inputs.ts'],false);
    }
    assert.deepEqual(lightSelection(['app.tsx'],'el-imtiyaz',{},'/repo/elimtiyaz-desktop/src/app'),{'app.tsx':true});
    assert.equal(lightSelection(['app/app.tsx'],'el-imtiyaz',{'app/app.tsx':false})['app/app.tsx'],false);
});
