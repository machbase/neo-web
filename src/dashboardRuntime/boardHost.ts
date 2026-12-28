import type { ExtensionPanelTime, ExtensionTimeRange } from '@/extensions/base/types';

export type BoardRange = ExtensionTimeRange;
export type SeekListener = Parameters<ExtensionPanelTime['onSeek']>[0];
