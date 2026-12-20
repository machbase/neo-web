import { getTutorial } from '@/api/repository/api';
import { loadTazBoard } from '@/components/tagAnalyzer/persistence/tazDocumentService';
import { useBeginOpen, type NewTabOwner } from '@/components/side/FileExplorer/useOpenFileTab';
import type { REFERENCE_ITEM } from '@/components/side/Reference/referenceActions';
import { Toast } from '@/design-system/components';
import type { LatestRequestController, RequestTicket } from '@/features/tabs/core/concurrency';
import { useReadTabsTransaction, useTabRuntimeCommands, type GBoardListType } from '@/features/tabs/runtime';
import { binaryCodeEncodeBase64, isImage } from '@/utils';
import { getFileRequestFailure } from '@/utils/fileRequestResult';
import { readDshContent } from './openFileContent';
import { loadNeoStatzDashboard, NEO_STATZ_DASHBOARD } from './starterTemplates';

type Applicant = NonNullable<ReturnType<ReturnType<typeof useBeginOpen>>>;
type Pending = { work: RequestTicket; applicants: Applicant[]; done: Promise<void> };
const inFlight = new WeakMap<LatestRequestController, Map<string, Pending>>();

const isNeoStatzTemplate = (item: REFERENCE_ITEM) =>
    item.type === 'dsh' && item.title === NEO_STATZ_DASHBOARD.title
    && /^(?:\.\/|\/web\/|\/)?tutorials\/neo_statz\.dsh$/.test(item.address);

function templateBoard(item: REFERENCE_ITEM, content: any, id: string) {
    const { title: name, type } = item;
    const base = { id, name, type, path: '', code: '', savedCode: false, _CHEAT_SHEET: true, panels: [], sheet: [], range_bgn: '', range_end: '' };
    if (type === 'dsh') return { ...base, ...(isNeoStatzTemplate(item) ? content : readDshContent(content)) };
    if (type === 'taz') {
        const data = typeof content === 'string' ? JSON.parse(content) : content;
        return { ...base, ...loadTazBoard(data, id, name, '') };
    }
    if (type === 'wrk') return { ...base, sheet: content.data, savedCode: JSON.stringify(content.data) };
    if (isImage(name + '.' + type)) {
        const code = binaryCodeEncodeBase64(content);
        return { ...base, code, savedCode: code };
    }
    return { ...base, code: content };
}

export function useOpenTemplate() {
    const begin = useBeginOpen();
    const read = useReadTabsTransaction();
    const commands = useTabRuntimeCommands();
    return async (item: REFERENCE_ITEM, owner?: NewTabOwner) => {
        const applicant = begin(owner);
        if (!applicant) return;
        const { requests } = applicant;
        const canonicalKey = isNeoStatzTemplate(item) ? NEO_STATZ_DASHBOARD.address : item.address;
        const matches = (board: GBoardListType) => !board.path && ('templateKey' in board
            ? board.templateKey === canonicalKey
            : board._CHEAT_SHEET && board.name === item.title);
        const existing = read.getBoards().find(matches);
        if (existing) {
            if (applicant.canFocus()) commands.selectTab(existing.id);
            applicant.release();
            return;
        }

        const pending = inFlight.get(requests) ?? new Map<string, Pending>();
        inFlight.set(requests, pending);
        const shared = pending.get(canonicalKey);
        if (shared && requests.isCurrent(shared.work)) {
            shared.applicants.push(applicant);
            return shared.done;
        }

        const work = requests.issue(['templateFile', canonicalKey]);
        const applicants = [applicant];
        // A later click can claim the same response. Closing its tab does not
        // revoke another applicant's right to receive the document.
        const recipient = () => requests.isCurrent(work) && [...applicants].reverse().find(entry => entry.current());
        // Falling back to an earlier recipient never transfers the last
        // click's selection permission to it.
        const maySelect = (target: Applicant) => target === applicants.at(-1) && target.canFocus();
        const done = (async () => {
            try {
                const content = await (canonicalKey === NEO_STATZ_DASHBOARD.address ? loadNeoStatzDashboard() : getTutorial(canonicalKey));
                const target = recipient();
                if (!target) return;
                const failure = getFileRequestFailure(content, 'Failed to load reference.');
                if (failure) throw new Error(failure.reason);
                const opened = read.getBoards().find(matches);
                if (opened) {
                    if (maySelect(target)) commands.selectTab(opened.id);
                    return;
                }
                const id = target.owner?.ownerTabId ?? commands.allocateTabId();
                const board = { ...templateBoard(item, content, id), templateKey: canonicalKey };
                const focused = maySelect(target);
                commands.updateTabs(boards => ({
                    boards: target.owner ? boards.map(entry => entry.id === id ? board : entry) : [...boards, board],
                    selectedTabId: focused ? id : undefined,
                }));
            } catch (error) {
                if (recipient()) Toast.error(error instanceof Error ? error.message : String(error), { testId: 'reference-error-toast', id: 'reference-open' });
            } finally {
                if (pending.get(canonicalKey)?.work === work) pending.delete(canonicalKey);
                requests.release(work);
                applicants.forEach(entry => entry.release());
            }
        })();
        pending.set(canonicalKey, { work, applicants, done });
        return done;
    };
}
