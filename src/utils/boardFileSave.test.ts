import { withConfirmedBaseline } from '@/features/tabs/runtime/testUtils';
import request from '@/api/core';
import { moveFile } from '@/api/repository/fileTree';
import { postFileList } from '@/api/repository/api';
import { resetFileOperationsForTests, notifyExternalFolderChange, stampFileSnapshot, cancelAllPendingFileWrites, UncertainFileWriteError, queueFileWrite } from '@/api/repository/fileWriteQueue';
import { hasPendingBoardSave, saveBoardFile } from './boardFileSave';
import { applyFileMoveResult, applyFileSaveResult, applySaveAsResult, invalidateFileSaveResult, applyFileReadResult } from './boardSaveResult';
import { isBoardSaved } from './boardSaveStatus';
import { rememberDirectoryIdentity, forgetFileIdentities, rememberFileIdentity, hasFileIdentity } from './fileIdentity';

jest.mock('@/api/core', () => ({__esModule: true, default: jest.fn()}));
const http = jest.mocked(request);
const board = (id: string, name: string, code: string) => ({id, name, path: '/', type: 'sql', code, savedCode: 'OLD'});
const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => {resolve = r;});
    return {promise, resolve};
};
beforeEach(() => {
    cancelAllPendingFileWrites(); forgetFileIdentities(); http.mockReset().mockResolvedValue({success:true});
    for (const name of ['new.sql','copy.sql','other.sql','a.sql','a.wrk','a.taz']) rememberFileIdentity('/'+name,'/'+name);
});

test('checks a queued target after the preceding write and acknowledges before starting the next write', async () => {
    const first = deferred<any>(), order: string[] = [];
    http.mockImplementationOnce(() => {order.push('write FIRST');return first.promise;})
        .mockImplementationOnce(async () => {order.push('write SECOND');return {success:true};});
    const save = (id: string) => saveBoardFile({board:board(id,'new.sql',id),
        beforeWrite: async () => {order.push('check '+id);return true;},
        onSuccess: () => {order.push('ack '+id);}, onUncertain: jest.fn()});
    const a = save('FIRST'), b = save('SECOND');
    expect(hasPendingBoardSave('FIRST')).toBe(true);expect(hasPendingBoardSave('SECOND')).toBe(true);
    await Promise.resolve();first.resolve({success:true});await a;await b;
    expect(order).toEqual(['check FIRST','write FIRST','ack FIRST','check SECOND','write SECOND','ack SECOND']);
    expect(hasPendingBoardSave('FIRST')).toBe(false);expect(hasPendingBoardSave('SECOND')).toBe(false);
});

test('tracks every request of an owner, including an older request after a newer one fails', async () => {
    const old = deferred<any>();http.mockImplementationOnce(() => old.promise).mockResolvedValueOnce({success:false});
    const a = saveBoardFile({board:board('owner','copy.sql','OLD REQUEST'),onSuccess:jest.fn(),onUncertain:jest.fn()});
    await saveBoardFile({board:board('owner','other.sql','NEW REQUEST'),onSuccess:jest.fn(),onUncertain:jest.fn()});
    expect(hasPendingBoardSave('owner')).toBe(true);old.resolve({success:false});await a;expect(hasPendingBoardSave('owner')).toBe(false);
});

test('preserves a destination tab that is saving to another file even when that save later fails', async () => {
    const first = deferred<any>();http.mockImplementationOnce(() => first.promise);
    let boards = [board('a','a.sql','DRAFT A'),board('b','b.sql','DRAFT B')];
    const a = saveBoardFile({board:boards[0],target:{path:'/',name:'copy.sql'},onSuccess:jest.fn(),onUncertain:jest.fn()});
    await saveBoardFile({board:boards[1],target:{path:'/',name:'a.sql'},onUncertain:jest.fn(),onSuccess:(submitted,context) => {
        boards = applySaveAsResult(boards,{owner:boards[1],target:{path:'/',name:'a.sql'},fileType:'sql',submitted,
            sourceIsCurrent:true,confirmed:true,previousBoards:new Map(boards.map(b=>[b.id,b])),isSaving:context.isSaving});
    }});
    first.resolve({success:false});await a;
    expect(boards).toEqual([
        withConfirmedBaseline({...board('a','a.sql','DRAFT A'), savedCode:'DRAFT B'}),
        board('b','b.sql','DRAFT B'),
    ]);
});

test('freezes an object payload before waiting in the queue', async () => {
    const first = deferred<any>();http.mockImplementationOnce(() => first.promise);
    const a = saveBoardFile({board:board('a','a.wrk',''),onSuccess:jest.fn(),onUncertain:jest.fn()});
    const sheet = [{id:'cell',contents:'SUBMITTED'}];
    const b = saveBoardFile({board:{...board('b','a.wrk',''),type:'wrk',sheet},onSuccess:jest.fn(),onUncertain:jest.fn()});
    sheet[0].contents='LATER DRAFT';first.resolve({success:true});await a;await b;
    expect((http.mock.calls[1][0] as any).data).toEqual({data:[{id:'cell',contents:'SUBMITTED'}]});
});

