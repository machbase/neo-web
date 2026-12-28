import { convertDashboardMinMaxRows } from './dashboardBlockColumns';
import { blockTimeSource, boardTimeSources, type BlockNameFilter, type BlockTimeSource, type ExtentRows } from './dashboardTimeMinMax';

/** Reads a block's raw time extent, mounted or not. See `createBlockTimeMinMaxFetcher`. */
type BlockTimeMinMaxFetcher = (aBlock: any, aCustomTag?: BlockNameFilter, mode?: 'board') => Promise<ExtentRows>;

export const blockBaseSource = (block: any, keys: readonly string[]) =>
    block?.table ? blockTimeSource(block, keys, true) : undefined;

async function readBlockExtent(source: BlockTimeSource | undefined, fetchRows: BlockTimeMinMaxFetcher) {
    if (!source) return;
    const { block, names } = source;
    const rows = await fetchRows(block, names);
    return Array.isArray(rows) ? convertDashboardMinMaxRows(rows, block) : undefined;
}

/** The board follows its first usable time source. Numeric axes resolve separately. */
export const createBoardTimeMinMaxFetcher = (fetchRows: BlockTimeMinMaxFetcher) =>
    async (panels: readonly any[], reportEmpty?: 'reportEmpty', keys: readonly string[] = []) => {
        for (const { source } of boardTimeSources(panels, keys)) {
            if (!source) break;
            const { block, names } = source;
            const rows = await fetchRows(block, names, 'board');
            if (rows === 'distance') continue;
            if (rows === 'empty') break;
            return convertDashboardMinMaxRows(rows, block);
        }
        // Measurement-only callers must never receive a synthetic extent.
        return reportEmpty ? 'empty' as const : undefined;
    };

/**
 * Builds the "full data extent of a block's base column" reader over a given transport.
 *
 * The *logic* is one thing — when it is worth asking at all, how the rows convert — but the
 * transport is not: the editor talks to `/web/api/query` with the session's bearer token, while
 * the public dashboard is unauthenticated and goes to `/db/query`. A public board that borrowed
 * the editor's fetcher got a 401 and no extent, which on a distance axis means the `first`/`last`
 * edges cannot be resolved and the panel silently falls back to the whole range.
 *
 * Choosing between the ordinary and the mounted query — and awaiting the catalogue that decision
 * needs — is the injected fetcher's job, so this function no longer has to know about either.
 */
export const createBlockBaseMinMaxFetcher =
    (aFetchBlockTimeMinMax: BlockTimeMinMaxFetcher) =>
    async (aBlock: any, keys: readonly string[] = []) => readBlockExtent(blockBaseSource(aBlock, keys), aFetchBlockTimeMinMax);
