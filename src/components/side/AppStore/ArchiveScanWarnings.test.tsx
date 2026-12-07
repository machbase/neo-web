import i18n from '@/i18n';
// issue #1452 — the scan files findings; these pin that they actually reach the
// screen, and that they do so on their OWN terms rather than the banner's.

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ArchiveScanWarnings } from './ArchiveScanWarnings';
import { CatalogStatusIcon } from './CatalogStatusIcon';
import { MAX_VISIBLE_WARNINGS, resolveArchiveWarnings } from './archiveWarningState';
import { getTqlChart } from '@/api/repository/machiot';
import { parseArchiveScan, scanLocalArchives, type LocalArchiveScanError } from '@/api/repository/onpremCatalog';
import { SCRIPT_ERROR_SENTINEL, SCRIPT_NO_OUTPUT_REASON } from './pkgLifecycle/types';

jest.mock('@/api/repository/appStore', () => ({
    ...jest.requireActual('@/api/repository/appStore'),
    postPackageJob: (tql: string, params: Record<string, string>, current: () => boolean) => {
        if (!current()) throw new Error('Login session changed.');
        return jest.requireMock('@/api/repository/machiot').getTqlChart(tql, 'pkg', undefined, params);
    },
}));
jest.mock('@/api/repository/machiot', () => ({ getTqlChart: jest.fn() }));
const mockTql = jest.mocked(getTqlChart);
const tqlResponse = (data: unknown) => ({ data }) as Awaited<ReturnType<typeof getTqlChart>>;

/** A finding shaped exactly as the scan files it. */
const warn = (archive: string, error: string): LocalArchiveScanError => ({ archive, error });

/** N distinct findings, so a folded list can be told apart line by line. */
const manyWarnings = (count: number): LocalArchiveScanError[] =>
    Array.from({ length: count }, (_, i) => warn(`pkg-${i}.zip`, `problem number ${i}`));

describe('resolveArchiveWarnings', () => {
    test('nothing filed ⇒ nothing to show, for both empty and absent input', () => {
        expect(resolveArchiveWarnings([])).toEqual({ visible: [], hiddenCount: 0, total: 0 });
        expect(resolveArchiveWarnings(undefined)).toEqual({ visible: [], hiddenCount: 0, total: 0 });
    });

    test('a short list is shown whole, with nothing hidden', () => {
        const view = resolveArchiveWarnings([warn('a.zip', 'unsupported compression'), warn('b.zip', 'zip: not a valid zip file')]);
        expect(view.total).toBe(2);
        expect(view.hiddenCount).toBe(0);
        expect(view.visible.map((l) => l.message)).toEqual(['unsupported compression', 'zip: not a valid zip file']);
    });

    // The count in the header is the whole point of folding; visible + hidden must
    // reconstruct it exactly or the summary lies about how much is left.
    test('over the cap: only MAX_VISIBLE_WARNINGS render and the remainder is counted', () => {
        const view = resolveArchiveWarnings(manyWarnings(MAX_VISIBLE_WARNINGS + 3));
        expect(view.visible).toHaveLength(MAX_VISIBLE_WARNINGS);
        expect(view.hiddenCount).toBe(3);
        expect(view.total).toBe(MAX_VISIBLE_WARNINGS + 3);
        expect(view.visible.length + view.hiddenCount).toBe(view.total);
    });

    test('expanded shows every line and hides none', () => {
        const view = resolveArchiveWarnings(manyWarnings(MAX_VISIBLE_WARNINGS + 3), true);
        expect(view.visible).toHaveLength(MAX_VISIBLE_WARNINGS + 3);
        expect(view.hiddenCount).toBe(0);
    });

    // An empty `archive` is the scan saying the scan itself failed, not one file.
    test('a finding with no archive is named after the scan rather than left blank', () => {
        const view = resolveArchiveWarnings([warn('', 'archive scan failed')]);
        expect(view.visible[0].subject).toBeUndefined();
    });

    // Identical records are legal — the scan filed two findings, so two are shown
    // and the total says two. Collapsing them would make the header disagree.
    test('duplicate records are NOT merged; the total matches what the scan filed', () => {
        const view = resolveArchiveWarnings([warn('a.zip', 'same'), warn('a.zip', 'same')]);
        expect(view.total).toBe(2);
        expect(view.visible.map((l) => l.key)).toEqual(['0', '1']);
    });

    test('a record with no message text is dropped — it could only render as a blank line', () => {
        const view = resolveArchiveWarnings([warn('a.zip', '   '), warn('b.zip', 'real problem')]);
        expect(view.total).toBe(1);
        expect(view.visible[0].subject).toBe('b.zip');
    });
});

