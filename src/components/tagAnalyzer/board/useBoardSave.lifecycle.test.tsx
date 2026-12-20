import { useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';

import {act, renderHook, waitFor} from '@testing-library/react';
import request from '@/api/core';
import {useBoardSave} from '@/components/tagAnalyzer/board/useBoardSave';
import {createTazBoardSnapshot,isTazBoardSaved} from '@/components/tagAnalyzer/persistence/tazBoardSnapshot';
import {applyFileSaveResult,invalidateFileSaveResult} from '@/utils/boardSaveResult';
import {saveBoardFile} from '@/utils/boardFileSave';
import {cancelAllPendingFileWrites, hasPendingFileWrite, subscribeFileOperations} from '@/api/repository/fileWriteQueue';
import {rememberFileIdentity} from '@/utils/fileIdentity';
jest.mock('@/api/core',()=>({__esModule:true,default:jest.fn()}));
const http=jest.mocked(request);
const board=(id:string,name:string,start:string)=>createTazBoardSnapshot({id,name,path:'/',type:'taz',code:'',panels:[],boardTimeRange:{start,end:'now'},boardNumericRange:{start:'',end:''},savedCode:false});
it.each([[false,false],[false,true],[true,false],[true,true]])('acknowledges surviving destination; close source=%s, response lost=%s; later B Save fails',async(close,lost)=>{
 cancelAllPendingFileWrites();http.mockReset();rememberFileIdentity('/b.taz','/b.taz');
 let boards=[{...board('a','a.taz','now-1h'),boardTimeRange:{start:'now-2h',end:'now'}},board('b','b.taz','now-1h')];
 let diskB:any;let complete!:(v:any)=>void;const held=new Promise(r=>complete=r);
 let writes=0;http.mockImplementation(async(config:any)=>{if(++writes>1)return {success:false};diskB=config.data;await held;if(lost)throw new Error('response lost after disk write');return {success:true};});
 const saved=jest.fn((value:any)=>{boards=applyFileSaveResult(boards,value,'taz',value);});
 const local=jest.fn();
 const hook = renderHook(() => useBoardSave({
     board: boards[0], isActive: true, applySaveResult: local, onSavedBoard: saved,
     onFileSaved: jest.fn().mockResolvedValue(undefined),
 }), {
     wrapper: ({ children }) => <TabsTestRoot initialBoards={boards as any} initialSelectedTab={boards[0].id}>{children}</TabsTestRoot>,
 });
 let pending!:Promise<boolean>;act(()=>{pending=hook.result.current.saveAs('/','b.taz',true);});
 await waitFor(()=>expect(http).toHaveBeenCalledTimes(1));
 const b=boards.find(b=>b.id==='b')!;const later=saveBoardFile({board:b,onSuccess:submitted=>{boards=applyFileSaveResult(boards,b,'taz',submitted);},onUncertain:()=>{boards=invalidateFileSaveResult(boards,b);}});
 if(close){boards=boards.filter(b=>b.id!=='a');hook.unmount();}
 await act(async()=>{complete({success:true});await pending;await later;});
 const target=boards.find(b=>b.id==='b')!;
 expect(diskB.boardTimeRange.start).toBe('now-2h');
 expect(target.boardTimeRange.start).toBe('now-1h');
 expect(isTazBoardSaved(target)).toBe(false);
 expect(saved).toHaveBeenCalledTimes(1);
 if(close)expect(local).not.toHaveBeenCalled();
 expect(boards.map(b=>[b.id,b.name])).toEqual(close?[['b','b.taz']]:[['a','a.taz'],['b','b.taz']]);
});

const renderOwner = () => {
    cancelAllPendingFileWrites();
    http.mockReset();
    const owner = board('owner', 'a.taz', 'now-1h');
    const wrapper = ({children}: React.PropsWithChildren) => (
        <TabsTestRoot initialBoards={[owner] as any} initialSelectedTab={owner.id}>{children}</TabsTestRoot>
    );
    return renderHook(() => ({
        commands: useTabRuntimeCommands(),
        ...useBoardSave({ board: owner, isActive: true, applySaveResult: jest.fn(), onSavedBoard: jest.fn(), onFileSaved: jest.fn() }),
    }), {wrapper});
};
const posts = () => http.mock.calls.filter(([req]: any) => req.method === 'POST').map(([req]: any) => req.url);

it.each([1, 2])('never POSTs after the owner closes on pending write notification %i', async notification => {
    const { result } = renderOwner();
    http.mockResolvedValue({ success: true, data: { isDir: true, children: [{ name: 'a.taz', isDir: false }] } } as any);
    let pending = 0;
    const unsubscribe = subscribeFileOperations(() => {
        if (hasPendingFileWrite('/a.taz') && ++pending === notification) result.current.commands.closeTab('owner');
    });
    try {
        await act(async () => { await result.current.save(); });
        expect(pending).toBe(notification);
        expect(posts()).toEqual([]);
    } finally { unsubscribe(); }
});

it('cannot send a new POST after the second notification following the identity lookup closes the owner', async () => {
    const { result } = renderOwner();
    let unsubscribe = () => {};
    let notifications = 0;
    let alreadySent: string[] | undefined;
    http.mockImplementation(async (req: any) => {
        if (req.method === 'GET') {
            unsubscribe = subscribeFileOperations(() => {
                if (++notifications !== 2) return;
                alreadySent = posts();
                result.current.commands.closeTab('owner');
            });
            return { success: true, data: { isDir: true, children: [{ name: 'a.taz', isDir: false }] } };
        }
        return { success: true };
    });
    try {
        await act(async () => { await result.current.save(); });
        expect(alreadySent).toBeDefined();
        expect(posts()).toEqual(alreadySent);
    } finally { unsubscribe(); }
});

it.each(['lookup', 'before send'])('does not POST when the store closes the TAZ owner during %s without unmounting', async stage => {
    const { result } = renderOwner();
    let closed = false;
    const close = () => {
        closed = true;
        result.current.commands.closeTab('owner');
    };
    let unsubscribe = () => {};
    http.mockImplementation(async (req: any) => {
        if (req.method === 'GET') {
            if (stage === 'lookup') close();
            else unsubscribe = subscribeFileOperations(() => { unsubscribe(); close(); });
            return { success: true, data: { isDir: true, children: [{ name: 'a.taz', isDir: false }] } };
        }
        return { success: true };
    });
    try {
        await act(async () => { await result.current.save(); });
        expect(closed).toBe(true);
        expect(posts()).toEqual([]);
    } finally { unsubscribe(); }
});

it('keeps the earlier direct a.taz POST alive if a later b.taz overwrite is declined', async () => {
    const { result } = renderOwner();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    http.mockImplementation(async (req: any) => {
        if (req.method === 'GET') {
            await held;
            return { success: true, data: { isDir: true, children: [{ name: 'a.taz', isDir: false }] } };
        }
        return { success: true };
    });
    let pending!: Promise<boolean>;
    act(() => { pending = result.current.save(); });
    await waitFor(() => expect(http).toHaveBeenCalled());
    await act(async () => {
        const declined = jest.fn(async () => ({ status: 'cancel' as const }));
        expect(await result.current.saveAs('/', 'b.taz', false, undefined, declined)).toBe(false);
        expect(declined).toHaveBeenCalledTimes(1);
        release();
        await pending;
    });
    expect(posts()).toEqual(['/api/files/a.taz']);
});

it('does not let a stale TAZ dialog submit after a move and return', async () => {
    const { result } = renderOwner();
    act(() => result.current.openSaveAs());
    act(() => {
        for (const path of ['/moved/', '/']) {
            result.current.commands.updateBoards(boards => boards.map(b => ({ ...b, path })));
        }
    });
    await act(async () => { expect(await result.current.saveAs('/', 'copy.taz')).toBe(false); });
    expect(result.current.isSaveAsOpen).toBe(true);
    expect(http).not.toHaveBeenCalled();
});

it('rejects a callback from the previous TAZ dialog even when the same owner opens it again', async () => {
    const { result } = renderOwner();
    act(() => result.current.openSaveAs());
    const stale = result.current.saveAs;
    act(() => result.current.closeSaveAs());
    act(() => result.current.openSaveAs());
    http.mockResolvedValue({ success: true } as any);
    await act(async () => { expect(await stale('/', 'wrong.taz')).toBe(false); });
    expect(http).not.toHaveBeenCalled();
    expect(result.current.isSaveAsOpen).toBe(true);
});
