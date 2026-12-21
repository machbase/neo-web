import { continueOnErrorText, timerStateLabel } from './content';
import { useTranslation } from 'react-i18next';
import { LiveText } from '@/i18n/LiveText';
import { detailFields, type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { Alert, Button, Checkbox, Page, Toast } from '@/design-system/components';
import { useSetRecoilState } from 'recoil';
import { gTimerList } from '@/recoil/recoil';
import { SplitPane, Pane } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { EditTimer } from './editTimer';
import { TimerItemType, delTimer, getTimer, getTimerItem, modTimer } from '@/api/repository/timer';
import { useState, useEffect, useRef } from 'react';
import { SelectFileBtn } from '../buttons/SelectFileBtn';
import { OpenFileBtn } from '../buttons/OpenFileBtn';
import { localizeLoadedBoardError, type LoadBoardError } from '@/components/side/FileExplorer/loadBoardFromFile';
import { ConfirmModal } from '../modal/ConfirmModal';
import { isTimerRunningState, markTimerSaved, splitTimerState, useTimerStateAction, withServerStatus } from './useTimerStateAction';
import { resMessage, inlineResponseError, type InlineResponseError } from '@/utils/resMessage';
import { TimerLastError } from './lastError';

export const Timer = ({ pCode, ownerTabId, mode }: ManagementProps & { pCode: TimerItemType }) => {
    const { t, i18n } = useTranslation();
    const continueText = continueOnErrorText(t);
    const { owner, edited, write } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const detail = mode !== 'create' && pCode?.id != null;
    const { sGroupWidth, setGroupWidth } = useTabSplitLayout();
    const setResTimerList = useSetRecoilState<TimerItemType[] | undefined>(gTimerList);
    const [sResMessage, setResMessage] = useState<InlineResponseError>();
    const [sPayload, setPayload] = useState<any>(undefined);
    const [sIsDeleteModal, setIsDeleteModal] = useState<boolean>(false);
    const [sResOpenFile, setResOpenFile] = useState<LoadBoardError | undefined>(undefined);
    const [sIsCommandLoading, setIsCommandLoading] = useState<boolean>(false);
    const { toggleTimerState } = useTimerStateAction();
    const sKeepMessageRef = useRef<boolean>(false);

    /** delete timer */
    const deleteTimer = () => write(async ({ current, unchanged }) => {
        const startSession = read.getSessionRevision();
        const sRes = await delTimer(pCode.id);
        if (read.getSessionRevision() !== startSession) return;
        if (sRes.success) {
            const list = await getTimer();
            if (read.getSessionRevision() !== startSession) return;
            const remaining = (list.data ?? []).filter(timer => timer.id !== pCode.id);
            setResTimerList(list.success ? remaining : []);
            if (!current()) return;
            if (unchanged()) owner.commitSave(board => ({ ...board, ...detailFields('TIMER', remaining[0]) }));
            Toast.success(i18n.t('timer-ui.deleted.label', { name: pCode.name }), {
                id: 'timer-delete',
                content: <LiveText render={(translate) => translate('timer-ui.deleted.label', { name: pCode.name })} />,
            });
        } else if (current()) {
            // the confirm modal closes either way — without this the failure is indistinguishable
            // from a no-op
            const serverMessage = resMessage(sRes, '');
            Toast.error(serverMessage || i18n.t('timer-ui.delete-error.label', { name: pCode.name }), {
                id: 'timer-delete',
                testId: 'timer-delete-error-toast',
                ...(!serverMessage ? { content: <LiveText render={(translate) => translate('timer-ui.delete-error.label', { name: pCode.name })} /> } : {}),
            });
        }

        if (current()) setIsDeleteModal(false);
    });
    const handleDelete = (e: React.MouseEvent) => {
        e.stopPropagation();
        setIsDeleteModal(true);
    };
    /** edit item */
    const editItem = () => write(async ({ current, unchanged }) => {
        const startSession = read.getSessionRevision();
        // `timer.update` REPLACES the definition — every editable field has to go in every time,
        // or the omitted one is reset on the server (omitting autoStart turns it off).
        // continueOnError is kept when omitted, but it goes in every time too so all fields follow one rule.
        const sResult = await modTimer({ autoStart: sPayload.autoStart, continueOnError: sPayload.continueOnError, schedule: sPayload.schedule, path: sPayload.task }, sPayload.id);

        if (read.getSessionRevision() !== startSession) return;
        // #1570 F-145: even a failed update can have stored the submitted task.
        // A rejected schedule stays editable if the server never changed.
        if (current()) setResMessage(sResult.success ? undefined : inlineResponseError(sResult));
        const info = await getTimerItem(sPayload.id);
        if (read.getSessionRevision() !== startSession) return;
        if (!info.success && !sResult.success) return;
        const saved: TimerItemType = info.success ? info.data : sPayload;
        markTimerSaved(saved.id);
        setResTimerList(list => list?.map(timer => timer.id === saved.id ? saved : timer));
        if (!current()) return;
        if (!sResult.success) {
            const before = owner.read()?.savedCode;
            if (before && (['schedule', 'task', 'state', 'autoStart', 'continueOnError'] as const).every(key => saved[key] === before[key])) return;
        }
        const apply = unchanged();
        const liveCode = owner.read()?.code;
        const mergeCode = (currentCode: any) => apply ? saved
            : (currentCode?.state === saved.state && currentCode?.lastError === saved.lastError && currentCode?.lastErrorAt === saved.lastErrorAt
                ? currentCode
                : withServerStatus(currentCode ?? saved, saved));
        sKeepMessageRef.current = !sResult.success && mergeCode(liveCode) !== liveCode;
        owner.commitSave(board => ({
            ...board, name: 'TIMER: ' + saved.name, savedCode: saved,
            code: mergeCode(board.code),
        }));
        if (sResult.success) {
            Toast.success(i18n.t('timer-ui.saved.label', { name: saved.name }), {
                id: 'timer-save',
                content: <LiveText render={(translate) => translate('timer-ui.saved.label', { name: saved.name })} />,
            });
        }
    });
    const handleCommand = async () => {
        if (!sPayload || sIsCommandLoading) return;

        setIsCommandLoading(true);

        const sResCommand = await toggleTimerState(sPayload);

        if (!owner.read()) return;
        // success needs no toast — the switch and its state badge already say it
        if (sResCommand.success) {
            if (sResCommand.updatedTimer) {
                const sUpdated = sResCommand.updatedTimer;
                setPayload((currentPayload: any) => (currentPayload ? withServerStatus(currentPayload, sUpdated) : sUpdated));
            }
        } else if (!sResCommand.ignored) {
            // same toast the side panel's toggle raises, so the two entry points behave alike
            const serverMessage = resMessage(sResCommand, '');
            Toast.error(serverMessage || i18n.t('timer-ui.connection-error.label'), {
                id: 'timer-command',
                ...(!serverMessage ? { content: <LiveText render={(translate) => translate('timer-ui.connection-error.label')} /> } : {}),
            });
        }

        setIsCommandLoading(false);
    };
    const Resizer = () => {
        return <SashContent className={`security-key-sash-style security-key-sash-style-none`} />;
    };
    const handlePayload = (aKey: string, e: React.FormEvent) => {
        const value = (e.target as React.InputHTMLAttributes<string>).value;
        edited();
        const next = { ...sPayload, [aKey]: value };
        setPayload(next);
        owner.update(board => ({ ...board, code: next }));
    };
    const handleTql = (aKey: string) => {
        handlePayload('task', { target: { value: aKey } } as any);
    };

    useEffect(() => {
        if (sKeepMessageRef.current) sKeepMessageRef.current = false;
        else setResMessage(undefined);
        pCode &&
            setPayload({
                id: pCode.id,
                name: pCode.name || '',
                type: pCode.type || 'TIMER',
                state: pCode.state || 'STOP',
                task: pCode.task || '',
                schedule: pCode.schedule || '',
                autoStart: pCode?.autoStart || false,
                continueOnError: pCode?.continueOnError || false,
                lastError: pCode?.lastError,
                lastErrorAt: pCode?.lastErrorAt,
            });
    }, [pCode]);

    return (
        <>
            {/* Show info */}
            {detail && sPayload && (
                <Page data-testid="timer-detail">
                    <SplitPane sashRender={() => Resizer()} split={'vertical'} sizes={sGroupWidth} onChange={setGroupWidth}>
                        <Pane minSize={400}>
                            <Page.Header />
                            <Page.Body>
                                <Page.ContentBlock>
                                    <Page.SubTitle>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', flexDirection: 'row', alignContent: 'center' }}>
                                            <div style={{ display: 'flex' }}>{t('timer-ui.timer.label')}</div>
                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'end', marginTop: '20px' }}>
                                                <Page.Switch
                                                    pState={isTimerRunningState(sPayload.state)}
                                                    pCallback={handleCommand}
                                                    pBadge={timerStateLabel(splitTimerState(sPayload.state).word, t)}
                                                    pBadgeL={true}
                                                    pReadOnly={sIsCommandLoading}
                                                />
                                            </div>
                                        </div>
                                    </Page.SubTitle>

                                    <Page.Hr />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    {/* NAME */}
                                    <Page.ContentTitle>{t('timer-ui.name.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{sPayload.name}</Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    {/* Auto start */}
                                    <Page.ContentTitle>{t('timer-ui.auto-start.label')}</Page.ContentTitle>
                                    <Checkbox
                                        size="sm"
                                        label={<Page.ContentDesc>{t('timer-ui.auto-help.label')}</Page.ContentDesc>}
                                        checked={sPayload.autoStart}
                                        onChange={(e: any) => handlePayload('autoStart', { target: { value: e.target.checked } } as any)}
                                    />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{continueText.title}</Page.ContentTitle>
                                    <Checkbox
                                        size="sm"
                                        label={<Page.ContentDesc>{continueText.description}</Page.ContentDesc>}
                                        checked={sPayload.continueOnError}
                                        onChange={(e: any) => handlePayload('continueOnError', { target: { value: e.target.checked } } as any)}
                                    />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    {/* Schedule */}
                                    <Page.ContentTitle>{t('timer-ui.schedule.label')}</Page.ContentTitle>
                                    <Page.Input data-testid="timer-detail-schedule" pValue={sPayload.schedule} pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('schedule', event)} />
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    {/* Task */}
                                    <Page.ContentTitle>{t('timer-ui.task.label')}</Page.ContentTitle>
                                    <Page.DpRow>
                                        <Page.Input data-testid="timer-detail-task" pValue={sPayload.task} pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('task', event)} />
                                        <Button.Group>
                                            <div />
                                            <SelectFileBtn pType="tql" pCallback={handleTql} />
                                            <OpenFileBtn canApply={() => !!owner.read()} pType="tql" pFileInfo={{ path: sPayload.task }} pFailureCallback={setResOpenFile} />
                                        </Button.Group>
                                    </Page.DpRow>
                                </Page.ContentBlock>
                                <TimerLastError pLastError={sPayload.lastError} pLastErrorAt={sPayload.lastErrorAt} />
                                <Page.ContentBlock pHoverNone>{sResOpenFile && <Alert variant="error" message={localizeLoadedBoardError(sResOpenFile, t)} />}</Page.ContentBlock>
                                <Page.ContentBlock>
                                    {/* BTN */}
                                    <Page.DpRow>
                                        <Page.TextButton data-testid="timer-delete" pText={t('timer-ui.delete.label')} pType="DELETE" pCallback={handleDelete} />
                                        <Page.TextButton pText={t('timer-ui.save.label')} pType="CREATE" pCallback={editItem} />
                                    </Page.DpRow>
                                    {sResMessage && <Alert variant="error" message={sResMessage.kind === 'local' ? t('timer-ui.save-error.label') : sResMessage.message} />}
                                </Page.ContentBlock>
                            </Page.Body>
                        </Pane>
                        <Pane>
                            <Page.Header />
                        </Pane>
                    </SplitPane>
                </Page>
            )}
            {/* Show create */}
            {!detail && <EditTimer ownerTabId={ownerTabId} />}
            {sIsDeleteModal && (
                <ConfirmModal data-testid="timer-delete-dialog"
                    pIsDarkMode
                    setIsOpen={setIsDeleteModal}
                    pCallback={deleteTimer}
                    pContents={<div className="body-content">{t('timer-ui.delete-question.label')}</div>}
                />
            )}
        </>
    );
};
