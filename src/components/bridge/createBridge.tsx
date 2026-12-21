import { LiveText } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { useRef, useState } from 'react';
import { useSetRecoilState } from 'recoil';
import { SplitPane, Pane, Page, Alert, Button, Toast } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { gBridgeList, setBridgeTree } from '@/recoil/recoil';
import { LuFlipVertical } from 'react-icons/lu';
import { BridgeItemType, CreatePayloadType, bridgeServerName, genBridge, getBridge } from '@/api/repository/bridge';
import { SELECTE_TYPE } from './content';
import { resMessage, inlineResponseError, type InlineResponseError } from '@/utils/resMessage';

export const CreateBridge = ({ ownerTabId }: ManagementProps) => {
    const { t, i18n } = useTranslation();
    const setBridgeList = useSetRecoilState<BridgeItemType[]>(gBridgeList);
    const sBodyRef: any = useRef(null);
    const { sGroupWidth, setGroupWidth, isVertical, setIsVertical } = useTabSplitLayout();
    const [sResErrMessage, setResErrMessage] = useState<InlineResponseError>();
    const { owner, write, edited } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const [sCreatePayload, setCreatePayload] = useState<CreatePayloadType>({
        name: '',
        type: '',
        path: '',
    });

    /** create item */
    const createItem = () => write(async ({ current, unchanged }) => {
        const startSession = read.getSessionRevision();
        const sRes = await genBridge(sCreatePayload);
        if (read.getSessionRevision() !== startSession) return;
        if (sRes.success) {
            const sName = bridgeServerName(sCreatePayload.name);
            const refreshed = await getBridge();
            if (read.getSessionRevision() !== startSession) return;
            // bridge.list has no subscribers. Retain the current children when rebuilding the tree.
            if (refreshed.success) {
                setBridgeList(list => setBridgeTree(refreshed.data, list.flatMap(bridge => bridge.childs ?? [])));
            } else {
                Toast.error(resMessage(refreshed, i18n.t('service-side.load-bridge.error')), {
                    id: 'bridge-list',
                    content: <LiveText render={t => resMessage(refreshed, t('service-side.load-bridge.error'))} />,
                });
            }
            if (!current()) return;
            if (unchanged()) owner.update(board => ({ ...board, savedCode: true }));
            setResErrMessage(undefined);
            Toast.success(i18n.t('bridge-ui.created.label', { name: sName }), {
                id: 'bridge-create',
                content: <LiveText render={t => t('bridge-ui.created.label', { name: sName })} />,
            });
        } else if (current()) {
            // failure stays inline: the fix is in the form right next to it, and a 3s toast would be
            // gone before the user finished reading the reason
            setResErrMessage(inlineResponseError(sRes));
        }
    });
    /** handle info */
    const handlePayload = (aTarget: string, aEvent: React.FormEvent<HTMLInputElement>) => {
        const sTarget = aEvent.target as HTMLInputElement;
        const sTempPayload = JSON.parse(JSON.stringify(sCreatePayload));
        sTempPayload[aTarget] = sTarget.value;
        setCreatePayload(sTempPayload);
        edited();
        owner.update(board => ({ ...board, savedCode: false }));
    };
    const Resizer = () => {
        return <SashContent className={`security-key-sash-style`} />;
    };

    return (
        <Page pRef={sBodyRef} data-testid="bridge-create">
            <SplitPane sashRender={() => Resizer()} split={isVertical ? 'vertical' : 'horizontal'} sizes={sGroupWidth} onChange={setGroupWidth}>
                <Pane minSize={400}>
                    <Page.Header />
                    <Page.Body>
                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('bridge-ui.name.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.Input data-testid="bridge-name" pValue={sCreatePayload.name} pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('name', event)} />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('bridge-ui.type.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.Selector
                                data-testid="bridge-type" pList={SELECTE_TYPE.map((type) => {
                                    return { name: type, data: type };
                                })}
                                pSelectedItem={sCreatePayload.type}
                                pCallback={(value: string) => handlePayload('type', { target: { value } } as any)}
                            />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('bridge-ui.connection.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.Input data-testid="bridge-path" pValue={sCreatePayload.path} pWidth={'400px'} pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('path', event)} />
                        </Page.ContentBlock>
                        <Page.ContentBlock>
                            <Page.TextButton data-testid="bridge-create-submit" pText={t('bridge-ui.create.label')} pType="CREATE" pCallback={createItem} />
                        </Page.ContentBlock>

                        {sResErrMessage && (
                            <Page.ContentBlock>
                                <Alert variant="error" message={sResErrMessage.kind === 'local' ? t('bridge-ui.create-error.label') : sResErrMessage.message} />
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
                        <></>
                    </Page.Body>
                </Pane>
            </SplitPane>
        </Page>
    );
};
