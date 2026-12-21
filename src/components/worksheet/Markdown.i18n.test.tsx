import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { RecoilRoot } from 'recoil';
import i18n from '@/i18n';
import { ClipboardCopy } from '@/utils/ClipboardCopy';
import { Toast } from '@/design-system/components';
import { Markdown } from './Markdown';

jest.mock('@/api/repository/markdown', () => ({ rpcMarkdownRender: jest.fn(async () => '<pre><code>SELECT * FROM TAG</code></pre>') }));
jest.mock('@/utils/ClipboardCopy', () => ({ ClipboardCopy: jest.fn() }));
jest.mock('@/design-system/components/Toast', () => ({ Toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() } }));
jest.mock('@/plugin/mermaid', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('@/plugin/chartext', () => ({ __esModule: true, default: jest.fn(), disposeChartext: jest.fn(), resizeChartext: jest.fn() }));
jest.mock('@/plugin/geomap', () => ({ __esModule: true, default: jest.fn(), disposeGeomap: jest.fn(), resizeGeomap: jest.fn() }));

it('copies the original SQL and changes the confirmation after switching language', async () => {
    await act(async () => { await i18n.changeLanguage('ko'); });
    try {
        const { container } = render(<RecoilRoot><Markdown pIdx={1} pType="mrk" pContents={'```sql\nSELECT * FROM TAG\n```'} /></RecoilRoot>);
        let button: Element | null = null;
        await waitFor(() => {
            button = Array.from(container.querySelectorAll('*')).map(node => node.shadowRoot?.querySelector('.cp-button')).find(Boolean) ?? null;
            expect(button).not.toBeNull();
        });
        fireEvent.click(button!);
        expect(ClipboardCopy).toHaveBeenCalledWith('SELECT * FROM TAG');
        expect(Toast.success).toHaveBeenCalledWith('내용을 복사했습니다', { content: expect.anything() });
        const notice = render(jest.mocked(Toast.success).mock.calls[0][1]?.content);
        expect(notice.container.textContent).toBe('내용을 복사했습니다');
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(notice.container.textContent).toBe('copied content');
        expect(ClipboardCopy).toHaveBeenCalledTimes(1);
        expect(Toast.success).toHaveBeenCalledTimes(1);
        fireEvent.click(button!);
        expect(Toast.success).toHaveBeenLastCalledWith('copied content', { content: expect.anything() });
        expect(ClipboardCopy).toHaveBeenCalledTimes(2);
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});
