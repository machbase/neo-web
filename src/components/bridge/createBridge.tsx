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
import { resMessage } from '@/utils/resMessage';

export const CreateBridge = ({ ownerTabId }: ManagementProps) => {
    const setBridgeList = useSetRecoilState<BridgeItemType[]>(gBridgeList);
    const sBodyRef: any = useRef(null);
    const { sGroupWidth, setGroupWidth, isVertical, setIsVertical } = useTabSplitLayout();
    const [sResErrMessage, setResErrMessage] = useState<string | undefined>(undefined);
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
                Toast.error(resMessage(refreshed, 'Failed to load bridges'), { id: 'bridge-list' });
            }
            if (!current()) return;
            if (unchanged()) owner.update(board => ({ ...board, savedCode: true }));
            setResErrMessage(undefined);
            Toast.success(`Bridge '${sName}' created`, { id: 'bridge-create' });
        } else if (current()) {
            // failure stays inline: the fix is in the form right next to it, and a 3s toast would be
            // gone before the user finished reading the reason
            setResErrMessage(resMessage(sRes, 'Failed to create bridge'));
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
                                <Page.ContentTitle>name</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.Input data-testid="bridge-name" pValue={sCreatePayload.name} pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('name', event)} />
                        </Page.ContentBlock>

                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>type</Page.ContentTitle>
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
                                <Page.ContentTitle>Connection string</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.Input data-testid="bridge-path" pValue={sCreatePayload.path} pWidth={'400px'} pCallback={(event: React.FormEvent<HTMLInputElement>) => handlePayload('path', event)} />
                        </Page.ContentBlock>
                        <Page.ContentBlock>
                            <Page.TextButton data-testid="bridge-create-submit" pText="Create" pType="CREATE" pCallback={createItem} />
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
                        <></>
                    </Page.Body>
                </Pane>
            </SplitPane>
        </Page>
    );
};
