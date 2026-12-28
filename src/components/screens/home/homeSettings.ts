import type { TFunction } from 'i18next';
import { useCallback, useState } from 'react';
import { useLocalStorage } from '@/hooks/useLocalStorage';

export const HOME_LISTS = ['recent', 'favorites', 'examples'] as const;
export type HomeList = (typeof HOME_LISTS)[number];

export const homeListLabel = (aKey: HomeList, t: TFunction) => {
    if (aKey === 'recent') return t('workspace.home.recent.label');
    if (aKey === 'examples') return t('workspace.home.examples.label');
    return t('workspace.home.favorites.label');
};

export interface HomeSettings {
    /** The list shown first. */
    list: HomeList;
    activity: boolean;
    tools: boolean;
}

const SETTINGS_KEY = 'neo.home.settings';

/** What Home shows; remembered in this browser. */
export const useHomeSettings = (): [HomeSettings, (aSettings: HomeSettings) => void] => {
    const { getLocalItem, setLocalItem } = useLocalStorage();
    const [sSettings, setSettings] = useState<HomeSettings>(() => {
        const sSaved = getLocalItem<Partial<HomeSettings>>(SETTINGS_KEY);
        return {
            list: HOME_LISTS.find((aList) => aList === sSaved?.list) ?? 'recent',
            activity: sSaved?.activity !== false,
            tools: sSaved?.tools !== false,
        };
    });
    const save = useCallback((aSettings: HomeSettings) => {
        setSettings(aSettings);
        setLocalItem(SETTINGS_KEY, aSettings);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return [sSettings, save];
};
