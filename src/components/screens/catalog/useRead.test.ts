import { renderHook, waitFor } from '@testing-library/react';
import { useRead } from './useRead';

it('is loading from the first time a new key is drawn, before its read begins', async () => {
    const sDrawn: (boolean | string)[] = [];
    const { rerender } = renderHook(
        ({ aKey }: { aKey: string | null }) => {
            const sRead = useRead(aKey, async () => aKey);
            sDrawn.push(sRead.loading || String(sRead.data));
        },
        { initialProps: { aKey: null as string | null } },
    );
    expect(new Set(sDrawn)).toEqual(new Set(['undefined']));

    for (const aKey of ['a', 'b']) {
        sDrawn.length = 0;
        rerender({ aKey });
        await waitFor(() => expect(sDrawn.at(-1)).toBe(aKey));
        // never the answer of the key before, nor none, as if it were this one's
        expect(new Set(sDrawn)).toEqual(new Set([true, aKey]));
    }
});
