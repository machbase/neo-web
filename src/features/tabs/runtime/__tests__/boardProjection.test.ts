import { isBoardSaved } from '@/utils/boardSaveStatus';
import {
    allocateTabId, createNoBaseline, createTabRecord, createUnlinkedSource, resolveTabSaveStatus,
} from '../../core';
import { boardKind, fromBoardDraft, pagePayload, toBoardView } from '../boardProjection';

const id = allocateTabId(1, 1);
const file = { id, name: 'README', type: 'py', path: '/', code: 'a', savedCode: 'a', panels: [], range_bgn: '', range_end: '' };

it.each(['token', 'key', 'bridge', 'timer', 'subscriber', 'shell-manage'] as const)(
    '변경하지 않은 %s 상세 화면의 저장 표시와 내용이 저장소와 일치한다', kind => {
        const detail = { id: 0, name: 'zero', label: 'shell', command: 'ls' };
        const code = kind === 'subscriber' ? { subr: detail, bridge: { name: 'mqtt' } } : detail;
        const fields = { name: 'zero', mode: 'detail', code, savedCode: code };
        const tab = createTabRecord(id, pagePayload(kind, fields));
        const board = toBoardView(tab);
        expect(resolveTabSaveStatus(tab).isSaved).toBe(true);
        expect(board.code).toEqual(code);
        expect(board.savedCode).toBe(board.code);
        expect(isBoardSaved(board)).toBe(true);
        const dirty = createTabRecord(id, pagePayload(kind, { ...fields, savedCode: false }));
        expect(toBoardView(dirty).savedCode).toBe(false);
        expect(isBoardSaved(toBoardView(dirty))).toBe(false);
    }
);

it.each([['', 'CREATE'], ['/archive', 'VIEW']])('백업 경로 %s로 기본 모드 %s를 정한다', (path, mode) => {
    const code = { path };
    expect(pagePayload('backupdb', { name: 'backup', code, savedCode: undefined })).toEqual({
        kind: 'backupdb', page: { path, mode },
    });
    expect(code).toEqual({ path });
});

it('셸 정보와 별도로 저장한 명령도 상세 화면에 전달한다', () => {
    const shell = { id: '0', label: 'zero', icon: 'bash' };
    const tab = createTabRecord(id, {
        kind: 'shell-manage', page: { mode: 'detail', shell, command: 'ls', isDirty: false },
    });
    expect(toBoardView(tab).code).toEqual({ ...shell, command: 'ls' });
});

it('구독자 생성 화면에서 입력 중인 내용과 별도로 선택한 브리지를 함께 전달한다', () => {
    const bridge = { name: 'mqtt' };
    const draft = { subr: { name: 'draft' } };
    const tab = createTabRecord(id, { kind: 'subscriber', page: { mode: 'create', bridge, draft } });
    expect(toBoardView(tab).code).toEqual({ ...draft, bridge });
    expect(draft).not.toHaveProperty('bridge');
});

it('카메라 상세 내용 밖에 있는 요청 대상과 조회 결과도 보존한다', () => {
    const detail = { rtsp_url: 'rtsp://a' };
    const tab = createTabRecord(id, {
        kind: 'camera', page: { mode: 'edit', alias: 'east', cameraId: 'A', detailLoaded: false, detail },
    });
    expect(toBoardView(tab).code).toEqual({ ...detail, alias: 'east', camera_id: 'A', detailLoaded: false });
    expect(detail).not.toHaveProperty('alias');
});

it('점 없는 파일 이름이라도 지정한 확장자를 양방향으로 유지한다', () => {
    const tab = fromBoardDraft(file);
    expect(tab.payload).toMatchObject({ kind: 'unknown', extension: 'py' });
    expect(toBoardView(createTabRecord(id, tab.payload)).type).toBe('py');
});

it('관리 화면 이름과 겹치는 확장자는 파일로만 표시한다', () => {
    const tab = createTabRecord(id, {
        kind: 'unknown', extension: 'camera', fileSource: createUnlinkedSource('x.camera'),
        content: 'a', savedBaseline: createNoBaseline(),
    });
    expect(boardKind(toBoardView(tab))).toBe('unknown');
});

it('파일에 연결한 뒤 캐시한 화면에도 예제 정보가 남지 않는다', () => {
    const template = { canonicalKey: 'example.sql', origin: 'reference' } as const;
    const input = { ...file, name: 'mine.sql', type: 'sql', template, templateKey: template.canonicalKey, _CHEAT_SHEET: true };
    const board = toBoardView(fromBoardDraft(input));
    expect(board).not.toHaveProperty('template');
    expect(board).not.toHaveProperty('templateKey');
    expect(board).not.toHaveProperty('_CHEAT_SHEET');
    expect(input.template).toBe(template);
});
