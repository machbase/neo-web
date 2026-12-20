import { detailFields, type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { useRef, useState } from 'react';
import { useSetRecoilState } from 'recoil';
import { SplitPane, Pane, Page, Alert, Checkbox, Button, CommonTable, Toast } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { CreatePayloadType, TimerItemType, genTimer, getTimer } from '@/api/repository/timer';
import { gTimerList } from '@/recoil/recoil';
import { LuFlipVertical } from 'react-icons/lu';
import { AUTO_START_DESC, CONTINUE_ON_ERROR_DESC, CRON_EXPRESSION, CRON_EXPRESSION_HINT, INTERVAL, INTERVAL_DESC, PREDEFINED_SCHEDULES, TIMER_SPEC } from './content';
import { SelectFileBtn } from '../buttons/SelectFileBtn';
import { OpenFileBtn } from '../buttons/OpenFileBtn';
import { resMessage } from '@/utils/resMessage';

export const EditTimer = ({ ownerTabId }: ManagementProps) => {
    const setTimerList = useSetRecoilState<TimerItemType[]>(gTimerList);
    const sBodyRef: any = useRef(null);
    const { sGroupWidth, setGroupWidth, isVertical, setIsVertical } = useTabSplitLayout();
    const [sResErrMessage, setResErrMessage] = useState<string | undefined>(undefined);
    const { owner, write, edited } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const [sCreateName, setCreateName] = useState<string>('');
    const [sCreatePayload, setCreatePayload] = useState<CreatePayloadType>({
        autoStart: false,
        continueOnError: true,
        schedule: '', //@every 1h30m
        path: '', ///sql_select_log.tql
    });
    const [sResOpenFile, setResOpenFile] = useState<string | undefined>(undefined);
    const [sIsCreating, setIsCreating] = useState<boolean>(false);

    /** create timer */
    const createTimer = () => write(async ({ current, unchanged }) => {
        const startSession = read.getSessionRevision();
        setIsCreating(true);
        try {
            const response = await genTimer(sCreatePayload, sCreateName);
            if (read.getSessionRevision() !== startSession) return;
            if (current()) {
                if (response?.success) {
                    setResErrMessage(undefined);
                    Toast.success("Timer '" + sCreateName + "' created", { id: 'timer-create' });
                } else {
                    setResErrMessage(resMessage(response, 'Failed to create timer'));
                }
            }
            const list = await getTimer();
            if (read.getSessionRevision() !== startSession || !list?.success) return;
            setTimerList(list.data);
            const created = response?.success && response.id != null ? list.data.find(timer => timer.id === response.id) : undefined;
            if (created && unchanged()) owner.commitSave(board => ({ ...board, ...detailFields('TIMER', created) }));
        } finally {
            if (current()) setIsCreating(false);
        }
    });
    const handlePayload = (key: string, event: React.FormEvent<HTMLInputElement>) => {
        const value = (event.target as HTMLInputElement).value;
        edited();
        if (key === 'name') setCreateName(value);
        else setCreatePayload(prev => ({ ...prev, [key]: value }));
        owner.update(board => ({
            ...board, code: { ...sCreatePayload, name: sCreateName, ...board.code, [key]: value },
        }));
    };
    const Resizer = () => {
        return <SashContent className={`security-key-sash-style`} />;
    };


    return (
        <Page pRef={sBodyRef} data-testid="timer-create">
            <SplitPane sashRender={() => Resizer()} split={isVertical ? 'vertical' : 'horizontal'} sizes={sGroupWidth} onChange={setGroupWidth}>
                <Pane minSize={400}>
                    <Page.Header />
                    <Page.Body>
                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>Timer id</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>Task’s name</Page.ContentDesc>
                            <Page.Input pAutoFocus data-testid="timer-name" pValue={sCreateName} pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('name', event)} />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.ContentTitle>Auto start</Page.ContentTitle>
                            <Checkbox
                                size="sm"
                                label={<Page.ContentDesc>{AUTO_START_DESC}</Page.ContentDesc>}
                                checked={sCreatePayload.autoStart}
                                onChange={(e: any) => handlePayload('autoStart', { target: { value: e.target.checked } } as any)}
                            />
                        </Page.ContentBlock>
                        <Page.ContentBlock>
                            <Page.ContentTitle>Continue on error</Page.ContentTitle>
                            <Checkbox
                                size="sm"
                                label={<Page.ContentDesc>{CONTINUE_ON_ERROR_DESC}</Page.ContentDesc>}
                                checked={sCreatePayload.continueOnError}
                                onChange={(e: any) => handlePayload('continueOnError', { target: { value: e.target.checked } } as any)}
                            />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>timer spec</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>
                                Specifies when this task runs.
                                <span style={{ marginLeft: '8px', color: 'var(--neo-accent-text, #4199ff)', fontSize: '12px' }}>Check the example on the right</span>
                            </Page.ContentDesc>
                            <Page.Input
                                data-testid="timer-schedule" pValue={sCreatePayload.schedule}
                                pWidth={'400px'}
                                pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('schedule', event)}
                            />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>tql path</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>The tql script as a task</Page.ContentDesc>
                            <Page.DpRow>
                                <Page.Input data-testid="timer-path" pValue={sCreatePayload.path} pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('path', event)} />
                                <Button.Group>
                                    <div />
                                    <SelectFileBtn pType="tql" pCallback={(aKey: string) => handlePayload('path', { target: { value: aKey } } as any)} />
                                    <OpenFileBtn pType="tql" pFileInfo={{ path: sCreatePayload.path }} pErrorCallback={setResOpenFile} canApply={() => !!owner.read()} />
                                </Button.Group>
                            </Page.DpRow>
                            {sResOpenFile && <Page.TextResErr pText={sResOpenFile} />}
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.TextButton data-testid="timer-create-submit" pText="Create" pType="CREATE" pCallback={createTimer} pIsDisable={sIsCreating} pLoad={sIsCreating} />
                        </Page.ContentBlock>

                        {sResErrMessage && (
                            <Page.ContentBlock>
                                <Alert variant="error" message={sResErrMessage} />
                            </Page.ContentBlock>
                        )}
                    </Page.Body>
                </Pane>
                <Pane>
                    <Page.Header>
                        <div />
                        <Button.Group>
                            <Button
                                size="icon"
                                variant="ghost"
                                isToolTip
                                toolTipContent="Vertical"
                                icon={<LuFlipVertical size={16} style={{ transform: 'rotate(90deg)' }} />}
                                active={isVertical}
                                onClick={() => setIsVertical(true)}
                            />
                            <Button
                                size="icon"
                                variant="ghost"
                                isToolTip
                                toolTipContent="Horizontal"
                                icon={<LuFlipVertical size={16} />}
                                active={!isVertical}
                                onClick={() => setIsVertical(false)}
                            />
                        </Button.Group>
                    </Page.Header>
                    <Page.Body>
                        <Page.ContentBlock>
                            <Page.SubTitle>{'Timer Spec'}</Page.SubTitle>
                            <Page.Space pHeight="4px" />
                            <Page.ContentDesc>{'There three possible examples)'}</Page.ContentDesc>
                            <div style={{ margin: '10px 20px', padding: '12px 16px 12px 0' }}>
                                <CommonTable data={TIMER_SPEC} dotted />
                            </div>
                        </Page.ContentBlock>
                        <Page.ContentBlock>
                            <Page.ContentTitle>CRON expression</Page.ContentTitle>
                            <Page.ContentBlock pHoverNone>
                                <CommonTable data={CRON_EXPRESSION} />
                            </Page.ContentBlock>
                            {CRON_EXPRESSION_HINT.map((aHint, aIdx: number) => {
                                return (
                                    <Page.ContentBlock key={aHint.name + aIdx + ''}>
                                        <Page.ContentDesc>{aHint.name}</Page.ContentDesc>
                                        <Page.ContentText pContent={aHint.content} />
                                    </Page.ContentBlock>
                                );
                            })}
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.ContentTitle>Predefined schedules</Page.ContentTitle>
                            <Page.ContentBlock pHoverNone>
                                <CommonTable data={PREDEFINED_SCHEDULES} />
                            </Page.ContentBlock>
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.ContentTitle>Intervals</Page.ContentTitle>
                            <Page.ContentBlock pHoverNone>
                                <Page.ContentDesc>{INTERVAL_DESC}</Page.ContentDesc>
                                <CommonTable data={INTERVAL} />
                            </Page.ContentBlock>
                        </Page.ContentBlock>
                    </Page.Body>
                </Pane>
            </SplitPane>
        </Page>
    );
};
