import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import RefList from './RefeList';
import { Side } from '@/design-system/components';
import { fetchReferences } from './referenceActions';

export const ReferenceSide = () => {
    const { t } = useTranslation();
    const [sReferences, setReferences] = useState<any>();
    const [sLoadError, setLoadError] = useState<{ reason?: string }>();
    const [sLoadedAt, setLoadedAt] = useState<number | undefined>(undefined);
    const [sLoading, setLoading] = useState<boolean>(false);
    const init = async () => {
        setLoading(true);
        try {
            setReferences(await fetchReferences());
            setLoadError(undefined);
            setLoadedAt(Date.now());
        } catch (aError) {
            // an empty panel looked like a server with nothing to offer; say it failed and offer
            // another try (issue #1570 F-103)
            setLoadError({ reason: aError instanceof Error ? aError.message : undefined });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        init();
    }, []);

    return (
        <Side.Container data-testid="reference-side">
            <Side.State data-testid="reference-load-error" pLoading={sLoading} pError={sLoadError && (sLoadError.reason || t('reference-install.list-failed.message'))} pLoadedAt={sLoadedAt} pIsEmpty={!sReferences?.length} pEmpty={t('workspace.controls.no-references.message')} pOnRetry={init} />
            {sReferences &&
                sReferences.length !== 0 &&
                sReferences.map((aItem: any, aIdx: number) => {
                    return <RefList key={aIdx} pValue={aItem} pIsPanel={aIdx === 0 && aItem?.label?.toUpperCase() === 'REFERENCES'} />;
                })}
        </Side.Container>
    );
};