for (const uncertain of [false,true]) test(`a ${uncertain?'lost response':'known failure'} is applied before the next success`, async () => {
    let boards = [board('a','a.sql','FINAL')];
    if(uncertain)http.mockRejectedValueOnce(new Error('response lost'));else http.mockResolvedValueOnce({success:false});
    const first = saveBoardFile({board:board('a','a.sql','FIRST'),onSuccess:jest.fn(),onUncertain:()=>{boards=invalidateFileSaveResult(boards,boards[0]);}});
    const failure = uncertain ? expect(first).rejects.toBeInstanceOf(UncertainFileWriteError) : expect(first).resolves.toBe(false);
    const next = saveBoardFile({board:board('a','a.sql','FINAL'),onUncertain:jest.fn(),onSuccess:submitted=>{boards=applyFileSaveResult(boards,boards[0],'sql',submitted);}});
    await failure;await next;expect(boards[0]).toMatchObject({code:'FINAL',savedCode:uncertain?false:'FINAL'});
    if(uncertain)expect(http).toHaveBeenCalledTimes(1);
});

test('cancellation while the final lookup waits sends no write and applies no result', async () => {
    const lookup = deferred<boolean>(), success=jest.fn(), unknown=jest.fn();
    const pending = saveBoardFile({board:board('a','a.sql','DRAFT'),beforeWrite:()=>lookup.promise,onSuccess:success,onUncertain:unknown});
    cancelAllPendingFileWrites();lookup.resolve(true);expect(await pending).toBe(false);
    expect(http).not.toHaveBeenCalled();expect(success).not.toHaveBeenCalled();expect(unknown).not.toHaveBeenCalled();
});

test('TAZ uses its existing serializer and acknowledges the serialized snapshot inside the queue', async () => {
    const onSuccess=jest.fn();
    await saveBoardFile({board:{...board('a','a.taz',''),type:'taz',version:'2.1.0',panels:[],boardTimeRange:{start:'now-2h',end:'now'},boardNumericRange:{start:'',end:''}},onSuccess,onUncertain:jest.fn()});
    expect((http.mock.calls[0][0] as any).data).toMatchObject({type:'taz',boardTimeRange:{start:'now-2h',end:'now'}});
    expect(onSuccess.mock.calls[0][0].savedCode).toContain('now-2h');expect(hasPendingBoardSave('a')).toBe(false);
});

test('ordinary Save learns an unknown case alias before acknowledging a failed revert from another tab', async () => {
    forgetFileIdentities();
    let disk = 'OLD';
    let boards = [board('upper','A.sql','FIRST'),board('lower','a.sql','OLD')];
    http.mockImplementation(async (config: any) => {
        if (config.method === 'GET') return config.url.endsWith('/')
            ? {data:{isDir:true,children:[{name:'a.sql',type:'.sql'}]}} : disk;
        if (config.url.endsWith('/a.sql')) return {success:false};
        disk = config.data;
        return {success:true};
    });
    const save = (source: typeof boards[number]) => saveBoardFile({board:source,
        onSuccess: submitted => {boards=applyFileSaveResult(boards,source,'sql',submitted);},
        onRead:loaded=>{boards=applyFileReadResult(boards,loaded)},onUncertain: () => {boards=invalidateFileSaveResult(boards,source);}});
    await save(boards[0]);await save(boards[1]);
    expect(disk).toBe('FIRST');
    expect(boards.map(b=>[b.id,b.code,b.savedCode])).toEqual([['upper','FIRST','FIRST'],['lower','OLD','FIRST']]);
});

for(const uncertain of [false,true]) test(`a later action through another entry point supersedes Save As metadata even after its ${uncertain?'uncertain':'definite'} failure`,async()=>{
    const first=deferred<any>();
    http.mockImplementationOnce(()=>first.promise);
    if(uncertain)http.mockRejectedValueOnce(new Error('later response lost'));else http.mockResolvedValueOnce({success:false});
    let boards=[board('a','a.sql','FIRST'),board('b','b.sql','FIRST')];
    const before=new Map([[boards[0].id,boards[0]],[boards[1].id,{...boards[1],code:'OLD'}]]);
    const pending=saveBoardFile({board:boards[0],target:{path:'/',name:'b.sql'},saveAs:true,onUncertain:jest.fn(),
        onSuccess:(submitted,context)=>{boards=applySaveAsResult(boards,{owner:boards[0],target:{path:'/',name:'b.sql'},fileType:'sql',submitted,
            sourceIsCurrent:(context as {isLatestAction?:boolean}).isLatestAction??true,confirmed:true,previousBoards:before,isSaving:context.isSaving});}});
    await Promise.resolve();await Promise.resolve();
    const later=saveBoardFile({board:boards[0],onSuccess:jest.fn(),onUncertain:()=>{boards=invalidateFileSaveResult(boards,boards[0]);}});
    if(uncertain)await expect(later).rejects.toBeInstanceOf(UncertainFileWriteError);else await later;
    first.resolve({success:true});await pending;
    expect(boards.map(b=>[b.id,b.name,b.path,b.code])).toEqual([['a','a.sql','/','FIRST'],['b','b.sql','/','FIRST']]);
    expect(boards[1].savedCode).toBe('FIRST');
});

