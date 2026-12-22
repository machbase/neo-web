import { useTranslation } from 'react-i18next';
import { TaggedText } from '@/i18n/TaggedText';
import { Modal } from '@/design-system/components';
import { ignoreHeldEnter } from './heldKey';
import { stripVPrefix } from '@/utils/version/utils';

export type ConfirmableCommand = 'install' | 'update' | 'uninstall' | 'removeDirectory';

type Props = {
    pendingCmd: ConfirmableCommand | null;
    pkgName: string;
    /** Target version for install/update — shown in the prompt. */
    version?: string;
    /**
     * issue #1452 — the FULL PATH about to be deleted, for `removeDirectory`.
     *
     * Spelled out rather than summarised as a package name, because the whole
     * point of the stray card is that the two disagree: somebody who downloaded a
     * source zip and has been working inside `/public/neo-pkg-foo-main/` can only
     * recognise what they are about to lose by seeing the path. This prompt is the
     * last place that can tell them.
     */
    path?: string;
    onConfirm: () => void;
    onCancel: () => void;
};

export const ConfirmCommandModal = ({ pendingCmd, pkgName, version, path, onConfirm, onCancel }: Props) => {
    const { t } = useTranslation();
    if (!pendingCmd) return null;
    if (pendingCmd === 'removeDirectory') {
        return (
            <Modal.Root
                isOpen={true}
                onClose={onCancel}
            onKeyDown={ignoreHeldEnter}
                size="fit"
                style={{ minWidth: '320px', width: '420px', maxWidth: '90vw', height: 'auto', maxHeight: 'none' }}
            >
                <Modal.Header>
                    <Modal.Title>{t(`pkg-confirm.${pendingCmd}.title`)}</Modal.Title>
                    <Modal.Close />
                </Modal.Header>
                <Modal.Body>
                    <Modal.Content>
                        <div onClick={(e) => e.stopPropagation()} style={{ fontSize: '13px', lineHeight: 1.5 }}>
                            {t('pkg-confirm.remove-before.label')}
                            <div style={{ margin: '6px 0', fontFamily: 'monospace', fontSize: '12px', wordBreak: 'break-all' }}>
                                <strong>{path ?? ''}</strong>
                            </div>
                            {t('pkg-confirm.remove-after.label')}
                            <br />
                            {t('pkg-confirm.remove-no-script.label')}
                        </div>
                    </Modal.Content>
                </Modal.Body>
                <Modal.Footer>
                    <Modal.Cancel onClick={onCancel} />
                    <Modal.Confirm onClick={onConfirm} autoFocus>
                        {t(`pkg-confirm.${pendingCmd}.label`)}
                    </Modal.Confirm>
                </Modal.Footer>
            </Modal.Root>
        );
    }
    return (
        <Modal.Root
            isOpen={true}
            onClose={onCancel}
            onKeyDown={ignoreHeldEnter}
            size="fit"
            style={{ minWidth: '320px', width: '360px', maxWidth: '90vw', height: 'auto', maxHeight: 'none' }}
        >
            <Modal.Header>
                <Modal.Title>{t(`pkg-confirm.${pendingCmd}.title`)}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <Modal.Content>
                    <div onClick={(e) => e.stopPropagation()} style={{ fontSize: '13px', lineHeight: 1.5 }}>
                        <TaggedText
                            i18nKey={`pkg-confirm.${pendingCmd}.${version ? 'version.body' : 'body'}`}
                            values={{ name: pkgName, version: version ? `v${stripVPrefix(version)}` : '' }}
                            components={{ name: <strong />, version: <strong /> }}
                        />
                        <br />
                        {t('pkg-confirm.duration.label')}
                    </div>
                </Modal.Content>
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel onClick={onCancel} />
                <Modal.Confirm onClick={onConfirm} autoFocus>
                    {t(`pkg-confirm.${pendingCmd}.label`)}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
