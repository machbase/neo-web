import { useTranslation } from 'react-i18next';
// The New tab as it was before the widget board (issue-1510). MainContent shows it while the
// experiment flag is off; the widget board in ../index.tsx shows with it on.
import './index.scss';
import { useRecoilState } from 'recoil';
import { gShellList } from '@/recoil/recoil';
import icons from '@/utils/icons';
import ShellMenu from './ShellMenu';
import { TbParachute } from '@/assets/icons/Icon';
import { useNewBoardOpen } from '../useNewBoardOpen';
import { useMemo, useState } from 'react';
import { Page } from '@/design-system/components';
import { OPEN_FILE_ACCEPT } from '../openFileContent';

interface NewBoardProps {
    ownerTabId: string;
    pExtentionList: any;
    setIsOpenModal: React.Dispatch<React.SetStateAction<boolean>>;
    pGetInfo: any;
}

const NewBoard = (props: NewBoardProps) => {
    const { t } = useTranslation();
    const { pExtentionList, pGetInfo } = props;
    const { openPicker, openLocal, changeTabOption } = useNewBoardOpen(props.ownerTabId);
    const [sFileUploadStyle, setFileUploadStyle] = useState(false);
    const [sShellList] = useRecoilState<any>(gShellList);

    const setIcon = (aType: any) => {
        switch (aType.type) {
            case 'sql':
                return icons('sql', true);
            case 'tql':
                return icons('tql', true);
            case 'wrk':
                return icons('wrk', true);
            case 'term':
                if (
                    aType.icon === 'console-network-outline' ||
                    aType.icon === 'console-network' ||
                    aType.icon === 'database-outline' ||
                    aType.icon === 'database' ||
                    aType.icon === 'console-line' ||
                    aType.icon === 'powershell' ||
                    aType.icon === 'monitor' ||
                    aType.icon === 'monitor-small' ||
                    aType.icon === 'laptop' ||
                    aType.icon === 'fish' ||
                    aType.icon === 'console'
                ) {
                    return icons(aType.icon, true);
                } else {
                    return icons('term', true);
                }
            case 'taz':
                return icons('taz', true);
            case 'dsh':
                return icons('dsh', true);
            default:
                return icons('none', true);
        }
    };

    const handleDragOver = (aEvent: any) => {
        setFileUploadStyle(true);
        aEvent.stopPropagation();
        aEvent.preventDefault();
    };

    const updateFile = (aEvent: any, aType: string) => {
        setFileUploadStyle(false);
        if (aType === 'drag') {
            aEvent.preventDefault();
            openLocal(aEvent.dataTransfer.files[0]);
        } else {
            openLocal(aEvent.target.files[0], true);
        }
    };
    // return default menu style div
    const defaultMenuStyleDiv = (aIcon: JSX.Element, aTxt: string, aClickCallback?: any, aCallbackItem?: any): JSX.Element => {
        return (
            <div
                style={
                    sFileUploadStyle
                        ? {
                              border: '1px dashed var(--neo-border-color-default, rgba(255, 255, 255, 0.13))',
                              backgroundColor: 'var(--neo-hover-bg, rgba(200, 200, 200, 0.24))',
                          }
                        : {}
                }
                className="home_btn_box"
                onClick={aClickCallback ? (event: any) => aClickCallback(event, aCallbackItem) : undefined}
            >
                <div className="home_btn">{aIcon}</div>
                <p>{aTxt}</p>
            </div>
        );
    };
    /** return shell list */
    const getShellList = useMemo((): any[] => {
        const sExtensionListWithoutTerm = pExtentionList && pExtentionList.filter((aExtension: any) => aExtension.type !== 'term');
        if (!sExtensionListWithoutTerm) return [];
        return sExtensionListWithoutTerm.concat(sShellList ?? []);
    }, [sShellList, pGetInfo]);

    return (
        <Page>
            <Page.Header>{t('new-board.header.title')}</Page.Header>
            <Page.Body>
                <Page.ContentBlock pHoverNone>
                    <div className="btn_wrap">
                        {getShellList &&
                            getShellList.map((aItem: any) => {
                                return <ShellMenu key={aItem.id} pInfo={aItem} pChangeTabOption={changeTabOption} pSetIcon={setIcon} />;
                            })}
                        {/* Drop & Open */}
                        <label
                            onDragEnter={() => setFileUploadStyle(true)}
                            onDragOver={(aEvent) => handleDragOver(aEvent)}
                            onDragLeave={() => setFileUploadStyle(false)}
                            onDrop={(aEvent: any) => updateFile(aEvent, 'drag')}
                            style={{ position: 'relative' }}
                        >
                            <input onClick={openPicker} onChange={(aEvent: any) => updateFile(aEvent, 'click')} accept={OPEN_FILE_ACCEPT} className="uploader" type="file" />
                            {defaultMenuStyleDiv(<TbParachute />, sFileUploadStyle ? t('new-board.legacy-drop-here.label') : t('new-board.legacy-drop-open.label'))}
                        </label>
                    </div>
                </Page.ContentBlock>
            </Page.Body>
        </Page>
    );
};
export default NewBoard;
