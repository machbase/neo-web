import toast from 'react-hot-toast';
import { readBoardFilePath, toDshUrlPath } from '@/utils/filePath';

export function openBoard(path: string): void {
    const file = readBoardFilePath(path);
    if (!file) {
        toast('Invalid dashboard file path.');
        return;
    }
    const route = window.location.pathname.startsWith('/web/ui/board/') ? 'board' : 'view';
    window.open(`${window.location.origin}/web/ui/${route}${toDshUrlPath(file)}`, '_blank', 'noopener,noreferrer');
}
