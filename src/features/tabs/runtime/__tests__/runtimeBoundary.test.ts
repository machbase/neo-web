import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { preProcessFile } from 'typescript';

const runtime = join(__dirname, '..');

test('기존 Recoil 모듈에 탭 상태나 탭 타입을 다시 만들지 않는다', () => {
    const source = readFileSync(join(runtime, '../../../recoil/recoil.ts'), 'utf8');
    const removed = [
        'GBoardListType', 'duplicateGBoard', 'defaultId', 'activeDetail', 'gTabAdapterMeta',
        'gBoardList', 'gSelectedTab', 'gSelectedBoard', 'gActiveTimer', 'gActiveBridge', 'gActiveSubr',
        'gActiveKey', 'gActiveToken', 'gActiveCamera', 'gActiveShellManage', 'gDelSubr', 'gStateSubr',
    ];
    expect(removed.filter(name => new RegExp(`\\b${name}\\b`).test(source))).toEqual([]);
});

test('이전 탭 어댑터가 남아 있지 않다', () => {
    expect(existsSync(join(runtime, 'recoilTabAdapter.ts'))).toBe(false);
});

test.each([
    'zustandTabStore', 'hooks', 'tabLifecycle', 'sessionExit', 'managementTabs', 'useExternalOverwrite', 'useTabOwner',
])('%s에서 Recoil을 직접 가져오지 않는다', file => {
    const source = readFileSync(join(runtime, file + '.ts'), 'utf8');
    const imports = preProcessFile(source, true, true).importedFiles.map(item => item.fileName);
    expect(imports.filter(path => /(^|\/)recoil(\/|$)/.test(path))).toEqual([]);
});
