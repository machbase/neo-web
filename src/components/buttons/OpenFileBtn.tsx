import { showTranslatedToast } from '@/i18n/LiveText';
import { useTranslation } from 'react-i18next';
import { localizeLoadedBoardError, type LoadBoardError } from '@/components/side/FileExplorer/loadBoardFromFile';
import { useOpenFileTab } from '@/components/side/FileExplorer/useOpenFileTab';
import { extractionExtension } from '@/utils';
import './OpenFileBtn.scss';
import { readBoardFilePath, toDshPath } from '@/utils/filePath';
import { Button, Toast } from '@/design-system/components';

export const OpenFileBtn = ({
    pType,
    pFileInfo,
    btnTxt,
    btnWidth,
    btnHeight,
    pErrorCallback,
    pFailureCallback,
    canApply,
}: {
    pType: string;
    pFileInfo: any;
    btnTxt?: string;
    btnWidth?: string | number;
    btnHeight?: string | number;
    canApply?: () => boolean;
    pErrorCallback?: (aError: string | undefined) => void;
    pFailureCallback?: (aFailure: LoadBoardError | undefined) => void;
}) => {
    const { t, i18n } = useTranslation();
    const openFile = useOpenFileTab();
    const handleOpen = async () => {
        if (!pFileInfo.path) return;
        pErrorCallback?.(undefined);
        pFailureCallback?.(undefined);
        const path = pType === 'dsh' ? readBoardFilePath(pFileInfo.path, { trim: false }) : pFileInfo.path;
        if (!path) {
            showTranslatedToast(Toast.error, t => t('extension-ui.invalid-path.label'));
            return;
        }
        const filePath = pType === 'dsh' ? toDshPath(path) : path;
        const sSplitPath = filePath.split('/').filter((aPath: string) => aPath !== '');
        // extension compared case-insensitively on the last segment (r20 M4): `X.TQL` opens like `x.tql`, `a.tqlx` does not
        const sLast: string = sSplitPath.at(-1) ?? '';
        const sFileName = extractionExtension(sLast) === pType.replace(/^\./, '').toLowerCase() ? sLast : '';
        const sFilePath = ('/' + sSplitPath.slice(0, sSplitPath.length - 1).join('/') + '/').replaceAll('//', '/');

        if (!sFileName) return;

        const result = await openFile({ path: sFilePath, name: sFileName }, { canApply });
        if (result.status === 'failed') {
            pFailureCallback?.(result.failure);
            pErrorCallback?.(localizeLoadedBoardError(result.failure, i18n.t));
        }
    };

    return (
        <div
            className="open-input"
            style={{
                width: Number(btnWidth) ? btnWidth + 'px' : String(btnWidth) ? btnWidth : '200px',
                height: Number(btnHeight) ? btnHeight + 'px' : String(btnHeight) ? btnHeight : '100px',
            }}
        >
            <Button size="sm" variant="secondary" onClick={handleOpen}>
                {btnTxt ?? t('open-file-button.field.label')}
            </Button>
        </div>
    );
};
