import { memo } from 'react';
import styles from './Home.module.scss';

// The banner's line drawing (the mockup's wave, neo-web-1610-시안소스/v3 pages.js WAVE): 44 lines folding
// over each other. Decoration only, not data. The lines take the accent through the stylesheet.

const LINES = 44;

const PATHS = Array.from({ length: LINES }, (_, i) => {
    const s = i / (LINES - 1);
    let sPath = '';
    for (let x = 0; x <= 640; x += 8) {
        const t = x / 640;
        const e = Math.exp(-(((t - 0.5) / 0.26) ** 2));
        const e2 = Math.exp(-(((t - 0.72) / 0.2) ** 2));
        const y = 92 - e * 62 * Math.sin(t * 7.2 + s * 2.6) - e2 * (s - 0.5) * 70 - (1 - e) * (s - 0.5) * 6;
        sPath += (x ? 'L' : 'M') + x + ' ' + y.toFixed(1);
    }
    return sPath;
});

export const Relief = memo(function Relief() {
    return (
        <svg className={styles.relief} viewBox="0 0 640 180" preserveAspectRatio="none" aria-hidden="true">
            {PATHS.map((aPath, i) => (
                <path key={i} d={aPath} vectorEffect="non-scaling-stroke" />
            ))}
        </svg>
    );
});
