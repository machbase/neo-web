import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/design-system/components';
import { Group, GROUP_KIND_ORDER, GroupItem, GroupItemKind, itemKey } from './groupModel';
import { DirEntry, listDirectory, listResources, ResourceEntry } from './groupResources';
import { GroupItemIcon } from './GroupItemIcon';
import { resourceDetail } from './resourceDetail';
import { useDialogFocus } from '../useDialogFocus';

type Tab = Exclude<GroupItemKind, 'folder'>;
const TABS: Tab[] = GROUP_KIND_ORDER.filter((aKind): aKind is Tab => aKind !== 'folder');

interface GroupItemPickerProps {
    pGroup: Group;
    pOnAdd: (aItems: GroupItem[]) => Promise<boolean>;
    pOnClose: () => void;
}

/** Choose shortcuts for a group: files and folders are browsed a folder at a time, every other kind is one searchable list. */
export const GroupItemPicker = ({ pGroup, pOnAdd, pOnClose }: GroupItemPickerProps) => {
    const { t } = useTranslation();
    useDialogFocus('new-board-group-picker');
    const sSearchRef = useRef<HTMLInputElement>(null);
    /** Opening a folder replaces the row that had focus; focus goes to the search of the new folder. */
    const openFolder = (aDir: string) => {
        setDir(aDir);
        sSearchRef.current?.focus();
    };
    const [sTab, setTab] = useState<Tab>('file');
    const [sQuery, setQuery] = useState('');
    const [sDir, setDir] = useState('/');
    const [sRows, setRows] = useState<ResourceEntry[] | undefined>(undefined);
    const [sError, setError] = useState<string | null | undefined>(undefined);
    const [sChosen, setChosen] = useState<Map<string, GroupItem>>(new Map());
    const [sBusy, setBusy] = useState(false);
    const sInGroup = useMemo(() => new Set(pGroup.items.map(itemKey)), [pGroup.items]);

    useEffect(() => {
        let sAlive = true;
        setRows(undefined);
        setError(undefined);
        const sLoad: Promise<ResourceEntry[]> =
            sTab === 'file'
                ? listDirectory(sDir, true).then((aEntries: DirEntry[]) =>
                      aEntries.map((aEntry) => {
                          const sRef = sDir + aEntry.name;
                          return { kind: aEntry.isDir ? 'folder' : 'file', ref: sRef, label: aEntry.name } as ResourceEntry;
                      })
                  )
                : listResources(sTab, true);
        sLoad
            .then((aRows) => sAlive && setRows(aRows))
            .catch((aError) => sAlive && setError(aError instanceof Error ? aError.message : null));
        return () => {
            sAlive = false;
        };
    }, [sTab, sDir]);

    const sTerm = sQuery.trim().toLowerCase();
    const sVisible = (sRows ?? []).filter((aRow) => !sTerm || `${aRow.label} ${aRow.detail ?? ''} ${resourceDetail(aRow, t) ?? ''} ${aRow.ref}`.toLowerCase().includes(sTerm));
    const sCrumbs = sDir.split('/').filter(Boolean);

    const toggle = (aRow: ResourceEntry) =>
        setChosen((aPrev) => {
            const sNext = new Map(aPrev);
            const sKey = itemKey(aRow);
            if (sNext.has(sKey)) sNext.delete(sKey);
            else sNext.set(sKey, { kind: aRow.kind, ref: aRow.ref, label: aRow.label });
            return sNext;
        });

    const add = async () => {
        if (!sChosen.size || sBusy) return;
        setBusy(true);
        const sOk = await pOnAdd(Array.from(sChosen.values()));
        setBusy(false);
        if (sOk) pOnClose();
    };

    return (
        <Modal.Root isOpen onClose={pOnClose} className="nb-modal" data-testid="new-board-group-picker" style={{ width: '680px', maxWidth: '94vw', height: 'auto', maxHeight: '88vh' }}>
            <Modal.Header>
                <Modal.Title>{t('group-picker.header.title', { name: pGroup.name })}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <Modal.Content>
                    <div className="nb-form">
                        <div className="nb-picker-tabs" role="tablist" aria-label={t('group-picker.kind.label')}>
                            {TABS.map((aTab) => (
                                <button
                                    type="button"
                                    key={aTab}
                                    role="tab"
                                    aria-selected={sTab === aTab}
                                    data-testid={`new-board-picker-tab-${aTab}`}
                                    onClick={() => {
                                        setTab(aTab);
                                        setQuery('');
                                    }}
                                >
                                    {aTab === 'file' ? t('group-picker.files-folders.label') : t(`group-kind.${aTab}.many.label`)}
                                </button>
                            ))}
                        </div>
                        {/* One fixed-height line on every tab, so switching tabs never moves the dialog. */}
                        {sTab === 'file' ? (
                            <nav className="nb-crumbs" aria-label={t('group-kind.folder.one.label')} data-testid="crumbs">
                                <button type="button" data-testid="crumb-root" onClick={() => setDir('/')}>
                                    {t('group-kind.file.many.label')}
                                </button>
                                {sCrumbs.map((aPart, aIndex) => (
                                    <span key={aIndex}>
                                        <span aria-hidden="true">/</span>
                                        <button
                                            type="button"
                                            data-testid={`crumb-${encodeURIComponent('/' + sCrumbs.slice(0, aIndex + 1).join('/') + '/')}`}
                                            onClick={() => setDir('/' + sCrumbs.slice(0, aIndex + 1).join('/') + '/')}
                                        >
                                            {aPart}
                                        </button>
                                    </span>
                                ))}
                            </nav>
                        ) : (
                            <p className="nb-crumbs nb-picker-count">
                                {sRows ? t('group-picker.count.label', { count: sRows.length, kind: t(`group-kind.${sTab}.${sRows.length === 1 ? 'one' : 'many'}.label`).toLowerCase() }) : ' '}
                            </p>
                        )}
                        <input
                            className="nb-input"
                            type="search"
                            value={sQuery}
                            placeholder={sTab === 'file' ? t('group-picker.filter-folder.label') : t('group-picker.search-kind.label', { kind: t(`group-kind.${sTab}.many.label`).toLowerCase() })}
                            onChange={(aEvent) => setQuery(aEvent.target.value)}
                            onKeyDown={(aEvent) => {
                                // Escape clears the search first (as in the widget panel) and goes no further, so the
                                // dialog stays open with what was picked. An empty search lets it close.
                                if (aEvent.key === 'Escape' && sQuery) {
                                    aEvent.stopPropagation();
                                    setQuery('');
                                }
                            }}
                            ref={sSearchRef}
                            autoFocus
                            data-testid="search"
                            aria-label={t('group-picker.search.label')}
                        />
                        <div className="nb-list nb-picker-list" role="listbox" aria-multiselectable="true">
                            {sError !== undefined ? <p className="nb-empty">{sError ?? t('group-picker.load-error.error')}</p> : null}
                            {sError === undefined && !sRows ? <p className="nb-empty">{t('group-picker.loading.label')}</p> : null}
                            {sError === undefined && sRows && !sVisible.length ? (
                                <p className="nb-empty">{sTerm ? t('group-picker.no-match.label', { query: sQuery }) : sTab === 'file' ? t('group-picker.empty-folder.label') : t('group-picker.empty-kind.label', { kind: t(`group-kind.${sTab}.many.label`).toLowerCase() })}</p>
                            ) : null}
                            {sVisible.map((aRow) => {
                                const sKey = itemKey(aRow);
                                const sAlready = sInGroup.has(sKey);
                                const sChecked = sAlready || sChosen.has(sKey);
                                return (
                                    <div key={sKey} className={`nb-list-row nb-picker-row${sAlready ? ' is-in' : ''}`} role="option" aria-selected={sChecked} data-testid={`row-${encodeURIComponent(sKey)}`}>
                                        <input type="checkbox" data-testid="select" aria-label={t('group-picker.select.label', { name: aRow.label })} checked={sChecked} disabled={sAlready} onChange={() => toggle(aRow)} />
                                        <GroupItemIcon pKind={aRow.kind} pRef={aRow.ref} />
                                        {aRow.kind === 'folder' ? (
                                            <button type="button" className="nb-list-name nb-folder-link" data-testid="open-folder" title={t('group-picker.open-folder.label')} onClick={() => openFolder(aRow.ref + '/')}>
                                                {aRow.label}/
                                            </button>
                                        ) : (
                                            <span className="nb-list-name" onClick={() => !sAlready && toggle(aRow)}>
                                                {aRow.label}
                                                {resourceDetail(aRow, t) ? <small>{resourceDetail(aRow, t)}</small> : null}
                                            </span>
                                        )}
                                        <span className="nb-list-side">{sAlready ? t('group-picker.in-group.label') : aRow.kind === 'folder' ? t('group-kind.folder.one.label') : ''}</span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </Modal.Content>
            </Modal.Body>
            <Modal.Footer>
                <span className="nb-footer-note">{sChosen.size ? t('group-picker.selected.label', { count: sChosen.size }) : t('group-picker.nothing-selected.label')}</span>
                <Modal.Cancel onClick={pOnClose} />
                <Modal.Confirm data-testid="new-board-picker-add" onClick={add} disabled={!sChosen.size} loading={sBusy}>
                    {sChosen.size ? t('group-picker.add-count.label', { count: sChosen.size }) : t('group-widget.add.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
