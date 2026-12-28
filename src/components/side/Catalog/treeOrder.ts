import type { CatalogTable } from '@/api/repository/catalog';
import { buildDatabaseNodeList, TableTypeOrderList } from '@/components/side/DBExplorer/utils';
import { isCurUserEqualAdmin } from '@/utils';
import { getDatabases } from '@/utils/currentDatabaseState';

const TYPES: Partial<Record<CatalogTable['kind'], string>> = { KV: 'keyValue' };
/** A table's type as the Database tree names it. */
export const treeTypeOf = (aKind: CatalogTable['kind']) => TYPES[aKind] ?? aKind.toLowerCase();

const placeIn = (aList: readonly string[], aName: string) => {
    const sAt = aList.indexOf(aName);
    return sAt < 0 ? aList.length : sAt;
};
export const byType = (a: CatalogTable['kind'], b: CatalogTable['kind']) => placeIn(TableTypeOrderList, treeTypeOf(a)) - placeIn(TableTypeOrderList, treeTypeOf(b));

/** The tables in the order the Database tree has them: databases, accounts, types and, in a type, names as the server sorts them. */
export const inTreeOrder = (aTables: readonly CatalogTable[]): CatalogTable[] => {
    const sByName = [...aTables].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const sDatabases = buildDatabaseNodeList({ catalogue: getDatabases(), connectable: [], tableRowDbNames: sByName.map(({ database }) => database) });
    const sUsers = [...new Set([...(isCurUserEqualAdmin() ? ['SYS'] : []), ...sByName.map(({ user }) => user)])];
    return sByName.sort(
        (a, b) => placeIn(sDatabases, a.database) - placeIn(sDatabases, b.database) || placeIn(sUsers, a.user) - placeIn(sUsers, b.user) || byType(a.kind, b.kind),
    );
};
