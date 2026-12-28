import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuIndentDecrease, LuIndentIncrease } from 'react-icons/lu';
import { useRecoilValue } from 'recoil';
import { Button, Screen } from '@/design-system/components';
import { gSelectedExtension } from '@/recoil/recoil';
import type { PanelId } from './menu';
import { requestSidePanel } from './useNavActions';
import styles from './ListToggle.module.scss';

// A screen's list (#1610) is hidden by a button before the list's title and shown again by one before the screen's:
// the two are at the same place, so that pressing twice without moving hides and shows it. Focus goes with them.

type Side = 'hide' | 'show';
/** The button that takes the focus once it is there: the other one was pressed, and is gone. */
let sNext: Side | undefined;

const Toggle = ({ side, onPress }: { side: Side; onPress: () => void }) => {
    const { t } = useTranslation();
    const sRef = useRef<HTMLSpanElement>(null);
    const sLabel = t(side === 'hide' ? 'workspace.controls.hide-list.label' : 'workspace.controls.show-list.label');
    const Icon = side === 'hide' ? LuIndentDecrease : LuIndentIncrease;
    useLayoutEffect(() => {
        if (sNext !== side) return;
        sNext = undefined;
        sRef.current?.querySelector('button')?.focus();
    }, [side]);
    return (
        <span ref={sRef} className={`${styles.toggle} ${styles[side]}`} data-list-toggle={side}>
            <Button
                size="icon"
                variant="ghost"
                icon={<Icon size={16} />}
                isToolTip
                toolTipContent={sLabel}
                toolTipPlace="bottom-start"
                onClick={() => {
                    sNext = side === 'hide' ? 'show' : 'hide';
                    onPress();
                    // the license is asked first, and nothing has moved
                    setTimeout(() => (sNext = undefined), 500);
                }}
                data-testid={`${side}-list`}
            />
        </span>
    );
};

/** Before the title of a screen's list. */
export const HideList = ({ onHide }: { onHide: () => void }) => <Toggle side="hide" onPress={onHide} />;

const ShowList = ({ panel }: { panel: PanelId }) =>
    useRecoilValue(gSelectedExtension) === panel ? null : <Toggle side="show" onPress={() => requestSidePanel(panel)} />;

/** A screen with a list: whatever it shows, its title has the button while the list is not there. */
export const WithList = ({ panel, children }: { panel: PanelId; children: ReactNode }) => (
    <Screen.Lead value={<ShowList panel={panel} />}>{children}</Screen.Lead>
);
