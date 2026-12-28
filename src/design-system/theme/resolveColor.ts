// A CSS colour value — a `var(--neo-…, …)` included — as the hex the browser resolves it to.
//
// For the places that take colours as data rather than as CSS: Monaco's `defineTheme` accepts
// `#rrggbb[aa]` and nothing else, so `var(--neo-bg-secondary, #252525)` has to become what the
// current theme makes of it.

const toHex = (aChannel: number) => Math.max(0, Math.min(255, Math.round(aChannel))).toString(16).padStart(2, '0');

/**
 * `rgb(1, 2, 3)` / `rgba(1, 2, 3, 0.5)` / `rgb(1 2 3 / 50%)` → `#010203[80]`; also
 * `color(srgb 0.1 0.2 0.3 / 0.5)`, which is how browsers compute a `color-mix()`. Anything else →
 * undefined.
 */
export const rgbToHex = (aRgb: string): string | undefined => {
    const sSrgb = /^color\(srgb\s+([^)]*)\)$/i.exec(aRgb.trim());
    const sMatch = sSrgb ?? /^rgba?\(([^)]*)\)$/i.exec(aRgb.trim());
    if (!sMatch) return undefined;
    const sParts = sMatch[1].split(/[\s,/]+/).filter(Boolean);
    if (sParts.length < 3) return undefined;
    const sRgb = sParts.slice(0, 3).map((aPart) => Number(aPart) * (sSrgb ? 255 : 1));
    if (sRgb.some(Number.isNaN)) return undefined;
    const sAlphaText = sParts[3];
    const sAlpha = sAlphaText === undefined ? 1 : sAlphaText.endsWith('%') ? parseFloat(sAlphaText) / 100 : parseFloat(sAlphaText);
    return `#${sRgb.map(toHex).join('')}${sAlpha < 1 ? toHex(sAlpha * 255) : ''}`;
};

/**
 * `aValue` resolved against the document's current variables, as hex. `aFallback` when the
 * browser cannot resolve it (no DOM, an invalid value). `aWithin`: as an element there sees it.
 */
export const resolveCssColor = (aValue: string, aFallback: string, aWithin?: Element | null): string => {
    if (typeof document === 'undefined' || !document.body) return aFallback;
    const sProbe = document.createElement('span');
    sProbe.style.display = 'none';
    sProbe.style.color = aValue;
    if (!sProbe.style.color) return aFallback;
    (aWithin ?? document.body).appendChild(sProbe);
    const sResolved = getComputedStyle(sProbe).color;
    sProbe.remove();
    return rgbToHex(sResolved) ?? aFallback;
};

/** `resolveCssColor` for what is drawn on the workspace's page, whose ground is its sheet's (Home.scss). */
export const resolvePageColor = (aValue: string, aFallback: string): string => resolveCssColor(aValue, aFallback, document.querySelector('.sheet--page'));

/**
 * `resolveCssColor` for ECharts: `#rrggbbaa` comes back as `rgba()`, which every ECharts version
 * reads (zrender's hex parser is not relied on for alpha).
 */
export const resolveEchartsColor = (aValue: string, aFallback: string): string => {
    const sHex = resolveCssColor(aValue, aFallback);
    if (!/^#[0-9a-f]{8}$/i.test(sHex)) return sHex;
    const [r, g, b, a] = [1, 3, 5, 7].map((i) => parseInt(sHex.slice(i, i + 2), 16));
    return `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 100) / 100})`;
};
