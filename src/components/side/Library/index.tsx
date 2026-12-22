import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { LuPlus, LuSearch } from 'react-icons/lu';
import type { WorkspaceDoc } from '@/api/repository/workspaceDocs';
import { SaveTabModal } from '@/components/screens/library/SaveTabModal';
import { useLibrary } from '@/components/screens/library/useLibrary';
import { Button, Side } from '@/design-system/components';
import { SCREEN_TITLES } from '@/features/tabs/core/screens';
import { useActiveTabKind, useManagementTabs } from '@/features/tabs/runtime';
import { useShortTime } from '@/utils/shortTime';
import icons from '@/utils/icons';
import styles from './index.module.scss';

/** My workspace's documents (#1610). The picked one opens in the screen. */
export const LibrarySide = () => {
    const { t } = useTranslation();
    const shortTime = useShortTime();
    const { docs, allowed, loading, loadedAt, error, currentId, pick, reload } = useLibrary();
    const { open } = useManagementTabs();
    const sIsScreenOpen = useActiveTabKind() === 'library';
    const [sQuery, setQuery] = useState('');
    const [sIsSaving, setIsSaving] = useState(false);

    useEffect(() => {
        void reload();
    }, [reload]);

    const sText = sQuery.trim().toLowerCase();
    const sFound = docs.filter((aDoc) => aDoc.name.toLowerCase().includes(sText));

    const handlePick = (aDoc: WorkspaceDoc) => {
        pick(aDoc.id);
        open('library', { name: SCREEN_TITLES.library, code: undefined, savedCode: false });
    };

    return (
        <>
            {allowed ? (
                <label className={styles.search}>
                    <LuSearch size={16} aria-hidden />
                    <input
                        type="text"
                        value={sQuery}
                        placeholder={t('workspace.library.search.placeholder')}
                        aria-label={t('workspace.library.search.placeholder')}
                        data-testid="library-search"
                        onChange={(aEvent) => setQuery(aEvent.target.value)}
                        onKeyDown={(aEvent) => aEvent.key === 'Escape' && setQuery('')}
                    />
                </label>
            ) : null}
            <Side.Container data-testid="library-side">
                <Side.Section>
                    <Side.HeaderActions>
                        <Button.Group>
                            {allowed ? (
                                <Button
                                    size="side"
                                    variant="ghost"
                                    icon={<LuPlus size={16} />}
                                    isToolTip
                                    toolTipContent={t('workspace.library.save-tab.title')}
                                    data-testid="library-save-tab"
                                    onClick={() => setIsSaving(true)}
                                />
                            ) : null}
                            <Side.Refresh data-testid="library-refresh" pLoading={loading} onClick={() => void reload()} />
                        </Button.Group>
                    </Side.HeaderActions>
                    {allowed ? (
                        <Side.State
                            data-testid="library-load-error"
                            pLoading={loading}
                            pError={error}
                            pLoadedAt={loadedAt}
                            pIsEmpty={docs.length === 0}
                            pEmpty={t('workspace.library.empty.title')}
                            pOnRetry={() => void reload()}
                        />
                    ) : (
                        <p className={styles.none}>{t('workspace.library.denied.message')}</p>
                    )}
                    <Side.List>
                        {sFound.map((aDoc) => (
                            <Side.Item key={aDoc.id} data-testid={`library-item-${aDoc.id}`} active={sIsScreenOpen && aDoc.id === currentId} onClick={() => handlePick(aDoc)}>
                                <Side.ItemContent>
                                    <Side.ItemIcon>{icons(aDoc.kind === 'analysis' ? 'studio' : aDoc.kind)}</Side.ItemIcon>
                                    <Side.ItemText description={shortTime(aDoc.updated)}>{aDoc.name}</Side.ItemText>
                                </Side.ItemContent>
                            </Side.Item>
                        ))}
                        {docs.length > 0 && sFound.length === 0 ? <p className={styles.none}>{t('workspace.library.no-match.message')}</p> : null}
                    </Side.List>
                </Side.Section>
            </Side.Container>
            {sIsSaving ? <SaveTabModal onClose={() => setIsSaving(false)} /> : null}
        </>
    );
};
