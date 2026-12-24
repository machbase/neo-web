/**
 * A tag's colour, by its place among the picked ones: deeper on the light screen (design-system/global.scss). A canvas asks for it
 * resolved (resolveEchartsColor). The first three are the monitoring charts' lines too (monitor/chartOption.ts).
 */
export const TAG_COLORS = ['var(--series-1, #6f93ff)', 'var(--series-2, #1fa99a)', 'var(--series-3, #d97a2b)', 'var(--series-4, #cc44c4)'] as const;