for (const outcome of ['success','failure','lost-after-write']) test(`identifies open folder aliases before the first write and follow-up ${outcome}`,async()=>{
    let disk = 'OLD';
    let boards = [{...board('upper','a.sql','FIRST'),path:'/Reports/'}, {...board('lower','a.sql','OLD'),path:'/reports/'}];
    const held=deferred<any>();let entered!:()=>void;const sent=new Promise<void>(resolve=>{entered=resolve;});
    http.mockImplementation(async(config:any)=>{
        if(config.method==='GET')return !config.url.endsWith('/')?disk:{success:true,data:{isDir:true,children:config.url==='/api/files/'
            ?[{name:'Reports',isDir:true}]:[{name:'a.sql',type:'.sql'}]}};
        if(config.url.includes('/reports/')){
            if(outcome==='failure')return {success:false};
            disk=config.data;if(outcome==='lost-after-write')throw new Error('response lost');return {success:true};
        }
        disk=config.data;entered();return held.promise;
    });
    const save=(owner:typeof boards[number])=>saveBoardFile({board:owner,getSaveBoards:()=>boards,
        onSuccess:submitted=>{boards=applyFileSaveResult(boards,owner,'sql',submitted);},
        onRead:loaded=>{boards=applyFileReadResult(boards,loaded)},onUncertain:()=>{boards=invalidateFileSaveResult(boards,owner);}});
    const first=save(boards[0]);await sent;const later=save(boards[1]);const completed=later.catch(()=>false);
    held.resolve({success:true});await first;await completed;
    expect(boards.map(b=>b.code)).toEqual(['FIRST','OLD']);
    expect(boards.map(b=>b.savedCode)).toEqual(outcome==='lost-after-write'?[false,false]:outcome==='success'?['OLD','OLD']:['FIRST','FIRST']);
    expect(disk).toBe(outcome==='failure'?'FIRST':'OLD');
});

test.each([false,true])('late-opened parent-folder alias receives previous ACK; ownerClose=%s',async(closeOwner)=>{
 let disk='OLD';
 const first=deferred<any>();let entered!:()=>void;const sent=new Promise<void>(r=>entered=r);
 const owner={id:'a',name:'a.sql',path:'/Reports/',type:'sql',code:'FIRST',savedCode:'OLD'};
 let boards=[owner];
 http.mockImplementation(async(config:any)=>{
  if(config.method==='GET')return !config.url.endsWith('/')?disk:{success:true,data:{isDir:true,children:config.url==='/api/files/'?[{name:'Reports',isDir:true}]:[{name:'a.sql',type:'.sql'}]}} as any;
  if(config.url.includes('/reports/'))return {success:false} as any;
  entered();await first.promise;disk=config.data;return {success:true} as any;
 });
 const save=(source:typeof owner)=>saveBoardFile({board:source,getSaveBoards:()=>boards,canApply:()=>boards.some(b=>b.id===source.id),onSuccess:submitted=>{boards=applyFileSaveResult(boards,source,'sql',submitted)},onUncertain:()=>{boards=invalidateFileSaveResult(boards,source)}});
 const pending=save(owner);await sent;
 const alias={...owner,id:'b',path:'/reports/',code:disk,savedCode:disk};boards=[...boards,alias];
 const later=save(alias);
 if(closeOwner)boards=boards.filter(b=>b.id!=='a');
 first.resolve(undefined);await pending;await later;
 expect(disk).toBe('FIRST');
 const b=boards.find(b=>b.id==='b')!;expect(b.code).toBe('OLD');expect(isBoardSaved(b)).toBe(false);
});

for (const aliasLookupFails of [false,true]) test(`late distinct folder keeps its baseline unless identity is unknown: ${aliasLookupFails}`, async () => {
    const first=deferred<any>();let sent=false, disk='OLD';
    const owner={...board('a','a.sql','FIRST'),path:'/Reports/'};
    let boards=[owner];
    http.mockImplementation(async(config:any)=>{
        if(config.method==='GET') {
            if(config.url==='/api/files/reports/' && aliasLookupFails) return {success:false,reason:'folder lookup failed'};
            return {success:true,data:{isDir:true,children:config.url==='/api/files/'
                ?[{name:'Reports',isDir:true},{name:'reports',isDir:true}]:[{name:'a.sql',type:'.sql'}]}};
        }
        sent=true;await first.promise;disk=config.data;return {success:true};
    });
    const saved=saveBoardFile({board:owner,getSaveBoards:()=>boards,
        onSuccess:submitted=>{boards=applyFileSaveResult(boards,owner,'sql',submitted)},
        onUncertain:(target=owner)=>{boards=invalidateFileSaveResult(boards,target)}});
    for(let turn=0;turn<80 && (!sent);turn++)await Promise.resolve();expect(!sent).toBe(false);
    const peer={...owner,id:'b',path:'/reports/',code:'OLD',savedCode:'OLD'};boards.push(peer);
    first.resolve(undefined);await saved;
    expect(disk).toBe('FIRST');expect(boards[0]).toMatchObject({code:'FIRST',savedCode:'FIRST'});
    expect(boards[1]).toMatchObject({code:'OLD',savedCode:aliasLookupFails?false:'OLD'});
});

