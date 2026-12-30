import { ADMIN_ID, IMAGE_EXTENSION_LIST } from '@/utils/constants';
import { qualifyThreePart } from '@/utils/qualifiedTableName';
import { buildRollupTimeExpression } from './rollupQueryBuilder';
import type { TFunction } from 'i18next';

export const getId = () => {
    return new Date().getTime() + (Math.random() * 1000).toFixed();
};

export const isValidJSON = (aString: string) => {
    try {
        JSON.parse(aString);
        return true;
    } catch (error) {
        return false;
    }
};

export const isImage = (aFileName: string) => {
    const sImageExtensions = IMAGE_EXTENSION_LIST;

    const sDotIndex = aFileName.lastIndexOf('.');
    if (sDotIndex === -1) return false;

    const sFileExtension = aFileName.slice(sDotIndex + 1).toLowerCase();
    if (sImageExtensions.includes(sFileExtension)) {
        return true;
    }

    return false;
};

export const binaryCodeEncodeBase64 = (aBinaryCode: ArrayBufferLike) => {
    return btoa(new Uint8Array(aBinaryCode).reduce((data, byte) => data + String.fromCharCode(byte), ''));
};

export const extractionExtension = (aFileName: string) => {
    const sDotIndex = aFileName?.lastIndexOf('.');
    if (sDotIndex === -1) return '';

    return aFileName?.slice(sDotIndex + 1)?.toLowerCase();
};

export const getMonacoLines = (aWrapperHeight: number, aLineHeight: number) => {
    return Number((aWrapperHeight / aLineHeight).toFixed(2));
};

export { generateUUID } from './generateUUID';

export { getRollupMatch, isRollup, isRollupExt } from '@/dashboardRuntime/rollupMatch';

/**
 * Helper function to convert ROLLUP query syntax
 * Old syntax: time ROLLUP 5 min
 * New syntax: ROLLUP('MIN', 5, time)
 */
export const convertToNewRollupSyntax = (timeColumn: string, intervalType: string, intervalValue: number): string => {
    return buildRollupTimeExpression(timeColumn, intervalType, intervalValue);
};

export const decodeJwt = (aToken: string) => {
    const sBase64Url = aToken.split('.')[1];
    const sBase64 = sBase64Url.replace(/-/g, '+').replace(/_/g, '/');
    const sJwtInfo = decodeURIComponent(
        atob(sBase64)
            .split('')
            .map(function (c) {
                return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
            })
            .join('')
    );

    return JSON.parse(sJwtInfo);
};

export const getUserName = () => {
    try {
        const sToken = localStorage.getItem('accessToken');
        const sDecodeJwt = decodeJwt(JSON.stringify(sToken));
        return sDecodeJwt.sub;
    } catch {
        return undefined;
    }
};
export const compareString = (aAStr: string, aBStr: string): boolean => {
    if (aAStr?.toUpperCase() === aBStr?.toUpperCase()) return true;
    else return false;
};
export const isCurUserEqualAdmin = (): boolean => {
    const sCurUser = getUserName();
    if (sCurUser?.toUpperCase() === ADMIN_ID.toUpperCase()) return true;
    else return false;
};

export const parseTables = (aTableInfo: { columns: any[]; rows: any[] }) => {
    if (!aTableInfo.rows) return [];

    const sDbIdx = aTableInfo.columns.findIndex((aItem: any) => aItem === 'DB');
    const sUserIdx = aTableInfo.columns.findIndex((aItem: any) => aItem === 'USER');
    const sTableIdx = aTableInfo.columns.findIndex((aItem: any) => aItem === 'NAME');
    const sParseTables = aTableInfo.rows.filter((aItem: any) => aItem[4] === 'Tag Table');

    // Every name is fully qualified, including tables in the database this session is in.
    //
    // The shorter forms this used to emit are only unambiguous while a server holds one
    // database. v8.7 allows several, and a bare or `owner.table` name resolves against the
    // *current* one — so a name built for FACTORY_A's table would silently read MACHBASEDB's
    // same-named table. `database.owner.object` is the only form that says what it means, and
    // it works against the current database and against pre-v8.7 servers alike.
    return sParseTables.map((aItem: any) =>
        qualifyThreePart(aItem[sDbIdx], aItem[sUserIdx], aItem[sTableIdx])
    );
};

