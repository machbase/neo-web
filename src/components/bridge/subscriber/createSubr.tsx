import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { DEFAULT_LANGUAGE } from '@/i18n/languages';
import { type ManagementProps, useManagementForm } from '@/features/tabs/runtime/managementTabs';
import { useReadTabsTransaction } from '@/features/tabs/runtime';
import { useTabSplitLayout } from '@/features/tabs/runtime/TabSplitLayoutContext';
import { useEffect, useRef, useState } from 'react';
import { useRecoilState } from 'recoil';
import { SplitPane, Pane, Alert, Button, Toast } from '@/design-system/components';
import { SashContent } from 'split-pane-react';
import { gBridgeList, setBridgeTree } from '@/recoil/recoil';
import { subscriberFields } from './useSubscriberTabActions';
import { LuFlipVertical } from 'react-icons/lu';
import { Page, CommonTable, type TableData } from '@/design-system/components';
import { SelectFileBtn } from '@/components/buttons/SelectFileBtn';
import { OpenFileBtn } from '@/components/buttons/OpenFileBtn';
import { localizeLoadedBoardError, type LoadBoardError } from '@/components/side/FileExplorer/loadBoardFromFile';
import { genSubr, getBridge, getSubr } from '@/api/repository/bridge';
import { resMessage, inlineResponseError, type InlineResponseError } from '@/utils/resMessage';

