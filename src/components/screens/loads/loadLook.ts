import type { TFunction } from 'i18next';
import type { IconType } from 'react-icons';
import { LuCircleCheck, LuCircleMinus, LuCircleX, LuLoaderCircle, LuTriangleAlert } from 'react-icons/lu';
import { rowsText } from '../import/text';
import { stageLabel } from '../stages/stageModel';
import { loadSpecOf, tableText, type LoadLook, type ShownLoad } from './loadsModel';
import styles from './Loads.module.scss';

/** How a load stands: its icon and word. The words are those the other screens tell the last load with. */
export const LOOKS: Readonly<Record<LoadLook, { label: (t: TFunction) => string; Icon: IconType; className: string }>> = {
    running: { label: (t) => t('workspace.stages.last-load.running.label'), Icon: LuLoaderCircle, className: styles.running },
    stopping: { label: (t) => t('workspace.stages.last-load.stopping.label'), Icon: LuLoaderCircle, className: styles.running },
    completed: { label: (t) => t('workspace.stages.last-load.completed.label'), Icon: LuCircleCheck, className: styles.completed },
    partial: { label: (t) => t('workspace.stages.last-load.partial.label'), Icon: LuTriangleAlert, className: styles.warning },
    review: { label: (t) => t('workspace.stages.last-load.review.label'), Icon: LuTriangleAlert, className: styles.warning },
    closed: { label: (t) => t('workspace.stages.last-load.review.label'), Icon: LuTriangleAlert, className: styles.warning },
    failed: { label: (t) => t('workspace.stages.last-load.failed.label'), Icon: LuCircleX, className: styles.failed },
    cancelled: { label: (t) => t('workspace.stages.last-load.cancelled.label'), Icon: LuCircleMinus, className: styles.stopped },
};

export const leftOut = ({ left, refused }: Pick<ShownLoad, 'left' | 'refused'>) => left + refused;

/** What went wrong, in a few words after the file's name. */
export const shortNote = (aLoad: ShownLoad, t: TFunction) => {
    const { cleared, cause } = loadSpecOf(aLoad);
    if (aLoad.look === 'partial') return t('workspace.loads.partial.label', { rows: rowsText(leftOut(aLoad), t) });
    if (aLoad.look === 'review')
        return cleared === 'unknown' ? t('workspace.loads.unknown-clear.label') : t('workspace.loads.review.label', { rows: rowsText(aLoad.unknown, t) });
    if (aLoad.look === 'closed') return t('workspace.loads.closed.label');
    if (aLoad.look === 'cancelled') return cleared === 'yes' && !aLoad.saved ? t('workspace.loads.cleared-none.label') : t('workspace.loads.cancelled.label');
    if (aLoad.look === 'failed') {
        if (cleared === 'unknown') return t('workspace.loads.unknown-clear.label');
        if (cleared === 'yes' && !aLoad.saved) return t('workspace.loads.cleared-none.label');
        if (cause === 'clear' && cleared === 'no') return t('workspace.loads.not-cleared.label');
        return aLoad.message ?? '';
    }
    return '';
};

/** The same in full, with what can be done. */
export const fullNote = (aLoad: ShownLoad, t: TFunction) => {
    const { look, isMine, isClearing, saved } = aLoad;
    const { cleared, cause } = loadSpecOf(aLoad);
    const sTable = tableText(aLoad);
    switch (look) {
        case 'running':
        case 'stopping':
            if (!isMine) return t('workspace.loads.elsewhere.message');
            if (isClearing) return t('workspace.import.load.clearing.message', { table: sTable });
            return look === 'stopping' ? t('workspace.import.load.stopping.message') : t('workspace.import.load.running.message');
        case 'completed':
            return t('workspace.loads.completed.message');
        case 'partial':
            return t('workspace.loads.partial.message', { rows: rowsText(leftOut(aLoad), t) });
        case 'review': {
            if (cleared === 'unknown') return t('workspace.loads.unknown-clear.message', { table: sTable });
            const sReview = t('workspace.loads.review.message', { rows: rowsText(aLoad.unknown, t) });
            return cleared === 'yes' && !saved ? `${t('workspace.import.outcome.cleared-unknown.body', { table: sTable })} ${sReview}` : sReview;
        }
        case 'closed': {
            const sClosed = t('workspace.loads.closed.message');
            return cleared === 'yes' && !saved ? `${t('workspace.import.outcome.cleared-unknown.body', { table: sTable })} ${sClosed}` : sClosed;
        }
        case 'cancelled':
            return cleared === 'yes' && !saved ? t('workspace.import.outcome.cleared-none.body', { table: sTable }) : t('workspace.loads.cancelled.message');
        default:
            if (cleared === 'unknown') return t('workspace.loads.unknown-clear.message', { table: sTable });
            if (cause === 'clear' && cleared === 'no') return t('workspace.import.outcome.not-cleared.body', { table: sTable });
            if (cause === 'table-check' && cleared !== 'yes')
                return `${t('workspace.import.outcome.table-check.body', { table: sTable })} ${t('workspace.import.outcome.none.body', { table: sTable })}`;
            if (saved) return t('workspace.import.outcome.saved.body', { count: saved, rows: rowsText(saved, t), table: sTable });
            if (cleared === 'yes') return t('workspace.import.outcome.cleared-none.body', { table: sTable });
            return t('workspace.import.outcome.none.body', { table: sTable });
    }
};

/** Where its files came from. */
export const sourceText = (aStage: string | undefined, t: TFunction) =>
    aStage ? t('workspace.loads.from-stage.label', { stage: stageLabel(aStage) }) : t('workspace.loads.from-computer.label');
