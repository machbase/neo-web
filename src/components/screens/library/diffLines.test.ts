import { diffLines, markWords } from './diffLines';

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

describe('markWords', () => {
    const words = (a: string, b: string) => markWords(diffLines(a, b)).map(({ text, mark, words: sWords }) => [mark ?? ' ', ...(sWords ?? []).map(([aFrom, aTo]) => text.slice(aFrom, aTo))]);

    it('tells what changed in a line that was written differently', () => {
        expect(words('SELECT *\nLIMIT 100;', 'SELECT *\nLIMIT 200;')).toEqual([[' '], ['-', '100'], ['+', '200']]);
        expect(words("READ('@SYS.A/motor_05.csv')", "READ('@SYS.A/motor_06.csv.gz')")).toEqual([
            ['-', 'motor_05'],
            ['+', 'motor_06', '.gz'],
        ]);
    });

    it('leaves lines with too little in common whole, and finds the one that was rewritten among new ones', () => {
        expect(words('SELECT 1', 'DROP TABLE t')).toEqual([['-'], ['+']]);
        expect(words('LIMIT 100;', 'WHERE a = 1\nLIMIT 200;')).toEqual([['-', '100'], ['+'], ['+', '200']]);
    });

    it('marks a change of spaces alone', () => {
        expect(words('a = 1', 'a  = 1')).toEqual([['-', ' '], ['+', '  ']]);
    });
});
