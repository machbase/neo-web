jest.mock('@/design-system/components',()=>({Toast:{error:jest.fn(),success:jest.fn()}}));
import {act,renderHook} from '@testing-library/react';
import { useManagementTabs, useReadTabsTransaction, useTabBoards, useTabRuntimeCommands } from '@/features/tabs/runtime';
import { TabsTestRoot } from '@/features/tabs/runtime/testUtils';
import request from '@/api/core';
import {moveFile} from '@/api/repository/fileTree';
import {postFileList} from '@/api/repository/api';
import {useFileMoveTabs} from '@/hooks/useFileMoveTabs';
import {cancelAllPendingFileWrites,isFileStateUnconfirmed} from '@/api/repository/fileWriteQueue';
const turns=async()=>{for(let i=0;i<100;i++)await Promise.resolve();};
const originalAdapter=request.defaults.adapter;
afterEach(()=>{request.defaults.adapter=originalAdapter;});
for(const type of ['wrk','dsh'])for(const old401 of [false,true])for(const releaseBeforeWrite of [false,true])test(type+' actual Axios core: successful PUT plus logout readback '+(old401?'401':'200')+', release before new write='+releaseBeforeWrite,async()=>{
 const name='a.'+type;
 const doc=type==='wrk'?{data:[{id:'cell',type:'mrk',contents:'STORED',height:200}]}:{dashboard:{title:'STORED',panels:[],variables:[],timeRange:{start:'now-1h',end:'now'}}};
 const board={id:'owner',name,path:'/src/',type,code:'',savedCode:false,...(type==='wrk'?{sheet:(doc as any).data}:doc)};
 const disk=new Map<string,any>([['/src/'+name,doc]]);let readStarted=false,putConfirmed=false,releaseRead!:()=>void;const readGate=new Promise<void>(resolve=>releaseRead=resolve);const sent:string[]=[];
 request.defaults.adapter=async(config:any)=>{
  const path=decodeURIComponent(config.url.replace('/api/files','')),method=config.method.toUpperCase();sent.push(method+' '+path);
  const ok=(data:any)=>({data,status:200,statusText:'OK',headers:{},config});
  if(method==='PUT'){disk.set(JSON.parse(config.data).destination,disk.get(path));disk.delete(path);putConfirmed=true;return ok({success:true});}
  if(method==='POST'){disk.set(path,config.data);return ok({success:true});}
  if(path==='/')return ok({data:{isDir:true,children:[{name:'src',isDir:true},{name:'dest',isDir:true}]}});
  if(path==='/src/'||path==='/dest/')return ok({data:{isDir:true,children:[...disk.keys()].filter(k=>k.startsWith(path)).map(k=>({name:k.slice(path.length)}))}});
  if(path==='/dest/'+name&&putConfirmed){readStarted=true;await readGate;if(old401)throw {isAxiosError:true,config,response:{status:401,headers:{},config,data:{success:false,reason:'token expired'}}};}
  return ok(JSON.stringify(disk.get(path)));
 };
 const view = renderHook(() => ({ moves: useFileMoveTabs(), boards: useTabBoards() }), {
     wrapper: ({ children }) => <TabsTestRoot initialBoards={[board] as any}>{children}</TabsTestRoot>,
 });
 let result:any;
 await act(async()=>{
  const moving=moveFile('/src/'+name,'/dest/'+name,view.result.current.moves('/src/'+name));await turns();if(!readStarted||!putConfirmed)throw new Error('readback not reached');
  cancelAllPendingFileWrites();
  if(releaseBeforeWrite){releaseRead();await moving;result=await postFileList('NEW','/dest/',name);}
  else{result=await postFileList('NEW','/dest/',name);releaseRead();await moving;}
 });
 view.unmount();if(isFileStateUnconfirmed('/dest/'+name))throw new Error('Confirmed PUT200 becomes permanently unknown only because the old readback returns 401 after logout');
 if(result?.success!==true)throw new Error('New-login save unexpectedly blocked');
});

