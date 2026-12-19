import './index.scss';
import { useState } from 'react';
import { useRecoilValue, useSetRecoilState } from 'recoil';
import { LuFileUp } from 'react-icons/lu';
import { gBoardList, gSelectedTab, gShellList } from '@/recoil/recoil';
import { extractionExtension } from '@/utils';
import { Toast } from '@/design-system/components';
import { OPEN_FILE_ACCEPT, parseOpenedFile, isImportFile } from '../openFileContent';
import { type ToolInfo, toolBoard, makeBoard } from '../../workspace/workspace';
import ShellMenu from './ShellMenu';

const NewBoard = ({ pExtentionList }: { pExtentionList: ToolInfo[] }) => {
    const setBoards = useSetRecoilState(gBoardList);
    const selected = useRecoilValue(gSelectedTab);
    const shells = useRecoilValue(gShellList);
    const [dragging, drag] = useState(false);
    const tools = [...pExtentionList.filter((t) => t.type !== 'term'), ...(shells || [])];
    const replace = (board: ReturnType<typeof makeBoard>) =>
        setBoards((boards) => boards.map((b) => (b.id === selected && b.type === 'new' ? { ...board, id: b.id } : b)));
    const read = async (file?: File) => {
        drag(false);
        if (!file) return;
        if (isImportFile(file.name)) {
            replace(makeBoard({ type: 'workbench', name: 'Import data', code: { page: 'import', file } }));
            return;
        }
        try {
            const parsed = parseOpenedFile(extractionExtension(file.name), await file.text(), file.name, selected);
            if (!parsed.ok) throw new Error(parsed.error);
            const fields = parsed.mode === 'replace' ? parsed.board : parsed.fields;
            replace(makeBoard({ ...fields, type: fields.type, name: file.name, path: '' }));
        } catch (e) {
            Toast.error(String(e), { testId: 'new-board-open-file-error-toast' });
        }
    };
    return (
        <div className="nw-page">
            <div className="nw-inner nw-launch">
                <div className="nw-heading">
                    <div>
                        <h1>New tab</h1>
                        <p>Choose a tool or open a local file.</p>
                    </div>
                </div>
                <div className="nw-launch-tools">
                    {tools.map((tool) => (
                        <ShellMenu key={tool.id} tool={tool} onOpen={() => replace(toolBoard(tool))} />
                    ))}
                </div>
                <label
                    className={'nw-upload' + (dragging ? ' is-drag' : '')}
                    onDragOver={(e) => {
                        e.preventDefault();
                        drag(true);
                    }}
                    onDragLeave={() => drag(false)}
                    onDrop={(e) => {
                        e.preventDefault();
                        read(e.dataTransfer.files[0]);
                    }}
                >
                    <LuFileUp />
                    <h2>{dragging ? 'Drop your file' : 'Drop & Open'}</h2>
                    <p>Open code, dashboards and worksheets. Preview CSV or JSON before importing.</p>
                    <input
                        aria-label="Open a local file"
                        type="file"
                        accept={OPEN_FILE_ACCEPT}
                        onChange={(e) => read(e.target.files?.[0])}
                    />
                </label>
            </div>
        </div>
    );
};
export default NewBoard;