test('acknowledgement discovers a third alias opened during its second alias lookup', async () => {
    const first=deferred<any>(),lookup=deferred<any>();let sent=false,looking=false;
    const owner={...board('a','a.sql','FIRST'),path:'/Reports/'};let boards=[owner];
    const listing={success:true,data:{isDir:true,children:[{name:'a.sql',type:'.sql'}]}};
    http.mockImplementation(async(config:any)=>{
        if(config.method==='GET') {
            if(config.url==='/api/files/reports/'){looking=true;return lookup.promise;}
            return config.url==='/api/files/'?{success:true,data:{isDir:true,children:[{name:'Reports',isDir:true}]}}:listing;
        }
        sent=true;await first.promise;return {success:true};
    });
    const saved=saveBoardFile({board:owner,getSaveBoards:()=>boards,
        onSuccess:submitted=>{boards=applyFileSaveResult(boards,owner,'sql',submitted)},onRead:loaded=>{boards=applyFileReadResult(boards,loaded)},onUncertain:jest.fn()});
    for(let turn=0;turn<80 && (!sent);turn++)await Promise.resolve();expect(!sent).toBe(false);boards.push({...owner,id:'b',path:'/reports/',code:'OLD',savedCode:'OLD'});first.resolve(undefined);
    for(let turn=0;turn<80 && (!looking);turn++)await Promise.resolve();expect(!looking).toBe(false);boards.push({...owner,id:'c',path:'/REPORTS/',code:'OLD',savedCode:'OLD'});lookup.resolve(listing);
    await saved;expect(boards.map(b=>b.savedCode)).toEqual(['FIRST','FIRST','FIRST']);expect(boards.map(b=>b.code)).toEqual(['FIRST','OLD','OLD']);
});

test('logout while the acknowledgement identifies a late alias applies no result or stale identity', async () => {
    const first=deferred<any>(),lookup=deferred<any>();let sent=false,looking=false;
    const owner={...board('a','a.sql','FIRST'),path:'/Reports/'};const boards=[owner],success=jest.fn(),unknown=jest.fn();
    http.mockImplementation(async(config:any)=>{
        if(config.method==='GET') {
            if(config.url==='/api/files/reports/'){looking=true;return lookup.promise;}
            return {success:true,data:{isDir:true,children:config.url==='/api/files/'?[{name:'Reports',isDir:true}]:[{name:'a.sql',type:'.sql'}]}};
        }
        sent=true;await first.promise;return {success:true};
    });
    const saved=saveBoardFile({board:owner,getSaveBoards:()=>boards,onSuccess:success,onUncertain:unknown});
    for(let turn=0;turn<80 && (!sent);turn++)await Promise.resolve();expect(!sent).toBe(false);boards.push({...owner,id:'b',path:'/reports/'});first.resolve(undefined);
    for(let turn=0;turn<80 && (!looking);turn++)await Promise.resolve();expect(!looking).toBe(false);cancelAllPendingFileWrites();lookup.resolve({success:true,data:{isDir:true,children:[{name:'a.sql',type:'.sql'}]}});
    expect(await saved).toBe(false);expect(success).toHaveBeenCalledTimes(1);expect(unknown).not.toHaveBeenCalled();expect(hasFileIdentity('/reports/a.sql')).toBe(false);
});

test('Save As binding must not depend on pending writes to a separate cased file',async()=>{
 cancelAllPendingFileWrites();http.mockReset();for(const name of ['a.sql','B.sql','b.sql'])rememberFileIdentity('/'+name,'/'+name);
 let boards=[{id:'source',name:'a.sql',path:'/',type:'sql',code:'FIRST',savedCode:'OLD'},
 {id:'dest',name:'B.sql',path:'/',type:'sql',code:'OLD',savedCode:'OLD'},
 {id:'lower',name:'b.sql',path:'/',type:'sql',code:'LOWERDRAFT',savedCode:'LOWEROLD'}];
 const previous=new Map(boards.map(b=>[b.id,b])); const gate=deferred<void>();let sent=0;
 http.mockImplementation(async(c:any)=>{sent++;if(c.url==='/api/files/B.sql'){await gate.promise;return {success:true}}return {success:false}});
 const owner=boards[0];const a=saveBoardFile({board:owner,target:{path:'/',name:'B.sql'},saveAs:true,getSaveBoards:()=>boards,
 onSuccess:(submitted,context)=>{boards=applySaveAsResult(boards,{owner,target:{path:'/',name:'B.sql'},fileType:'sql',submitted,sourceIsCurrent:context.isLatestAction,confirmed:true,previousBoards:previous,isSaving:context.isSaving})},onUncertain:jest.fn()});
 for(let turn=0;turn<80 && (sent===0);turn++)await Promise.resolve();expect(sent===0).toBe(false);expect(sent).toBe(1);
 const lower=boards[2];const b=saveBoardFile({board:lower,getSaveBoards:()=>boards,onSuccess:submitted=>{boards=applyFileSaveResult(boards,lower,'sql',submitted)},onUncertain:()=>{boards=invalidateFileSaveResult(boards,lower)}});
 gate.resolve();await a;await b;
 expect(boards.find(b=>b.id==='source')).toMatchObject({name:'B.sql',path:'/',code:'FIRST',savedCode:'FIRST'});
 expect(boards.map(b=>b.id)).toEqual(['source','lower']);
});

