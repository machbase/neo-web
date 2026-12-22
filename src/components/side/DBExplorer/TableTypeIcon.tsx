import type { IconType } from 'react-icons';
import { LuArrowLeftRight, LuBraces, LuEye, LuScrollText, LuTable2, LuTag, LuZap } from 'react-icons/lu';
import { getTableTypeIconColor } from './utils';

const TABLE_TYPE_ICONS: Readonly<Record<string, IconType>> = {
    tag: LuTag,
    log: LuScrollText,
    transaction: LuArrowLeftRight,
    fixed: LuTable2,
    volatile: LuZap,
    lookup: LuTable2,
    keyValue: LuBraces,
    view: LuEye,
};

/** A table type's icon in its colour: the tree's rows and the type filter's. */
export const TableTypeIcon = ({ pType }: { pType: string }) => {
    const Icon = TABLE_TYPE_ICONS[pType] ?? LuTable2;
    return <Icon size={16} color={getTableTypeIconColor(pType)} />;
};
