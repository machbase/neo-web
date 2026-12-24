import { memo, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useScheme } from '@/design-system/theme';
import { INTAKE_STILL, drawIntake } from './intake';
import styles from './Home.module.scss';

/** The second the drawing starts at: the table is full already. */
const START = 8;

/**
 * The banner's drawing, in the colors of the scheme in use (what it shows: intake.ts). Decoration only. Its clock
 * runs only while it is on screen: a covered window has no frames, and a hidden tab or a banner scrolled away stops
 * it. With reduced motion it is one still picture.
 */
export const IntakeArt = memo(function IntakeArt() {
    const { t } = useTranslation();
    const sRef = useRef<HTMLCanvasElement>(null);
    const sSecond = useRef(START);
    const sLight = useScheme() === 'light';
    const sRecent = t('workspace.home.banner-recent.label');

    useEffect(() => {
        const sCanvas = sRef.current;
        const x = sCanvas?.getContext('2d');
        if (!sCanvas || !x) return;
        const sReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
        let sFrame = 0;
        let sLast = 0;
        let sSeen = false;
        let sGone = false;
        let sDensity: MediaQueryList | undefined;

        const paint = () => {
            const { clientWidth, clientHeight } = sCanvas;
            if (sGone || !clientWidth || !clientHeight) return;
            const sRatio = window.devicePixelRatio || 1;
            const sWidth = Math.round(clientWidth * sRatio);
            const sHeight = Math.round(clientHeight * sRatio);
            if (sCanvas.width !== sWidth || sCanvas.height !== sHeight) {
                sCanvas.width = sWidth;
                sCanvas.height = sHeight;
            }
            x.setTransform(sRatio, 0, 0, sRatio, 0, 0);
            drawIntake(x, clientWidth, clientHeight, sReduced.matches ? INTAKE_STILL : sSecond.current, sReduced.matches, sRecent, sLight);
        };
        const tick = (aNow: number) => {
            sSecond.current += Math.min(0.1, (aNow - sLast) / 1000);
            sLast = aNow;
            paint();
            sFrame = requestAnimationFrame(tick);
        };
        const update = () => {
            cancelAnimationFrame(sFrame);
            paint();
            if (!sSeen || sReduced.matches) return;
            sLast = performance.now();
            sFrame = requestAnimationFrame(tick);
        };

        // another screen's density, or a zoom that leaves the size as it is: the still drawing is drawn for it again
        const watchDensity = () => {
            sDensity?.removeEventListener('change', watchDensity);
            sDensity = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
            sDensity.addEventListener('change', watchDensity);
            paint();
        };

        const sView = new IntersectionObserver((aEntries) => {
            sSeen = aEntries[aEntries.length - 1].isIntersecting;
            update();
        });
        const sSize = new ResizeObserver(paint);
        sView.observe(sCanvas);
        sSize.observe(sCanvas);
        sReduced.addEventListener('change', update);
        watchDensity();
        void document.fonts.ready.then(paint);
        return () => {
            sGone = true;
            cancelAnimationFrame(sFrame);
            sView.disconnect();
            sSize.disconnect();
            sReduced.removeEventListener('change', update);
            sDensity?.removeEventListener('change', watchDensity);
        };
    }, [sRecent, sLight]);

    return <canvas ref={sRef} className={styles.intake} aria-hidden="true" data-testid="home-banner-art" />;
});