for(const includeUpper of [false,true])test(`pending-file comparison traverses the whole queue; same-file request=${includeUpper}`,async()=>{
    for(const name of ['B.sql','b.sql'])rememberFileIdentity('/'+name,'/'+name);
    const gate=deferred<any>();http.mockReturnValue(gate.promise as any);let saving: boolean|undefined;
    const first=saveBoardFile({board:board('owner','a.sql','FIRST'),target:{path:'/',name:'B.sql'},saveAs:true,
        onSuccess:(_submitted,context)=>{saving=context.isSaving({id:'upper-tab',path:'/',name:'B.sql'})},onUncertain:jest.fn()});
    await Promise.resolve();
    const targets=includeUpper?['B.sql','b.sql']:['b.sql'];
    const later=targets.map(name=>queueFileWrite('/'+name,async()=>({success:false})));
    gate.resolve({success:true});await first;await Promise.all(later);expect(saving).toBe(includeUpper);
});

test('TAZ reports the common protection reason when an earlier request is unknown',async()=>{
    const {postFileList}=await import('@/api/repository/api');
    http.mockResolvedValueOnce({isAxiosError:true,message:'response lost'});
    await postFileList('HELD','/','protected.taz');
    const onFailure=jest.fn();
    expect(await saveBoardFile({board:{...board('protected','protected.taz',''),type:'taz',version:'2.1.0',panels:[],boardTimeRange:{start:'now-2h',end:'now'},boardNumericRange:{start:'',end:''}},onSuccess:jest.fn(),onUncertain:jest.fn(),onFailure})).toBe(false);
    expect(onFailure).toHaveBeenCalledWith(expect.stringContaining('earlier file request is not confirmed'), {fallbackUsed:true, code:'unconfirmed'});
    expect(http.mock.calls.filter(([c])=>(c as any).method==='POST')).toHaveLength(1);
});

test.each(['wrk','dsh','taz'])('%s terminal readback uses the filename even when the target has a tab UUID',async type=>{
    const name='a.'+type;
    const values=type==='wrk'?{sheet:[{id:'cell',type:'mrk',contents:'CURRENT'}]}:type==='dsh'?{dashboard:{title:'CURRENT',panels:[],variables:[],distanceRange:{start:'',end:''},timeRange:{start:'now-1h',end:'now',refresh:'Off'}}}:{version:'2.1.0',panels:[],boardTimeRange:{start:'now-2h',end:'now'},boardNumericRange:{start:'',end:''}};
    let boards:any[]=[{...board('tab-uuid-without-extension',name,''),type,...values}],disk='';
    const loadedTypes:string[]=[];
    http.mockImplementation(async(config:any)=>{
        if(config.method==='GET')return config.url==='/api/files/'?{success:true,data:{isDir:true,children:[{name}]}}:disk as any;
        disk=typeof config.data==='string'?config.data:JSON.stringify(config.data);
        return {status:500,headers:{},data:{success:false,reason:'write ended after committing bytes'}} as any;
    });
    expect(await saveBoardFile({board:boards[0],getSaveBoards:()=>boards,onSuccess:jest.fn(),onUncertain:target=>{boards=invalidateFileSaveResult(boards,target??boards[0]);},onRead:loaded=>{loadedTypes.push(loaded.type);boards=applyFileReadResult(boards,loaded);}})).toBe(false);
    expect(loadedTypes).toEqual([type]);expect(isBoardSaved(boards[0])).toBe(true);expect(boards[0].id).toBe('tab-uuid-without-extension');
});

