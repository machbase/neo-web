import { WINDOWS_DEVICE } from '@/extensions/types';

// Git indexes and archive member names retain spellings that a case-insensitive
// checkout would otherwise collapse before readdir can observe them.
export const SOURCE_NAMES = `
function checkSourceNames(paths) {
    const spellings = new Map();
    for (const path of paths) {
        let prefix = "";
        for (const segment of path.split("/").filter(Boolean)) {
            if (segment === ".") continue;
            if (${WINDOWS_DEVICE}.test(segment) || /[. ]$/.test(segment)) throw Error("Unsafe release name: " + segment);
            prefix += "/" + segment;
            const folded = prefix.toLowerCase();
            if (spellings.has(folded) && spellings.get(folded) !== prefix) throw Error("Case collision: " + prefix);
            spellings.set(folded, prefix);
        }
    }
}
`;
