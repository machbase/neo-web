import { getId } from '@/utils';
import { atom, selector } from 'recoil';
import { type CameraItem } from '@/components/dashboard/panels/video/utils/api';

export interface GBoardListType {
    id: string,
    type: string,
    name: string,
    path: string,
    code: any,
    panels: any[],
    range_bgn: string,
    range_end: string,
    sheet?: any[],
    shell?: unknown,
    savedCode: any,
    dashboard? : any,
    refreshKey? : any,
    mode?: any,
    /** Set by the New tab's examples: the SQL/TQL editor runs the code once when it first mounts, then clears it. */
    autoRun?: boolean,
    sqlOptions?: import('@/components/workspace/workspace').SqlOptions,
    sourceContext?: import('@/components/workspace/workspace').Source,
    /** Set by an open Tag Analyzer board while it holds edits not yet saved to its .taz file. */
    hasUnsavedTazChanges?: boolean,
    
}

export type duplicateGBoard = Record<string, any>;
export const homeBoard = (): GBoardListType => ({
    id: getId(), type: 'workbench', name: 'Home', path: '', code: { page: 'home' },
    panels: [], range_bgn: '', range_end: '', savedCode: false,
});
const firstBoard = homeBoard();
const defaultId = firstBoard.id;
export const gBoardList = atom<GBoardListType[]>({
    key: 'gBoardList',
    default: [firstBoard],
});

export const gSelectedTab = atom<string>({
    key: 'gSelectedTab',
    default: defaultId,
});

export const gConsoleList = atom<any>({
    key: 'gConsoleList',
    default: [] as any,
});

export const gSelectedExtension = atom<string>({
    key: 'gSelectedExtension',
    default: '',
});
export const gExtensionList = atom<any>({
    key: 'gExtensionList',
    default: [
        {
            id: 'EXPLORER',
            type: 'EXPLORER',
            label: 'EXPLORER',
        },
        {
            id: 'DBEXPLORER',
            type: 'DBEXPLORER',
            label: 'DBEXPLORER',
        },
        {
            id: 'SHELL',
            type: 'SHELL',
            label: 'SHELL',
        },

        {
            id: 'BRIDGE',
            type: 'BRIDGE',
            label: 'BRIDGE',
        },
        {
            id: 'TIMER',
            type: 'TIMER',
            label: 'TIMER',
        },
        {
            id: 'KEY',
            type: 'KEY',
            label: 'SECURITY',
        },
        {
            id: 'APPSTORE',
            type: 'APPSTORE',
            label: 'APPSTORE',
        },
        // {
        //     id: 'CAMERA',
        //     type: 'CAMERA',
        //     label: 'BLACKBOX',
        // },
        {
            id: 'REFERENCE',
            type: 'REFERENCE',
            label: 'REFERENCE',
        },
    ],
});

export const gTables = atom<any>({
    key: 'gTables',
    default: [],
});

export const gRollupTableList = atom<any>({
    key: 'gRollupTableList',
    default: [],
});

export const gSelectedBoard = selector<any>({
    key: 'gSelectedBoard',
    get: ({ get }) => {
        const sBoardList = get(gBoardList);
        const sSelectedTab = get(gSelectedTab);

        return sBoardList.filter((aBoard) => aBoard.id === sSelectedTab)[0];
    },
});

export const gKeyList = atom<any>({
    key: 'gKeyList',
    default: [] as any,
});

export const gActiveKey = atom<any>({
    key: 'gActiveKey',
    default: '' as string,
});

export const gTokenList = atom<any>({
    key: 'gTokenList',
    default: [] as any,
});

export const gActiveToken = atom<any>({
    key: 'gActiveToken',
    default: '' as string,
});

export const gTimerList = atom<any>({
    key: 'gTimerList',
    default: [] as any,
});
export const gActiveTimer = atom<any>({
    key: 'gActiveTimer',
    default: '' as string,
});
export const gShellList = atom<any>({
    key: 'gShellList',
    default: [] as any,
});
export const gActiveShellManage = atom<any>({
    key: 'gActiveShellManage',
    default: '' as string,
});
export const gShowShellList = selector<any>({
    key: 'gShowShellList',
    get: ({ get }) => {
        const sShellList = get(gShellList);
        if (!sShellList) return [];
        return sShellList.filter((aTermTypeItem: any) => aTermTypeItem.attributes.some((aAttr: any) => aAttr.editable));
    },
});

// Bridge & Subr
export const setBridgeTree = (aBridgeList: any, aSubrList: any) => {
    const sSubrMap: any = {};

    aSubrList.forEach((aInfo: any) => {
        const bridgeName = aInfo.bridge;
        if (sSubrMap[bridgeName]) sSubrMap[bridgeName].push(aInfo);
        else sSubrMap[bridgeName] = [aInfo];
    });

    const sParedTree = aBridgeList
        ? aBridgeList.map((aBridge: any) => {
              if (aBridge.name in sSubrMap) return { ...aBridge, childs: sSubrMap[aBridge.name] };
              else return aBridge;
          })
        : [];

    return sParedTree;
};
export const gCameraList = atom<Record<string, CameraItem[]>>({
    key: 'gCameraList',
    default: {},
});
export const gActiveCamera = atom<any>({
    key: 'gActiveCamera',
    default: '' as string,
});
export const gCameraHealthTrigger = atom<number>({
    key: 'gCameraHealthTrigger',
    default: 0,
});

