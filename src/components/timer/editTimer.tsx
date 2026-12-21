import { showTranslatedToast } from '@/i18n/LiveText';
import { continueOnErrorText } from './content';
import { useTranslation } from 'react-i18next';
import { DEFAULT_LANGUAGE } from '@/i18n/languages';
import { detailFields, type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { useRef, useState } from 'react';
import { useSetRecoilState } from 'recoil';
import { SplitPane, Pane, Page, Alert, Checkbox, Button, CommonTable, type TableData, Toast } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { CreatePayloadType, TimerItemType, genTimer, getTimer } from '@/api/repository/timer';
import { gTimerList } from '@/recoil/recoil';
import { LuFlipVertical } from 'react-icons/lu';
import { SelectFileBtn } from '../buttons/SelectFileBtn';
import { OpenFileBtn } from '../buttons/OpenFileBtn';
import { localizeLoadedBoardError, type LoadBoardError } from '@/components/side/FileExplorer/loadBoardFromFile';
import { inlineResponseError, type InlineResponseError } from '@/utils/resMessage';

export const EditTimer = ({ ownerTabId }: ManagementProps) => {
    const { t } = useTranslation();
    const completeTable = (value: unknown, fallback: unknown): TableData => {
        const table = value as Partial<TableData> | undefined;
        return table && Array.isArray(table.columns) && Array.isArray(table.rows) ? (table as TableData) : (fallback as TableData);
    };
    const continueText = continueOnErrorText(t);
    const timerSpec = completeTable(t('timer-reference.spec', { returnObjects: true }), t('timer-reference.spec', { returnObjects: true, lng: DEFAULT_LANGUAGE }));
    const cronExpression = completeTable(t('timer-reference.cron', { returnObjects: true }), t('timer-reference.cron', { returnObjects: true, lng: DEFAULT_LANGUAGE }));
    const predefinedSchedules = completeTable(t('timer-reference.predefined', { returnObjects: true }), t('timer-reference.predefined', { returnObjects: true, lng: DEFAULT_LANGUAGE }));
    const intervals = completeTable(t('timer-reference.interval', { returnObjects: true }), t('timer-reference.interval', { returnObjects: true, lng: DEFAULT_LANGUAGE }));
    const rawHints = t('timer-reference.hints', { returnObjects: true }) as Array<Partial<{ name: string; content: string }>> | undefined;
    const cronHints = Array.isArray(rawHints) && rawHints.every(item => typeof item?.name === 'string' && typeof item?.content === 'string')
        ? (rawHints as Array<{ name: string; content: string }>)
        : (t('timer-reference.hints', { returnObjects: true, lng: DEFAULT_LANGUAGE }) as Array<{ name: string; content: string }>);
    const setTimerList = useSetRecoilState<TimerItemType[]>(gTimerList);
    const sBodyRef: any = useRef(null);
    const { sGroupWidth, setGroupWidth, isVertical, setIsVertical } = useTabSplitLayout();
    const [sResErrMessage, setResErrMessage] = useState<InlineResponseError>();
    const { owner, write, edited } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const [sCreateName, setCreateName] = useState<string>('');
    const [sCreatePayload, setCreatePayload] = useState<CreatePayloadType>({
        autoStart: false,
        continueOnError: true,
        schedule: '', //@every 1h30m
        path: '', ///sql_select_log.tql
    });
    const [sResOpenFile, setResOpenFile] = useState<LoadBoardError | undefined>(undefined);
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
                    showTranslatedToast(Toast.success, t => t('timer-ui.created.label', { name: sCreateName }), { id: 'timer-create' });
                } else {
                    setResErrMessage(inlineResponseError(response));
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
                                <Page.ContentTitle>{t('timer-ui.timer-id.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>{t('timer-ui.task-name.label')}</Page.ContentDesc>
                            <Page.Input pAutoFocus data-testid="timer-name" pValue={sCreateName} pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('name', event)} />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('timer-ui.auto-start.label')}</Page.ContentTitle>
                            <Checkbox
                                size="sm"
                                label={<Page.ContentDesc>{t('timer-ui.auto-help.label')}</Page.ContentDesc>}
                                checked={sCreatePayload.autoStart}
                                onChange={(e: any) => handlePayload('autoStart', { target: { value: e.target.checked } } as any)}
                            />
                        </Page.ContentBlock>
                        <Page.ContentBlock>
                            <Page.ContentTitle>{continueText.title}</Page.ContentTitle>
                            <Checkbox
                                size="sm"
                                label={<Page.ContentDesc>{continueText.description}</Page.ContentDesc>}
                                checked={sCreatePayload.continueOnError}
                                onChange={(e: any) => handlePayload('continueOnError', { target: { value: e.target.checked } } as any)}
                            />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('timer-ui.spec.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>
                                {t('timer-ui.spec-help.label')}
                                <span style={{ marginLeft: '8px', color: 'var(--neo-accent-text, #4199ff)', fontSize: '12px' }}>{t('timer-ui.spec-example.label')}</span>
                            </Page.ContentDesc>
                            <Page.Input
                                data-testid="timer-schedule" pValue={sCreatePayload.schedule}
                                pWidth={'400px'}
                                pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('schedule', event)}
                            />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('timer-ui.path.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>{t('timer-ui.path-help.label')}</Page.ContentDesc>
                            <Page.DpRow>
                                <Page.Input data-testid="timer-path" pValue={sCreatePayload.path} pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('path', event)} />
                                <Button.Group>
                                    <div />
                                    <SelectFileBtn pType="tql" pCallback={(aKey: string) => handlePayload('path', { target: { value: aKey } } as any)} />
                                    <OpenFileBtn pType="tql" pFileInfo={{ path: sCreatePayload.path }} pFailureCallback={setResOpenFile} canApply={() => !!owner.read()} />
                                </Button.Group>
                            </Page.DpRow>
                            {sResOpenFile && <Page.TextResErr pText={localizeLoadedBoardError(sResOpenFile, t)} />}
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.TextButton data-testid="timer-create-submit" pText={t('timer-ui.create.label')} pType="CREATE" pCallback={createTimer} pIsDisable={sIsCreating} pLoad={sIsCreating} />
                        </Page.ContentBlock>

                        {sResErrMessage && (
                            <Page.ContentBlock>
                                <Alert variant="error" message={sResErrMessage.kind === 'local' ? t('timer-ui.create-error.label') : sResErrMessage.message} />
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
                                toolTipContent={t('dashboard-variable.vertical.label')}
                                icon={<LuFlipVertical size={16} style={{ transform: 'rotate(90deg)' }} />}
                                active={isVertical}
                                onClick={() => setIsVertical(true)}
                            />
                            <Button
                                size="icon"
                                variant="ghost"
                                isToolTip
                                toolTipContent={t('dashboard-variable.horizontal.label')}
                                icon={<LuFlipVertical size={16} />}
                                active={!isVertical}
                                onClick={() => setIsVertical(false)}
                            />
                        </Button.Group>
                    </Page.Header>
                    <Page.Body>
                        <Page.ContentBlock>
                            <Page.SubTitle>{t('timer-ui.spec-title.label')}</Page.SubTitle>
                            <Page.Space pHeight="4px" />
                            <Page.ContentDesc>{t('timer-ui.spec-intro.label')}</Page.ContentDesc>
                            <div style={{ margin: '10px 20px', padding: '12px 16px 12px 0' }}>
                                <CommonTable data={timerSpec} dotted />
                            </div>
                        </Page.ContentBlock>
                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('timer-ui.cron.label')}</Page.ContentTitle>
                            <Page.ContentBlock pHoverNone>
                                <CommonTable data={cronExpression} />
                            </Page.ContentBlock>
                            {cronHints.map((aHint, aIdx: number) => {
                                return (
                                    <Page.ContentBlock key={aHint.name + aIdx + ''}>
                                        <Page.ContentDesc>{aHint.name}</Page.ContentDesc>
                                        <Page.ContentText pContent={aHint.content} />
                                    </Page.ContentBlock>
                                );
                            })}
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('timer-ui.predefined.label')}</Page.ContentTitle>
                            <Page.ContentBlock pHoverNone>
                                <CommonTable data={predefinedSchedules} />
                            </Page.ContentBlock>
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('timer-ui.intervals.label')}</Page.ContentTitle>
                            <Page.ContentBlock pHoverNone>
                                <Page.ContentDesc>{t('timer-reference.interval-format.description')}</Page.ContentDesc>
                                <CommonTable data={intervals} />
                            </Page.ContentBlock>
                        </Page.ContentBlock>
                    </Page.Body>
                </Pane>
            </SplitPane>
        </Page>
    );
};
