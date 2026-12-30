import { fetchBlockTimeMinMax } from '@/api/repository/machiot';
import { createBlockBaseMinMaxFetcher, createBoardTimeMinMaxFetcher } from '@/utils/dashboardBaseMinMax';

export const fetchBoardTimeMinMax = createBoardTimeMinMaxFetcher(fetchBlockTimeMinMax);

/**
 * Fetches the full data extent (MIN/MAX) of a dashboard block's base column.
 * For a distance (numeric base) block this is [first, last] in the column's own unit;
 * for a datetime block it is the time min/max in ms. Returns undefined when unavailable.
 *
 * The editor's transport. The public dashboard has its own — see
 * `src/public-dashboard/utils/dashboardBaseMinMax.ts`.
 */
export const fetchBlockBaseMinMax = createBlockBaseMinMaxFetcher((block, names) => fetchBlockTimeMinMax(block, names));