export const gBridgeList = atom<any>({
    key: 'gBridgeList',
    default: [] as any,
});
export const gBridgeNameList = selector<any>({
    key: 'gBridgeNameList',
    get: ({ get }) => {
        const sTmpBridgeList = get(gBridgeList).filter((aItem: any) => aItem.type === 'nats' || aItem.type === 'mqtt');
        return sTmpBridgeList.map((aItem: any) => aItem.name);
    },
});
export const gActiveBridge = atom<any>({
    key: 'gActiveBridge',
    default: '' as string,
});
export const gActiveSubr = atom<any>({
    key: 'gActiveSubr',
    default: '' as string,
});
export const gAddSubr = selector({
    key: 'gAddSubr',
    get: () => {},
    set: ({ set, get }, newValue: any) => {
        const sTmpBridgeList = get(gBridgeList);
        const sApplyList = sTmpBridgeList.map((aBridge: any) => {
            if (aBridge.name === newValue.bridge) {
                const sChild = aBridge?.childs ? [...aBridge.childs] : [];
                return { ...aBridge, childs: [...sChild, newValue] };
            } else return aBridge;
        });
        set(gBridgeList, sApplyList);
    },
});
export const gDelSubr = selector({
    key: 'gDelSubr',
    get: () => {},
    set: ({ set, get }, newValue: any) => {
        const sTmpBridgeList = get(gBridgeList);
        const sApplyList = sTmpBridgeList.map((aBridge: any) => {
            if (aBridge.name === newValue.bridge.name) {
                const sChildList = aBridge.childs.filter((aChild: any) => aChild.id !== newValue.subr.id);
                const sTmpBoardList = get(gBoardList);
                let sApplyBoardList: any = undefined;
                if (sChildList.length > 0) {
                    set(gActiveSubr, sChildList.at(-1).id);
                    sApplyBoardList = sTmpBoardList.map((aBoard) => {
                        if (aBoard.type === 'subscriber') {
                            // the tab now shows the remaining subscriber, so it carries that name (issue #1570 F-146)
                            return {
                                ...aBoard,
                                name: `SUBR: ${sChildList.at(-1).name}`,
                                code: { bridge: newValue.bridge, subr: sChildList.at(-1) },
                                savedCode: false,
                            };
                        } else return aBoard;
                    });
                } else {
                    set(gActiveSubr, undefined);
                    sApplyBoardList = sTmpBoardList.map((aBoard) => {
                        if (aBoard.type === 'subscriber') {
                            return {
                                ...aBoard,
                                name: 'SUBR: create',
                                code: { bridge: newValue.bridge, subr: {} },
                                savedCode: false,
                            };
                        } else return aBoard;
                    });
                }
                set(gBoardList, sApplyBoardList);
                return { ...aBridge, childs: sChildList };
            } else return aBridge;
        });
        set(gBridgeList, sApplyList);
    },
});
export const gStateSubr = selector({
    key: 'gStateSubr',
    get: () => {},
    set: ({ set, get }, newValue: any) => {
        // Update bridge tree
        let sApplyData: any = undefined;
        const sTmpBridgeList = get(gBridgeList);
        const sApplyBridgeList = sTmpBridgeList.map((aBridge: any) => {
            if (aBridge.name === newValue.target.bridge.name) {
                const sApplyChildList = aBridge.childs.map((aChild: any) => {
                    if (aChild.id === newValue.target.subr.id) {
                        sApplyData = { ...aChild, state: newValue.state };
                        // Update tab data
                        set(gActiveSubr, aChild.id);
                        return sApplyData;
                    } else return aChild;
                });

                return { ...aBridge, childs: sApplyChildList };
            } else return aBridge;
        });

        // Update active board list
        const sTmpBoardList = get(gBoardList);
        const sApplyBoardLIst = sTmpBoardList.map((aBoard: any) => {
            if (aBoard.type === 'subscriber') {
                return {
                    ...aBoard,
                    code: { bridge: newValue.target.bridge, subr: { ...aBoard.code.subr, state: newValue.state } },
                    savedCode: { bridge: newValue.target.bridge, subr: { ...aBoard.code.subr, state: newValue.state } },
                };
            } else return aBoard;
        });

        set(gBoardList, sApplyBoardLIst);
        set(gBridgeList, sApplyBridgeList);
    },
});

// Database backup list
export const gBackupList = atom<any>({
    key: 'gBackupList',
    default: [] as any,
});

export const BADGE_KEYWORD = 'VALID';
// License global
export const gLicense = atom<any>({
    key: 'gLicense',
    default: {
        licenseStatus: BADGE_KEYWORD,
        eulaRequired: false,
    } as any,
});

// Media Server
export interface MediaServerType {
    ip: string;
    port: number;
    alias: string;
}

export const gMediaServer = atom<MediaServerType>({
    key: 'gMediaServer',
    default: {
        ip: '',
        port: 0,
        alias: '',
    },
});
