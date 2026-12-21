import { useTranslation } from 'react-i18next';
import { GroupItem, isKnownGroupKind, itemKey } from './groupModel';
import { GroupItemIcon } from './GroupItemIcon';
import { TimerSwitch } from './TimerSwitch';
import { appColor } from './appColor';

interface AppIconProps {
    pItem: GroupItem;
    pMissing?: boolean;
    /** Shown as the tooltip, e.g. a timer's schedule or a file's path. */
    pDetail?: string;
    pActive: boolean;
    pOnOpen: () => void;
    pSize?: 'md' | 'lg';
}

/**
 * One item drawn like an app on a phone's home screen: a tinted rounded tile with the item's own
 * icon, its name underneath. Timers carry their on/off switch under the name.
 */
export const AppIcon = ({ pItem, pMissing = false, pDetail, pActive, pOnOpen, pSize = 'md' }: AppIconProps) => {
    const { t } = useTranslation();
    const sKind = isKnownGroupKind(pItem.kind) ? t(`group-kind.${pItem.kind}.one.label`) : t('group-shortcut.item.label');
    const sAction = pItem.kind === 'folder' ? 'reveal' : pItem.kind === 'package' || pItem.kind === 'shell' ? 'launch' : 'open';
    const sTitle = pMissing
        ? t('group-shortcut.missing.hint', { kind: sKind, name: pItem.label })
        : [t(`group-shortcut.action-${sAction}.label`, { name: pItem.label }), pDetail || (pItem.kind === 'file' || pItem.kind === 'folder' ? pItem.ref : sKind)].filter(Boolean).join('\n');
    return (
        <div className={`nb-app nb-app--${pSize}${pMissing ? ' is-missing' : ''}`} data-testid={`app-${encodeURIComponent(itemKey(pItem))}`}>
            <button type="button" className="nb-app-btn" data-testid="open" title={sTitle} onClick={pOnOpen}>
                <span className="nb-app-icon" style={{ ['--nb-app-color' as string]: appColor(pItem) }}>
                    <GroupItemIcon pKind={pItem.kind} pRef={pItem.ref} />
                    {pMissing ? (
                        <span className="nb-app-badge" aria-label={t('group-shortcut.not-found.error')}>
                            !
                        </span>
                    ) : null}
                </span>
                <span className="nb-app-label">{pItem.label}</span>
            </button>
            {pItem.kind === 'timer' && !pMissing ? (
                <span className="nb-app-extra">
                    <TimerSwitch pRef={pItem.ref} pActive={pActive} />
                </span>
            ) : null}
        </div>
    );
};
