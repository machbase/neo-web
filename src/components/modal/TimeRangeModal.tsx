import { useTranslation } from 'react-i18next';
import { LiveText } from '@/i18n/LiveText';
import { revisions } from '@/features/tabs/runtime/boardTransaction';
import { Calendar } from '@/assets/icons/Icon';
import MaterialIcon from '@/components/common/MaterialIcon';
import { useState, useEffect } from 'react';
import { type GBoardListType, useReadTabsTransaction, useSelectedTabId, useTabById, useTabDialog, useTabMetaById } from '@/features/tabs/runtime';
import moment from 'moment';
import { Toast } from '@/design-system/components';
import { isTimeRangeOutOfOrder } from '@/utils/dashboardUtil';
import { useRefreshTimeOptions } from '@/i18n/refreshOptions';
import { TIME_RANGE } from '@/utils/constants';
import { DatePicker, Dropdown, Modal, Page, QuickTimeRange, type QuickTimeRangeOption } from '@/design-system/components';
import { isNumericBaseTimeBlock } from '@/utils/timeFieldColumns';
import { fetchBlockBaseMinMax } from '@/utils/dashboardBaseMinMax';
import DistanceRangeTab, { distanceValidityMessage, type DistanceValidityIssue } from './DistanceRangeTab';

interface TimeRangeModalPropsBase {
    ownerTabId?: string;
    selectedTableRevision?: number;
    pSetTimeRangeModal: React.Dispatch<React.SetStateAction<boolean>>;
    pSaveCallback?: (start: any, end: any) => void;
    pShowRefresh?: boolean;
    /** Allow pre-1970 absolute timestamps. Off by default to preserve existing callers. */
    pAllowNegativeTime?: boolean;
    /**
     * Accept a range whose start and end are the same point. The Data Viewer reads that point; a
     * dashboard board reads a zero-width range as no range, so it stays refused there (#1561, #1565).
     */
    pAllowPointRange?: boolean;
    /** Which tab to open initially (dashboard mode with a distance panel). */
    pInitialTab?: 'time' | 'distance';
    /** Lock the modal to a single axis tab (panel editor: one panel = one base). Hides the tab bar. */
    pLockTab?: 'time' | 'distance';
    /**
     * The block whose base column supplies the distance slider bounds. The panel editor passes the
     * panel it is editing, which is the only honest extent there: that panel may not be the board's
     * first distance panel, and while it is being created it is not on the board at all. Omitted on
     * the board header, where the first distance panel is the reference.
     */
    pBoundsBlock?: any;
    /**
     * The distance slider's extent, supplied by the caller instead of read from a board.
     *
     * The dashboard has a block to measure — `pBoundsBlock` — but a caller that is not a board has
     * already read the same extent for its own axis (the Data Viewer holds it for the slider it
     * draws beside the grid), and it has no `blockList` to hand over. Passing it in skips the fetch
     * entirely; the fetch stays for the board, which cannot know its extent until the modal opens.
     */
    pBounds?: { min: number; max: number } | null;
}

// Props-based mode (ViewTimeRangeModal pattern)
interface TimeRangeModalPropsExternal extends TimeRangeModalPropsBase {
    pStartTime: string | number;
    pEndTime: string | number;
    pRefresh?: any;
    pSetTime: any;
    pUseRecoil?: false;
}

// Dashboard mode keeps the legacy prop name for existing callers.
interface TimeRangeModalPropsRecoil extends TimeRangeModalPropsBase {
    pType?: 'dashboard' | 'tag';
    pUseRecoil: true;
    ownerTabId: string;
    pStartTime?: never;
    pEndTime?: never;
    pRefresh?: never;
    pSetTime?: never;
}

type TimeRangeModalProps = TimeRangeModalPropsExternal | TimeRangeModalPropsRecoil;

// Standalone viewers own their data locally and must never subscribe to tabs.
const TimeRangeModal = (props: TimeRangeModalProps) => props.ownerTabId !== undefined
    ? <OwnedRangeModal {...props} ownerTabId={props.ownerTabId} />
    : <RangeForm {...props} />;

