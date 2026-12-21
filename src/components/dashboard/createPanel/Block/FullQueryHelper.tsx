import { Trans, useTranslation } from 'react-i18next';
import { useState } from 'react';
import { RxQuestionMark } from 'react-icons/rx';
import { FULL_TYPING_QUERY_PLACEHOLDER, FULL_TYPING_QUERY_PLACEHOLDER_WITHOUT_VAR } from '@/utils/constants';
import { Button, Modal, Page } from '@/design-system/components';

export const FullQueryHelper = ({ pIsShow }: { pIsShow: boolean }) => {
    const { t } = useTranslation();
    const [sIsOpen, setIsOpen] = useState<boolean>(false);

    const handleClick = () => {
        setIsOpen(!sIsOpen);
    };

    const handleClose = () => {
        setIsOpen(false);
    };

    return pIsShow ? (
        <>
            <Button
                size="side"
                variant="ghost"
                icon={<RxQuestionMark />}
                onClick={handleClick}
                isToolTip
                toolTipContent={t('panel-help.columns.tooltip')}
                aria-label={t('panel-help.help.label')}
            />
            <Modal.Root isOpen={sIsOpen} onClose={handleClose} style={{ maxWidth: '50vw' }}>
                <Modal.Header>
                    <Modal.Title>{t('panel-help.full-query.label')}</Modal.Title>
                    <Modal.Close />
                </Modal.Header>
                <Modal.Body>
                    <Page.ContentBlock pHoverNone style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <span>
                            <Trans i18nKey="panel-help.columns.label" components={{ time: <code />, value: <code /> }} />
                        </span>
                        <span>
                            <Trans i18nKey="panel-help.variables.label" components={{ code: <code /> }} />
                        </span>
                        <Page.CopyBlock pTitle={t('panel-help.example.label')} pContent={FULL_TYPING_QUERY_PLACEHOLDER} />
                        <Page.CopyBlock pTitle={t('panel-help.same.label')} pContent={FULL_TYPING_QUERY_PLACEHOLDER_WITHOUT_VAR} />
                    </Page.ContentBlock>
                </Modal.Body>
                <Modal.Footer>
                    <Modal.Cancel />
                </Modal.Footer>
            </Modal.Root>
        </>
    ) : (
        <></>
    );
};
