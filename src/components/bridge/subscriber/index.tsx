import { showTranslatedToast } from '@/i18n/LiveText';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { Page, Toast } from '@/design-system/components';
import { SplitPane, Pane } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { isSubscriberStateUnavailable, useSubscriberTabActions } from './useSubscriberTabActions';
import { useEffect, useState } from 'react';
import { ConfirmModal } from '../../modal/ConfirmModal';
import { CreateSubr } from './createSubr';
import { resMessage } from '@/utils/resMessage';

const subscriberStateLabel = (state: string, t: TFunction) => {
    switch (state) {
        case 'STOP':
            return t('subscriber-ui.state.stop.label');
        case 'RUNNING':
            return t('subscriber-ui.state.running.label');
        case 'STARTING':
            return t('subscriber-ui.state.starting.label');
        case 'FAILED':
            return t('subscriber-ui.state.failed.label');
        default:
            return state;
    }
};

export const Subscriber = ({ pCode, ownerTabId, mode }: ManagementProps & { pCode: any }) => {
    const { t } = useTranslation();
    const { deleteSubscriber, updateSubscriberState } = useSubscriberTabActions();
    const { owner } = useManagementForm(ownerTabId);
    const detail = mode !== 'create' && pCode?.subr?.id != null;
    const [sPayload, setPayload] = useState<any>(pCode);
    const { sGroupWidth, setGroupWidth } = useTabSplitLayout();
    const [sState, setState] = useState<any>('');
    const [sIsDeleteModal, setIsDeleteModal] = useState<boolean>(false);

    /** delete item */
    const deleteItem = async () => {
        if (!owner.read()) return;
        const sRes = await deleteSubscriber(pCode);
        if (!sRes) return;
        if (sRes.success) {
            showTranslatedToast(Toast.success, t => t('subscriber-ui.deleted.label', { name: pCode.subr.name }), { id: 'subr-delete' });
        } else {
            showTranslatedToast(Toast.error, t => resMessage(sRes, t('subscriber-ui.delete-error.label', { name: pCode.subr.name }), t), { id: 'subr-delete' });
        }
        setIsDeleteModal(false);
    };
    const handleDelete = (e: React.MouseEvent) => {
        e.stopPropagation();
        setIsDeleteModal(true);
    };
    const handleCommand = async () => {
        const command = sState === 'STARTING' || sState === 'RUNNING' ? 'stop' : 'start';
        if (!owner.read()) return;
        const sResCommand = await updateSubscriberState(pCode, command);
        if (!sResCommand || !owner.read()) return;
        // success needs no toast — the switch and its state badge already say it
        if (!sResCommand.success) {
            showTranslatedToast(Toast.error, t => resMessage(sResCommand, t(command === 'stop' ? 'subscriber-ui.stop-error.label' : 'subscriber-ui.start-error.label'), t), { id: 'subr-command' });
        }
    };
    const Resizer = () => {
        return <SashContent className={`security-key-sash-style security-key-sash-style-none`} />;
    };

    useEffect(() => {
        setPayload(pCode);
        setState(pCode?.subr?.state ?? '');
    }, [pCode]);

    return (
        <>
            {/* Show info */}
            {detail && sPayload.subr && (
                <Page>
                    <SplitPane sashRender={() => Resizer()} split={'vertical'} sizes={sGroupWidth} onChange={setGroupWidth}>
                        <Pane minSize={400}>
                            <Page.Header />
                            <Page.Body>
                                <Page.ContentBlock>
                                    <Page.SubTitle>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', flexDirection: 'row', alignContent: 'center' }}>
                                            <div style={{ display: 'flex' }}>{t('subscriber-ui.title.label')}</div>
                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'end', marginTop: '20px' }}>
                                                {/* STATE */}
                                                <Page.Switch
                                                    pState={sState.includes('RUNNING') || sState.includes('STARTING')}
                                                    pCallback={handleCommand}
                                                    pBadge={isSubscriberStateUnavailable(sPayload.subr) ? t('subscriber-ui.unknown.label') : subscriberStateLabel(sState, t)}
                                                    pBadgeL={true}
                                                />
                                            </div>
                                        </div>
                                    </Page.SubTitle>
                                    <Page.Hr />
                                </Page.ContentBlock>
                                {/* name */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('subscriber-ui.name.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{sPayload.subr.name}</Page.ContentDesc>
                                </Page.ContentBlock>
                                {/* Auto start */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('subscriber-ui.auto.label')}</Page.ContentTitle>
                                    <Page.DpRow>
                                        <Page.Checkbox label={t('subscriber-ui.auto-help.label')} pValue={sPayload.subr.autoStart} pDisable />
                                    </Page.DpRow>
                                </Page.ContentBlock>
                                {/* bridge */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('subscriber-ui.bridge.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{sPayload.subr.bridge}</Page.ContentDesc>
                                </Page.ContentBlock>
                                {/* topic */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('subscriber-ui.topic.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{sPayload.subr.topic}</Page.ContentDesc>
                                </Page.ContentBlock>
                                {/* QoS */}
                                {sPayload?.bridge?.type === 'mqtt' && (
                                    <Page.ContentBlock>
                                        <Page.ContentTitle>QoS</Page.ContentTitle>
                                        <Page.ContentDesc>{sPayload?.subr?.QoS ?? '0'}</Page.ContentDesc>
                                    </Page.ContentBlock>
                                )}

                                {/* Queue — readable since the subscriber.* split; it used to be write-only */}
                                {sPayload?.subr?.queue && (
                                    <Page.ContentBlock>
                                        <Page.ContentTitle>{t('subscriber-ui.queue.label')}</Page.ContentTitle>
                                        <Page.ContentDesc>{sPayload.subr.queue}</Page.ContentDesc>
                                    </Page.ContentBlock>
                                )}
                                {/* Stream (NATS JetStream) */}
                                {sPayload?.subr?.stream && (
                                    <Page.ContentBlock>
                                        <Page.ContentTitle>{t('subscriber-ui.stream.label')}</Page.ContentTitle>
                                        <Page.ContentDesc>{sPayload.subr.stream}</Page.ContentDesc>
                                    </Page.ContentBlock>
                                )}
                                {/* TASK */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>{t('subscriber-ui.destination.label')}</Page.ContentTitle>
                                    <Page.ContentDesc>{sPayload.subr.task}</Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.TextButton pText={t('subscriber-ui.delete.label')} pWidth="80px" pType="DELETE" pCallback={handleDelete} mr="0px" />
                                </Page.ContentBlock>
                            </Page.Body>
                        </Pane>
                        <Pane>
                            <Page.Header />
                        </Pane>
                    </SplitPane>
                </Page>
            )}
            {sIsDeleteModal && (
                <ConfirmModal
                    pIsDarkMode
                    setIsOpen={setIsDeleteModal}
                    pCallback={deleteItem}
                    pContents={<div className="body-content">{t('subscriber-ui.delete-question.label')}</div>}
                />
            )}

            {!detail && <CreateSubr ownerTabId={ownerTabId} pInit={pCode} />}
        </>
    );
};
