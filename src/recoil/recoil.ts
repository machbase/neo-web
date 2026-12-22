import { atom, selector } from 'recoil';
import { type CameraItem } from '@/components/dashboard/panels/video/utils/api';

export const gConsoleList = atom<any>({
    key: 'gConsoleList',
    default: [] as any,
});

export const gSelectedExtension = atom<string>({
    key: 'gSelectedExtension',
    // none: Home, the first page, has no side panel (#1610)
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

export const gKeyList = atom<any>({
    key: 'gKeyList',
    default: [] as any,
});

export const gTokenList = atom<any>({
    key: 'gTokenList',
    default: [] as any,
});

export const gTimerList = atom<any>({
    key: 'gTimerList',
    default: [] as any,
});
export const gShellList = atom<any>({
    key: 'gShellList',
    default: [] as any,
});
export function editableShells(shells: any[]) {
    return (shells ?? []).filter(shell => shell.attributes?.some((attr: any) => attr.editable));
}

export const gShowShellList = selector<any>({
    key: 'gShowShellList',
    get: ({ get }) => editableShells(get(gShellList)),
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
