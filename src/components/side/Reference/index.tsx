import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import RefList from './RefeList';
import { Side } from '@/design-system/components';
import { fetchReferences } from './referenceActions';

export const ReferenceSide = () => {
    const { t } = useTranslation();
    const [sReferences, setReferences] = useState<any>();
    const [sLoadError, setLoadError] = useState<{ reason?: string }>();
    const [sLoading, setLoading] = useState<boolean>(false);
    const init = async () => {
        setLoading(true);
        try {
            setReferences(await fetchReferences());
            setLoadError(undefined);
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
            {/* it goes first; there is no earlier list to keep */}
            {sLoadError && <Side.LoadError data-testid="reference-load-error" pReason={sLoadError.reason || t('reference-install.list-failed.message')} pRetrying={sLoading} pOnRetry={init} />}
            {sReferences &&
                sReferences.length !== 0 &&
                sReferences.map((aItem: any, aIdx: number) => {
                    return <RefList key={aIdx} pValue={aItem} pIsPanel={aIdx === 0 && aItem?.label?.toUpperCase() === 'REFERENCES'} />;
                })}
        </Side.Container>
    );
};
