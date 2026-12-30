import { useTranslation } from 'react-i18next';
import { Page, Input as DSInput } from '@/design-system/components';

import type { BlockProps } from './Block/types';

export const Duration = ({ pBlockInfo, pSetPanelOption, rowKey, rowIndex, pBlockOrder }: Pick<BlockProps, 'pBlockInfo' | 'pSetPanelOption' | 'rowKey' | 'rowIndex' | 'pBlockOrder'>) => {
    const { t } = useTranslation();
    const sDurationRegex = /^[0-9smhdwMy+-]+$/;
    const handleOption = (e: any, target: string) => {
        if (!sDurationRegex.test(e.target.value) && e.target.value !== '') return;
        const value = e.target.value;
        pSetPanelOption((prev: any) => {
            const index = rowKey && rowIndex ? rowIndex(rowKey) : pBlockOrder;
            if (index < 0 || !prev.blockList?.[index]) return prev;
            const blockList = [...prev.blockList];
            const current = blockList[index];
            blockList[index] = { ...current, duration: { ...current.duration, [target]: value } };
            return { ...prev, blockList };
        });
    };

    return (
        <>
            <Page.Divi />
            <Page.ContentBlock style={{ padding: '4px' }} pHoverNone>
                <Page.DpRow style={{ gap: '4px', flexFlow: 'wrap' }}>
                    <DSInput
                        label={t('panel-block.duration-from.label')}
                        labelPosition="left"
                        placeholder={t('panel-block.duration-from.placeholder')}
                        type="text"
                        value={pBlockInfo?.duration?.from ?? ''}
                        onChange={(aEvent: any) => handleOption(aEvent, 'from')}
                        size="md"
                        style={{ width: '160px' }}
                        data-testid="duration-from"
                    />
                    <DSInput
                        label={t('panel-block.duration-to.label')}
                        labelPosition="left"
                        placeholder={t('panel-block.duration-to.placeholder')}
                        type="text"
                        value={pBlockInfo?.duration?.to ?? ''}
                        onChange={(aEvent: any) => handleOption(aEvent, 'to')}
                        size="md"
                        style={{ width: '160px' }}
                        data-testid="duration-to"
                    />
                </Page.DpRow>
            </Page.ContentBlock>
        </>
    );
};
