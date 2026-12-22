import i18n from '@/i18n';
import { CheckDataCompatibility, getPanelLoadError } from './CheckDataCompatibility';
import { localizePanelLoadError } from './localizePanelLoadError';
import { validateAndRepairDashboardPanel, validateAndRepairTazPanel } from './panelValidator';

it('localizes cached issues after a JSON round trip and never writes them to a saved panel', async () => {
    const panel = { type: "SQL_'Custom", id: 0, x: 2, y: 0, extra: { value: 0 } };
    const before = JSON.stringify(panel);
    const reason = getPanelLoadError(panel)!;
    expect(reason).toEqual({ kind: 'validation', issues: [{ code: 'unknown-chart', params: { value: panel.type } }] });
    expect(localizePanelLoadError(reason, i18n.t)).toBe("Unknown chart type: 'SQL_'Custom'");
    await i18n.changeLanguage('ko');
    try {
        expect(localizePanelLoadError(JSON.parse(JSON.stringify(reason)), i18n.t)).toBe("알 수 없는 차트 유형: 'SQL_'Custom'");
        expect(localizePanelLoadError(getPanelLoadError({})!, i18n.t)).toBe('필수 항목이 없습니다: type');
        expect(localizePanelLoadError({ kind: 'validation', issues: [{ code: 'missing-field', params: { value: 'blockList' } }] }, i18n.t))
            .toBe('기본값이 없는 필수 항목이 누락되었습니다: blockList');
        expect(getPanelLoadError(panel)).toBe(reason);
        expect(JSON.stringify(panel)).toBe(before);
        const board = CheckDataCompatibility(JSON.stringify({ dashboard: { panels: [panel, { id: 'ok', type: 'Video' }] } }), 'dsh');
        expect(board.dashboard.panels[0]).toEqual(panel);
        expect(board.dashboard.panels[1].id).toBe('ok');
    } finally { await i18n.changeLanguage('en'); }
});

it.each(['Missing required field: type', "Unknown chart type: 'SQL'", 'Missing required field with no default: blockList', 'server or runtime error: SQL'])(
    'preserves external text verbatim even for %s',
    (message) => {
        const t = jest.fn(() => 'translated');
        const panel = { toJSON() { throw new Error(message); } };
        const error = getPanelLoadError(panel)!;
        expect(error).toEqual({ kind: 'external', message });
        expect(localizePanelLoadError(error, t)).toBe(message);
        expect(localizePanelLoadError(message, t)).toBe(message);
        expect(t).not.toHaveBeenCalled();
    }
);

it('keeps string diagnostics alongside structured issues for dashboard and tag analyzer callers', () => {
    const result = validateAndRepairDashboardPanel({ type: 'SQL' });
    expect(result.errors.join(' ')).toBe("Unknown chart type: 'SQL'");
    expect(result.issues).toEqual([{ code: 'unknown-chart', params: { value: 'SQL' } }]);
    expect(validateAndRepairTazPanel({ chart_type: 'Line', time_keeper: {}, tag_set: [] })).toMatchObject({ valid: true, issues: [], errors: [] });
});

it('keeps a chart type that happens to be an inherited object key as user data', () => {
    const panel = { type: 'constructor', id: 0 };
    const { issues, errors } = validateAndRepairDashboardPanel(panel);
    expect(issues).toEqual([{ code: 'unknown-chart', params: { value: 'constructor' } }]);
    expect(errors).toEqual(["Unknown chart type: 'constructor'"]);
    expect(panel).toEqual({ type: 'constructor', id: 0 });
});
