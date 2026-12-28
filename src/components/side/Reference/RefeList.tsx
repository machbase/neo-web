import { useTranslation } from 'react-i18next';
import { useOpenTemplate } from '@/components/newBoard/useOpenTemplate';
import icons from '@/utils/icons';
import { useState } from 'react';
import { LuCloudDownload } from 'react-icons/lu';
import { Loader } from '../../loader';
import { Button, Side } from '@/design-system/components';
import { isBuiltinEducationReference, isQuickInstallable, openReferenceUrl, REFERENCE_ITEM, useQuickInstall } from './referenceActions';
import styles from './index.module.scss';

/** The server writes the names in capitals; a panel's groups read as the menu's. A short one is an initialism (SDK). */
const groupName = (label: string) => (label.length > 4 && label === label.toUpperCase() ? label[0] + label.slice(1).toLowerCase() : label);

/** `pIsPanel`: the group the panel itself is named after. Its rows go first, with no name over them. */
const RefList = ({ pValue, pIsPanel = false }: { pValue: any; pIsPanel?: boolean }) => {
    const { t } = useTranslation();
    const [sCollapseTree, setCollapseTree] = useState(true);
    const openTemplate = useOpenTemplate();
    const { install, isInstalling, prompt: sClonePrompt } = useQuickInstall();
    const openReference = (item: REFERENCE_ITEM) => item.type === 'url' ? openReferenceUrl(item) : openTemplate(item);
    return (
        <div className={sCollapseTree ? styles.open : undefined}>
            {!pIsPanel && (
                <Side.Collapse pCallback={() => setCollapseTree(!sCollapseTree)} pCollapseState={sCollapseTree}>
                    <span>{groupName(pValue.label)}</span>
                </Side.Collapse>
            )}
            {sCollapseTree && (
                <Side.List>
                    {pValue.items.map((aItem: REFERENCE_ITEM, aIdx: number) => {
                        return (
                            <Side.Item data-testid={`reference-item-${encodeURIComponent(aItem.address)}`} key={aIdx} onClick={() => openReference(aItem)}>
                                <Side.ItemContent>
                                    <Side.ItemIcon>{icons(aItem?.type)}</Side.ItemIcon>
                                    <Side.ItemText>{isBuiltinEducationReference(aItem) ? t('reference-widget.education.label') : aItem?.title}</Side.ItemText>
                                </Side.ItemContent>
                                {isQuickInstallable(aItem?.title) ? (
                                    <Side.ItemAction>
                                        <QuickInstall pItem={aItem} pIsProcessing={isInstalling(aItem)} pQuickInstall={install} />
                                    </Side.ItemAction>
                                ) : null}
                            </Side.Item>
                        );
                    })}
                </Side.List>
            )}
            {sClonePrompt}
        </div>
    );
};
export default RefList;

const QuickInstall = ({ pItem, pIsProcessing, pQuickInstall }: { pItem: REFERENCE_ITEM; pIsProcessing: boolean; pQuickInstall: (aItem: REFERENCE_ITEM) => Promise<void> }) => {
    const { t } = useTranslation();
    const handleQuickInstall = async (e: React.MouseEvent<HTMLDivElement>, aItem: REFERENCE_ITEM) => {
        if (pIsProcessing) return;
        e.stopPropagation();
        await pQuickInstall(aItem);
    };

    return (
        <Button
            size="side"
            variant="ghost"
            isToolTip
            toolTipContent={t('reference-install.quick-install.message')}
            data-testid={`quick-install-${encodeURIComponent(pItem.address)}`}
            icon={pIsProcessing ? <Loader width="14px" height="14px" /> : <LuCloudDownload size={16} />}
            onClick={(e: any) => handleQuickInstall(e, pItem)}
        />
    );
};