const OwnedRangeModal = (props: TimeRangeModalProps & { ownerTabId: string }) => {
    const dialog = useTabDialog(props.ownerTabId);
    const read = useReadTabsTransaction();
    const selectedId = useSelectedTabId();
    const board = useTabById(dialog.ownerTabId);
    const tabMeta = useTabMetaById(dialog.ownerTabId);
    const [tableRevision] = useState(() => props.selectedTableRevision ??
        (board?.type === 'DataViewer' ? tabMeta?.selectedTableRevision : undefined));
    const current = selectedId === dialog.ownerTabId && tabMeta?.remountRevision === dialog.remountRevision &&
        (tableRevision === undefined || tabMeta.selectedTableRevision === tableRevision);

    useEffect(() => {
        if (!current) {
            dialog.dismiss();
            props.pSetTimeRangeModal(false);
        }
    }, [current, dialog, props.pSetTimeRangeModal]);

    // The tab can change between the last render and a click or Enter key.
    const canApply = () => {
        const { selectedTabId, meta } = read.getStateSnapshot();
        return dialog.isOpen() && selectedTabId === dialog.ownerTabId && dialog.matches(meta) &&
            (tableRevision === undefined || revisions(meta.tabById[dialog.ownerTabId])?.selectedTableRevision === tableRevision);
    };

    if (!current) return null;
    return <RangeForm {...props} board={board} canApply={canApply} update={edit => dialog.update(edit, true)} />;
};

type RangeFormProps = TimeRangeModalProps & {
    board?: GBoardListType;
    canApply?: () => boolean;
    update?: (edit: (board: GBoardListType) => GBoardListType) => GBoardListType | undefined;
};

