import { act, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { ColorPicker } from './index';

test('the default swatch label follows the language and a supplied label stays intact', async () => {
    render(<>
        <ColorPicker color="#123456" onChange={jest.fn()} data-testid="default" />
        <ColorPicker color="#654321" onChange={jest.fn()} data-testid="custom" tooltipContent="Brand 42" />
    </>);
    for (const lang of ['en', 'ko', 'en']) {
        await act(async () => { await i18n.changeLanguage(lang); });
        expect(screen.getByTestId('default')).toHaveAccessibleName(lang === 'ko' ? '색상' : 'Color');
        expect(screen.getByTestId('custom')).toHaveAccessibleName('Brand 42');
    }
});
