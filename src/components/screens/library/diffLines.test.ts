import { diffLines } from './diffLines';

const draw = (a: string, b: string) => diffLines(a, b).map(({ text, mark }) => `${mark ?? ' '}${text}`);

describe('diffLines', () => {
    it('keeps common lines and marks what the new text added and took out', () => {
        expect(draw('a\nb\nc', 'a\nx\nc')).toEqual([' a', '-b', '+x', ' c']);
        expect(draw('SELECT 1', 'SELECT 1\nFROM T')).toEqual([' SELECT 1', '+FROM T']);
    });

    it('handles an empty side, the same text and Windows line ends', () => {
        expect(draw('', 'a')).toEqual(['+a']);
        expect(draw('a', '')).toEqual(['-a']);
        expect(diffLines('a\r\nb', 'a\nb').some((aLine) => aLine.mark)).toBe(false);
    });

    it('rebuilds both texts, also past the pair limit', () => {
        const sOld = Array.from({ length: 2500 }, (_, i) => `old ${i}`);
        const sNew = Array.from({ length: 2500 }, (_, i) => `new ${i}`);
        for (const [a, b] of [
            [sOld, sNew],
            [sOld.slice(0, 40), [...sOld.slice(3, 20), 'x', ...sOld.slice(18, 40)]],
        ]) {
            const sLines = diffLines(a.join('\n'), b.join('\n'));
            expect(sLines.filter((aLine) => aLine.mark !== '+').map((aLine) => aLine.text)).toEqual(a);
            expect(sLines.filter((aLine) => aLine.mark !== '-').map((aLine) => aLine.text)).toEqual(b);
        }
    });
});
