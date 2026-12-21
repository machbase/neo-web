import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from '@/design-system/components';
import { accountKey } from '../layout/newTabStorage';
import { Group, GROUP_CAPTION_MAX, GROUP_COLORS, GroupItem, GroupVisibility, itemKey, newGroupId } from './groupModel';
import { GroupItemIcon } from './GroupItemIcon';
import { useDialogFocus } from '../useDialogFocus';

interface GroupEditModalProps {
    /** Undefined creates a new group. */
    pGroup?: Group;
    pMissing?: Set<string>;
    pDefaultColor?: string;
    pOnSave: (aGroup: Group, aPreviousVisibility?: GroupVisibility) => Promise<boolean>;
    pOnDelete: (aGroup: Group) => Promise<boolean>;
    pOnClose: () => void;
}

export const GroupEditModal = ({ pGroup, pMissing, pDefaultColor, pOnSave, pOnDelete, pOnClose }: GroupEditModalProps) => {
    const { t } = useTranslation();
    const [sName, setName] = useState(pGroup?.name ?? '');
    const [sCaption, setCaption] = useState(pGroup?.caption ?? '');
    const [sColor, setColor] = useState(pGroup?.color ?? pDefaultColor ?? GROUP_COLORS[0]);
    const [sVisibility, setVisibility] = useState<GroupVisibility>(pGroup?.visibility ?? 'private');
    const [sItems, setItems] = useState<GroupItem[]>(pGroup?.items ?? []);
    const [sConfirmDelete, setConfirmDelete] = useState(false);
    const [sBusy, setBusy] = useState(false);
    useDialogFocus('new-board-group-modal');

    const save = async () => {
        if (!sName.trim() || sBusy) return;
        setBusy(true);
        const sGroup: Group = pGroup
            ? { ...pGroup, name: sName.trim(), caption: sCaption.trim() || undefined, color: sColor, visibility: sVisibility, items: sItems }
            : { id: newGroupId(), name: sName.trim(), caption: sCaption.trim() || undefined, color: sColor, visibility: sVisibility, owner: accountKey(), items: [], updatedAt: Date.now() };
        const sOk = await pOnSave(sGroup, pGroup?.visibility);
        setBusy(false);
        if (sOk) pOnClose();
    };

    return (
        <Modal.Root
            isOpen
            onClose={pOnClose}
            className="nb-modal"
            data-testid="new-board-group-modal"
            style={{ width: '480px', maxWidth: '92vw', height: 'auto', maxHeight: '86vh' }}
            onKeyDown={(aEvent) => {
                if (aEvent.key === 'Enter' && (aEvent.target as HTMLElement).tagName === 'INPUT' && (aEvent.target as HTMLInputElement).type === 'text') save();
            }}
        >
            <Modal.Header>
                <Modal.Title>{t(pGroup ? 'group-edit.edit.label' : 'group-edit.new.label')}</Modal.Title>
                <Modal.Close />
            </Modal.Header>
            <Modal.Body>
                <Modal.Content>
                    <div className="nb-form">
                        <label className="nb-field">
                            <span>{t('group-edit.name.label')}</span>
                            <input className="nb-input" data-testid="name" type="text" autoFocus maxLength={40} value={sName} placeholder={t('group-edit.name.placeholder')} onChange={(aEvent) => setName(aEvent.target.value)} />
                        </label>
                        <label className="nb-field">
                            <span>
                                {t('group-edit.caption.label')} <small className="nb-muted">{t('group-edit.optional.label')}</small>
                            </span>
                            <input
                                className="nb-input"
                                data-testid="caption"
                                type="text"
                                maxLength={GROUP_CAPTION_MAX}
                                value={sCaption}
                                placeholder={t('group-edit.caption.placeholder')}
                                onChange={(aEvent) => setCaption(aEvent.target.value)}
                            />
                        </label>
                        <div className="nb-field">
                            <span>{t('group-edit.color.label')}</span>
                            <div className="nb-swatches" role="radiogroup" aria-label={t('group-edit.color.label')}>
                                {GROUP_COLORS.map((aColor) => (
                                    <button
                                        type="button"
                                        key={aColor}
                                        role="radio"
                                        aria-checked={sColor === aColor}
                                        aria-label={t('group-edit.color-value.label', { color: aColor })}
                                        className="nb-swatch"
                                        style={{ background: aColor }}
                                        onClick={() => setColor(aColor)}
                                    />
                                ))}
                            </div>
                        </div>
                        <div className="nb-field" role="radiogroup" aria-label={t('group-edit.visibility.label')}>
                            <span>{t('group-edit.visibility.label')}</span>
                            <label className={`nb-radio${sVisibility === 'private' ? ' is-checked' : ''}`}>
                                <input type="radio" name="nb-group-visibility" data-testid="visibility-private" checked={sVisibility === 'private'} onChange={() => setVisibility('private')} />
                                <span>
                                    <b>{t('group-edit.private.label')}</b>
                                    <small>{t('group-edit.private.hint', { account: accountKey() })}</small>
                                </span>
                            </label>
                            <label className={`nb-radio${sVisibility === 'shared' ? ' is-checked' : ''}`}>
                                <input type="radio" name="nb-group-visibility" data-testid="visibility-shared" checked={sVisibility === 'shared'} onChange={() => setVisibility('shared')} />
                                <span>
                                    <b>{t('group-edit.shared.label')}</b>
                                    <small>{t('group-edit.shared.hint')}</small>
                                </span>
                            </label>
                        </div>
                        {/* Every shortcut can be taken out here (before, only ones not found could); the thing itself stays where it is. */}
                        {sItems.length ? (
                            <div className="nb-field">
                                <span>
                                    {t('group-edit.shortcuts.label')} <small className="nb-muted">{t('group-edit.shortcuts.hint')}</small>
                                </span>
                                <div className="nb-list nb-list--scroll" data-testid="items">
                                    {sItems.map((aItem) => {
                                        const sMissing = !!pMissing?.has(itemKey(aItem));
                                        return (
                                            <div className={`nb-list-row${sMissing ? ' is-missing' : ''}`} key={itemKey(aItem)} data-testid={`item-${encodeURIComponent(itemKey(aItem))}`}>
                                                <GroupItemIcon pKind={aItem.kind} pRef={aItem.ref} />
                                                <span className="nb-list-name">
                                                    {aItem.label}
                                                    <small>
                                                        {sMissing ? `${t('group-edit.not-found.error')} · ` : ''}
                                                        {t(`group-kind.${aItem.kind}.one.label`)} · {aItem.ref}
                                                    </small>
                                                </span>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    data-testid="remove"
                                                    aria-label={t('group-edit.remove-aria.aria-label', { name: aItem.label })}
                                                    onClick={(aEvent) => {
                                                        // The row goes with its button: focus moves to the next row's Remove (or the last one's).
                                                        const sList = aEvent.currentTarget.closest('[data-testid="items"]');
                                                        const sAt = sItems.findIndex((aOld) => itemKey(aOld) === itemKey(aItem));
                                                        setItems((aList) => aList.filter((aOld) => itemKey(aOld) !== itemKey(aItem)));
                                                        requestAnimationFrame(() => {
                                                            const sButtons = sList?.querySelectorAll<HTMLElement>('[data-testid="remove"]');
                                                            sButtons?.[Math.min(sAt, sButtons.length - 1)]?.focus();
                                                        });
                                                    }}
                                                >
                                                    {t('group-edit.remove.label')}
                                                </Button>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ) : null}
                        {pGroup ? (
                            sConfirmDelete ? (
                                <div className="nb-confirm" role="alert">
                                    <span>
                                        {t(pGroup.visibility === 'shared' ? 'group-edit.delete-confirm-shared.label' : 'group-edit.delete-confirm.body', { name: pGroup.name })}
                                    </span>
                                    <span className="nb-confirm-actions">
                                        <Button size="sm" variant="secondary" onClick={() => setConfirmDelete(false)}>
                                            {t('group-edit.keep.label')}
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="danger"
                                            data-testid="new-board-group-delete-confirm"
                                            onClick={async () => {
                                                setBusy(true);
                                                const sOk = await pOnDelete(pGroup);
                                                setBusy(false);
                                                if (sOk) pOnClose();
                                            }}
                                        >
                                            {t('group-edit.delete.label')}
                                        </Button>
                                    </span>
                                </div>
                            ) : (
                                <div>
                                    <Button size="sm" variant="ghost" className="nb-danger-text" onClick={() => setConfirmDelete(true)}>
                                        {t('group-edit.delete.label')}
                                    </Button>
                                </div>
                            )
                        ) : null}
                    </div>
                </Modal.Content>
            </Modal.Body>
            <Modal.Footer>
                <Modal.Cancel onClick={pOnClose} />
                <Modal.Confirm data-testid="new-board-group-save" onClick={save} disabled={!sName.trim()} loading={sBusy}>
                    {t(pGroup ? 'group-edit.save.label' : 'group-edit.create.label')}
                </Modal.Confirm>
            </Modal.Footer>
        </Modal.Root>
    );
};
