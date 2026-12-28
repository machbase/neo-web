import { SCREEN_KINDS, SCREEN_TITLES, screenTitleKey, type ScreenTitleKey } from './screens';

export type FileRef = Readonly<{ path: string; name: string }>;
export type TemplateRef = Readonly<{ canonicalKey: string; origin: 'reference' | 'starter' }>;

type LinkedFile = Readonly<{ status: 'linked'; file: FileRef; fileLinkRevision: number }>;
type UnsavedFile = Readonly<{
    status: 'unsaved'; suggestedName: string; fileLinkRevision: number; template?: TemplateRef;
}>;
export type FileLink = LinkedFile | UnsavedFile;

type TemplateSource = Readonly<{ status: 'template'; template: TemplateRef; displayName: string; fileLinkRevision?: number }>;
type UnlinkedSource = Readonly<{ status: 'unlinked'; displayName: string; fileLinkRevision?: number }>;
export type ReadonlyFileSource = LinkedFile | TemplateSource | UnlinkedSource;

// The linked variant is identical for editable and read-only files.
export const createLinkedFile = (file: FileRef, fileLinkRevision: number): LinkedFile =>
    ({ status: 'linked', file, fileLinkRevision });
export const createUnsavedFile = (suggestedName: string, fileLinkRevision: number, template?: TemplateRef): UnsavedFile =>
    ({ status: 'unsaved', suggestedName, fileLinkRevision, ...(template && { template }) });
export const createTemplateSource = (template: TemplateRef, displayName: string): TemplateSource =>
    ({ status: 'template', template, displayName });
export const createUnlinkedSource = (displayName: string): UnlinkedSource =>
    ({ status: 'unlinked', displayName });

export const isLinkedFile = (link: FileLink | ReadonlyFileSource): link is LinkedFile => link.status === 'linked';
export const isUnsavedFile = (link: FileLink): link is UnsavedFile => link.status === 'unsaved';
export const isTemplateSource = (source: ReadonlyFileSource): source is TemplateSource => source.status === 'template';
export const isUnlinkedSource = (source: ReadonlyFileSource): source is UnlinkedSource => source.status === 'unlinked';

type NoBaseline = Readonly<{ status: 'none' }>;
type TemplateBaseline<S> = Readonly<{ status: 'template'; value: S }>;
type ConfirmedBaseline<S> = Readonly<{
    status: 'confirmed'; value: S; token: string; fileRef: FileRef; observedAt: number; conflict?: true;
}>;
type UnconfirmedBaseline = Readonly<{ status: 'unconfirmed' }>;
export type SavedBaseline<S> = NoBaseline | TemplateBaseline<S> | ConfirmedBaseline<S> | UnconfirmedBaseline;

export const createNoBaseline = (): NoBaseline => ({ status: 'none' });
export const createTemplateBaseline = <S>(value: S): TemplateBaseline<S> => ({ status: 'template', value });
export const createConfirmedBaseline = <S>(value: S, token: string, fileRef: FileRef, observedAt: number): ConfirmedBaseline<S> =>
    ({ status: 'confirmed', value, token, fileRef, observedAt });
export const createUnconfirmedBaseline = (): UnconfirmedBaseline => ({ status: 'unconfirmed' });

export const isNoBaseline = (baseline: SavedBaseline<unknown>): baseline is NoBaseline => baseline.status === 'none';
export const isTemplateBaseline = <S>(baseline: SavedBaseline<S>): baseline is TemplateBaseline<S> => baseline.status === 'template';
export const isConfirmedBaseline = <S>(baseline: SavedBaseline<S>): baseline is ConfirmedBaseline<S> => baseline.status === 'confirmed';
export const isUnconfirmedBaseline = (baseline: SavedBaseline<unknown>): baseline is UnconfirmedBaseline => baseline.status === 'unconfirmed';

const screenMessages = Object.fromEntries(
    SCREEN_KINDS.map(kind => [screenTitleKey(kind), SCREEN_TITLES[kind]]),
) as Record<ScreenTitleKey, string>;

// The parameter names are also the source of the factory signature and flat list view.
export const TAB_TITLE_MESSAGES = {
    ...screenMessages,
    'tabs.new.title': 'new',
    'tabs.timer.create': 'TIMER: create',
    'tabs.timer.detail': ['TIMER: ', 'name'],
    'tabs.bridge.create': 'BRIDGE: create',
    'tabs.bridge.detail': ['BRIDGE: ', 'name'],
    'tabs.subscriber.create': 'SUBR: create',
    'tabs.subscriber.detail': ['SUBR: ', 'name'],
    'tabs.token.create': 'TOKEN: create',
    'tabs.token.detail': ['TOKEN: ', 'name'],
    'tabs.certificate.create': 'CERT: create',
    'tabs.certificate.detail': ['CERT: ', 'name'],
    'tabs.shell.create': 'SHELL: create',
    'tabs.shell.detail': ['SHELL: ', 'label'],
    'tabs.sshKeys.title': 'SSH KEYS',
    'tabs.language.title': 'Language',
    'tabs.database.backup': 'DATABASE: backup',
    'tabs.package.detail': ['PKG: ', 'name'],
    'tabs.app.title': ['APP: ', 'appName'],
    'tabs.table.title': ['TABLE: ', 'tableName'],
    'tabs.data.title': ['DATA: ', 'tableName'],
    'tabs.camera.create': 'CAMERA: New',
    'tabs.camera.detail': ['CAMERA: ', 'cameraId'],
    'tabs.event.title': ['EVENT: ', 'alias'],
    'tabs.blackbox.title': 'BLACKBOX SERVER',
} as const satisfies Record<`${string}.${string}.${string}`, string | readonly [string, string]>;

export type TabTitleKey = keyof typeof TAB_TITLE_MESSAGES;
type TitleValues<K extends TabTitleKey> =
    (typeof TAB_TITLE_MESSAGES)[K] extends readonly [string, infer Name extends string]
        ? Readonly<Record<Name, string>>
        : never;
type KeyTitles = {
    [K in TabTitleKey]: Readonly<{ kind: 'i18nKey'; key: K }> &
        ([TitleValues<K>] extends [never] ? { readonly values?: never } : { readonly values: TitleValues<K> });
};
type PlainTitle = Readonly<{ kind: 'plainText'; text: string }>;
type KeyTitle = KeyTitles[TabTitleKey];
export type TabTitle = PlainTitle | KeyTitle;

type ParameterizedTitleArgs = {
    [K in TabTitleKey]: [TitleValues<K>] extends [never] ? never : [K, TitleValues<K>];
}[TabTitleKey];
// A screen chosen at runtime can be any one of the parameter-free keys.
type TitleArgs = [Exclude<TabTitleKey, ParameterizedTitleArgs[0]>] | ParameterizedTitleArgs;

export function createI18nTitle<K extends TabTitleKey>(...args: TitleArgs & [K, ...unknown[]]): KeyTitles[K];
export function createI18nTitle(...args: TitleArgs): KeyTitle {
    const [key, values] = args;
    return { kind: 'i18nKey', key, ...(values && { values }) } as KeyTitle;
}
export const createPlainTitle = (text: string): PlainTitle => ({ kind: 'plainText', text });
export const isI18nTitle = (title: TabTitle): title is KeyTitle => title.kind === 'i18nKey';
export const isPlainTitle = (title: TabTitle): title is PlainTitle => title.kind === 'plainText';
