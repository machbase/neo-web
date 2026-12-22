import { createElement, type CSSProperties, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import {
    Delete,
    Download,
    GearFill,
    GoArrowBoth,
    LuTimerReset,
    PiHighlighterLight,
    PiSelectionPlusBold,
    Refresh,
    TbTimezone,
    VscNote,
} from '@/assets/icons/Icon';

export const PanelActionKey = {
    TOGGLE_RAW: 'TOGGLE_RAW',
    TOGGLE_HIGHLIGHT: 'TOGGLE_HIGHLIGHT',
    TOGGLE_ANNOTATION: 'TOGGLE_ANNOTATION',
    TOGGLE_DRAG_SELECT: 'TOGGLE_DRAG_SELECT',
    SET_GLOBAL_RANGE: 'SET_GLOBAL_RANGE',
    REFRESH_DATA: 'REFRESH_DATA',
    REFRESH_RANGE: 'REFRESH_RANGE',
    EXPAND_FULL_RANGE: 'EXPAND_FULL_RANGE',
    TOGGLE_EDIT: 'TOGGLE_EDIT',
    OPEN_EXPORT_CSV: 'OPEN_EXPORT_CSV',
    OPEN_DELETE_CONFIRM: 'OPEN_DELETE_CONFIRM',
} as const;

export type PanelActionKey =
    (typeof PanelActionKey)[keyof typeof PanelActionKey];

export type PanelActionState = {
    active: readonly PanelActionKey[];
    disabled: readonly PanelActionKey[];
};

export type PanelActionDescriptor = {
    key: PanelActionKey;
    label: string;
    tooltip?: string;
    icon: ReactNode;
    active?: boolean;
    disabled?: boolean;
    className?: string;
    buttonStyle?: CSSProperties;
    contextLabel?: string;
    showInMoreMenu?: boolean;
    showInExtraMenu?: boolean;
    showInContextMenu?: boolean;
};

export function buildPanelActions(
    { active, disabled }: PanelActionState,
    t: TFunction,
    includeExportCsv = false,
): PanelActionDescriptor[] {
    return [
        {
            key: PanelActionKey.TOGGLE_RAW,
            label: active.includes(PanelActionKey.TOGGLE_RAW)
                ? t('panel-actions.raw-disable.label')
                : t('panel-actions.raw-enable.label'),
            icon: createElement('span', { className: 'panel-header__raw-label' }, 'RAW'),
            active: active.includes(PanelActionKey.TOGGLE_RAW),
            className: 'panel-header__action--raw',
            buttonStyle: fixedButtonSize(34),
            showInContextMenu: true,
        },
        {
            key: PanelActionKey.TOGGLE_HIGHLIGHT,
            label: t('panel-actions.highlight.label'),
            tooltip: t('panel-actions.highlight.hint'),
            icon: createElement(PiHighlighterLight, { size: 16 }),
            active: active.includes(PanelActionKey.TOGGLE_HIGHLIGHT),
            showInExtraMenu: true,
        },
        {
            key: PanelActionKey.TOGGLE_ANNOTATION,
            label: t('panel-actions.annotation.label'),
            tooltip: t('panel-actions.annotation.hint'),
            icon: createElement(VscNote, { size: 15 }),
            active: active.includes(PanelActionKey.TOGGLE_ANNOTATION),
            showInExtraMenu: true,
        },
        {
            key: PanelActionKey.TOGGLE_DRAG_SELECT,
            label: t('panel-actions.select-range.label'),
            contextLabel: active.includes(PanelActionKey.TOGGLE_DRAG_SELECT)
                ? t('panel-actions.select-disable.label')
                : t('panel-actions.select-enable.label'),
            tooltip: t('panel-actions.select.hint'),
            icon: createElement(PiSelectionPlusBold, { size: 18 }),
            active: active.includes(PanelActionKey.TOGGLE_DRAG_SELECT),
            buttonStyle: fixedButtonSize(24),
            showInContextMenu: true,
        },
        {
            key: PanelActionKey.SET_GLOBAL_RANGE,
            label: t('panel-actions.global-range.label'),
            icon: createElement(TbTimezone, { size: 15 }),
            disabled: disabled.includes(PanelActionKey.SET_GLOBAL_RANGE),
            showInExtraMenu: true,
            showInContextMenu: true,
        },
        {
            key: PanelActionKey.REFRESH_DATA,
            label: t('panel-actions.reload.label'),
            icon: createElement(Refresh, { size: 14 }),
            showInExtraMenu: true,
            showInContextMenu: true,
        },
        {
            key: PanelActionKey.REFRESH_RANGE,
            label: t('panel-actions.refresh-range.label'),
            icon: createElement(LuTimerReset, { size: 16 }),
            showInMoreMenu: true,
            showInContextMenu: true,
        },
        {
            key: PanelActionKey.EXPAND_FULL_RANGE,
            label: t('panel-actions.full-range.label'),
            icon: createElement(GoArrowBoth, { size: 15 }),
            showInExtraMenu: true,
            showInContextMenu: true,
        },
        {
            key: PanelActionKey.TOGGLE_EDIT,
            label: active.includes(PanelActionKey.TOGGLE_EDIT)
                ? t('panel-actions.close-editor.label')
                : t('panel-actions.open-editor.label'),
            contextLabel: active.includes(PanelActionKey.TOGGLE_EDIT)
                ? t('panel-actions.close-editor.label')
                : t('panel-actions.edit-panel.label'),
            icon: createElement(GearFill, { size: 14 }),
            active: active.includes(PanelActionKey.TOGGLE_EDIT),
            showInContextMenu: true,
        },
        ...(includeExportCsv
            ? [
                  {
                      key: PanelActionKey.OPEN_EXPORT_CSV,
                      label: t('panel-actions.export-csv.label'),
                      icon: createElement(Download, { size: 16 }),
                      showInExtraMenu: true,
                  },
              ]
            : []),
        {
            key: PanelActionKey.OPEN_DELETE_CONFIRM,
            label: t('panel-actions.delete-panel.label'),
            icon: createElement(Delete, { size: 16 }),
            showInMoreMenu: true,
            showInContextMenu: true,
        },
    ];
}

// -------------------- Local --------------------

/** Keeps icon-only header buttons from resizing with their icon. */
function fixedButtonSize(width: number): CSSProperties {
    return { minWidth: width, maxWidth: width, minHeight: 22, maxHeight: 22 };
}