import {deleteFile} from '@/api/repository/fileTree';
import {isBoardSaved} from '@/utils/boardSaveStatus';
import {stampFileSnapshot} from '@/api/repository/fileWriteQueue';

for (const type of ['wrk', 'dsh']) for (const partial of [false, true]) test(`${type} rejected deletion reads surviving files, partial=${partial}`, async () => {
    const name = 'a.' + type;
    const document = (title: string) => type === 'wrk'
        ? {data: [{id: 'cell', type: 'mrk', contents: title, height: 200}]}
        : {dashboard: {title, panels: [], variables: [], timeRange: {start: 'now-1h', end: 'now'}}};
    const original = document('ORIGINAL'), edited = partial ? document('KEEP UNSAVED EDIT') : original;
    const baseline = JSON.stringify(type === 'wrk' ? original.data : original.dashboard);
    const board: any = stampFileSnapshot({id: 'owner', name, path: '/data/', type, code: '', savedCode: baseline,
        ...(type === 'wrk' ? {sheet: (edited as any).data} : edited)}, '/data/' + name);
    const removable: any = stampFileSnapshot({id: 'removable', type: 'txt', name: 'deleted.txt', path: '/data/', code: 'REMOVE', savedCode: 'REMOVE'}, '/data/deleted.txt');
    const draft: any = {id: 'draft', name: 'SQL', type: 'sql', path: '', code: 'KEEP DRAFT', savedCode: ''};
    const disk = new Map<string, string>([[name, JSON.stringify(original)], ['deleted.txt', 'REMOVE']]);
    request.defaults.adapter = async (config: any) => {
        const path = decodeURIComponent(config.url.replace('/api/files', ''));
        const response = (data: any, status = 200) => ({data, status, statusText: String(status), headers: {}, config});
        if (config.method === 'delete') {
            // Neo partial recursive deletion removes entries; it does not rewrite survivors.
            if (partial) disk.delete('deleted.txt');
            throw {isAxiosError: true, config, response: response({success: false, reason: 'directory not empty'}, partial ? 500 : 422)};
        }
        if (path === '/') return response({data: {isDir: true, children: [{name: 'data', isDir: true}]}});
        if (path === '/data/') return response({data: {isDir: true, children: [...disk.keys()].map(name => ({name}))}});
        const stored = disk.get(path.slice('/data/'.length));
        if (stored === undefined) throw {isAxiosError: true, config, response: response({success: false, reason: 'not found'}, 404)};
        return response(stored);
    };
    const view = renderHook(() => ({moves: useFileMoveTabs(), boards: useTabBoards()}), {
        wrapper: ({children}) => <TabsTestRoot initialBoards={[board, removable, draft]}>{children}</TabsTestRoot>,
    });
    await act(async () => {await deleteFile('/', 'data', {recursive: partial, handlers: view.result.current.moves('/data')});});
    const current = view.result.current.boards;
    // 다시 읽은 파일만 확인 시각이 바뀐다. 지워진 파일과 초안은 그대로 남는다.
    const {savedBaseline: refreshed, ...content} = current[0];
    expect({...content, savedBaseline: board.savedBaseline}).toEqual(board);
    expect(refreshed).toMatchObject({status: 'confirmed', value: baseline, fileRef: {path: '/data/', name}});
    expect(refreshed?.status === 'confirmed' && refreshed.observedAt).toBeGreaterThan(board.savedBaseline.observedAt);
    expect(isBoardSaved(board)).toBe(false);
    if (partial) expect(current[1]).toBe(removable);
    else {
        expect(current[1]).toEqual({...removable, savedBaseline: expect.objectContaining({status: 'confirmed', value: 'REMOVE'})});
        expect(current[1].savedBaseline).not.toBe(removable.savedBaseline);
    }
    expect(current[2]).toBe(draft);
    expect(disk.get(name)).toBe(JSON.stringify(original));
    expect(isBoardSaved(current[0])).toBe(!partial);
    // Undoing the surviving editor to the actual bytes is saved again. A missing
    // sibling must remain unsaved, so blanket 'unchanged on failure' is unsafe.
    const reverted = {...current[0], ...(type === 'wrk' ? {sheet: original.data} : original)};
    expect(isBoardSaved(reverted)).toBe(true);
    expect(isBoardSaved(current[1])).toBe(!partial);
    view.unmount();
});

