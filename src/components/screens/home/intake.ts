// What the banner's drawing shows (#1610, the mockup's ban.js): readings that arrive in different formats lose
// their marks and become the table's first row, one a second, and the chart on the right runs on. The readings
// are these twelve and the clock starts at 14:20:00. Nothing comes from the server.

type Kind = 'mark' | 'tag' | 'value' | 'time';
type Piece = readonly [Kind, string];

/** A reading as it arrives: its pieces in order. The time is written in when the line is drawn. */
interface Reading {
    tag: string;
    value: string;
    pieces: readonly Piece[];
}

const reading = (tag: string, value: string, aPieces: (aTag: Piece, aValue: Piece) => Piece[]): Reading => ({
    tag,
    value,
    pieces: aPieces(['tag', tag], ['value', value]),
});
const json = (aTag: string, aValue: string) => reading(aTag, aValue, (t, v) => [['mark', '{"tag":"'], t, ['mark', '","v":'], v, ['mark', '}']]);
const csv = (aTag: string, aValue: string) => reading(aTag, aValue, (t, v) => [t, ['mark', ','], ['time', ''], ['mark', ','], v]);
const mqtt = (aLine: string, aTag: string, aValue: string) => reading(aTag, aValue, (t, v) => [['mark', `mqtt/${aLine}/`], t, ['mark', ' '], v]);
const opcua = (aTag: string, aValue: string) => reading(aTag, aValue, (t, v) => [['mark', 'ns=2;s='], t, ['mark', ' = '], v]);
const serial = (aTag: string, aValue: string, aUnit: string) => reading(aTag, aValue, (t, v) => [['mark', '<'], t, ['mark', '> '], v, ['mark', ` ${aUnit}`]]);
const tabbed = (aTag: string, aValue: string, aUnit: string) => reading(aTag, aValue, (t, v) => [t, ['mark', '\t'], v, ['mark', ` ${aUnit}`]]);

const READINGS: readonly Reading[] = [
    json('motor_01', '2.03'),
    mqtt('line_a', 'temp_04', '71.24'),
    csv('press_01', '6.13'),
    opcua('motor_02', '2.34'),
    serial('current_01', '14.62', 'A'),
    json('motor_03', '2.08'),
    tabbed('press_02', '6.41', 'bar'),
    mqtt('line_b', 'temp_07', '68.90'),
    csv('motor_01', '2.11'),
    opcua('flow_02', '18.35'),
    json('motor_02', '2.52'),
    serial('current_03', '15.07', 'A'),
];

const TURN = Math.PI * 2;
/** How far each waiting line leans, in radians. Neighbours lean alike, so they never touch. */
const LEAN = [0.045, 0.018, -0.024, -0.045, -0.012, 0.026];
/** How far each waiting line stands to the right: fixed, though it looks random. */
const SHIFT = (() => {
    let sSeed = 29;
    return READINGS.map(() => (sSeed = (sSeed * 16807) % 2147483647) / 2147483647).map((aPart) => aPart * 34);
})();
/** The chart's 48 values, over and over, with one bump in them. */
const BUMP = [0.1, 0.22, 0.3, 0.2, 0.08];
const VALUES = Array.from({ length: 48 }, (_, i) => {
    const q = (i / 48) * TURN;
    return 0.5 + 0.24 * Math.sin(q * 2) + 0.12 * Math.sin(q * 5 + 1) + 0.09 * Math.sin(q * 11 + 2) + (BUMP[i - 21] ?? 0);
});

const MONO = '400 11.5px "SF Mono", Menlo, Consolas, monospace';
const SANS = '500 10.5px "Pretendard UI", Pretendard, system-ui, sans-serif';

/** The drawing at its full width; narrower, the chart gives way first, then the lines that arrive. */
const FULL = 940;
const TABLE = 242;
const ROW = 22;
const LINE = 24.5;
/** The first row's top. */
const TOP = 33;

