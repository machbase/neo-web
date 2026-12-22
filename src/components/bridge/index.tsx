import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { detailFields, type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { Button, Page, CommonTable, Toast } from '@/design-system/components';
import { useRecoilState } from 'recoil';
import { gBridgeList } from '@/recoil/recoil';
import { SplitPane, Pane } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { BridgeItemType, commandBridge, delBridge } from '@/api/repository/bridge';
import { CreateBridge } from './createBridge';
import { useEffect, useRef, useState } from 'react';
import { LuFlipVertical } from 'react-icons/lu';
import { ConfirmModal } from '../modal/ConfirmModal';
import { getCommandState } from '@/utils/bridgeCommandHelper';
import { SUBSCRIBER_TYPE, bridgeTypeHelper } from './content';
import { useSubscriberTabActions } from './subscriber/useSubscriberTabActions';
import { resMessage } from '@/utils/resMessage';

type CommandResult = { message?: string; data?: any; rpcErrorCode?: number };

export const Bridge = ({ pCode, ownerTabId, mode }: ManagementProps & { pCode: BridgeItemType }) => {
    const { t } = useTranslation();
    const { owner, write, edited } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const detail = mode !== 'create' && pCode?.name != null;
    const [sPayload, setPayload] = useState<any>(pCode);
    const sBodyRef: any = useRef(null);
    const { sGroupWidth, setGroupWidth, isVertical, setIsVertical } = useTabSplitLayout();
    const [results, setCommandRes] = useState<Record<'command' | 'test', CommandResult>>({ command: {}, test: {} });
    const displayResult = ({ rpcErrorCode, message = '', data }: CommandResult) => {
        if (rpcErrorCode === undefined) return { message, data };
        const reason = t('common.rpc-error.error', { code: rpcErrorCode });
        return { message: reason, data: { reason } };
    };
    const sCommandRes = { command: displayResult(results.command), test: displayResult(results.test) };
    const [sBridgeList, setBridgeList] = useRecoilState<BridgeItemType[] | undefined>(gBridgeList);
    const [sIsDeleteModal, setIsDeleteModal] = useState<boolean>(false);
    const { openSubscriber } = useSubscriberTabActions();

    /** delete item */
    const deleteItem = () => write(async ({ current, unchanged }) => {
        const startSession = read.getSessionRevision();
        const sRes = await delBridge(pCode.name);
        if (read.getSessionRevision() !== startSession) return;
        if (sRes.success) {
            const remaining = sBridgeList?.filter(item => item.name !== pCode.name) ?? [];
            setBridgeList(list => list?.filter(item => item.name !== pCode.name));
            if (!current()) return;
            if (unchanged()) owner.commitSave(board => ({ ...board, ...detailFields('BRIDGE', remaining[0]) }));
            showTranslatedToast(Toast.success, t => t('bridge-ui.deleted.label', { name: pCode.name }), { id: 'bridge-delete' });
        } else if (current()) {
            // the confirm modal closes either way, so a failure has to speak for itself — the list
            // simply staying put reads as "nothing happened"
            showTranslatedToast(Toast.error, t => resMessage(sRes, t('bridge-ui.delete-error.label', { name: pCode.name }), t), { id: 'bridge-delete', testId: 'bridge-delete-error-toast' });
        }
        if (current()) setIsDeleteModal(false);
    });
    const handleDelete = (e: React.MouseEvent) => {
        e.stopPropagation();
        setIsDeleteModal(true);
    };
    const handlePayload = (e: React.FormEvent<HTMLTextAreaElement>) => {
        const sTmp = JSON.parse(JSON.stringify(sPayload));
        sTmp.command = (e.target as HTMLInputElement).value;
        edited();
        setPayload(sTmp);
    };
    const handleNewSubr = () => openSubscriber(pCode);
    const handleCommand = (aState: 'test' | 'command') => write(async ({ current, unchanged }) => {
        let sCommand: any = undefined;
        let sState: any = undefined;

        switch (aState) {
            case 'command':
                sCommand = sPayload?.command ?? '';
                sState = getCommandState(sPayload?.command ?? '');
                break;
            default:
                sState = 'test';
                break;
        }

        const sResCommand = await commandBridge(sState, pCode.name, sCommand);
        if (aState === 'test' ? !current() : !unchanged()) return;
        const { data, statusText, rpcErrorCode } = sResCommand as CommandResult & { statusText?: string };
        const nextEntry = sResCommand.success
            ? { data: data || sResCommand }
            : { rpcErrorCode, message: data?.reason || statusText, data: data?.reason ? data : statusText };
        setCommandRes(prev => ({ ...prev, [aState]: nextEntry }));
    }, aState);
    const Resizer = () => {
        return <SashContent className={`security-key-sash-style`} />;
    };

    useEffect(() => {
        setPayload(pCode);
        setCommandRes({ command: {}, test: {} });
    }, [pCode]);

    return (
        <>
            {/* Show info */}
            {/* pCode and the active name both go empty when the last bridge is deleted; sPayload lags one
                render behind pCode, so it alone cannot gate the detail (issue #1570 F-142) */}
            {pCode && sPayload && detail && (
                <Page pRef={sBodyRef} data-testid="bridge-detail">
                    <SplitPane sashRender={() => Resizer()} split={isVertical ? 'vertical' : 'horizontal'} sizes={sGroupWidth} onChange={setGroupWidth}>
                        <Pane minSize={400}>
                            <Page.Header />
                            <Page.Body>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('bridge-ui.bridge-name.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{sPayload.name}</Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('bridge-ui.type-title.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{bridgeTypeHelper(sPayload.type)}</Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('bridge-ui.connection.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{sPayload.path}</Page.ContentDesc>
                                </Page.ContentBlock>
                                {/* Test  */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('bridge-ui.bridge-connection.label')}</Page.ContentTitle>
                                    <div style={{ marginTop: '8px' }}>
                                        <Page.TextButton data-testid="bridge-delete" pText={t('bridge-ui.delete.label')} pType="DELETE" pCallback={handleDelete} pIsDisable={sPayload?.childs?.length > 0} />
                                        <Page.TextButton data-testid="bridge-test" pText={t('bridge-ui.test.label')} pType="CREATE" pCallback={() => handleCommand('test')} />
                                        {SUBSCRIBER_TYPE.includes(sPayload.type) && (
                                            <Page.TextButton pWidth="120px" pText={t('bridge-ui.subscriber.label')} pType="CREATE" pCallback={handleNewSubr} />
                                        )}
                                    </div>
                                    {sCommandRes.test?.data && sCommandRes.test?.data?.success && <Page.TextResSuccess pText={t('bridge-ui.success.label')} />}
                                    {sCommandRes.test.message !== '' && <Page.TextResErr pText={sCommandRes.test.message} />}
                                </Page.ContentBlock>

                                {!SUBSCRIBER_TYPE.includes(sPayload.type) && (
                                    <>
                                        {/* Command */}
                                        <Page.ContentBlock>
                                            <Page.Collapse pTrigger={<Page.ContentTitle>{t('bridge-ui.command.label')}</Page.ContentTitle>}>
                                                {/* key=bridge name: Page.TextArea is uncontrolled (defaultValue),
                                                    so remount it on bridge switch to clear the previous command. */}
                                                <Page.TextArea key={pCode.name} pContent={''} pHeight={100} pCallback={(event) => handlePayload(event)} />
                                                <Page.Space />
                                                <Page.TextButton pText={t('bridge-ui.send.label')} pType="CREATE" pCallback={() => handleCommand('command')} />
                                                {sCommandRes.command.message === '' && sCommandRes.command?.data && <Page.TextResSuccess pText={t('bridge-ui.success.label')} />}
                                                {sCommandRes.command.message !== '' && <Page.TextResErr pText={sCommandRes.command.message} />}
                                            </Page.Collapse>
                                        </Page.ContentBlock>
                                    </>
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
                                {sCommandRes.test.data && (
                                    <Page.ContentBlock>
                                        <Page.ContentTitle>{t('bridge-ui.test-response.label')}</Page.ContentTitle>
                                        <pre style={{ overflow: 'auto', whiteSpace: 'pre-wrap' }}>{JSON.stringify(sCommandRes.test.data, null, 4)}</pre>
                                    </Page.ContentBlock>
                                )}
                                {sCommandRes.command.data && (
                                    <Page.ContentBlock>
                                        <Page.ContentTitle>{t('bridge-ui.command-response.label')}</Page.ContentTitle>
                                        {sCommandRes.command.data.column && sCommandRes.command.data.rows ? (
                                            <div style={{ margin: '10px 20px', padding: '12px 16px 12px 0' }}>
                                                <CommonTable data={{ columns: sCommandRes.command.data.column, rows: sCommandRes.command.data.rows }} />
                                            </div>
                                        ) : (
                                            <pre style={{ overflow: 'auto', whiteSpace: 'pre-wrap' }}>{JSON.stringify(sCommandRes.command.data, null, 4)}</pre>
                                        )}
                                    </Page.ContentBlock>
                                )}
                            </Page.Body>
                        </Pane>
                    </SplitPane>
                </Page>
            )}
            {/* Show create */}
            {!detail && <CreateBridge ownerTabId={ownerTabId} />}
            {sIsDeleteModal && (
                <ConfirmModal data-testid="bridge-delete-dialog"
                    pIsDarkMode
                    setIsOpen={setIsDeleteModal}
                    pCallback={deleteItem}
                    pContents={<div className="body-content">{t('bridge-ui.delete-question.label')}</div>}
                />
            )}
        </>
    );
};