test.each(['middle', 'last'] as const)('세 탭 중 %s 파일 삭제 완료 뒤 첫 탭 자동 선택은 진행 중이던 카메라 열기와 포커스를 취소하지 않는다', async position => {
    const camA: any = { id: 'cam-a', type: 'camera', name: 'CAMERA: A', mode: 'edit', path: '', code: { alias: 'east', camera_id: 'A' }, savedCode: { alias: 'east', camera_id: 'A' } };
    const sql: any = stampFileSnapshot({ id: 'sql-x', type: 'sql', name: 'x.sql', path: '/', code: 'SELECT 1', savedCode: 'SELECT 1' }, '/x.sql');
    const extra: any = { id: 'extra', type: 'new', name: 'New', path: '', code: '', savedCode: false };
    const initialBoards = position === 'middle' ? [camA, sql, extra] : [camA, extra, sql];

    let releaseDelete!: () => void;
    request.defaults.adapter = async (config: any) => {
        const path = decodeURIComponent(config.url.replace('/api/files', ''));
        const ok = (data: any) => ({ data, status: 200, statusText: 'OK', headers: {}, config });
        if (config.method === 'delete') {
            await new Promise<void>(resolve => { releaseDelete = resolve; });
            return ok({ success: true });
        }
        if (path === '/') return ok({ data: { isDir: true, children: [{ name: 'x.sql' }] } });
        return ok('SELECT 1');
    };

    const view = renderHook(() => ({
        moves: useFileMoveTabs(),
        tabs: useManagementTabs(),
        read: useReadTabsTransaction(),
        commands: useTabRuntimeCommands(),
    }), {
        wrapper: ({ children }) => <TabsTestRoot initialBoards={initialBoards} initialSelectedTab={sql.id}>{children}</TabsTestRoot>,
    });

    let deletion!: Promise<unknown>;
    act(() => { deletion = deleteFile('/', 'x.sql', { handlers: view.result.current.moves('/x.sql') }); });
    await turns();

    let finishCameraB!: () => void;
    let loadingB!: Promise<void>;
    act(() => {
        loadingB = view.result.current.tabs.load('camera', () => new Promise(resolve => {
            finishCameraB = () => resolve({
                name: 'CAMERA: B', mode: 'edit',
                code: { alias: 'east', camera_id: 'B' }, savedCode: { alias: 'east', camera_id: 'B' },
            });
        }));
    });
    const fileFocus = view.result.current.commands.getLatestRequestController().issue(['focus', 'main']);

    // Deletion finishes first: closes x.sql and auto-selects cam-a without cancelling Camera B or focus.
    await act(async () => { releaseDelete(); await deletion; });
    expect(view.result.current.read.getSelectedTabId()).toBe(camA.id);
    expect(view.result.current.commands.getLatestRequestController().isCurrent(fileFocus)).toBe(true);

    // Camera B resolves after deletion and updates cam-a instead of being dropped.
    await act(async () => { finishCameraB(); await loadingB; });
    expect(view.result.current.read.getBoards().find(b => b.id === camA.id)?.code.camera_id).toBe('B');

    // Control: directly clicking cam-a still cancels a newer pending camera load.
    let finishCameraC!: () => void;
    let loadingC!: Promise<void>;
    act(() => {
        loadingC = view.result.current.tabs.load('camera', () => new Promise(resolve => {
            finishCameraC = () => resolve({
                name: 'CAMERA: C', mode: 'edit',
                code: { alias: 'east', camera_id: 'C' }, savedCode: { alias: 'east', camera_id: 'C' },
            });
        }));
    });
    act(() => { view.result.current.commands.selectTab(camA.id); });
    await act(async () => { finishCameraC(); await loadingC; });
    expect(view.result.current.read.getBoards().find(b => b.id === camA.id)?.code.camera_id).toBe('B');
    view.unmount();
});