export const parseDashboardTables = (aTableInfo: { columns: any[]; rows: any[] }) => {
    if (!aTableInfo.rows) return [];
    const sDbIdx = aTableInfo.columns.findIndex((aItem: any) => aItem === 'DB_NAME');
    const sUserIdx = aTableInfo.columns.findIndex((aItem: any) => aItem === 'USER_NAME');
    const sTableIdx = aTableInfo.columns.findIndex((aItem: any) => aItem === 'TABLE_NAME');

    // Same rule as parseTables: always three parts, for the same reason. The row is rewritten
    // in place because callers read TABLE_NAME back out of it.
    const sParseTables: any = aTableInfo.rows;

    return sParseTables.map((aItem: any) => {
        aItem[sTableIdx] = qualifyThreePart(aItem[sDbIdx], aItem[sUserIdx], aItem[sTableIdx]);
        return aItem;
    });
};

export { isEmpty } from './isEmpty';

export const isObjectEmpty = (aObj: object) => {
    return Object.keys(aObj).length === 0;
};

export const elapsedTime = (date: number, t?: TFunction): string => {
    if (typeof date === 'string') return '';
    const start = date;
    const end = new Date();

    const seconds = Math.floor((end.getTime() - start) / 1000);
    if (seconds < 60) return t ? t('elapsed-time.moment.label') : 'just a moment ago';

    const minutes = seconds / 60;
    if (minutes < 60) return t ? t('elapsed-time.minutes.label', { value: Math.floor(minutes) }) : `${Math.floor(minutes)}min ago`;

    const hours = minutes / 60;
    if (hours < 24) return t ? t('elapsed-time.hours.label', { value: Math.floor(hours) }) : `${Math.floor(hours)}hour ago`;

    const days = hours / 24;
    if (days < 30) return t ? t('elapsed-time.days.label', { value: Math.floor(days) }) : `${Math.floor(days)}day ago`;

    const months = days / 30;
    return t ? t('elapsed-time.months.label', { value: Math.floor(months) }) : `${Math.floor(months)}month ago`;
};

export const elapsedSize = (aSize: number): string => {
    if (aSize === undefined || aSize === null) return '';
    if (typeof aSize === 'string') return '';
    if (aSize < 1000) return aSize + ' B';
    return Math.floor(aSize / 1000) + ' KB';
};

export const convertMsUnitTime = (aTime: string | number, aIntervalUnit: string) => {
    const sTime = typeof aTime === 'string' ? Number(aTime) : aTime;
    if (aIntervalUnit === 'sec') {
        return sTime * 1000;
    } else if (aIntervalUnit === 'min') {
        return sTime * 1000 * 60;
    } else if (aIntervalUnit === 'hour') {
        return sTime * 1000 * 60 * 60;
    }

    return sTime;
};

export const deepEqual = (object1: any, object2: any) => {
    const keys1 = Object.keys(object1);
    const keys2 = Object.keys(object2);

    if (keys1.length !== keys2.length) {
        return false;
    }

    for (const key of keys1) {
        const val1 = object1[key];
        const val2 = object2[key];
        const areObjects = isObject(val1) && isObject(val2);

        if ((areObjects && !deepEqual(val1, val2)) || (!areObjects && val1 !== val2)) {
            return false;
        }
    }

    return true;
};

export const isObject = (object: any) => {
    return object != null && typeof object === 'object';
};

export const parseCodeBlocks = (aMarkdownContents: string) => {
    const regex = /```[\s\S]*?```/g;
    const matches = aMarkdownContents.match(regex);
    const startPikchr = '```pikchr';
    const startMermaid = '```mermaid';
    if (!matches) return [];

    return matches
        .filter((block) => {
            return !block.startsWith(startMermaid);
        })
        .filter((block) => {
            return !block.startsWith(startPikchr);
        })
        .map((block) => {
            return block
                .replace(/```[\w]*\n?/g, '')
                .replace(/```/g, '')
                .trim();
        });
};

export const generateRandomString = () => {
    const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    let result = '';
    const charactersLength = characters.length;
    for (let i = 0; i < 20; i++) {
        result += characters.charAt(Math.floor(Math.random() * charactersLength));
    }

    return result;
};

export const isMobile = () => {
    return /iPhone|Android/i.test(window.navigator.userAgent);
};
