// How a chart's vertical axis writes its round values (#1610): no two of them alike, and none cut off.

/** The page's letters or the browser's: a preview and the screen itself draw the same axis in either. */
const TICK_FONTS = ['sans-serif', 'Pretendard, sans-serif'];
let sInk: CanvasRenderingContext2D | null | undefined;
const widthOf = (aText: string, aSize: number) => {
    if (sInk === undefined) sInk = typeof CanvasRenderingContext2D === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    const sPen = sInk;
    // nowhere to measure: about what a digit and a mark take
    if (!sPen) return [...aText].reduce((aSum, aLetter) => aSum + (/[\d-]/.test(aLetter) ? 0.56 : 0.28), 0) * aSize;
    return Math.max(
        ...TICK_FONTS.map((aFont) => {
            sPen.font = `${aSize}px ${aFont}`;
            return sPen.measureText(aText).width;
        }),
    );
};
/** The plain size to 7 letters; longer ones, or wider than their room, make the whole axis smaller. */
const LONG_TICK = 8;
const SMALL_SIZES = [9, 8, 7];

/** The step between an axis' round values, as ECharts takes it (util/number.ts, nice). The runtime is the server's file and not in the bundle. */
const roundStep = (aStep: number) => {
    const sTen = 10 ** Math.floor(Math.log10(aStep) + 1e-12);
    const sPart = aStep / sTen;
    return (sPart < 1.5 ? 1 : sPart < 2.5 ? 2 : sPart < 4 ? 3 : sPart < 7 ? 5 : 10) * sTen;
};

/** The axis' values, down to the place they are apart by: in full, and as a power of ten. */
const writers = (aStep: number) => {
    const sPlace = Math.floor(Math.log10(aStep) + 1e-9);
    const plain = (aValue: number) => aValue.toLocaleString('en-US', { maximumFractionDigits: Math.min(20, Math.max(0, -sPlace)) }).replace(/^-0$/, '0');
    const powered = (aValue: number) => {
        // zero, but for what the steps to it left over
        if (Math.abs(aValue) < aStep / 2) return '0';
        const sDigits = Math.floor(Math.log10(Math.abs(aValue)) + 1e-9) - sPlace + 1;
        return Number(aValue.toPrecision(Math.min(15, Math.max(1, sDigits)))).toExponential().replace('e+', 'e');
    };
    return { plain, powered };
};
type Write = (aValue: number) => string;

const ticksOf = (aStep: number, aFirst: number, aLast: number) => Array.from({ length: Math.min(50, Math.max(0, aLast - aFirst + 1)) }, (_, i) => (aFirst + i) * aStep);
const isLarge = (aTicks: readonly number[], aSize: number) => aTicks.some((aTick) => Math.abs(aTick) >= aSize);

/** For an axis with ends of its own and `aRoom` px for its letters, all of them in one size. With no size they fit in, `fontSize` is 0: they are not to be drawn. */
export const valueTicks = (aMin: number, aMax: number, aSplit: number, aRoom: number): { formatter: Write; fontSize: number } => {
    const sStep = roundStep((aMax - aMin) / aSplit);
    const sTicks = ticksOf(sStep, Math.ceil(aMin / sStep), Math.floor(aMax / sStep));
    const { plain, powered } = writers(sStep);
    const isShort = (aWrite: Write) => sTicks.every((aTick) => aWrite(aTick).length < LONG_TICK);
    const sizeOf = (aWrite: Write) => {
        const fits = (aSize: number) => sTicks.every((aTick) => widthOf(aWrite(aTick), aSize) <= aRoom);
        return isShort(aWrite) && fits(11) ? 11 : (SMALL_SIZES.find(fits) ?? 0);
    };
    const sPlain = { formatter: plain, fontSize: sizeOf(plain) };
    const sPowered = { formatter: powered, fontSize: sizeOf(powered) };
    if (!isLarge(sTicks, 1e-4) || (isLarge(sTicks, 1e6) && !isLarge(sTicks, 1e7) && isShort(powered))) return sPowered;
    // in full unless that is to be read in smaller letters
    if (isLarge(sTicks, 1e7) || !sPlain.fontSize) return sPowered.fontSize > sPlain.fontSize ? sPowered : sPlain;
    return sPlain;
};

/** For an axis that ECharts ends at round values past `aLow` and `aHigh`, and makes room for: in full until the billions. */
export const roundTicks = (aLow: number, aHigh: number, aSplit: number): Write => {
    // zero alone goes up to 1; another value alone has half of it on either side
    const sHigh = aLow || aHigh ? aHigh : 1;
    const sStep = roundStep((sHigh - aLow || Math.abs(sHigh)) / aSplit);
    const sTicks = ticksOf(sStep, Math.floor(aLow / sStep), Math.ceil(sHigh / sStep));
    const { plain, powered } = writers(sStep);
    if (!isLarge(sTicks, 1e-4)) return powered;
    const longest = (aWrite: Write) => Math.max(...sTicks.map((aTick) => aWrite(aTick).length));
    return isLarge(sTicks, 1e9) && longest(powered) < longest(plain) ? powered : plain;
};
