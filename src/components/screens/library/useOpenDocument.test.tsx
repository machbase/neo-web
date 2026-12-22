import { act, renderHook } from '@testing-library/react';
import { EDITABLE_FILE_EXTENSIONS, EDITABLE_TEXT_EXTENSIONS } from '@/features/tabs/core/fileCapabilities';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import { isBoardSaved } from '@/utils/boardSaveStatus';
import { canSaveTab, languageOf } from './documentKinds';
import { useOpenDocument } from './useOpenDocument';

it('keeps every kind an editor opens', () => {
    expect(EDITABLE_FILE_EXTENSIONS.filter((aKind) => !canSaveTab({ type: aKind }))).toEqual([]);
    expect(EDITABLE_TEXT_EXTENSIONS.filter((aKind) => !languageOf(aKind))).toEqual([]);
});

it.each(EDITABLE_TEXT_EXTENSIONS)('opens a %s document in a tab of its kind', (aKind) => {
    const { result } = renderHook(() => ({ open: useOpenDocument(), read: useReadTabsTransaction() }), {
        wrapper: ({ children }) => <TabsTestRoot initialBoards={[]}>{children}</TabsTestRoot>,
    });
    act(() => void result.current.open({ id: 'd1', name: `page.${aKind}`, kind: aKind }, 1, 'text of it'));
    expect(result.current.read.getBoards().at(-1)).toMatchObject({ type: aKind, name: `page.${aKind}`, code: 'text of it', path: '' });
    // nothing to save until it is edited
    expect(isBoardSaved(result.current.read.getBoards().at(-1))).toBe(true);
});

it.each([
    ['wrk', '{"data":[{"type":"sql","contents":"SELECT 1;"}]}'],
    ['dsh', '{"dashboard":{"title":"A","panels":[],"variables":[],"timeRange":{"start":"now-1h","end":"now","refresh":"Off"}}}'],
    ['taz', '{"version":"2.1.0","panels":[],"boardTimeRange":{"start":"","end":""}}'],
])('opens a %s document with nothing to save', (aKind, aContent) => {
    const { result } = renderHook(() => ({ open: useOpenDocument(), read: useReadTabsTransaction() }), {
        wrapper: ({ children }) => <TabsTestRoot initialBoards={[]}>{children}</TabsTestRoot>,
    });
    act(() => void result.current.open({ id: 'd1', name: `page.${aKind}`, kind: aKind }, 1, aContent));
    const sTab = result.current.read.getBoards().at(-1);
    expect(sTab).toMatchObject({ type: aKind, templateKey: 'workspace:d1@1' });
    expect(isBoardSaved(sTab)).toBe(true);
});