describe('dashboard observation guards', () => {
    const start = () => {
        const name = 'report.dsh', path = '/git/';
        rememberFileIdentity(path + name, path + name);
        return stampFileSnapshot({ id: 'ds', type: 'dsh', path, name, code: '', savedCode: '{}', dashboard: { panels: [] } }, path + name);
    };
    const write = (source: ReturnType<typeof start>, live = () => source, onSuccess = jest.fn()) =>
        saveBoardFile({ board: source, getSaveBoards: () => [live()], onSuccess, onUncertain: jest.fn() });
    test('a folder pull followed by rename cannot silently authorize a stale dashboard POST', async () => {
        const opened = start();
        await queueFileWrite('/git/', async () => ({ success: true }));
        const [moved] = applyFileMoveResult([opened], () => '/git/moved.dsh');
        rememberFileIdentity('/git/moved.dsh', '/git/moved.dsh');
        expect(await write(moved)).toBe(false);
        expect(http).not.toHaveBeenCalled();
    });
    test.each(['same','alias','different','none'])('the move transaction retains a previous folder change (%s)', async relation => {
        let live = start();
        rememberDirectoryIdentity('/git', '/git');
        if (relation === 'alias') rememberDirectoryIdentity('/GIT', '/git');
        if (relation === 'different') rememberDirectoryIdentity('/GIT', '/GIT');
        if (relation !== 'none') {
            await postFileList({ command: 'pull', url: 'local' }, relation === 'same' ? '/git' : '/GIT', '');
        }
        await moveFile('/git/report.dsh', '/git/moved.dsh', {
            onMoved: ctx => { [live] = applyFileMoveResult([live], ctx.destination, undefined, ctx.versionBeforeMutation); },
        });
        expect(live.name).toBe('moved.dsh');
        rememberFileIdentity('/git/moved.dsh', '/git/moved.dsh');
        http.mockClear();
        const allowed = relation === 'none' || relation === 'different';
        expect(await write(live)).toBe(allowed);
        expect(http.mock.calls.filter(([config]: any) => config.method === 'POST')).toHaveLength(allowed ? 1 : 0);
    });
    test('an AppStore folder change invalidates an auth retry and a subsequent save', async () => {
        const original = start();
        const path = '/public/package/';
        const opened = stampFileSnapshot({ ...original, path }, path + original.name);
        rememberFileIdentity(path + opened.name, path + opened.name);
        http.mockImplementationOnce(async (config: any) => {
            expect(config.canRetryFileRequest()).toBe(true);
            notifyExternalFolderChange('/public/package');
            expect(config.canRetryFileRequest()).toBe(false);
            return { status: 401, headers: {}, data: { success: false } } as any;
        });
        expect(await write(opened)).toBe(false);
        expect(await write(opened)).toBe(false);
        expect(http.mock.calls.filter(([config]: any) => config.method === 'POST')).toHaveLength(1);
    });
    test('a failed write does not admit the next queued dashboard save', async () => {
        const live = start();
        http.mockResolvedValueOnce({ success: false, reason: 'write rejected' });
        expect(await Promise.all([write(live), write(live)])).toEqual([false, false]);
        expect(http.mock.calls.filter(([config]: any) => config.method === 'POST')).toHaveLength(1);
    });
    test('a newer mismatched file read cannot authorize a queued POST', async () => {
        const opened = start();
        const [updated] = applyFileReadResult([opened], { ...opened, savedCode: 'external' });
        expect(await write(opened, () => updated)).toBe(false);
        expect(await write(updated)).toBe(false);
        expect(http).not.toHaveBeenCalled();
    });
    test('a package write during an in-flight request cannot authorize the queued save behind it', async () => {
        let live = start();
        const first = deferred<any>();
        http.mockImplementationOnce(() => first.promise);
        const submit = () => write(live, () => live, jest.fn((submitted, ctx) => {
            [live] = applyFileSaveResult([live], live, 'dsh', submitted, ctx.observation);
        }));
        const sent = submit();
        const queued = submit();
        for (let i = 0; i < 30 && !http.mock.calls.length; i++) await Promise.resolve();
        expect(http).toHaveBeenCalledTimes(1);
        notifyExternalFolderChange('/git');
        first.resolve({ success: true });
        expect(await sent).toBe(true);
        expect(await queued).toBe(false);
        expect(await submit()).toBe(false);
        expect(http).toHaveBeenCalledTimes(1);
    });
    test('a late case alias inspection cannot bypass a stale dashboard baseline', async () => {
        const opened = start();
        notifyExternalFolderChange('/git/');
        const alias = { path: '/git/', name: 'REPORT.DSH' };
        const result = await saveBoardFile({
            board: opened, target: alias, saveAs: true, getSaveBoards: () => [opened],
            beforeWrite: async () => {
                rememberFileIdentity(alias.path + alias.name, opened.path + opened.name);
                return true;
            },
            onSuccess: jest.fn(), onUncertain: jest.fn(),
        });
        expect(result).toBe(false);
        expect(http.mock.calls.filter(([cfg]: any) => cfg.method === 'POST')).toHaveLength(0);
    });
    test('successful self-pipelined A then B reach the same file in order', async () => {
        let live = start();
        const submit = (title: string) => {
            const source = { ...live, dashboard: { ...live.dashboard, title } };
            return write(source, () => live, jest.fn((submitted, ctx) => {
                [live] = applyFileSaveResult([live], source, 'dsh', submitted, ctx.observation);
            }));
        };
        expect(await Promise.all([submit('A'), submit('B')])).toEqual([true, true]);
        expect(http.mock.calls.map(([config]: any) => config.data.dashboard.title)).toEqual(['A', 'B']);
    });
});

