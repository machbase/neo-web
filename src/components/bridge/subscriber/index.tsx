import { type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { Page, Toast } from '@/design-system/components';
import { SplitPane, Pane } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { useSubscriberTabActions } from './useSubscriberTabActions';
import { useEffect, useState } from 'react';
import { ConfirmModal } from '../../modal/ConfirmModal';
import { SUBR_AUTO_START_DESC } from './content';
import { CreateSubr } from './createSubr';
import { resMessage } from '@/utils/resMessage';

export const Subscriber = ({ pCode, ownerTabId, mode }: ManagementProps & { pCode: any }) => {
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
            Toast.success(`Subscriber '${pCode.subr.name}' deleted`, { id: 'subr-delete' });
        } else {
            Toast.error(resMessage(sRes, `Failed to delete subscriber '${pCode.subr.name}'`), { id: 'subr-delete' });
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
            Toast.error(resMessage(sResCommand, `Failed to ${command} subscriber`), { id: 'subr-command' });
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
                                            <div style={{ display: 'flex' }}> Subscriber</div>
                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'end', marginTop: '20px' }}>
                                                {/* STATE */}
                                                <Page.Switch
                                                    pState={sState.includes('RUNNING') || sState.includes('STARTING')}
                                                    pCallback={handleCommand}
                                                    pBadge={sState}
                                                    pBadgeL={true}
                                                />
                                            </div>
                                        </div>
                                    </Page.SubTitle>
                                    <Page.Hr />
                                </Page.ContentBlock>
                                {/* name */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>name</Page.ContentTitle>
                                    <Page.ContentDesc>{sPayload.subr.name}</Page.ContentDesc>
                                </Page.ContentBlock>
                                {/* Auto start */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>Auto start</Page.ContentTitle>
                                    <Page.DpRow>
                                        <Page.Checkbox label={SUBR_AUTO_START_DESC} pValue={sPayload.subr.autoStart} pDisable />
                                    </Page.DpRow>
                                </Page.ContentBlock>
                                {/* bridge */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>bridge</Page.ContentTitle>
                                    <Page.ContentDesc>{sPayload.subr.bridge}</Page.ContentDesc>
                                </Page.ContentBlock>
                                {/* topic */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>topic</Page.ContentTitle>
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
                                        <Page.ContentTitle>Queue</Page.ContentTitle>
                                        <Page.ContentDesc>{sPayload.subr.queue}</Page.ContentDesc>
                                    </Page.ContentBlock>
                                )}
                                {/* Stream (NATS JetStream) */}
                                {sPayload?.subr?.stream && (
                                    <Page.ContentBlock>
                                        <Page.ContentTitle>Stream</Page.ContentTitle>
                                        <Page.ContentDesc>{sPayload.subr.stream}</Page.ContentDesc>
                                    </Page.ContentBlock>
                                )}
                                {/* TASK */}
                                <Page.ContentBlock>
                                    <Page.ContentTitle>Destination</Page.ContentTitle>
                                    <Page.ContentDesc>{sPayload.subr.task}</Page.ContentDesc>
                                </Page.ContentBlock>
                                <Page.ContentBlock>
                                    <Page.TextButton pText="Delete" pWidth="80px" pType="DELETE" pCallback={handleDelete} mr="0px" />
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
                    pContents={<div className="body-content">{`Do you want to delete this subscriber?`}</div>}
                />
            )}

            {!detail && <CreateSubr ownerTabId={ownerTabId} pInit={pCode} />}
        </>
    );
};
