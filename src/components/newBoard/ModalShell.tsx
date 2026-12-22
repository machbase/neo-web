import { showTranslatedToast } from '@/i18n/LiveText';
import { postShell } from '@/api/repository/api';
import { useState } from 'react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import './ModalShell.scss';
import icons from '@/utils/icons';
import { Close } from '@/assets/icons/Icon';
import { Toast } from '@/design-system/components';
import { resMessage } from '@/utils/resMessage';
import { TextButton } from '@/components/buttons/TextButton';
import { Input } from '@/components/inputs/Input';
import { Select } from '@/components/inputs/Select';

const ModalShell = ({ pGetInfo, pSetIsModal, pInfo }: any) => {
    const { t } = useTranslation();
    const [sName, setName] = useState('');
    const [sCommand, setCommand] = useState('');
    const [sTheme, setTheme] = useState('');
    const [sIcon, setIcon] = useState('');

    const sIconList = ['console-network-outline', 'monitor-small', 'console-line', 'powershell', 'laptop', 'database', 'database-outline'];

    const sThemeList = ['default', 'white', 'dark', 'indigo', 'gray', 'galaxy'];

    useEffect(() => {
        setName(pInfo.label);
        setCommand(pInfo.command);
        setTheme(pInfo.theme ? pInfo.theme : 'default');
        const sIcon = sIconList.find((aItem) => aItem === pInfo.icon);
        setIcon(sIcon ? sIcon : 'monitor');
    }, []);

    const handleName = (aEvent: any) => {
        setName(aEvent.target.value);
    };
    const handleCommand = (aEvent: any) => {
        setCommand(aEvent.target.value);
    };
    const handleTheme = (aEvent: any) => {
        setTheme(aEvent.target.value);
    };
    const handleIcon = (aValue: any) => {
        setIcon(aValue);
    };

    const save = async () => {
        const sData = {
            ...pInfo,
            label: sName,
            command: sCommand,
            icon: sIcon,
            theme: sTheme,
        };
        const sResult: any = await postShell(sData);
        // judge on `success`, not on a truthy `reason`: shellRpcEnvelope only happens to omit
        // top-level `reason` on error, so the old check would report success the moment that
        // envelope was made consistent with the other repositories
        if (sResult.success) {
            showTranslatedToast(Toast.success, t => t('shell-edit.saved.success', { name: sName }), { id: 'shell-save' });
            pGetInfo();
            pSetIsModal(false);
        } else {
            showTranslatedToast(Toast.error, t => resMessage(sResult, t('shell-edit.failed.error'), t), { id: 'shell-save' });
        }
    };

    return (
        <div>
            <div onClick={() => pSetIsModal(false)} className="edit-shell-modal-cover"></div>
            <div className="edit-shell-modal">
                <div className="edit-shell-header">
                    <div>{pInfo.label}</div>
                    <div>
                        <Close onClick={() => pSetIsModal(false)} color="var(--neo-text-primary, #f1f1f1)"></Close>
                    </div>
                </div>
                <div className="edit-shell-info">
                    <div className="edit-shell-name">
                        <span>{t('shell-edit.name.label')}</span>
                        <Input pWidth={210} pHeight={30} pValue={sName} pSetValue={() => null} onChange={handleName} />
                    </div>
                    <div className="edit-shell-command">
                        <span>{t('shell-edit.command.label')}</span>
                        <Input pWidth={210} pHeight={30} pValue={sCommand} pSetValue={() => null} onChange={handleCommand} />
                    </div>
                    <div className="edit-shell-theme">
                        <span>{t('shell-edit.theme.label')}</span>
                        {sTheme && <Select pWidth={210} pHeight={30} pInitValue={sTheme} onChange={handleTheme} pOptions={sThemeList} pOptionLabels={sThemeList.map((theme) => t(`shell-edit-theme.${theme}.label`))} />}
                    </div>
                    <div className="edit-shell-icon">
                        <span>{t('shell-edit.icon.label')}</span>
                        <div className="icon-list">
                            {sIconList.map((aItem: any, aIdx: number) => {
                                return (
                                    <div className={sIcon === aItem ? 'selected-icons icon' : 'icon'} key={aIdx} onClick={() => handleIcon(aItem)}>
                                        {icons(aItem)}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>
                <div className="edit-shell-footer">
                    <TextButton pWidth={100} pHeight={30} pText={t('shell-edit.save.label')} pBackgroundColor="var(--neo-button-primary-bg, #005fb8)" pFontColor="var(--neo-text-on-accent, #ffffff)" onClick={save} />
                    <TextButton pWidth={100} pHeight={30} pText={t('shell-edit.cancel.label')} pBackgroundColor="var(--neo-neutral-main, #6f7173)" onClick={() => pSetIsModal(false)} />
                </div>
            </div>
        </div>
    );
};

export default ModalShell;
