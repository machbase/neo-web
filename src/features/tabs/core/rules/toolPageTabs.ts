import type { PageTabKind } from '../types';
import { createI18nTitle, createPlainTitle } from '../unions';
import { SCREEN_KINDS, SCREEN_TITLES, type ScreenKind } from '../screens';
import type { TabRules } from './index';

// One singleton tab per workspace screen, titled with the screen's name.
const screenTabs = Object.fromEntries(
    SCREEN_KINDS.map(kind => [kind, { kind, openPolicy: 'singleton', resolveTitle: () => createPlainTitle(SCREEN_TITLES[kind]) }]),
) as unknown as TabRules<ScreenKind>;

export const toolPageTabs = {
    ...screenTabs,
    timer: {
        kind: 'timer', openPolicy: 'singleton',
        resolveTitle: ({ payload: { page } }) => page.mode === 'create'
            ? createI18nTitle('tabs.timer.create')
            : createI18nTitle('tabs.timer.detail', { name: page.name }),
    },
    bridge: {
        kind: 'bridge', openPolicy: 'singleton',
        resolveTitle: ({ payload: { page } }) => page.mode === 'create'
            ? createI18nTitle('tabs.bridge.create')
            : createI18nTitle('tabs.bridge.detail', { name: page.name }),
    },
    subscriber: {
        kind: 'subscriber', openPolicy: 'singleton',
        resolveTitle: ({ payload: { page } }) => page.mode === 'create'
            ? createI18nTitle('tabs.subscriber.create')
            : createI18nTitle('tabs.subscriber.detail', { name: page.name }),
    },
    token: {
        kind: 'token', openPolicy: 'singleton',
        resolveTitle: ({ payload: { page } }) => page.mode === 'create'
            ? createI18nTitle('tabs.token.create')
            : createI18nTitle('tabs.token.detail', { name: page.name }),
    },
    key: {
        kind: 'key', openPolicy: 'singleton',
        resolveTitle: ({ payload: { page } }) => page.mode === 'create'
            ? createI18nTitle('tabs.certificate.create')
            : createI18nTitle('tabs.certificate.detail', { name: page.name }),
    },
    'shell-manage': {
        kind: 'shell-manage', openPolicy: 'singleton',
        resolveTitle: ({ payload: { page } }) => page.mode === 'create'
            ? createI18nTitle('tabs.shell.create')
            : createI18nTitle('tabs.shell.detail', { label: page.shell.label }),
    },
    'ssh-key': {
        kind: 'ssh-key', openPolicy: 'singleton',
        resolveTitle: () => createI18nTitle('tabs.sshKeys.title'),
    },
    language: {
        kind: 'language', openPolicy: 'singleton',
        resolveTitle: () => createI18nTitle('tabs.language.title'),
    },
    backupdb: {
        kind: 'backupdb', openPolicy: 'singleton',
        resolveTitle: () => createI18nTitle('tabs.database.backup'),
    },
    appStore: {
        kind: 'appStore', openPolicy: 'singleton',
        resolveTitle: ({ payload }) => createI18nTitle('tabs.package.detail', { name: payload.page.app.name }),
    },
    appView: {
        kind: 'appView', openPolicy: 'perApp',
        resolveTitle: ({ payload }) => createI18nTitle('tabs.app.title', { appName: payload.page.appName }),
    },
    DBTable: {
        kind: 'DBTable', openPolicy: 'singleton',
        resolveTitle: ({ payload }) => createI18nTitle('tabs.table.title', { tableName: payload.page.tableInfo[3] }),
    },
    DataViewer: {
        kind: 'DataViewer', openPolicy: 'singleton',
        resolveTitle: ({ payload }) => createI18nTitle('tabs.data.title', { tableName: payload.page.tableName }),
    },
    camera: {
        kind: 'camera', openPolicy: 'singleton',
        resolveTitle: ({ payload: { page } }) => page.mode === 'create'
            ? createI18nTitle('tabs.camera.create')
            : createI18nTitle('tabs.camera.detail', { cameraId: page.cameraId }),
    },
    event: {
        kind: 'event', openPolicy: 'singleton',
        resolveTitle: ({ payload }) => createI18nTitle('tabs.event.title', { alias: payload.page.alias }),
    },
    blackboxsvr: {
        kind: 'blackboxsvr', openPolicy: 'singleton',
        resolveTitle: () => createI18nTitle('tabs.blackbox.title'),
    },
} satisfies TabRules<PageTabKind>;
