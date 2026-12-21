// issue #1587 — "which version is this" is answered in two places: the browser
// (`pkgVersionId`, which names a catalog row) and the server scripts (`versionId`, which
// find the archive to open). They cannot share code — one of them is text sent to the
// server — so this runs both on the same table.

import { pkgVersionId } from '@/utils/version/utils';
import { ARCHIVE_SCRIPT_PRELUDE } from './archiveScript';

// eslint-disable-next-line no-new-func
const versionId = new Function('require', '$', `${ARCHIVE_SCRIPT_PRELUDE}\nreturn versionId;`)(() => ({}), { params: {}, yield: () => undefined }) as (
    raw: string,
) => string;

test.each([
    ['1.0.0', '1.0.0'],
    ['v1.0.0', '1.0.0'],
    ['V1.0.0', '1.0.0'],
    [' v1.0.0\n', '1.0.0'],
    ['v1.0', '1.0'],
    ['1.0.0-rc.1', '1.0.0-rc.1'],
    ['v1.0.0-rc.1', '1.0.0-rc.1'],
    ['1.0.0+site.2', '1.0.0+site.2'],
    ['v2024.01.15', '2024.01.15'],
    // a word that starts with a v is not a version with a v in front
    ['vnext', 'vnext'],
    ['vv1.0.0', 'vv1.0.0'],
    ['release-v1.0.0', 'release-v1.0.0'],
    ['', ''],
])('%j is version %j, in the browser and on the server', (raw, id) => {
    expect(pkgVersionId(raw)).toBe(id);
    expect(versionId(raw)).toBe(id);
});
