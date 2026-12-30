// BrowserRouter supplies a basename-relative, still encoded pathname. Never feed a
// decoded splat back to decodeURIComponent (a literal "%2F" is a valid filename).
export function boardRoute(pathname: string) {
    const [head, ...tail] = pathname.replace(/^\//, '').split('/');
    let segment: string;
    try {
        segment = decodeURIComponent(head);
    } catch {
        return { kind: 'other' } as const;
    }
    const kind = segment === 'board' ? 'board' : segment.toLowerCase() === 'view' ? 'view' : 'other';
    if (kind === 'other') return { kind } as const;
    try {
        return { kind, path: tail.map(decodeURIComponent).join('/') } as const;
    } catch {
        return { kind: 'invalid' } as const;
    }
}

export const browserBoardRoute = (pathname: string) => boardRoute(pathname.replace(/^\/web\/ui(?=\/|$)/i, ''));
export const isRpcProbeRoute = (pathname: string) => /^\/rpcprobe\/?$/i.test(pathname);
