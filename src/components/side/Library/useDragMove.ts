import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { getRequestSession } from '@/api/core/requestSession';
import { judgeMove, moveAnswerText, useMove, type Moved } from '@/components/screens/library/useMove';
import { pathName, useLibrary } from '@/components/screens/library/useLibrary';
import { Toast } from '@/design-system/components';
import { formatCount } from '@/components/screens/history/historyModel';
import { showTranslatedToast } from '@/i18n/LiveText';
import styles from './index.module.scss';

/** The drag's own type of data: nothing else on the page takes it, and files dragged in do not have it. */
const DRAG_TYPE = 'application/x-neo-workspace';
/** How long a folded folder is stayed over before it opens. */
const OPEN_AFTER = 700;

const isOurs = (aEvent: DragEvent) => Array.from(aEvent.dataTransfer?.types ?? []).includes(DRAG_TYPE);
/** The workspace or folder under the pointer: on a document, the one that is in. */
const placeUnder = (aEvent: DragEvent) => (aEvent.target as HTMLElement).closest<HTMLElement>('[data-workspace]')?.dataset.workspace ?? '';

/** How many are dragged, by the pointer in place of the one row. */
const showCount = (aEvent: DragEvent, aText: string) => {
    const sBadge = document.createElement('div');
    sBadge.className = styles.badge;
    sBadge.appendChild(document.createElement('span')).textContent = aText;
    document.body.appendChild(sBadge);
    aEvent.dataTransfer.setDragImage(sBadge, 0, 0);
    // the browser has its picture by then
    setTimeout(() => sBadge.remove());
};

interface DragMoveProps {
    /** A stable function. */
    unfold: (aId: string) => void;
    /** What goes with the one dragged, itself included. */
    allWith: (aOne: Moved) => readonly Moved[];
    onMoved: (aMoved: Moved[]) => void;
}
/** Documents and folders dragged onto a workspace or a folder of the list. */
export const useDragMove = ({ unfold, allWith, onMoved }: DragMoveProps) => {
    const { t } = useTranslation();
    const { docs, workspaces } = useLibrary();
    const move = useMove();
    const [sMoved, setMoved] = useState<readonly Moved[]>([]);
    const [sOver, setOver] = useState('');
    /** One move after another: each is checked against what the one before it left. */
    const sQueue = useRef<Promise<void>>(Promise.resolve());

    /** Whether they go there, all of them or some; undefined where they all are already. */
    const judge = (aTo: string) => {
        if (!sMoved.length || !aTo) return;
        const { going, refused } = judgeMove({ docs, workspaces }, sMoved, aTo);
        if (going.length || refused.length) return { isRefused: !going.length, isInside: refused.some((aOne) => 'refusal' in aOne && aOne.refusal === 'inside') };
    };
    const sVerdict = judge(sOver);
    // what is dragged does not open under itself
    const sOpens = sVerdict?.isInside ? '' : sOver;
    useEffect(() => {
        if (!sOpens) return;
        const sTimer = setTimeout(() => unfold(sOpens), OPEN_AFTER);
        return () => clearTimeout(sTimer);
    }, [sOpens, unfold]);

    const end = () => {
        setMoved([]);
        setOver('');
    };

    const drop = (aMoved: readonly Moved[], aTo: string) => {
        const sSession = getRequestSession();
        sQueue.current = sQueue.current.then(async () => {
            // another account signed in while it waited
            if (sSession !== getRequestSession()) return;
            const sAnswer = await move(aMoved, aTo);
            if (!sAnswer) return;
            onMoved(sAnswer.moved);
            const sShow = !sAnswer.refused.length ? Toast.success : sAnswer.moved.length ? Toast.warning : Toast.error;
            showTranslatedToast(sShow, (aT) => moveAnswerText(sAnswer, pathName(workspaces, aTo, aT), aT), { id: `library-move-${aMoved[0].id}` });
        });
    };

    return {
        /** What is dragged, for its rows to be drawn as such. */
        moved: sMoved,
        /** Where it would go, and whether it may; none where it is already. */
        over: sVerdict ? { id: sOver, refused: sVerdict.isRefused } : undefined,
        /** Of what holds the row of a document or a folder. */
        rowProps: (aOne: Moved) => ({
            draggable: true,
            onDragStart: (aEvent: DragEvent) => {
                const sAll = allWith(aOne);
                aEvent.dataTransfer.setData(DRAG_TYPE, aOne.id);
                aEvent.dataTransfer.effectAllowed = 'move';
                if (sAll.length > 1) showCount(aEvent, t('workspace.library.picked.label', { count: sAll.length, countText: formatCount(sAll.length) }));
                setMoved(sAll);
            },
            onDragEnd: end,
        }),
        /** Of the list. */
        listProps: {
            onDragOver: (aEvent: DragEvent) => {
                if (!sMoved.length || !isOurs(aEvent)) return;
                const sPlace = placeUnder(aEvent);
                setOver(sPlace);
                if (!(sPlace === sOver ? sVerdict : judge(sPlace))) return;
                aEvent.preventDefault();
                aEvent.dataTransfer.dropEffect = 'move';
            },
            onDragLeave: (aEvent: DragEvent) => {
                if (!aEvent.currentTarget.contains(aEvent.relatedTarget as Node | null)) setOver('');
            },
            onDrop: (aEvent: DragEvent) => {
                if (!sMoved.length || !isOurs(aEvent)) return;
                aEvent.preventDefault();
                const sPlace = placeUnder(aEvent);
                end();
                if (judge(sPlace)) drop(sMoved, sPlace);
            },
        },
    };
};
