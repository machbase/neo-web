import { act, fireEvent, render, screen } from '@testing-library/react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { RawRowDetailModal } from './RawRowDetailModal';

function Harness() {
    const { t } = useTranslation();
    return (
        <RawRowDetailModal
            title="plant1.line1.temperature"
            rowKey={0}
            position={t('viewer-controls.row-position.label', { index: 1, total: 30 })}
            subtitle="MACHBASEDB.SYS.TAG"
            fields={[
                { key: 'time', label: t('viewer-controls.header-time.label'), exportLabel: 'Time', value: '2026-01-01 00:00:00' },
                { key: 'name', label: t('viewer-controls.header-name.label'), exportLabel: 'Name', value: 'plant1.line1.temperature' },
                { key: 'value', label: t('viewer-controls.header-value.label'), exportLabel: 'Value', value: 10 },
            ]}
            hasPrevious={false}
            hasNext
            onPrevious={jest.fn()}
            onNext={jest.fn()}
            onClose={jest.fn()}
        />
    );
}

test('keeps English JSON export keys, preserves scroll position, and updates copy hints on language change', async () => {
    const written: string[] = [];
    let resolveCopy!: () => void;
    const writeText = jest.fn((text: string) => {
        written.push(text);
        if (written.length === 1) return Promise.resolve();
        return new Promise<void>((resolve) => { resolveCopy = resolve; });
    });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    try {
        await act(async () => { await i18n.changeLanguage('ko'); });
        render(<Harness />);
        fireEvent.click(screen.getByRole('button', { name: 'JSON 복사' }));
        expect(JSON.parse(written[0])).toEqual({
            Time: '2026-01-01 00:00:00',
            Name: 'plant1.line1.temperature',
            Value: '10',
        });

        await act(async () => { await i18n.changeLanguage('en'); });
        const body = document.querySelector('.raw-row-modal-fields') as HTMLDivElement;
        body.scrollTop = 125;

        fireEvent.click(screen.getByRole('button', { name: 'Copy Time' }));
        await act(async () => { await i18n.changeLanguage('ko'); });
        expect(body.scrollTop).toBe(125);

        await act(async () => { resolveCopy(); });
        expect(screen.getByText('시간 복사됨')).toBeInTheDocument();
        expect(screen.queryByText('Time 복사됨')).not.toBeInTheDocument();
    } finally {
        await act(async () => { await i18n.changeLanguage('en'); });
    }
});
