import { useRef, useState, type DragEvent } from 'react';

const hasFiles = (aEvent: DragEvent) => Array.from(aEvent.dataTransfer?.types ?? []).includes('Files');

/** Files dragged in from outside the browser: whether some are over the area, and the area's handlers. */
export const useFileDrop = (aOnDrop: (aFiles: File[]) => void) => {
    const [sIsOver, setIsOver] = useState(false);
    // enter and leave fire for every child the pointer crosses
    const sDepth = useRef(0);
    const move = (aDepth: number) => {
        sDepth.current = Math.max(0, aDepth);
        setIsOver(sDepth.current > 0);
    };
    const handle = (aWork: (aEvent: DragEvent) => void) => (aEvent: DragEvent) => {
        if (!hasFiles(aEvent)) return;
        aEvent.preventDefault();
        aWork(aEvent);
    };
    return {
        isOver: sIsOver,
        handlers: {
            onDragEnter: handle(() => move(sDepth.current + 1)),
            onDragOver: handle(() => {}),
            onDragLeave: handle(() => move(sDepth.current - 1)),
            onDrop: handle((aEvent) => {
                move(0);
                aOnDrop(Array.from(aEvent.dataTransfer.files));
            }),
        },
    };
};