describe('ArchiveScanWarnings', () => {
    test('a silent script updates the warning and tooltip live, even alongside identical server text', async () => {
        mockTql.mockResolvedValueOnce(tqlResponse({ success: true, data: { rows: [] } }))
            .mockResolvedValueOnce(tqlResponse({ success: false, reason: SCRIPT_NO_OUTPUT_REASON }))
            .mockResolvedValueOnce(tqlResponse({ success: true, data: { rows: [SCRIPT_ERROR_SENTINEL + SCRIPT_NO_OUTPUT_REASON] } }));
        const scans = await Promise.all([scanLocalArchives(), scanLocalArchives(), scanLocalArchives()]);
        const warnings = scans.flatMap(scan => scan.errors);
        const before = JSON.stringify(warnings);
        const messages = {
            ko: '스크립트가 결과를 출력하기 전에 오류로 중단된 것 같습니다.',
            ja: 'スクリプトは結果を出力する前にエラーで停止した可能性があります。',
            zh: '脚本可能在输出结果前因错误而中止。',
            en: SCRIPT_NO_OUTPUT_REASON,
        };
        render(<ArchiveScanWarnings pWarnings={warnings} />);
        try {
            for (const [language, text] of Object.entries(messages)) {
                await act(async () => { await i18n.changeLanguage(language); });
                const items = screen.getAllByRole('listitem');
                expect(items).toHaveLength(3);
                [text, SCRIPT_NO_OUTPUT_REASON, SCRIPT_NO_OUTPUT_REASON].forEach((expected, index) => {
                    expect(within(items[index]).getByText(expected)).toBeInTheDocument();
                    expect(items[index].title).toBe(`${i18n.t('archive-warnings.scan.label')} — ${expected}`);
                });
            }
            expect(mockTql).toHaveBeenCalledTimes(3);
            expect(JSON.stringify(warnings)).toBe(before);
        } finally {
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });

    test('script fallbacks are localized only when no reason was supplied', async () => {
        mockTql.mockResolvedValueOnce(tqlResponse({ success: true, data: { rows: [SCRIPT_ERROR_SENTINEL] } }))
            .mockResolvedValueOnce(tqlResponse({ success: false }))
            .mockRejectedValueOnce(null)
            .mockResolvedValueOnce(tqlResponse({ success: false, reason: 'script failed' }));
        const scans = await Promise.all([scanLocalArchives(), scanLocalArchives(), scanLocalArchives(), scanLocalArchives()]);
        render(<ArchiveScanWarnings pWarnings={scans.flatMap(scan => scan.errors)} />);
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            expect(screen.getByText('스크립트 실행이 중단되었습니다.')).toBeVisible();
            expect(screen.getByText('스크립트를 실행하지 못했습니다.')).toBeVisible();
            expect(screen.getByText('스크립트 오류가 발생했습니다.')).toBeVisible();
            expect(screen.getByText('script failed')).toBeVisible();
        } finally {
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });

    test('a missing manifest field is explained locally while the same scan text and file names stay verbatim', async () => {
        const raw = 'incomplete package.json (name/version missing)';
        const scan = parseArchiveScan(JSON.stringify({ archives: [
            { archive: 'half.ZIP', name: 'pkg-x' },
            { archive: 'half.zip', error: raw },
            { archive: 'ok.zip', name: 'pkg-y', version: '1.0.0' },
        ] }));
        render(<ArchiveScanWarnings pWarnings={scan.errors} />);
        try {
            await act(async () => { await i18n.changeLanguage('ko'); });
            const [local, server] = screen.getAllByRole('listitem');
            expect(local.title).toBe('half.ZIP — package.json에 이름 또는 버전이 없습니다.');
            expect(server.title).toBe(`half.zip — ${raw}`);
            expect(scan.archives.map(entry => entry.name)).toEqual(['pkg-y']);
        } finally {
            await act(async () => { await i18n.changeLanguage('en'); });
        }
    });

    test('no warnings ⇒ renders nothing at all; a clean server looks clean', () => {
        const { container } = render(<ArchiveScanWarnings pWarnings={[]} />);
        expect(container).toBeEmptyDOMElement();
    });

    test('an undefined list (nothing has scanned yet) also renders nothing', () => {
        const { container } = render(<ArchiveScanWarnings pWarnings={undefined} />);
        expect(container).toBeEmptyDOMElement();
    });

    test('one warning renders its subject and its message verbatim', () => {
        render(<ArchiveScanWarnings pWarnings={[warn('broken.zip', 'zip: not a valid zip file')]} />);
        expect(screen.getByText('broken.zip')).toBeInTheDocument();
        expect(screen.getByText('zip: not a valid zip file')).toBeInTheDocument();
        expect(screen.getByText('1 archive problem')).toBeInTheDocument();
    });

    // The three findings a real server produces today (manual extraction of
    // opcua-client, replication and `stage`) must all be legible, remedy included.
    test('several warnings each render, remedy text and all', () => {
        render(
            <ArchiveScanWarnings
                pWarnings={[
                    warn('neo-pkg-opcua-client-main', '"neo-pkg-opcua-client-main" contains package "neo-pkg-opcua-client" — looks manually extracted. Remove it and install through the App Store so the install script runs.'),
                    warn('neo-pkg-replication-1.0.5', '"neo-pkg-replication-1.0.5" contains package "neo-pkg-replication" — looks manually extracted. Remove it and install through the App Store so the install script runs.'),
                    warn('stage', '"stage" contains package "neo-pkg-opcua-client" — looks manually extracted. Remove it and install through the App Store so the install script runs.'),
                ]}
            />
        );
        expect(screen.getByText('3 archive problems')).toBeInTheDocument();
        expect(screen.getByText('neo-pkg-opcua-client-main')).toBeInTheDocument();
        expect(screen.getByText('neo-pkg-replication-1.0.5')).toBeInTheDocument();
        expect(screen.getByText('stage')).toBeInTheDocument();
        expect(screen.getAllByText(/Remove it and install through the App Store/)).toHaveLength(3);
        // Under the cap, so nothing folds and no disclosure control appears.
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    test('over the cap: the header states the true total and the rest folds behind "+N more"', () => {
        render(<ArchiveScanWarnings pWarnings={manyWarnings(MAX_VISIBLE_WARNINGS + 2)} />);
        expect(screen.getByText(`${MAX_VISIBLE_WARNINGS + 2} archive problems`)).toBeInTheDocument();
        expect(screen.getAllByRole('listitem')).toHaveLength(MAX_VISIBLE_WARNINGS);
        expect(screen.getByRole('button', { name: '+2 more' })).toBeInTheDocument();
        // The folded ones are genuinely absent, not merely hidden with CSS.
        expect(screen.queryByText(`problem number ${MAX_VISIBLE_WARNINGS + 1}`)).not.toBeInTheDocument();
    });

    test('pressing "+N more" reveals every warning, and collapsing puts them back', () => {
        render(<ArchiveScanWarnings pWarnings={manyWarnings(MAX_VISIBLE_WARNINGS + 2)} />);
        fireEvent.click(screen.getByRole('button', { name: '+2 more' }));
        expect(screen.getAllByRole('listitem')).toHaveLength(MAX_VISIBLE_WARNINGS + 2);
        expect(screen.getByText(`problem number ${MAX_VISIBLE_WARNINGS + 1}`)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
        expect(screen.getAllByRole('listitem')).toHaveLength(MAX_VISIBLE_WARNINGS);
    });
});

// THE CONTRACT THIS FEATURE EXISTS FOR. The findings describe individual files, so
// they must survive a perfectly healthy hub — `CatalogStatusIcon` returns null at
// `mode: 'online'`, and hanging the warnings off that (or off any other catalog
// status) would make the most common real case invisible. Both components are
// rendered together as the panel renders them.
describe('scan warnings are independent of the catalog status indicator', () => {
    test('mode "online": the indicator says nothing, and the warnings are still on screen', () => {
        render(
            <>
                <CatalogStatusIcon pStatus={{ mode: 'online' }} pEntryCount={7} />
                <ArchiveScanWarnings pWarnings={[warn('stage', '"stage" contains package "neo-pkg-opcua-client" — looks manually extracted. Remove it and install through the App Store so the install script runs.')]} />
            </>
        );
        // The indicator rendered nothing at all — none of its copy is on screen…
        expect(screen.queryByRole('status', { name: /hub unreachable|Local-only|Catalog unavailable/ })).not.toBeInTheDocument();
        // …and the finding is on screen.
        expect(screen.getByText('stage')).toBeInTheDocument();
        expect(screen.getByText('1 archive problem')).toBeInTheDocument();
    });

    test('offline: indicator AND warnings render together — one is not a substitute for the other', () => {
        render(
            <>
                <CatalogStatusIcon pStatus={{ mode: 'offline', hubError: 'network down' }} pEntryCount={2} />
                <ArchiveScanWarnings pWarnings={[warn('half.zip', 'incomplete package.json (name/version missing)')]} />
            </>
        );
        expect(screen.getByRole('status', { name: 'Offline — hub unreachable' })).toBeInTheDocument();
        expect(screen.getByText('incomplete package.json (name/version missing)')).toBeInTheDocument();
    });

    test('an online server with no findings shows neither', () => {
        const { container } = render(
            <>
                <CatalogStatusIcon pStatus={{ mode: 'online' }} pEntryCount={7} />
                <ArchiveScanWarnings pWarnings={[]} />
            </>
        );
        expect(container).toBeEmptyDOMElement();
    });
});

test('translates the summary but keeps archive names and scan messages unchanged', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        render(<ArchiveScanWarnings pWarnings={[warn('', 'server: unable to scan'), warn('Local archive scan', 'verbatim error'), ...manyWarnings(4)]} />);
        expect(screen.getByText('압축 파일 문제 6건')).toBeInTheDocument();
        expect(screen.getByText('로컬 압축 파일 검사')).toBeInTheDocument();
        expect(screen.getByText('Local archive scan')).toBeInTheDocument();
        expect(screen.getByText('server: unable to scan')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '2개 더 보기' }));
        expect(screen.getAllByRole('listitem')).toHaveLength(6);
        fireEvent.click(screen.getByRole('button', { name: '접기' }));
        expect(screen.getAllByRole('listitem')).toHaveLength(4);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
