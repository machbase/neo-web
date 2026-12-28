import { act, render, screen } from '@testing-library/react';
import { IntakeArt } from './IntakeArt';
import { INTAKE_STILL, drawIntake, lightColor } from './intake';

/** A 2D context that keeps the texts it is asked to draw. */
const fakeContext = () => {
    const sTexts: string[] = [];
    const sGradient = { addColorStop: () => undefined };
    const x = new Proxy({} as Record<string, unknown>, {
        get: (aTarget, aKey: string) => {
            if (aKey === 'fillText') return (aText: string) => sTexts.push(aText);
            if (aKey === 'measureText') return (aText: string) => ({ width: aText.length * 7 });
            if (aKey === 'createLinearGradient') return () => sGradient;
            return aTarget[aKey] ?? (() => undefined);
        },
    });
    return { x: x as unknown as CanvasRenderingContext2D, texts: sTexts };
};

const draw = (aWidth: number, aSecond = INTAKE_STILL, aStill = true) => {
    const { x, texts } = fakeContext();
    drawIntake(x, aWidth, 164, aSecond, aStill, 'Recent values');
    return texts;
};

it('drops the chart, then everything, as it gets narrower', () => {
    expect(draw(940)).toEqual(expect.arrayContaining(['NAME', 'TIME', 'VALUE', 'Recent values']));
    expect(draw(770)).toContain('Recent values');
    expect(draw(769)).toContain('VALUE');
    expect(draw(769)).not.toContain('Recent values');
    expect(draw(350)).toContain('VALUE');
    expect(draw(349)).toEqual([]);
});

it('puts a reading in the table each second, with its own time', () => {
    const sNewest = (aSecond: number) => draw(940, aSecond).filter((aText) => /^14:20:\d\d$/.test(aText));
    expect(sNewest(9.4)).toContain('14:20:09');
    expect(sNewest(9.4)).not.toContain('14:20:10');
    expect(sNewest(10.4)).toContain('14:20:10');
});

it('turns the lightness of a color over for the light scheme', () => {
    expect(lightColor('#fff')).toBe('rgba(0,0,0,1)');
    expect(lightColor('#5b9dff')).toBe('rgba(0,66,164,1)');
    expect(lightColor('#8b95a3')).toBe('rgba(92,102,116,1)');
    expect(lightColor('rgba(47,127,220,0.3)')).toBe('rgba(35,115,208,0.3)');
    expect(lightColor(`rgba(47,127,220,${3e-8})`)).toBe('rgba(35,115,208,3e-8)');
});

describe('its clock', () => {
    const sObserve = window.IntersectionObserver;
    const sMatch = window.matchMedia;
    const sContext = HTMLCanvasElement.prototype.getContext;
    let sReduced = false;
    let seen: (aSeen: boolean) => void;
    let sFrames: Map<number, FrameRequestCallback>;
    let sTexts: string[];

    beforeEach(() => {
        sReduced = false;
        sFrames = new Map();
        let sId = 0;
        jest.spyOn(window, 'requestAnimationFrame').mockImplementation((aRun) => (sFrames.set(++sId, aRun), sId));
        jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((aId) => void sFrames.delete(aId));
        window.matchMedia = jest.fn(() => ({ matches: sReduced, addEventListener: jest.fn(), removeEventListener: jest.fn() })) as never;
        window.IntersectionObserver = class {
            constructor(aRun: IntersectionObserverCallback) {
                seen = (aSeen) => aRun([{ isIntersecting: aSeen } as IntersectionObserverEntry], this as never);
            }
            observe() {}
            disconnect() {}
        } as never;
        Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } });
        jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(940);
        jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(164);
        const sFake = fakeContext();
        sTexts = sFake.texts;
        HTMLCanvasElement.prototype.getContext = (() => sFake.x) as never;
    });
    afterEach(() => {
        jest.restoreAllMocks();
        window.IntersectionObserver = sObserve;
        window.matchMedia = sMatch;
        HTMLCanvasElement.prototype.getContext = sContext;
        Reflect.deleteProperty(document, 'fonts');
    });
    const setup = async () => {
        const sView = render(<IntakeArt />);
        await act(async () => undefined);
        return sView;
    };

    it('runs only while the banner is on screen', async () => {
        const { unmount } = await setup();
        expect(screen.getByTestId('home-banner-art')).toHaveAttribute('aria-hidden', 'true');
        expect(sFrames.size).toBe(0);
        seen(true);
        expect(sFrames.size).toBe(1);
        seen(false);
        expect(sFrames.size).toBe(0);
        seen(true);
        unmount();
        expect(sFrames.size).toBe(0);
    });

    it('is one still picture with reduced motion', async () => {
        sReduced = true;
        await setup();
        sTexts.length = 0;
        seen(true);
        expect(sFrames.size).toBe(0);
        expect(sTexts).toContain('14:20:12');
    });

    it('draws the still picture again for another density, and stops asking once it is gone', async () => {
        sReduced = true;
        const sAsked: { query: string; change?: () => void }[] = [];
        window.matchMedia = ((aQuery: string) => {
            const sOne: (typeof sAsked)[number] = { query: aQuery };
            sAsked.push(sOne);
            return { matches: true, addEventListener: (_: string, aRun: () => void) => (sOne.change = aRun), removeEventListener: () => delete sOne.change };
        }) as never;
        const { unmount } = await setup();
        const sCanvas = screen.getByTestId<HTMLCanvasElement>('home-banner-art');
        expect(sCanvas.width).toBe(940);

        const sRatio = window.devicePixelRatio;
        window.devicePixelRatio = 2;
        sAsked.find((aOne) => aOne.query === '(resolution: 1dppx)')?.change?.();
        expect(sCanvas.width).toBe(1880);
        expect(sAsked.filter((aOne) => aOne.change).map((aOne) => aOne.query)).toEqual(['(prefers-reduced-motion: reduce)', '(resolution: 2dppx)']);
        unmount();
        expect(sAsked.filter((aOne) => aOne.change)).toEqual([]);
        window.devicePixelRatio = sRatio;
    });
});
