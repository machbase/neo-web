import { useOpenFileTab } from '@/components/side/FileExplorer/useOpenFileTab';
import { extractionExtension } from '@/utils';
import './OpenFileBtn.scss';
import { Button } from '@/design-system/components';

export const OpenFileBtn = ({
    pType,
    pFileInfo,
    btnTxt,
    btnWidth,
    btnHeight,
    pErrorCallback,
    canApply,
}: {
    pType: string;
    pFileInfo: any;
    btnTxt?: string;
    btnWidth?: string | number;
    btnHeight?: string | number;
    canApply?: () => boolean;
    pErrorCallback?: (aError: string | undefined) => void;
}) => {
    const openFile = useOpenFileTab();
    const handleOpen = async () => {
        if (!pFileInfo.path) return;
        pErrorCallback && pErrorCallback(undefined);
        const sSplitPath = pFileInfo.path.split('/').filter((aPath: string) => aPath !== '');
        // extension compared case-insensitively on the last segment (r20 M4): `X.TQL` opens like `x.tql`, `a.tqlx` does not
        const sLast: string = sSplitPath.at(-1) ?? '';
        const sFileName = extractionExtension(sLast) === pType.replace(/^\./, '').toLowerCase() ? sLast : '';
        const sFilePath = ('/' + sSplitPath.slice(0, sSplitPath.length - 1).join('/') + '/').replaceAll('//', '/');

        if (!sFileName) return;

        const result = await openFile({ path: sFilePath, name: sFileName }, { canApply });
        if (result.status === 'failed') pErrorCallback?.(result.failure.error);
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
                {btnTxt ?? 'Open file'}
            </Button>
        </div>
    );
};
