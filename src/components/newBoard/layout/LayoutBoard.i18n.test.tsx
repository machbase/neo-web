import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import i18n from '@/i18n';
import { LayoutBoard } from './LayoutBoard';
import { setLayoutDrag } from './layoutDrag';
import { translateLayoutReason } from './layoutReason';
import { createDefaultLayout, createSection, createWidget, parseLayout, serializeLayout, updateNode } from './layoutModel';

beforeAll(() => { window.matchMedia = jest.fn().mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() }); });

test('refuses narrow drops in the selected language and leaves the saved layout and external messages alone', async () => {
    const narrow = createSection('One', [], 1);
    const pulse = createWidget('pulse');
    const nodes = [createSection('Root', [pulse, narrow])];
    const before = JSON.stringify(serializeLayout(nodes));
    const change = jest.fn();
    const refused = jest.fn();
    render(<LayoutBoard pNodes={nodes} pEditing pOnSelect={jest.fn()} pOnChange={change} pOnRemove={jest.fn()} pOnRefused={refused} pRenderWidget={() => null} pWidgetLabel={() => 'Pulse'} />);
    try {
        for (const language of ['en', 'ko', 'en']) {
            await act(async () => { await i18n.changeLanguage(language); });
            const expected = language === 'ko' ? '이 위젯에는 2칸이 필요합니다. 현재 구역은 1칸입니다.' : 'That section is too narrow: this needs 2 columns and it has 1.';
            const target = within(screen.getByTestId(`section-${narrow.id}`)).getByTestId('body');
            setLayoutDrag({ from: 'panel', create: () => createWidget('create') });
            fireEvent.drop(target);
            expect(translateLayoutReason(refused.mock.lastCall[0], i18n.t)).toBe(expected);
            setLayoutDrag({ from: 'board', id: pulse.id });
            fireEvent.drop(target);
            expect(translateLayoutReason(refused.mock.lastCall[0], i18n.t)).toBe(expected);
            for (const external of ['constructor', 'Already removed.', 'Server: That section is too narrow: this needs 2 columns and it has 1.']) {
                expect(translateLayoutReason(external, i18n.t)).toBe(external);
            }
        }
        expect(refused).toHaveBeenCalledTimes(6);
        expect(change).not.toHaveBeenCalled();
        expect(JSON.stringify(serializeLayout(nodes))).toBe(before);
    } finally {
        setLayoutDrag(undefined);
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('translates built-in default sections without changing saved or user-defined names', async () => {
    const defaults = createDefaultLayout();
    const before = JSON.stringify(defaults);
    const props = { pEditing: false, pOnSelect: jest.fn(), pOnChange: jest.fn(), pOnRemove: jest.fn(), pOnRefused: jest.fn(), pRenderWidget: () => null, pWidgetLabel: () => 'widget' };
    const view = render(<LayoutBoard {...props} pNodes={defaults} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByRole('heading', { name: '서버 현황' })).toBeInTheDocument();
        expect(screen.getByText('_NEO_STATZ · 매분 · 최근 1시간')).toBeInTheDocument();
        expect(JSON.stringify(defaults)).toBe(before);
        view.rerender(<LayoutBoard {...props} pNodes={defaults} pEditing />);
        expect(screen.getByDisplayValue('서버 현황')).toBeInTheDocument();
        expect(props.pOnChange).not.toHaveBeenCalled();
        expect(JSON.stringify(defaults)).toBe(before);
        const custom = createSection('Server pulse', [createWidget('pulse')], 4, '_NEO_STATZ · every minute · last 1 hour');
        view.rerender(<LayoutBoard {...props} pNodes={[...defaults, custom]} pEditing />);
        expect(screen.getByDisplayValue('서버 현황')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Server pulse')).toBeInTheDocument();
        view.rerender(<LayoutBoard {...props} pNodes={[createSection('Server pulse', [], 4, '_NEO_STATZ · every minute · last 1 hour')]} />);
        expect(screen.getByRole('heading', { name: 'Server pulse' })).toBeInTheDocument();
        expect(screen.getByText('_NEO_STATZ · every minute · last 1 hour')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('translates editing controls and keeps names and node identifiers', async () => {
    const widget = createWidget('clock');
    const section = createSection('Plant A', [widget]);
    const change = jest.fn();
    const refused = jest.fn();
    render(<LayoutBoard pNodes={[section]} pEditing pOnSelect={jest.fn()} pOnChange={change} pOnRemove={jest.fn()} pOnRefused={refused} pRenderWidget={() => null} pWidgetLabel={() => 'Clock 1'} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByLabelText('섹션 제목')).toHaveValue('Plant A');
        expect(screen.getByTestId('widget-resize')).toHaveAccessibleName('Clock 1 높이');
        expect(screen.getByTestId('widget-resize')).toHaveAttribute('title', '끌어서 이 위젯의 높이 설정');
        fireEvent.change(screen.getByLabelText('섹션 제목'), { target: { value: 'Plant B' } });
        expect(change).toHaveBeenCalledWith([expect.objectContaining({ id: section.id, title: 'Plant B', children: [expect.objectContaining({ id: widget.id })] })]);
        expect(screen.getAllByRole('button', { name: 'Clock 1 제거' })).toHaveLength(2);
        fireEvent.click(screen.getByTestId('move-up'));
        expect(refused).toHaveBeenCalledWith({ code: 'first' });
        expect(translateLayoutReason(refused.mock.lastCall[0], i18n.t)).toBe('이미 맨 앞입니다.');
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});

test('resized default sections survive saving but a manually retyped identical title stays literal', async () => {
    const defaults = createDefaultLayout();
    const resized = updateNode(defaults, defaults[0].id, { height: 280 });
    const saved = parseLayout(JSON.parse(JSON.stringify(serializeLayout(resized))))!;
    const props = { pEditing: false, pOnSelect: jest.fn(), pOnChange: jest.fn(), pOnRemove: jest.fn(), pOnRefused: jest.fn(), pRenderWidget: () => null, pWidgetLabel: () => 'widget' };
    const view = render(<LayoutBoard {...props} pNodes={saved} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByRole('heading', { name: '서버 현황' })).toBeInTheDocument();
        expect(saved[0]).toMatchObject({ title: 'Server pulse', height: 280 });
        const edited = updateNode(saved, saved[0].id, { title: 'Server pulse', note: undefined });
        view.rerender(<LayoutBoard {...props} pNodes={parseLayout(serializeLayout(edited))!} />);
        expect(screen.getByRole('heading', { name: 'Server pulse' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: i18n.t('widget-panel.builtin.create.title') })).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('preserves a custom note on a section that still has a built-in defaultTitle', async () => {
    const parsed = parseLayout({
        version: 1,
        nodes: [{
            kind: 'section',
            id: 'custom',
            title: 'Recent',
            defaultTitle: 'recent',
            note: 'Night shift · SQL {{name}}',
            size: 4,
            children: [{ id: 'recent-1', kind: 'widget', type: 'recent', size: 4 }],
        }],
    })!;
    const props = { pEditing: false, pOnSelect: jest.fn(), pOnChange: jest.fn(), pOnRemove: jest.fn(), pOnRefused: jest.fn(), pRenderWidget: () => null, pWidgetLabel: () => 'widget' };
    render(<LayoutBoard {...props} pNodes={parsed} />);
    try {
        expect(screen.getByText('Night shift · SQL {{name}}')).toBeInTheDocument();
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByRole('heading', { name: i18n.t('widget-panel.builtin.recent.title') })).toBeInTheDocument();
        expect(screen.getByText('Night shift · SQL {{name}}')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('never infers defaultNote from defaultTitle or revives cleared defaultNote after save/reload', async () => {
    const mismatched = parseLayout({
        version: 1,
        nodes: [{
            kind: 'section',
            id: 'plant',
            title: 'Plant A',
            defaultTitle: 'recent',
            note: 'On this browser',
            size: 4,
            children: [{ id: 'clock-1', kind: 'widget', type: 'clock', size: 1 }],
        }],
    })!;
    const defaults = createDefaultLayout();
    const recent = defaults[2].children[1];
    const updated = updateNode(defaults, recent.id, { note: 'On this browser' });
    const reloaded = parseLayout(JSON.parse(JSON.stringify(serializeLayout(updated))))!;
    const props = { pEditing: false, pOnSelect: jest.fn(), pOnChange: jest.fn(), pOnRemove: jest.fn(), pOnRefused: jest.fn(), pRenderWidget: () => null, pWidgetLabel: () => 'widget' };
    const view = render(<LayoutBoard {...props} pNodes={mismatched} />);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByRole('heading', { name: 'Plant A' })).toBeInTheDocument();
        expect(screen.getByText('On this browser')).toBeInTheDocument();
        view.rerender(<LayoutBoard {...props} pNodes={reloaded} />);
        expect(screen.getByText('On this browser')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