describe('dashboard rejection readback against live tabs', () => {
    const file = { path: '/reject/', name: 'report.dsh' };
    const path = file.path + file.name;
    const data = (title: string) => ({ title, panels: [] });
    const open = (id: string, title: string) => stampFileSnapshot({
        ...file, id, type: 'dsh', code: '', dashboard: data('LOCAL-A'), savedCode: JSON.stringify(data(title)),
    }, path);
    const setup = () => {
        rememberFileIdentity(path, path);
        let tabs = [open('owner', 'OLD'), open('peer', 'DIFFERENT')];
        const submit = () => saveBoardFile({
            board: tabs[0], getSaveBoards: () => tabs, getRemountRevision: () => 0,
            onSuccess: (submitted, ctx) => { tabs = applyFileSaveResult(tabs, file, 'dsh', submitted, ctx.observation); },
            onRead: (loaded, observation) => { tabs = applyFileReadResult(tabs, loaded, observation); },
            onUncertain: (target = file) => { tabs = invalidateFileSaveResult(tabs, target); },
        });
        const edit = () => { tabs = [{ ...tabs[0], dashboard: data('LOCAL-B') }, tabs[1]]; };
        return { submit, edit, get tabs() { return tabs; } };
    };

    test.each([401, 403])('HTTP %i preserves the original comparison for each tab and blocks queued saves', async status => {
        for (const [external, title] of [[true, 'EXTERNAL'], [true, 'OLD'], [false, 'EXTERNAL'], [false, 'OLD']] as const) {
            http.mockClear();
            const view = setup();
            const sent = deferred<void>(), response = deferred<void>();
            let disk = data('OLD'), posts = 0;
            http.mockImplementation(async (config: any) => {
                if (config.method === 'GET') return JSON.stringify({ dashboard: disk });
                if (++posts === 1) {
                    sent.resolve();
                    await response.promise;
                    return { status, headers: {}, data: { success: false, reason: 'denied' } };
                }
                disk = config.data.dashboard;
                return { success: true };
            });
            const a = view.submit();
            await sent.promise;
            view.edit();
            const b = view.submit();
            if (external) notifyExternalFolderChange(file.path);
            disk = data(title);
            response.resolve();
            expect(await Promise.all([a, b])).toEqual([false, false]);
            const conflict = external || title !== 'OLD';
            expect(view.tabs[0].dashboard).toEqual(data('LOCAL-B'));
            expect(view.tabs[0].savedCode).toBe(JSON.stringify(disk));
            const conflicts = view.tabs.map(tab => !!tab.savedBaseline.conflict);
            const retry = await view.submit();
            expect({ conflicts, retry, disk, requests: http.mock.calls.map(([c]: any) => c.method) }).toEqual({
                conflicts: [conflict, true], retry: !conflict, disk: data(conflict ? title : 'LOCAL-B'),
                requests: conflict ? ['POST', 'GET'] : ['POST', 'GET', 'POST'],
            });
        }
    });

    test('a new folder change while reading back the same bytes still blocks retry', async () => {
        const view = setup();
        http.mockResolvedValueOnce({ status: 403, headers: {}, data: { success: false } } as any)
            .mockImplementationOnce(async () => {
                notifyExternalFolderChange(file.path);
                return JSON.stringify({ dashboard: data('OLD') }) as any;
            })
            .mockResolvedValueOnce(JSON.stringify({ dashboard: data('OLD') }) as any);
        expect(await view.submit()).toBe(false);
        expect(view.tabs[0].savedBaseline.conflict).toBe(true);
        expect(await view.submit()).toBe(false);
        expect(http.mock.calls.map(([c]: any) => c.method)).toEqual(['POST', 'GET', 'GET']);
    });

    test('a failed rejection readback leaves the draft unconfirmed and blocks retry', async () => {
        const view = setup();
        http.mockResolvedValue({ status: 401, headers: {}, data: { success: false, reason: 'expired' } } as any);
        expect(await view.submit()).toBe(false);
        expect(view.tabs[0]).toMatchObject({ dashboard: data('LOCAL-A'), savedBaseline: { status: 'unconfirmed' } });
        expect(await view.submit()).toBe(false);
        expect(http.mock.calls.map(([c]: any) => c.method)).toEqual(['POST', 'GET']);
    });

    test('an auth rejection without a confirmed baseline cannot authorize a blind retry', async () => {
        const view = setup();
        Reflect.deleteProperty(view.tabs[0], 'savedBaseline');
        http.mockResolvedValueOnce({ status: 401, headers: {}, data: { success: false } } as any)
            .mockResolvedValueOnce(JSON.stringify({ dashboard: data('OLD') }) as any);
        expect(await view.submit()).toBe(false);
        expect(view.tabs[0].savedBaseline.conflict).toBe(true);
        expect(await view.submit()).toBe(false);
        expect(http.mock.calls.map(([c]: any) => c.method)).toEqual(['POST', 'GET']);
    });

    test('a late unresolved case alias cannot trigger any GET after a lost response', async () => {
        const view = setup();
        http.mockImplementationOnce(async () => {
            view.tabs.push({ ...open('alias', 'OLD'), name: 'Report.DSH' });
            return { status: 503, headers: {}, data: { success: false } } as any;
        });
        try {
            await expect(view.submit()).rejects.toBeInstanceOf(UncertainFileWriteError);
            expect(view.tabs[2]).toMatchObject({ savedCode: false, savedBaseline: { status: 'unconfirmed' } });
            expect(http.mock.calls.map(([c]: any) => c.method)).toEqual(['POST']);
        } finally { resetFileOperationsForTests(); }
    });

    test.each([502, 503, 504, 500, 'transport'])('unknown %s never reads back or retries', async status => {
        const view = setup();
        http.mockResolvedValueOnce((status === 'transport' ? { isAxiosError: true, message: 'lost' } :
            { status, headers: {}, data: status === 500 ? 'unknown' : { success: false } }) as any);
        try {
            const a = view.submit();
            view.edit();
            const b = view.submit();
            await expect(a).rejects.toBeInstanceOf(UncertainFileWriteError);
            expect(await b).toBe(false);
            expect(await view.submit()).toBe(false);
            expect(view.tabs[0]).toMatchObject({ dashboard: data('LOCAL-B'), savedCode: false, savedBaseline: { status: 'unconfirmed' } });
            expect(http.mock.calls.map(([c]: any) => c.method)).toEqual(['POST']);
        } finally { resetFileOperationsForTests(); }
    });
});

