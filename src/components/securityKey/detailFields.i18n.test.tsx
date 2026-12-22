import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useTranslation } from 'react-i18next';
import { localizeTabTitle } from '@/i18n/tabTitle';
import { detailFields, useTabListItem } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import type { KeyItemType } from '@/api/repository/key';
import type { ApiTokenItemType } from '@/api/repository/token';
import i18n from '@/i18n';
import { ApiToken } from './apiToken';
import { SecurityKey } from './index';

function DetailTitle() {
    const { t } = useTranslation();
    const item = useTabListItem('detail', 'tabBar')!;
    return <output data-testid="title">{localizeTabTitle(item, t)}</output>;
}

function renderDetail(type: 'token' | 'key', code: ApiTokenItemType | KeyItemType) {
    const board = {
        id: 'detail', type, path: '', panels: [], range_bgn: '', range_end: '',
        ...detailFields(type === 'token' ? 'TOKEN' : 'CERT', code),
    };
    render(
        <TabsTestRoot initialBoards={[board]}>
            <DetailTitle />
            {type === 'token' ? <ApiToken ownerTabId={board.id} pCode={board.code} /> : <SecurityKey ownerTabId={board.id} pCode={board.code} />}
        </TabsTestRoot>
    );
}

test('translates token field labels while keeping the returned values', async () => {
    const token = { id: 17, name: 'SQL operator', user: 'SYS', hint: 'abc****xyz', createdAt: 1700000000, notAfter: 2000000000 };
    renderDetail('token', token);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('title')).toHaveTextContent('토큰: SQL operator');
        expect(screen.getByText('생성 일시')).toBeInTheDocument();
        expect(screen.getByText('마지막 사용')).toBeInTheDocument();
        expect(screen.getByText('abc****xyz')).toBeInTheDocument();
        expect(screen.getByText('SYS')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test('translates certificate field labels while keeping its identity', async () => {
    const key = { idx: 0, id: 21, name: 'edge-sql', notBefore: 1700000000, notAfter: 2000000000 };
    renderDetail('key', key);
    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(screen.getByTestId('title')).toHaveTextContent('인증서: edge-sql');
        expect(screen.getByText('시작 일시')).toBeInTheDocument();
        expect(screen.getByText('만료 일시')).toBeInTheDocument();
        expect(screen.getByText('edge-sql')).toBeInTheDocument();
        expect(screen.getByText('21')).toBeInTheDocument();
    } finally { await act(async () => { await i18n.changeLanguage('en'); }); }
});

test.each(['token', 'certificate'])('translates %s expiry durations without changing credential values', async (kind) => {
    const now = 1_800_000_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now * 1000);
    const value = { id: 21, idx: 0, name: 'SQL-key', user: 'SYS', hint: 'abc****xyz', createdAt: now - 86400, notBefore: now - 86400, notAfter: now + 21600 };
    renderDetail(kind === 'token' ? 'token' : 'key', value);
    try {
        expect(screen.getAllByText(/under a day/).length).toBeGreaterThan(0);
        for (const [language, certificate, token] of [
            ['ko', '새 인증서', '새 토큰'],
            ['ja', '新しい証明書', '新しいトークン'],
            ['zh', '新证书', '新令牌'],
        ]) {
            await act(async () => { await i18n.changeLanguage(language); });
            const expected = kind === 'token' ? token : certificate;
            const other = kind === 'token' ? certificate : token;
            expect(screen.getByText(new RegExp(expected))).not.toHaveTextContent(other);
            if (language === 'ko') expect(screen.getAllByText(/1일 미만/).length).toBeGreaterThan(0);
            expect(screen.getByText('SQL-key')).toBeInTheDocument();
            expect(value.notAfter).toBe(now + 21600);
        }
        await act(async () => { await i18n.changeLanguage('en'); });
        expect(screen.getAllByText(/under a day/).length).toBeGreaterThan(0);
    } finally { clock.mockRestore(); await act(async () => { await i18n.changeLanguage('en'); }); }
});
