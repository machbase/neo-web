export function closePkgView(name: string, open: string[], active: string | null) {
    return {
        open: open.includes(name) ? open.filter(item => item !== name) : open,
        active: active === name ? null : active,
    };
}