const mod = (a: number, n: number) => ((a % n) + n) % n;
const clamp = (aLow: number, aHigh: number, v: number) => Math.min(aHigh, Math.max(aLow, v));
/** 0 until aFrom, 1 from aTo on, eased between. */
const ease = (aFrom: number, aTo: number, v: number) => {
    const t = clamp(0, 1, (v - aFrom) / (aTo - aFrom));
    return t * t * (3 - 2 * t);
};
const clock = (aSecond: number) => {
    const s = mod(14 * 3600 + 20 * 60 + aSecond, 86400);
    return [s / 3600, (s / 60) % 60, s % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':');
};
const valueAt = (aPlace: number) => {
    const i = Math.floor(aPlace);
    const f = ease(0, 1, aPlace - i);
    return VALUES[mod(i, 48)] * (1 - f) + VALUES[mod(i + 1, 48)] * f;
};

/** Under this width there is no room for the table and a line beside it. */
export const INTAKE_MIN_WIDTH = 350;
/** The second a still drawing shows: the table and the chart are full. */
export const INTAKE_STILL = 12.999;

const sLightColors = new Map<string, string>();
/** The light scheme's color of a dark one: the same hue with its lightness turned over. */
export const lightColor = (aColor: string) => {
    const sKnown = sLightColors.get(aColor);
    if (sKnown) return sKnown;
    // a nearly gone alpha is written 3e-8
    const sHex = aColor.startsWith('#') ? (aColor.length === 4 ? aColor.replace(/[^#]/g, '$&$&') : aColor) : '';
    const [r, g, b, a = 1] = sHex ? [1, 3, 5].map((i) => parseInt(sHex.slice(i, i + 2), 16)) : (aColor.match(/[\d.]+(?:e-\d+)?/g) ?? []).map(Number);
    const sShift = 255 - Math.max(r, g, b) - Math.min(r, g, b);
    const sColor = `rgba(${[r, g, b].map((v) => Math.round(v + sShift)).join(',')},${a})`;
    // the fading ones are new at every frame
    if (sLightColors.size < 400) sLightColors.set(aColor, sColor);
    return sColor;
};

/** Draws the banner at a second. `aStill`: no highlight, no ring, nothing on its way. `aRecent`: the chart's name. */
export const drawIntake = (x: CanvasRenderingContext2D, aWidth: number, aHeight: number, aSecond: number, aStill: boolean, aRecent: string, aLight = false) => {
    const tone = (aColor: string) => (aLight ? lightColor(aColor) : aColor);
    const text = (aColor: string, aText: string, aLeft: number, aMiddle: number) => {
        x.fillStyle = tone(aColor);
        x.fillText(aText, aLeft, aMiddle);
    };
    const textEnd = (aColor: string, aText: string, aRight: number, aMiddle: number) => {
        x.textAlign = 'right';
        text(aColor, aText, aRight, aMiddle);
        x.textAlign = 'left';
    };
    const line = (aLeft: number, aRight: number, y: number) => {
        x.beginPath();
        x.moveTo(aLeft, y);
        x.lineTo(aRight, y);
        x.stroke();
    };
    const round = (aLeft: number, aTop: number, w: number, h: number, r: number | number[]) => {
        x.beginPath();
        x.roundRect(aLeft, aTop, w, h, r);
    };

    x.clearRect(0, 0, aWidth, aHeight);
    if (aWidth < INTAKE_MIN_WIDTH) return;
    x.textBaseline = 'middle';
    x.textAlign = 'left';
    x.lineJoin = x.lineCap = 'round';

    const sMissing = Math.max(0, FULL - aWidth);
    const sChart = sMissing <= 170 ? 276 - sMissing * 0.6 : 0;
    /** The room of the lines that arrive, left of the table. */
    const sRoom = sChart ? 378 - sMissing * 0.4 : Math.min(378, aWidth - 262);
    const sTable = sChart ? aWidth - sChart - 286 : aWidth - 262;
    const sSpread = clamp(0, 1, (sRoom - 200) / 178);
    const sName = sTable + 14;
    const sTime = sName + 92;
    const sValue = sName + 214;
    const sRows = (aHeight - 43) / ROW;
    const sLines = (aHeight - 46) / LINE;
    const sNow = Math.floor(aSecond);
    const sFirstRow = TOP + ROW / 2;

    // the two cards
    const sCard = x.createLinearGradient(0, 0, 0, aHeight);
    sCard.addColorStop(0, aLight ? 'rgba(255,255,255,.92)' : 'rgba(20,24,31,.92)');
    sCard.addColorStop(1, aLight ? 'rgba(255,255,255,.78)' : 'rgba(20,24,31,.72)');
    const card = (aLeft: number, w: number) => {
        x.fillStyle = sCard;
        round(aLeft, 10, w, aHeight - 20, 9);
        x.fill();
        x.strokeStyle = tone('rgba(255,255,255,.08)');
        x.lineWidth = 1;
        round(aLeft + 0.5, 10.5, w - 1, aHeight - 21, 9);
        x.stroke();
    };
    card(sTable, TABLE);
    if (sChart) card(sTable + TABLE + 24, sChart);

    x.font = SANS;
    text('#8b95a3', 'NAME', sName, 23);
    text('#8b95a3', 'TIME', sTime, 23);
    textEnd('#8b95a3', 'VALUE', sValue, 23);

    // the table: it moves down a row to make room, and the row that came in is blue for a moment
    x.save();
    round(sTable, TOP, TABLE, aHeight - 10 - TOP, [0, 0, 9, 9]);
    x.clip();
    x.font = MONO;
    for (let n = sNow - Math.ceil(sRows) - 1; n <= sNow; n++) {
        const sAge = aSecond - n;
        const sAt = n === sNow ? 0 : sNow - n - 1 + ease(0, 0.3, aSecond - sNow);
        const y = sFirstRow + sAt * ROW;
        let sLight = 0;
        if (!aStill && n === sNow) sLight = 0.3 * ease(0.5, 0.7, sAge) * (1 - ease(0.8, 1, sAge) * 0.6);
        if (!aStill && n === sNow - 1) sLight = 0.12 * (1 - ease(0, 1, sAge - 1));
        if (sLight) {
            x.fillStyle = tone(`rgba(47,127,220,${sLight})`);
            x.fillRect(sTable + 1, y - ROW / 2, 240, ROW);
        }
        if (n === sNow) continue; // still a line on its way, drawn below
        const sReading = READINGS[mod(n, READINGS.length)];
        x.globalAlpha = clamp(0, 1, 1 - Math.max(0, sAt - sRows + 1.9) * 0.42);
        x.strokeStyle = tone('rgba(255,255,255,.055)');
        x.lineWidth = 1;
        line(sTable + 1, sTable + 241, y + ROW / 2);
        text('#c9d1db', sReading.tag, sName, y);
        text('#7f8a98', clock(n + 1), sTime, y);
        textEnd('#f2f6fb', sReading.value, sValue, y);
        x.globalAlpha = 1;
    }
    x.restore();

    // The lines that arrive: one rises, its marks go, and its name and value take their places in the row
    // (0.12 to 0.62s); the time comes once the value has passed. The rest wait 24.5px apart: slowly up while the
    // top one leaves, the rest of the way once it is gone.
    const sPart = aStill ? 0 : aSecond - sNow;
    const sUp = 0.3 * sPart + 0.7 * ease(0.45, 1, sPart);
    x.font = MONO;
    for (let n = sNow; n <= sNow + sLines + 1; n++) {
        const i = mod(n, READINGS.length);
        const sLeaving = n === sNow;
        const sAge = aStill && !sLeaving ? sNow - n : aSecond - n;
        const sAt = sLeaving ? 0 : n - sNow - sUp;
        const sAlpha = sLeaving ? 1 : ease(0.1 - sLines, 1.2 - sLines, -sAt);
        if (!sAlpha) continue;
        const sPieces = READINGS[i].pieces.map(([aKind, aText]) => {
            const sText = aKind === 'time' ? clock(n + 1) : aText;
            return { kind: aKind, text: sText, width: x.measureText(sText).width };
        });
        const sWidth = sPieces.reduce((aSum, { width }) => aSum + width, 0);
        const sSettled = ease(0.12, 0.62, sAge);
        const sLevel = ease(-0.55, 0, sAge);
        const sLeft =
            sTable - sRoom + Math.min(8 + 22 * sSpread + (5 - sAt) * (4 + 4 * sSpread) + SHIFT[i] * 3 * sSpread, sRoom - 16 - sWidth - SHIFT[i] * 0.4);
        const y = sFirstRow + 2 * (1 - sLevel) + sAt * LINE + Math.sin(aSecond * 1.1) * 1.5 * (1 - sLevel);
        const sMiddle = sLeft + sWidth / 2;

        x.save();
        x.translate(sMiddle, y);
        x.rotate((1 - sLevel) * LEAN[i % LEAN.length]);
        x.translate(-sMiddle, -y);
        let sPieceLeft = sLeft;
        for (const { kind, text: sText, width } of sPieces) {
            const to = (aPlace: number) => sPieceLeft * (1 - sSettled) + aPlace * sSettled;
            if (kind === 'tag') {
                const sColor = `rgba(${111 + 90 * sSettled},${168 + 41 * sSettled},${245 - 26 * sSettled},${sAlpha * (0.75 + 0.25 * sSettled)})`;
                text(sColor, sText, to(sName), y);
            } else if (kind === 'value') {
                text(`rgba(242,246,251,${sAlpha * (0.8 + 0.2 * sSettled)})`, sText, to(sValue - width), y);
            } else {
                text(`rgba(125,136,150,${0.6 * sAlpha * (1 - ease(-0.45, -0.05, sAge))})`, sText, sPieceLeft, y);
            }
            sPieceLeft += width;
        }
        x.restore();
        if (sLeaving && sAge > 0.5) text(`rgba(127,138,152,${ease(0.5, 0.68, sAge)})`, clock(n + 1), sTime, sFirstRow);
    }

    if (!sChart) return;

    // The chart runs left as values join it. Narrower, it shows less of the line, never a squeezed one.
    const sPlot = sTable + 270;
    const sEnd = sTable + 266 + sChart - 18;
    const sFloor = aHeight - 28;
    const sHigh = aHeight - 62;
    const sStep = 232 / 34;
    const sShown = Math.floor((sEnd - sPlot - 8) / sStep);
    x.font = SANS;
    text('#8b95a3', aRecent, sPlot + 8, 23);
    x.strokeStyle = tone('rgba(255,255,255,.06)');
    x.lineWidth = 1;
    for (let i = 0; i < 4; i++) line(sPlot + 8, sEnd + 14, sFloor - (i * sHigh) / 3);

    const sPoints = Array.from({ length: sShown * 4 + 1 }, (_, i) => [sEnd - (i / 4) * sStep, sFloor - valueAt(aSecond * 4 - i / 4) * sHigh] as const);
    x.beginPath();
    sPoints.forEach(([aLeft, y], i) => (i ? x.lineTo(aLeft, y) : x.moveTo(aLeft, y)));
    x.strokeStyle = tone('#5b9dff');
    x.lineWidth = 2;
    x.stroke();
    x.lineTo(sPoints[sPoints.length - 1][0], sFloor);
    x.lineTo(sEnd, sFloor);
    x.closePath();
    const sUnder = x.createLinearGradient(0, sFloor - sHigh, 0, sFloor);
    sUnder.addColorStop(0, tone('rgba(91,157,255,.30)'));
    sUnder.addColorStop(1, tone('rgba(91,157,255,0)'));
    x.fillStyle = sUnder;
    x.fill();

    const [sTipLeft, sTipTop] = sPoints[0];
    const ring = (r: number) => {
        x.beginPath();
        x.arc(sTipLeft, sTipTop, r, 0, TURN);
    };
    x.fillStyle = tone('#fff');
    ring(3.2);
    x.fill();
    if (aStill) return;
    x.strokeStyle = tone(`rgba(91,157,255,${0.7 * (1 - mod(aSecond, 1))})`);
    x.lineWidth = 1.5;
    ring(4 + mod(aSecond, 1) * 9);
    x.stroke();
};
