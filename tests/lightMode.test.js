const test = require('node:test');
const assert = require('node:assert/strict');
const {lightSelection} = require('../out/core/lightMode');
const {fileSizes} = require('../out/services/FileSizes');
const {getWebviewContent} = require('../out/webviewContent');

test('core paths work from repository, application and src roots', () => {
    const keep = ['app/app.tsx','app/providers/repository-provider.tsx','domain/model/student.ts',
        'domain/repository/repository.ts','core/rbac/session.ts'];
    const drop = ['features/settings/supabase-diagnostics/test.ts','domain/calc/timetable/solver.ts',
        'infrastructure/excel/reports.ts','features/dashboard/components/analytics/test-card.tsx',
        'infrastructure/supabase/repositories/supabase-inventory-repository.ts','index.css','.env'];
    for (const prefix of ['', 'src/', 'desktop/src/', 'desktop\\src\\']) {
        const result = lightSelection([...keep,...drop].map(p=>prefix+p));
        assert.deepEqual(Object.keys(result).filter(p=>result[p]),keep.map(p=>prefix+p));
        assert.equal(Object.keys(result).length,keep.length+drop.length);
    }
});

test('other projects start with source files', () => {
    assert.deepEqual(lightSelection(['src/service.py','tests/test.py','file.min.js','data.json']),
        {'src/service.py':true,'tests/test.py':false,'file.min.js':false,'data.json':false});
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
