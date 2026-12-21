import {
    decodeText, encodeText, isTextContentEqual,
    decodeImage, encodeImage, isImageContentEqual,
    decodeUnknown, encodeUnknown, isUnknownContentEqual,
} from './textCodec';

it.each(['', '\uFEFF가나다\r\n', '  { "json": 1 }\n'])('preserves exact text %j', raw => {
    const document = decodeText(raw);
    expect(encodeText(document)).toBe(raw);
    expect(isTextContentEqual(document, raw)).toBe(true);
    expect(isTextContentEqual(document, raw + ' ')).toBe(false);
});

it('converts image bytes to the stored base64 form without changing already encoded input', () => {
    const base64 = decodeImage(Uint8Array.from([0, 255, 1, 128]).buffer);
    expect(base64).toBe('AP8BgA==');
    expect(decodeImage(encodeImage(base64))).toBe(base64);
    expect(isImageContentEqual(base64, 'AP8BgA==')).toBe(true);
    expect(isImageContentEqual(base64, '')).toBe(false);
});

it.each([null, false, 0, 'opaque text', { payload: [1, 2] }])('keeps opaque content without conversion %j', raw => {
    const document = decodeUnknown(raw);
    expect(encodeUnknown(document)).toBe(raw);
    expect(isUnknownContentEqual(document, raw)).toBe(true);
    expect(isUnknownContentEqual(document, 'different')).toBe(false);
});
