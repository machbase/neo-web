import { useEffect, useRef, useState, type DragEvent } from 'react';
import { getRequestSession } from '@/api/core/requestSession';
import { moveAnswerText, moveRefusal, placeOf, useMove, type Moved } from '@/components/screens/library/useMove';
import { pathName, useLibrary } from '@/components/screens/library/useLibrary';
import { Toast } from '@/design-system/components';
import { showTranslatedToast } from '@/i18n/LiveText';

/** The drag's own type of data: nothing else on the page takes it, and files dragged in do not have it. */
const DRAG_TYPE = 'application/x-neo-workspace';
/** How long a folded folder is stayed over before it opens. */
const OPEN_AFTER = 700;

const isOurs = (aEvent: DragEvent) => Array.from(aEvent.dataTransfer?.types ?? []).includes(DRAG_TYPE);
/** The workspace or folder under the pointer: on a document, the one that is in. */
const placeUnder = (aEvent: DragEvent) => (aEvent.target as HTMLElement).closest<HTMLElement>('[data-workspace]')?.dataset.workspace ?? '';

/** Documents and folders dragged onto a workspace or a folder of the list. `aUnfold` is to be a stable function. */
export const useDragMove = (aUnfold: (aId: string) => void) => {
    const { docs, workspaces } = useLibrary();
    const move = useMove();
    const [sMoved, setMoved] = useState<Moved>();
    const [sOver, setOver] = useState('');
    /** One move after another: each is checked against what the one before it left. */
    const sQueue = useRef<Promise<void>>(Promise.resolve());

    const sList = { docs, workspaces };
    const sRefusal = sMoved && sOver ? moveRefusal(sList, sMoved, sOver) : undefined;
    const sOpens = sRefusal === 'inside' ? '' : sOver;
    useEffect(() => {
        if (!sOpens) return;
        const sTimer = setTimeout(() => aUnfold(sOpens), OPEN_AFTER);
        return () => clearTimeout(sTimer);
    }, [sOpens, aUnfold]);

    const end = () => {
        setMoved(undefined);
        setOver('');
    };
    const isHere = (aTo: string) => !!sMoved && placeOf(sList, sMoved) === aTo;

    const drop = (aMoved: Moved, aTo: string) => {
        const sSession = getRequestSession();
        sQueue.current = sQueue.current.then(async () => {
            // another account signed in while it waited
            if (sSession !== getRequestSession()) return;
            const sAnswer = await move(aMoved, aTo);
            if (!sAnswer) return;
            const id = `library-move-${aMoved.id}`;
            if (sAnswer.ok) return void showTranslatedToast(Toast.success, (t) => t('workspace.library.workspace.move.success', { name: pathName(workspaces, aTo, t) }), { id });
            showTranslatedToast(
                Toast.error,
                (t) => `${t(aMoved.kind === 'doc' ? 'workspace.library.workspace.move.error' : 'workspace.library.folder.move.error')} ${moveAnswerText(sAnswer, aMoved, t)}`,
                { id },
            );
        });
    };

    return {
        /** What the row dragged is, for it to be drawn as such. */
        moved: sMoved,
        /** Where it would go, and whether it may; none where it is already. */
        over: sOver && !isHere(sOver) ? { id: sOver, refused: !!sRefusal } : undefined,
        /** Of what holds the row of a document or a folder. */
        rowProps: (aMoved: Moved) => ({
            draggable: true,
            onDragStart: (aEvent: DragEvent) => {
                aEvent.dataTransfer.setData(DRAG_TYPE, aMoved.id);
                aEvent.dataTransfer.effectAllowed = 'move';
                setMoved(aMoved);
            },
            onDragEnd: end,
        }),
        /** Of the list. */
        listProps: {
            onDragOver: (aEvent: DragEvent) => {
                if (!sMoved || !isOurs(aEvent)) return;
                const sPlace = placeUnder(aEvent);
                setOver(sPlace);
                if (!sPlace || isHere(sPlace)) return;
                aEvent.preventDefault();
                aEvent.dataTransfer.dropEffect = 'move';
            },
            onDragLeave: (aEvent: DragEvent) => {
                if (!aEvent.currentTarget.contains(aEvent.relatedTarget as Node | null)) setOver('');
            },
            onDrop: (aEvent: DragEvent) => {
                if (!sMoved || !isOurs(aEvent)) return;
                aEvent.preventDefault();
                const sPlace = placeUnder(aEvent);
                end();
                if (sPlace && !isHere(sPlace)) drop(sMoved, sPlace);
            },
        },
    };
};