const RangeForm = (props: RangeFormProps) => {
    const { t } = useTranslation();
    const refreshTimeOptions = useRefreshTimeOptions();
    const { pSetTimeRangeModal, pSaveCallback, pShowRefresh = false, pUseRecoil = false, pAllowNegativeTime = false, pAllowPointRange = false } = props;

    const { canApply, update } = props;
    const [sStartTime, setStartTime] = useState<any>('');
    const [sEndTime, setEndTime] = useState<any>('');
    const [sRefresh, setRefresh] = useState<any>('');

    // ── Distance (numeric base) range ──────────────────────────────────────────
    const sModalType = pUseRecoil ? (props as any)?.pType || 'dashboard' : undefined;
    const sBoard = pUseRecoil ? props.board : undefined;
    // First non-Tql panel whose base column is distance — its blockList[0] is the range reference.
    const sDistancePanel = sBoard?.dashboard?.panels?.find((aPanel: any) => aPanel.type !== 'Tql chart' && isNumericBaseTimeBlock(aPanel.blockList?.[0]));
    // Distance range is configurable on any dashboard (even before a distance panel exists), so the
    // tab is offered whenever the modal is in dashboard mode; bounds are only fetched when a panel exists.
    const sHasDistance = sModalType === 'dashboard';
    // When locked (panel editor), the modal is pinned to the edited panel's single base kind: the
    // tab bar is hidden and the matching content branch is forced.
    const sLockTab = (props as any)?.pLockTab as 'time' | 'distance' | undefined;
    // The panel editor names its own block; the board header falls back to the first distance panel.
    const sBoundsBlock = (props as any)?.pBoundsBlock ?? sDistancePanel?.blockList?.[0];
    // `null` from a caller means "extent unknown" — the same thing an unread board extent means, so
    // it falls through to {0,0} and the tab hides the slider rather than drawing a bogus rail.
    const sInjectedBoundsProp = (props as any)?.pBounds as { min: number; max: number } | null | undefined;
    const sInjectedBounds =
        sInjectedBoundsProp && Number.isFinite(sInjectedBoundsProp.min) && Number.isFinite(sInjectedBoundsProp.max) ? sInjectedBoundsProp : undefined;

    const [sTab, setTab] = useState<'time' | 'distance'>(sLockTab ?? (props as any)?.pInitialTab ?? 'time');
    const [sBounds, setBounds] = useState<{ min: number; max: number }>({ min: 0, max: 0 });
    // Either a coordinate or an anchored edge ('last-5000', 'first'), stored as written so the window
    // keeps following the data instead of freezing at today's numbers.
    const [sDistFrom, setDistFrom] = useState<number | string>(0);
    const [sDistTo, setDistTo] = useState<number | string>(0);
    // The board fetches its extent into state; a props-mode caller passes one in. Everything below
    // reads this one value so the two paths cannot drift.
    const sEffectiveBounds = sInjectedBounds ?? sBounds;
    // Why the distance tab's typed range cannot be applied, or '' when it can. The tab reports it;
    // Apply is here, so refusing is here too.
    const [sDistNotice, setDistNotice] = useState<string>('');
    const [sDistNoticeIssue, setDistNoticeIssue] = useState<DistanceValidityIssue>('');

    useEffect(() => {
        // An injected extent settles both questions the board answers below: there is nothing to
        // fetch, and the range to show is the one the caller passed as pStartTime/pEndTime (seeded
        // by the init effect), not a board's stored distanceRange. It is read live rather than
        // copied into state here, because the caller reads it asynchronously and it can land after
        // this modal is already open — a mount-time copy would leave the slider permanently hidden.
        if (sInjectedBoundsProp !== undefined) return;
        if (!sHasDistance) return;
        const sDR = sBoard?.dashboard?.distanceRange ?? {};
        const sHasStart = sDR.start !== '' && sDR.start != null;
        const sHasEnd = sDR.end !== '' && sDR.end != null;
        if (sHasStart) setDistFrom(sDR.start);
        if (sHasEnd) setDistTo(sDR.end);
        if (!sBoundsBlock) return;
        let sCancelled = false;
        (async () => {
            const sFetched = await fetchBlockBaseMinMax(sBoundsBlock);
            if (sCancelled || !sFetched) return;
            setBounds(sFetched);
            if (!sHasStart) setDistFrom(sFetched.min);
            if (!sHasEnd) setDistTo(sFetched.max);
        })();
        return () => {
            sCancelled = true;
        };
    }, []);

    useEffect(() => {
        if (pUseRecoil) {
            const sBoardStartTime = sModalType === 'dashboard' ? sBoard?.dashboard.timeRange.start : sBoard?.range_bgn;
            const sBoardEndTime = sModalType === 'dashboard' ? sBoard?.dashboard.timeRange.end : sBoard?.range_end;
            if (sModalType === 'dashboard') setRefresh(sBoard?.dashboard.timeRange?.refresh ?? 'Off');
            setStartTime(
                sBoardStartTime === '' || sBoardStartTime === undefined
                    ? ''
                    : typeof sBoardStartTime === 'string' && (sBoardStartTime.includes('now') || sBoardStartTime.includes('last'))
                    ? sBoardStartTime
                    : moment.unix(sBoardStartTime / 1000).format('YYYY-MM-DD HH:mm:ss')
            );
            setEndTime(
                sBoardEndTime === '' || sBoardEndTime === undefined
                    ? ''
                    : typeof sBoardEndTime === 'string' && (sBoardEndTime.includes('now') || sBoardEndTime.includes('last'))
                    ? sBoardEndTime
                    : moment.unix(sBoardEndTime / 1000).format('YYYY-MM-DD HH:mm:ss')
            );
        } else {
            // Props-based mode (ViewTimeRangeModal pattern)
            const { pStartTime, pEndTime, pRefresh } = props;
            // A distance range is never a clock reading: `0` is metre zero, not 1970, so it must not
            // go through the epoch formatting the time axis needs.
            if (sLockTab === 'distance') {
                setDistFrom(pStartTime ?? 0);
                setDistTo(pEndTime ?? 0);
                setStartTime(pStartTime);
                setEndTime(pEndTime);
                setRefresh(pRefresh);
                return;
            }
            const sStart = typeof pStartTime === 'number' ? moment.unix(pStartTime / 1000).format('YYYY-MM-DD HH:mm:ss') : pStartTime;
            const sEnd = typeof pEndTime === 'number' ? moment.unix(pEndTime / 1000).format('YYYY-MM-DD HH:mm:ss') : pEndTime;
            setStartTime(sStart);
            setEndTime(sEnd);
            setRefresh(pRefresh);
        }
    }, []);

    const handleStartTime = (aEvent: any) => {
        setStartTime(aEvent.target.value);
    };

    const handleEndTime = (aEvent: any) => {
        setEndTime(aEvent.target.value);
    };

    const handleQuickTime = (option: QuickTimeRangeOption) => {
        setStartTime(option.value[0]);
        setEndTime(option.value[1]);
    };

    const HandleRefresh = (aValue: string) => {
        setRefresh(aValue);
    };

    // Reset the distance axis back to the system default (full [first, last]) range.
    const handleResetDistanceToFull = () => {
        if (canApply && !canApply()) return;
        // Full means the whole extent. A board stores that as the empty pair and resolves it per
        // query; a props-mode caller has the extent in hand and needs two real edges, because an
        // empty edge there is an unbounded scan rather than "open-ended". With no extent read there
        // is no "full" to reset to — writing the {0,0} placeholder would apply as a zero-width
        // window, so the control is disabled and this is a no-op if it is reached anyway.
        if (!pUseRecoil) {
            if (!sInjectedBounds) return;
            setDistFrom(sEffectiveBounds.min);
            setDistTo(sEffectiveBounds.max);
            return;
        }
        if (!update?.(board => ({ ...board, dashboard: { ...board.dashboard, distanceRange: { start: '', end: '' } } }))) return;
        pSetTimeRangeModal(false);
    };

    const setGlobalTime = () => {
        if (canApply && !canApply()) return;
        // Distance tab → write the kind-separated dashboard.distanceRange (numeric start/end).
        if (sTab === 'distance') {
            if (sDistNotice) {
                const issue = sDistNoticeIssue;
                Toast.error(sDistNotice, {
                    id: 'time-range-error',
                    testId: 'time-range-error-toast',
                    ...(issue ? { content: <LiveText render={(translate) => distanceValidityMessage(issue, translate)} /> } : {}),
                });
                return;
            }
            // Two equal coordinates are a zero-width window, which the board reads as "no range" and so
            // dropped the range it had (#1561).
            if (!pAllowPointRange && typeof sDistFrom === 'number' && sDistFrom === sDistTo) {
                Toast.error(t('range-editor.start-end-different.error'), {
                    id: 'time-range-error',
                    testId: 'time-range-error-toast',
                    content: <LiveText render={(translate) => translate('range-editor.start-end-different.error')} />,
                });
                return;
            }
            // Only two coordinates can be put in order; an anchored pair is already ordered by what
            // it means (`first…` opens, `last…` closes) and reordering it would rewrite the anchors.
            const sBothNumeric = typeof sDistFrom === 'number' && typeof sDistTo === 'number';
            const sFrom = sBothNumeric ? Math.min(sDistFrom as number, sDistTo as number) : sDistFrom;
            const sTo = sBothNumeric ? Math.max(sDistFrom as number, sDistTo as number) : sDistTo;
            // A props-mode caller owns its own range — writing the board's distanceRange from here
            // would edit whichever dashboard happens to be the selected tab.
            if (!pUseRecoil) {
                if (pSaveCallback) pSaveCallback(sFrom, sTo);
                pSetTimeRangeModal(false);
                return;
            }
            if (!update?.(board => ({ ...board, dashboard: { ...board.dashboard, distanceRange: { start: sFrom, end: sTo } } }))) return;
            pSetTimeRangeModal(false);
            return;
        }

        let sStart: any;
        let sEnd: any;

        if (typeof sStartTime === 'string' && (sStartTime.includes('now') || sStartTime.includes('last') || sStartTime === '')) {
            sStart = sStartTime;
        } else {
            sStart = moment(sStartTime).unix() * 1000;
            if ((!pAllowNegativeTime && sStart < 0) || isNaN(sStart)) {
                Toast.error(t('range-editor.invalid-time.label'), {
                    id: 'time-range-error',
                    testId: 'time-range-error-toast',
                    content: <LiveText render={(translate) => translate('range-editor.invalid-time.label')} />,
                });
                return;
            }
        }
        if (typeof sEndTime === 'string' && (sEndTime.includes('now') || sEndTime.includes('last') || sEndTime === '')) {
            sEnd = sEndTime;
        } else {
            sEnd = moment(sEndTime).unix() * 1000;
            if ((!pAllowNegativeTime && sEnd < 0) || isNaN(sEnd)) {
                Toast.error(t('range-editor.invalid-time.label'), {
                    id: 'time-range-error',
                    testId: 'time-range-error-toast',
                    content: <LiveText render={(translate) => translate('range-editor.invalid-time.label')} />,
                });
                return;
            }
        }

        if (isTimeRangeOutOfOrder(sStart, sEnd, { allowEqual: pAllowPointRange })) {
            Toast.error(t('range-editor.start-before-end.error'), {
                id: 'time-range-error',
                testId: 'time-range-error-toast',
                content: <LiveText render={(translate) => translate('range-editor.start-before-end.error')} />,
            });
            return;
        }

        if (pUseRecoil) {
            const saved = update?.(board => sModalType === 'dashboard'
                ? { ...board, dashboard: { ...board.dashboard, timeRange: { start: sStart, end: sEnd, refresh: sRefresh } } }
                : { ...board, range_bgn: sStart, range_end: sEnd });
            if (!saved) return;
        } else {
            // Props-based mode (ViewTimeRangeModal pattern)
            const { pSetTime } = props;
            pSetTime((aPrev: any) => {
                return {
                    ...aPrev,
                    dashboard: {
                        ...aPrev.dashboard,
                        timeRange: {
                            start: sStart,
                            end: sEnd,
                            refresh: sRefresh,
                        },
                    },
                };
            });
        }

        if (pSaveCallback) pSaveCallback(sStart, sEnd);

        pSetTimeRangeModal(false);
    };

    return (
        <Modal.Root
            data-testid="time-range-dialog"
            isOpen={true}
            onClose={() => pSetTimeRangeModal(false)}
            // Enter applies, which is what the Data Viewer's own distance dialog did before it was
            // folded into this one — a range is typed, and typing ends with Enter.
            onKeyDown={(aEvent) => {
                if (aEvent.key !== 'Enter') return;
                const sTag = (aEvent.target as HTMLElement)?.tagName;
                // A button under Enter is already doing its own thing (Cancel is a Cancel), and a
                // textarea's Enter is a newline.
                if (sTag === 'BUTTON' || sTag === 'TEXTAREA') return;
                aEvent.preventDefault();
                setGlobalTime();
            }}
        >
            <Modal.Header>
                <Modal.Title>
                    {/* A calendar over an odometer reading is the same category error the axis
                        itself guards against, so the icon follows the locked axis. */}
                    {sLockTab === 'distance' ? <MaterialIcon name="straighten" size={16} /> : <Calendar />}
                    {t(sLockTab === 'distance' ? 'range-editor.distance-title.label' : sLockTab === 'time' || !sHasDistance ? 'range-editor.time-title.label' : 'range-editor.title.label')}
                </Modal.Title>
                <Modal.Close data-testid="close-button" />
            </Modal.Header>

            <Modal.Body>
                {sHasDistance && !sLockTab && (
                    <div style={{ display: 'flex', borderBottom: '1px solid var(--neo-border-color-default, rgba(255, 255, 255, 0.13))', marginBottom: '12px' }}>
                        {(['time', 'distance'] as const).map((aKey) => (
                            <button
                                key={aKey}
                                data-testid={`kind-${aKey}`}
                                type="button"
                                onClick={() => setTab(aKey)}
                                style={{
                                    padding: '8px 16px',
                                    background: 'transparent',
                                    border: 'none',
                                    borderBottom: sTab === aKey ? '2px solid var(--neo-accent-hover, #0075e2)' : '2px solid transparent',
                                    borderRadius: 0,
                                    color: sTab === aKey ? 'var(--neo-text-primary, #f1f1f1)' : 'var(--neo-text-muted, #818181)',
                                    fontSize: '13px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                }}
                            >
                                {t(aKey === 'time' ? 'range-editor.time.label' : 'range-editor.distance.label')}
                            </button>
                        ))}
                    </div>
                )}

                {(sHasDistance || sLockTab === 'distance') && sTab === 'distance' ? (
                    <DistanceRangeTab
                        pBounds={sEffectiveBounds}
                        pFrom={sDistFrom}
                        pTo={sDistTo}
                        pOnChange={(aFrom, aTo) => {
                            setDistFrom(aFrom);
                            setDistTo(aTo);
                        }}
                        pOnResetToFull={handleResetDistanceToFull}
                        pResetDisabled={!pUseRecoil && !sInjectedBounds}
                        pOnValidityChange={setDistNotice}
                        pOnValidityIssueChange={setDistNoticeIssue}
                    />
                ) : (
                    <>
                        <DatePicker pTestId="from-input" pLabel={t('range-editor.from.label')} pTopPixel={32} pTimeValue={sStartTime} onChange={(date: any) => handleStartTime(date)} pSetApply={(date: any) => setStartTime(date)} />
                        <DatePicker pTestId="to-input" pLabel={t('range-editor.to.label')} pTopPixel={32} pTimeValue={sEndTime} onChange={(date: any) => handleEndTime(date)} pSetApply={(date: any) => setEndTime(date)} />
                        {pShowRefresh && (
                            <Dropdown.Root
                                label={t('public-time-range.refresh.label')}
                                labelPosition="left"
                                fullWidth
                                options={refreshTimeOptions}
                                value={sRefresh}
                                onChange={HandleRefresh}
                                placeholder={t('public-time-range.refresh.placeholder')}
                            >
                                <Dropdown.Trigger />
                                <Dropdown.Menu>
                                    <Dropdown.List />
                                </Dropdown.Menu>
                            </Dropdown.Root>
                        )}
                        <Page.Space />
                        <QuickTimeRange translatePresets options={TIME_RANGE} onSelect={handleQuickTime} title={t('public-time-range.quick-range.title')} />
                    </>
                )}
            </Modal.Body>

            <Modal.Footer>
                <Modal.Confirm data-testid="apply-button" onClick={setGlobalTime}>{t('common.apply.label')}</Modal.Confirm>
                <Modal.Cancel data-testid="cancel-button">{t('common.cancel.label')}</Modal.Cancel>
            </Modal.Footer>
        </Modal.Root>
    );
};
export default TimeRangeModal;
