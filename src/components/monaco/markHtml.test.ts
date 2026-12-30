import { markHtml } from './markHtml';

it('marks letters across the coloured pieces of a line, a written-out one as one letter', () => {
    expect(markHtml('<span><span class="mtk1">a&lt;b</span><span class="mtk2">cd</span></span>', 5, [[1, 4]])).toBe(
        '<span><span class="mtk1">a<mark>&lt;b</mark></span><span class="mtk2"><mark>c</mark>d</span></span>'
    );
});

it('gives nothing when the line is drawn with other letters than it has', () => {
    expect(markHtml('<span>    a</span>', 2, [[1, 2]])).toBeUndefined();
});
