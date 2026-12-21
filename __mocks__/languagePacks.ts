import { buildPacks, normalizePackBase } from '../scripts/languagePacks';

export const baseUrl = normalizePackBase('/web/ui');
export const { manifest } = buildPacks(process.cwd());
