import { execFileSync } from 'node:child_process';
import * as path from 'node:path';

// Bundle before running: Babel's CommonJS transform hides the native module initialization order.
describe.each(['MAP', 'TQL.MAP'])('%s import', pathName => {
    test.each([true, false])('initializes SCRIPT.Yield with scriptFirst=%s', scriptFirst => {
        const base = './src/utils/TqlGenerator';
        const entry = pathName === 'MAP' ? `import MAP from '${base}/MAP';` : `import TQL from '${base}'; const MAP = TQL.MAP;`;
        const imports = [`import SCRIPT from '${base}/MAP/SCRIPT';`, entry];
        if (!scriptFirst) imports.reverse();
        const input = imports.join('\n') + `\nimport { E_TQL_MAP } from '${base}/MAP';` + "\nif (E_TQL_MAP.SCRIPT !== 'SCRIPT' || typeof MAP.SCRIPT.Yield !== 'function' || MAP.SCRIPT !== SCRIPT) throw Error('Bad MAP');";
        const bundle = execFileSync(process.execPath, ['-e', `
            const result = require('esbuild').buildSync({
                stdin: { contents: require('node:fs').readFileSync(0, 'utf8'), resolveDir: process.cwd(), loader: 'ts' },
                bundle: true, platform: 'node', write: false,
            });
            process.stdout.write(result.outputFiles[0].contents);
        `], {
            cwd: path.resolve(__dirname, '../..'), input,
        });
        execFileSync(process.execPath, [], { input: bundle, stdio: 'pipe' });
    });
});
