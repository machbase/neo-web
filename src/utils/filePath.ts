/**
 * Encode a file path for the /api/files URL: each segment through encodeURIComponent, '/' kept,
 * a leading '/' guaranteed, a trailing '/' preserved and repeated slashes collapsed.
 * The server decodes percent escapes (including %2F), so this round-trips.
 */
export const encodeFilePath = (aPath: string): string => {
    const sRaw = (aPath ?? '').replace(/[\\/]+/g, '/');
    const sTrailing = sRaw.length > 1 && sRaw.endsWith('/');
    const sSegments = sRaw.split('/').filter((aSeg) => aSeg !== '');
    const sBody = sSegments.map((aSeg) => encodeURIComponent(aSeg)).join('/');
    if (!sBody) return '/';
    return '/' + sBody + (sTrailing ? '/' : '');
};

/** A folder path in the form tabs and listings use: leading and trailing '/' (`d` → `/d/`, `/` stays `/`). */
export const toDirPath = (aDir: string): string => {
    const sDir = (aDir ?? '').endsWith('/') ? aDir : (aDir ?? '') + '/';
    return sDir.startsWith('/') ? sDir : '/' + sDir;
};

/**
 * Build a /api/files URL. The path is segment-encoded (see encodeFilePath); `aQuery` (e.g. `?filter=*.sql`,
 * `?recursive=true`) is appended as-is, because encoding it would turn '?' into %3F and make it part of the name.
 */
export const buildFilesUrl = (aPath: string, aQuery?: string): string => `/api/files${encodeFilePath(aPath)}${aQuery ?? ''}`;

/**
 * The share-link rule used where a link is made (ShareModal) and where it is
 * opened (/view DashboardView, public-dashboard DashboardView): a name or path whose last segment ends in `.dsh`
 * (any case) is kept as is, anything else gets `.dsh` appended. Links now carry the real file name (`d/X.DSH`,
 * `v1.2.dsh`); links made before carry the stem (`d/x`) and keep working. No `split('.')[0]` + lower-case `.dsh`
 * rebuild: that broke `X.DSH` (404 on case-sensitive servers) and cut `v1.2.dsh` to `v1`.
 */
export const toDshPath = (aNameOrPath: string): string => {
    const sLast = (aNameOrPath ?? '').split('/').at(-1) ?? '';
    const sDot = sLast.lastIndexOf('.');
    return sDot > 0 && sLast.slice(sDot + 1).toLowerCase() === 'dsh' ? aNameOrPath : aNameOrPath + '.dsh';
};

/**
 * A board path as it goes into a share link or the public board's file request: the share-link name
 * (toDshPath), segment-encoded. A name holding `#` or `?` used to end the path there, so the link
 * asked for another file (`d#1.dsh` → `d.dsh`) and showed "404 not found file name" (#1563).
 */
export const toDshUrlPath = (aNameOrPath: string): string => encodeFilePath(toDshPath(aNameOrPath));

// Legacy links may be padded text or omit the extension. Only a complete
// filename can have a literal leading space. Anchor it before openBoard trims
// the input, without changing what is stored in the dashboard.
export function exactBoardLink(path: string): string {
    const link = readBoardFilePath(path);
    if (!link || link === path) return path;
    return toDshPath(path) === path && !link.startsWith('/') ? '/' + path : link;
}

/** Validate a logical dashboard filename before passing it to a router or the file API. */
export function readBoardFilePath(input: unknown, options?: { trim?: boolean }): string | undefined {
    if (typeof input !== 'string') return undefined;
    // Trimming whitespace must not hide a control character. The Unicode-mode range
    // matches lone surrogates only: paired characters such as emoji are valid names.
    if (/\p{Cc}/u.test(input) || /[\uD800-\uDFFF]/u.test(input)) return undefined;
    const trimmed = input.trim();
    if (!trimmed) return undefined;
    const path = options?.trim === false ? input : trimmed;
    let candidate = trimmed;
    // Ordinary file links are decoded at most once per layer. Bound validation work on nested escapes.
    for (let depth = 0; candidate && depth < 5; depth++) {
        if (candidate.startsWith('//') || candidate.endsWith('/') || candidate.includes('\\')
            || /^\/?[a-z][a-z0-9+.-]*:/i.test(candidate) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(candidate)) return undefined;
        // Validate encoded separators and dot segments as well. Keep the original spelling for the actual URL.
        const decoded = candidate.replace(/(?:%[\da-f]{2})+/gi, bytes => {
            try { return decodeURIComponent(bytes); } catch {
                // A literal percent filename may contain invalid UTF-8 next to an encoded path separator.
                return bytes.replace(/%([0-7][\da-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
            }
        });
        if (decoded === candidate) return path;
        if (/\p{Cc}/u.test(decoded)) return undefined;
        candidate = decoded.trim();
    }
    return undefined;
}

/**
 * The link that runs a saved file on the server (`/db/tql/<path>`), as the TQL and HTML editors copy
 * and open it. Segment-encoded like the share link: a `#` or `?` in a name cut the link short (#1565).
 */
export const toTqlFileUrlPath = (aPath: string): string => '/db/tql' + encodeFilePath(aPath);

/** Segment-aware relocation shared by tree paths and observed file aliases. */
export const relocateFilePath = (path: string, source: string, destination: string): string | null => {
    const from = source.replace(/\/$/, ''), to = destination.replace(/\/$/, '');
    return path === from ? to : path.startsWith(from + '/') ? to + path.slice(from.length) : null;
};