describe('dashboard alias readback', () => {
    const file = { name: 'auto.dsh', path: '/' };
    const disk = { title: 'DRAFT', panels: [] };
    const rejected = (status: number) => ({ status, headers: {}, data: { success: false, reason: 'failed' } });
    const start = (status: number, external: boolean) => {
        rememberFileIdentity('/auto.dsh', '/auto.dsh');
        const writer = stampFileSnapshot({ ...file, id: 'writer', type: 'dsh', code: '', savedCode: 'OLD', dashboard: disk }, '/auto.dsh');
        let tabs = [writer];
        const onFailure = jest.fn();
        const aliasRead = jest.fn();
        http.mockImplementation(async (config: any) => {
            if (config.method === 'POST') {
                tabs.push({ ...writer, id: 'alias', name: 'AUTO.DSH', dashboard: { ...disk, title: 'NEW' } });
                return status === 200 ? { success: true } : rejected(status);
            }
            if (config.url === '/api/files/') return rejected(500);
            if (external && config.url.endsWith('/AUTO.DSH')) { external = false; notifyExternalFolderChange('/'); }
            return JSON.stringify({ dashboard: disk });
        });
        const save = (index: number) => saveBoardFile({
            board: tabs[index], getSaveBoards: () => tabs, onFailure,
            onSuccess: (submitted, ctx) => { tabs = applyFileSaveResult(tabs, file, 'dsh', submitted, ctx.observation); },
            onUncertain: (target = file) => { tabs = invalidateFileSaveResult(tabs, target); },
            onRead: (loaded, observation) => {
                if (loaded.name === 'AUTO.DSH') aliasRead(observation);
                tabs = applyFileReadResult(tabs, loaded, observation);
            },
        });
        return { save, onFailure, aliasRead, get tabs() { return tabs; } };
    };

    for (const external of [false, true]) test.each([200, 401, 403, 500])('HTTP %i alias rechecks the guard after GET (external=' + external + ')', async status => {
        const view = start(status, external);
        expect(await view.save(0)).toBe(status === 200);
        expect(view.aliasRead).toHaveBeenCalledTimes(1);
        const [read] = view.aliasRead.mock.calls[0];
        expect([read.writerId, !!read.conflict, !!read.requiresConfirmedBaseline]).toEqual([undefined, external, status === 401 || status === 403]);
        expect(view.tabs[1]).toMatchObject({ dashboard: { title: 'NEW' }, savedCode: JSON.stringify(disk), savedBaseline: { conflict: true } });
        expect(!!view.tabs[0].savedBaseline.conflict).toBe(status !== 200 && (external || status !== 500));
    });

    test('a blocked alias retry after 503 reports exactly once without any requests', async () => {
        const view = start(503, false);
        try {
            await expect(view.save(0)).rejects.toBeInstanceOf(UncertainFileWriteError);
            http.mockClear();
            expect(await view.save(1)).toBe(false);
            expect(view.onFailure).toHaveBeenCalledTimes(1);
            expect(view.onFailure).toHaveBeenCalledWith(expect.any(String), { code: 'unconfirmed', fallbackUsed: true });
            expect(http).not.toHaveBeenCalled();
        } finally { resetFileOperationsForTests(); }
    });
});
