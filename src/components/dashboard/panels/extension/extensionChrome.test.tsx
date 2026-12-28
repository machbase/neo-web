import { fireEvent, render } from '@testing-library/react';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import MainPanel from '../Panel';
import PublicPanel from '@/public-dashboard/components/panels/Panel';

jest.mock('@/components/dashboard/extensions/ExtensionPanelRenderer', () => () => null);
jest.mock('@/components/dashboard/panelTypes/chartPipeline/PanelQueryController', () => () => null);

test.each([['main', MainPanel], ['standalone', MainPanel], ['public', PublicPanel]] as const)(
    '%s extension chrome follows the host with no theme and keeps palette text readable', (surface, Panel) => {
        const originalPath = window.location.pathname;
        history.replaceState(null, '', surface === 'public' ? '/web/ui/board/main.dsh' : '/web/ui/view/main.dsh');
        const open = jest.spyOn(window, 'open').mockReturnValue(null);
        try {
            const panel = { id: 'p', type: 'Extension', title: 'Metrics', childBoard: 'Dir/Child #2.DSH' };
            const tree = (theme?: string) => <TabsTestRoot>
                <Panel pBoardInfo={{ id: 'board' }} pPanelInfo={{ ...panel, theme }} pIsView={surface !== 'main'} pIsHeader />
            </TabsTestRoot>;
            const view = render(tree());
            const wrapper = view.container.querySelector<HTMLElement>('.panel-wrap')!;
            const header = view.container.querySelector('.board-panel-header')!;
            expect(header).toHaveTextContent('Metrics');
            expect(header).not.toHaveClass('panel-theme-white');
            expect(wrapper.style.color).toBe('');
            expect(wrapper).not.toHaveClass('neo-dark-island');
            view.rerender(tree('chalk'));
            expect(wrapper).toHaveClass('neo-dark-island');
            expect(wrapper).toHaveStyle({ backgroundColor: '#293441', color: '#ffffff' });
            view.rerender(tree('white'));
            expect(wrapper).not.toHaveClass('neo-dark-island');
            expect(wrapper).toHaveStyle({ backgroundColor: '#ffffff', color: '#333333' });
            if (surface !== 'main') {
                expect(view.queryByTestId('menu-trigger')).toBeNull();
                fireEvent.click(view.getByTestId('child-board'));
                const expectedRoute = surface === 'public' ? '/web/ui/board/Dir/Child%20%232.DSH' : '/web/ui/view/Dir/Child%20%232.DSH';
                expect(open).toHaveBeenCalledWith(window.location.origin + expectedRoute, '_blank', 'noopener,noreferrer');
            }
            // Legacy non-string title objects must not crash React rendering.
            view.rerender(<TabsTestRoot>
                <Panel pBoardInfo={{ id: 'board' }} pPanelInfo={{ ...panel, title: { text: 'Old title' } }} pIsView={surface !== 'main'} pIsHeader />
            </TabsTestRoot>);
        } finally {
            open.mockRestore();
            history.replaceState(null, '', originalPath);
        }
    },
);

jest.mock('mermaid', () => ({ initialize: jest.fn(), run: jest.fn() }));