export const CreateSubr = ({ pInit, ownerTabId }: ManagementProps & { pInit: any }) => {
    const { t } = useTranslation();
    const completeTable = (value: unknown, fallback: unknown): TableData => {
        const table = value as Partial<TableData> | undefined;
        return table && Array.isArray(table.columns) && Array.isArray(table.rows) ? (table as TableData) : (fallback as TableData);
    };
    const optionsTable = completeTable(t('subscriber-reference.options', { returnObjects: true }), t('subscriber-reference.options', { returnObjects: true, lng: DEFAULT_LANGUAGE }));
    const methodTable = completeTable(t('subscriber-reference.method', { returnObjects: true }), t('subscriber-reference.method', { returnObjects: true, lng: DEFAULT_LANGUAGE }));
    const formatTable = completeTable(t('subscriber-reference.format', { returnObjects: true }), t('subscriber-reference.format', { returnObjects: true, lng: DEFAULT_LANGUAGE }));
    const { owner, edited, write } = useManagementForm(ownerTabId);
    const read = useReadTabsTransaction();
    const [sBridgeList, setBridge] = useRecoilState(gBridgeList);
    const sBodyRef: any = useRef(null);
    const [sTaskSelect, setTaskSelect] = useState<'Writing Descriptor' | 'TQL Script'>(
        'Writing Descriptor',
    );
    const { sGroupWidth, setGroupWidth, isVertical, setIsVertical } = useTabSplitLayout();
    const [sResErrMessage, setResErrMessage] = useState<InlineResponseError>();
    const [sCreatePayload, setCreatePayload] = useState<any>({
        autoStart: false,
        name: '',
        bridge: '',
        bridge_type: '',
        topic: '',
        task: '',
        type: '',
        method: 'append',
        table_name: '',
        format: 'json',
        compress: 'no compress',
        options: '',
        QoS: 0,
        queue: '',
    });
    const [sResOpenFile, setResOpenFile] = useState<LoadBoardError | undefined>(undefined);

    /** create item */
    const createItem = () => write(async ({ current, unchanged }) => {
        const startSession = read.getSessionRevision();
        let sParsedPayload: any = {};
        if (sTaskSelect === 'TQL Script') {
            sParsedPayload = {
                autoStart: sCreatePayload.autoStart,
                name: sCreatePayload.name,
                bridge: sCreatePayload.bridge,
                topic: sCreatePayload.topic,
                task: sCreatePayload.task,
            };
        }
        if (sTaskSelect === 'Writing Descriptor') {
            sParsedPayload = {
                autoStart: sCreatePayload.autoStart,
                name: sCreatePayload.name,
                bridge: sCreatePayload.bridge,
                topic: sCreatePayload.topic,
                task: `db/${sCreatePayload.method}/${sCreatePayload.table_name}:${sCreatePayload.format}${sCreatePayload.compress === 'gzip' ? ':gzip' : ''}${
                    sCreatePayload.options !== '' ? '?' + sCreatePayload.options : ''
                }`,
            };
        }
        sParsedPayload.bridge_type = sCreatePayload.bridge_type;
        if (sCreatePayload.bridge_type === 'mqtt' && parseInt(sCreatePayload.QoS) !== 0)
            sParsedPayload.QoS = parseInt(sCreatePayload.QoS);
        if (sCreatePayload.bridge_type === 'nats' && sCreatePayload.queue !== '')
            sParsedPayload.queue = sCreatePayload.queue;

        const sGenRes = await genSubr(sParsedPayload);
        if (read.getSessionRevision() !== startSession) return;
        if (!sGenRes.success) {
            if (current()) setResErrMessage(inlineResponseError(sGenRes));
            return;
        }
        if (current()) {
            setResErrMessage(undefined);
            showTranslatedToast(Toast.success, t => t('subscriber-ui.created.label', { name: sParsedPayload.name }), { id: 'subr-create' });
        }

        // The sidebar belongs to the session even after a different subscriber replaces the form.
        const sResBridge = await getBridge();
        if (read.getSessionRevision() !== startSession) return;
        if (sResBridge?.success) {
            const sResSubr = await getSubr();
            if (read.getSessionRevision() !== startSession) return;
            if (sResSubr?.success) setBridge(setBridgeTree(sResBridge.data, sResSubr.data));
            if (!unchanged()) return;
            if (sResSubr?.success) {
                // `subscriber.add` answers with the created id, so match on that; the server also
                // normalizes the name's case, hence the case-insensitive fallback.
                const sNewSubr =
                    (sGenRes.id != null ? sResSubr.data.find((aSubr: any) => aSubr?.id === sGenRes.id) : undefined) ??
                    sResSubr.data.find(
                        (aSubr: any) =>
                            aSubr?.name?.toLowerCase() === String(sParsedPayload.name).toLowerCase(),
                    );
                if (sNewSubr) {
                    const sBridgeItem =
                        sResBridge.data.find(
                            (aBridge: any) => aBridge.name === sParsedPayload.bridge,
                        ) ?? pInit.bridge;
                    owner.commitSave(board => ({ ...board, ...subscriberFields(sBridgeItem, sNewSubr) }));
                    return;
                }
            }
            handleSavedCode(true);
        } else if (current()) {
            // keep the tree it already shows — blanking it reads as "every bridge was deleted" — and
            // say why it is not refreshed (same as the side panel's Refresh)
            showTranslatedToast(Toast.error, t => resMessage(sResBridge, t('service-side.load-bridge.error')), { id: 'bridge-list', testId: 'bridge-list-error-toast' });
        }
    });
    /** handle info */
    const handlePayload = (aTarget: string, aEvent: React.FormEvent<HTMLInputElement>) => {
        const sTarget = aEvent.target as HTMLInputElement;
        const sTempPayload = JSON.parse(JSON.stringify(sCreatePayload));
        sTempPayload[aTarget] = sTarget.value;
        if (aTarget === 'bridge') {
            const sTargetType = sBridgeList.filter(
                (aBridge: any) => aBridge.name === sTarget.value,
            )[0].type;
            sTempPayload.bridge_type = sTargetType;
        }
        setCreatePayload(sTempPayload);
        handleSavedCode(false);
    };
    const handleSavedCode = (savedCode: boolean) => {
        if (!savedCode) edited();
        owner.update(board => ({ ...board, savedCode }));
    };
    const Resizer = () => {
        return <SashContent className={`security-key-sash-style`} />;
    };

    useEffect(() => {
        setCreatePayload((preV: any) => {
            return { ...preV, bridge: pInit.bridge.name, bridge_type: pInit.bridge.type };
        });
    }, [pInit]);

    return (
        <Page pRef={sBodyRef}>
            <SplitPane
                sashRender={() => Resizer()}
                split={isVertical ? 'vertical' : 'horizontal'}
                sizes={sGroupWidth}
                onChange={setGroupWidth}
            >
                <Pane minSize={400}>
                    <Page.Header />
                    <Page.Body>
                        <Page.ContentBlock>
                            <Page.SubTitle>{t('subscriber-ui.title.label')}</Page.SubTitle>
                            <Page.Hr />
                        </Page.ContentBlock>
                        {/* Subr name */}
                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('subscriber-ui.name.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>{t('subscriber-ui.name-help.label')}</Page.ContentDesc>
                            <Page.Input
                                pValue={sCreatePayload.name}
                                pCallback={(event: React.FormEvent<HTMLInputElement>) =>
                                    handlePayload('name', event)
                                }
                                pMaxLen={40}
                            />
                        </Page.ContentBlock>
                        {/* Auto start */}
                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('subscriber-ui.auto.label')}</Page.ContentTitle>
                            <Page.DpRow>
                                <Page.Checkbox
                                    label={t('subscriber-ui.auto-help.label')}
                                    pValue={sCreatePayload.autoStart}
                                    pCallback={(value: boolean) =>
                                        handlePayload('autoStart', { target: { value } } as any)
                                    }
                                />
                            </Page.DpRow>
                        </Page.ContentBlock>
                        {/* Bridge name */}
                        {/* <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('subscriber-ui.bridge.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>{t('subscriber-ui.name-help.label')}</Page.ContentDesc>
                            <Page.Selector
                                pList={sBridgeNameList}
                                pSelectedItem={sCreatePayload.bridge}
                                pCallback={(aSelectedItem: string) => {
                                    handlePayload('bridge', { target: { value: aSelectedItem } } as any);
                                }}
                            />
                        </Page.ContentBlock> */}
                        {/* Topic | Subject*/}
                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>
                                    {t(sCreatePayload.bridge_type === 'mqtt' ? 'subscriber-ui.topic-title.label' : 'subscriber-ui.subject.label')}
                                </Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.ContentDesc>
                                {sCreatePayload.bridge_type === 'mqtt'
                                    ? t('subscriber-ui.topic-help.label')
                                    : t('subscriber-ui.subject-help.label')}
                            </Page.ContentDesc>
                            <Page.Input
                                pValue={sCreatePayload.topic}
                                pCallback={(event: React.FormEvent<HTMLInputElement>) =>
                                    handlePayload('topic', event)
                                }
                            />
                        </Page.ContentBlock>
                        {/* QoS - MQTT */}
                        {sCreatePayload.bridge_type === 'mqtt' && (
                            <Page.ContentBlock>
                                <Page.ContentTitle>QoS</Page.ContentTitle>
                                <Page.ContentDesc>
                                    {
                                        t('subscriber-ui.qos-help.label')
                                    }
                                </Page.ContentDesc>
                                <Page.Selector
                                    pList={[
                                        { name: '0', data: '0' },
                                        { name: '1', data: '1' },
                                    ]}
                                    pSelectedItem={sCreatePayload.QoS}
                                    pCallback={(aSelectedItem: string) => {
                                        handlePayload('QoS', {
                                            target: { value: aSelectedItem },
                                        } as any);
                                    }}
                                />
                            </Page.ContentBlock>
                        )}
                        {/* Queue - NATS */}
                        {sCreatePayload.bridge_type === 'nats' && (
                            <Page.ContentBlock>
                                <Page.ContentTitle>{t('subscriber-ui.queue.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    {t('subscriber-ui.queue-help.label')}
                                </Page.ContentDesc>
                                <Page.Input
                                    pValue={sCreatePayload.queue}
                                    pCallback={(event: React.FormEvent<HTMLInputElement>) =>
                                        handlePayload('queue', event)
                                    }
                                />
                            </Page.ContentBlock>
                        )}
                        {/* Task (writing descriptor vs tql path) */}
                        <Page.ContentBlock>
                            <Page.DpRow>
                                <Page.ContentTitle>{t('subscriber-ui.destination.label')}</Page.ContentTitle>
                                <Page.ContentDesc>
                                    <span style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}>*</span>
                                </Page.ContentDesc>
                            </Page.DpRow>
                            <Page.DpRow>
                                <Page.ContentDesc>
                                    {t('subscriber-ui.destination-help.label')}
                                </Page.ContentDesc>
                                <span
                                    style={{
                                        marginLeft: '8px',
                                        color: 'var(--neo-accent-text, #4199ff)',
                                        fontSize: '12px',
                                    }}
                                >
                                    {t('subscriber-ui.example-hint.label')}
                                </span>
                            </Page.DpRow>
                            <Page.Selector
                                data-testid="subscriber-destination-kind"
                                pList={[
                                    { name: t('subscriber-ui.descriptor.label'), data: 'Writing Descriptor' },
                                    { name: t('subscriber-ui.tql-script.label'), data: 'TQL Script' },
                                ]}
                                pSelectedItem={t(sTaskSelect === 'TQL Script' ? 'subscriber-ui.tql-script.label' : 'subscriber-ui.descriptor.label')}
                                pCallback={(aSelectedItem: any) => {
                                    setTaskSelect(aSelectedItem);
                                    handleSavedCode(false);
                                }}
                            />
                            <Page.Space pHeight="16px" />
                            {/* TQL Script */}
                            {sTaskSelect === 'TQL Script' && (
                                <>
                                    <Page.ContentBlock>
                                        <Page.DpRow>
                                            <Page.ContentTitle>{t('subscriber-ui.tql-path.label')}</Page.ContentTitle>
                                            <Page.ContentDesc>
                                                <span
                                                    style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}
                                                >
                                                    *
                                                </span>
                                            </Page.ContentDesc>
                                        </Page.DpRow>
                                        <Page.ContentDesc>
                                            {t('subscriber-ui.tql-help.label')}
                                        </Page.ContentDesc>
                                        <Page.DpRow>
                                            <Page.Input
                                                pValue={sCreatePayload.task}
                                                pWidth={'400px'}
                                                pCallback={(
                                                    event: React.FormEvent<HTMLInputElement>,
                                                ) => handlePayload('task', event)}
                                            />
                                            <div style={{ marginLeft: '4px' }}>
                                                <SelectFileBtn
                                                    pType="tql"
                                                    pCallback={(aKey: string) =>
                                                        handlePayload('task', {
                                                            target: { value: aKey },
                                                        } as any)
                                                    }
                                                />
                                            </div>
                                            <div style={{ marginLeft: '4px' }}>
                                                <OpenFileBtn
                                                    pType="tql"
                                                    canApply={() => !!owner.read()}
                                                    pFileInfo={{ path: sCreatePayload.task }}
                                                    btnWidth={'80px'}
                                                    btnHeight="26px"
                                                    pFailureCallback={setResOpenFile}
                                                />
                                            </div>
                                        </Page.DpRow>
                                        {sResOpenFile && <Page.TextResErr pText={localizeLoadedBoardError(sResOpenFile, t)} />}
                                    </Page.ContentBlock>
                                </>
                            )}
                            {/* Writing Descriptor */}
                            {sTaskSelect === 'Writing Descriptor' && (
                                <>
                                    {/* DESTINATION - method */}
                                    <Page.ContentBlock>
                                        <Page.DpRow>
                                            <Page.ContentTitle>{t('subscriber-ui.method.label')}</Page.ContentTitle>
                                            <Page.ContentDesc>
                                                <span
                                                    style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}
                                                >
                                                    *
                                                </span>
                                            </Page.ContentDesc>
                                        </Page.DpRow>
                                        <Page.Selector
                                            pWidth={'364px'}
                                            pList={[
                                                { name: 'append', data: 'append' },
                                                { name: 'write', data: 'write' },
                                            ]}
                                            pSelectedItem={sCreatePayload.method}
                                            pCallback={(aSelectedItem: string) => {
                                                handlePayload('method', {
                                                    target: { value: aSelectedItem },
                                                } as any);
                                            }}
                                        />
                                    </Page.ContentBlock>
                                    {/* DESTINATION - table_name */}
                                    <Page.ContentBlock>
                                        <Page.DpRow>
                                            <Page.ContentTitle>{t('subscriber-ui.table.label')}</Page.ContentTitle>
                                            <Page.ContentDesc>
                                                <span
                                                    style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}
                                                >
                                                    *
                                                </span>
                                            </Page.ContentDesc>
                                        </Page.DpRow>
                                        <Page.Input
                                            pWidth={'364px'}
                                            pValue={sCreatePayload.table_name}
                                            pCallback={(event: React.FormEvent<HTMLInputElement>) =>
                                                handlePayload('table_name', event)
                                            }
                                        />
                                    </Page.ContentBlock>
                                    {/* DESTINATION - format */}
                                    <Page.ContentBlock>
                                        <Page.DpRow>
                                            <Page.ContentTitle>{t('subscriber-ui.format.label')}</Page.ContentTitle>
                                            <Page.ContentDesc>
                                                <span
                                                    style={{ marginLeft: '4px', color: 'var(--neo-error-text, #fa6464)' }}
                                                >
                                                    *
                                                </span>
                                            </Page.ContentDesc>
                                        </Page.DpRow>
                                        <Page.Selector
                                            pWidth={'364px'}
                                            pList={[
                                                { name: 'json', data: 'json' },
                                                { name: 'csv', data: 'csv' },
                                            ]}
                                            pSelectedItem={sCreatePayload.format}
                                            pCallback={(aSelectedItem: string) => {
                                                handlePayload('format', {
                                                    target: { value: aSelectedItem },
                                                } as any);
                                            }}
                                        />
                                    </Page.ContentBlock>
                                    {/* DESTINATION - compress */}
                                    <Page.ContentBlock>
                                        <Page.ContentTitle>{t('subscriber-ui.compress.label')}</Page.ContentTitle>
                                        <Page.Selector
                                            pWidth={'364px'}
                                            pList={[
                                                { name: t('subscriber-ui.no-compress.label'), data: 'no compress' },
                                                { name: 'gzip', data: 'gzip' },
                                            ]}
                                            pSelectedItem={sCreatePayload.compress === 'no compress' ? t('subscriber-ui.no-compress.label') : sCreatePayload.compress}
                                            pCallback={(aSelectedItem: string) => {
                                                handlePayload('compress', {
                                                    target: { value: aSelectedItem },
                                                } as any);
                                            }}
                                        />

                                        {/* <Page.DpRow>
                                            <Page.Checkbox
                                                pValue={sCreatePayload.compress}
                                                pCallback={(value: boolean) => handlePayload('compress', { target: { value } } as any)}
                                            />
                                            <Page.ContentDesc>{`use gzip`}</Page.ContentDesc>
                                        </Page.DpRow> */}
                                    </Page.ContentBlock>
                                    {/* DESTINATION - options */}
                                    <Page.ContentBlock>
                                        <Page.ContentTitle>{t('subscriber-ui.options.label')}</Page.ContentTitle>
                                        <Page.Input
                                            pWidth={'364px'}
                                            pValue={sCreatePayload.options}
                                            pCallback={(event: React.FormEvent<HTMLInputElement>) =>
                                                handlePayload('options', event)
                                            }
                                        />
                                    </Page.ContentBlock>
                                </>
                            )}
                        </Page.ContentBlock>
                        {sResErrMessage && (
                            <Page.ContentBlock>
                                <Alert variant="error" message={sResErrMessage.kind === 'local' ? t('subscriber-ui.create-error.label') : sResErrMessage.message} />
                            </Page.ContentBlock>
                        )}
                        {/* Create btn */}
                        <Page.ContentBlock>
                            <Page.TextButton pText={t('subscriber-ui.create.label')} pType="CREATE" pCallback={createItem} />
                        </Page.ContentBlock>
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
                                icon={
                                    <LuFlipVertical
                                        size={16}
                                        style={{ transform: 'rotate(90deg)' }}
                                    />
                                }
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
                            <Page.SubTitle>{t('subscriber-ui.destination.label')}</Page.SubTitle>
                        </Page.ContentBlock>
                        {/* Writing Descriptor */}
                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('subscriber-ui.descriptor.label')}</Page.ContentTitle>
                            <Page.ContentDesc>
                                {t('subscriber-ui.descriptor-help.label')}
                            </Page.ContentDesc>
                            <Page.ContentDesc>
                                {t('subscriber-ui.syntax-help.label')}
                            </Page.ContentDesc>
                            <Page.CopyBlock
                                pContent={'db/{method}/{table_name}:{format}:{compress}?{options}'}
                            />
                            <Page.ContentBlock pHoverNone>
                                {/* method */}
                                <Page.ContentDesc>{t('subscriber-ui.method.label')}</Page.ContentDesc>
                                <Page.ContentText
                                    pContent={t('subscriber-ui.method-help.label')}
                                />
                                <CommonTable data={methodTable} dotted />
                                {/* table_name */}
                                <Page.Space pHeight="16px" />
                                <Page.ContentDesc>{t('subscriber-ui.table.label')}</Page.ContentDesc>
                                <Page.ContentText
                                    pContent={t('subscriber-ui.table-help.label')}
                                />
                                {/* format */}
                                <Page.Space pHeight="16px" />
                                <Page.ContentDesc>{t('subscriber-ui.format.label')}</Page.ContentDesc>
                                <CommonTable data={formatTable} dotted />
                                {/* compress */}
                                <Page.Space pHeight="16px" />
                                <Page.ContentDesc>{t('subscriber-ui.compress.label')}</Page.ContentDesc>
                                <Page.ContentText
                                    pContent={t('subscriber-ui.compress-help.label')}
                                />
                                {/* Options */}
                                <Page.Space pHeight="16px" />
                                <Page.ContentDesc>{t('subscriber-ui.options.label')}</Page.ContentDesc>
                                <Page.ContentText pContent={t('subscriber-ui.options-help.label')} />
                                <Page.Space pHeight="16px" />
                                <Page.Hr />
                                <Page.Space pHeight="12px" />
                                <CommonTable data={optionsTable} />
                            </Page.ContentBlock>
                        </Page.ContentBlock>
                        {/* TQL SCRIPT */}
                        <Page.ContentBlock>
                            <Page.ContentTitle>{t('subscriber-ui.tql-script-title.label')}</Page.ContentTitle>
                            <Page.ContentDesc>
                                {
                                    t('subscriber-ui.tql-script-help.label')
                                }
                            </Page.ContentDesc>
                            <Page.ContentDesc>
                                {t('subscriber-ui.payload-help.label')}
                            </Page.ContentDesc>
                            <Page.Space pHeight="16px" />
                            <Page.ContentDesc>{t('subscriber-ui.tql-example.label')}</Page.ContentDesc>
                            <Page.CopyBlock
                                pContent={
                                    'CSV(payload())\nMAPVALUE(1, parseTime(value(1), "ns"))\nMAPVALUE(2, parseFloat(value(2)))\nAPPEND( table("example") )'
                                }
                            />
                        </Page.ContentBlock>
                    </Page.Body>
                </Pane>
            </SplitPane>
        </Page>
    );
};
