import { binaryCodeEncodeBase64 } from '@/utils';

// Text, including JSON source, is already in its on-disk form. Preserve whitespace and line endings.
export const decodeText = (raw: string): string => raw;
export const encodeText = (document: string): string => document;
export const isTextContentEqual = (document: string, baseline: string): boolean => document === baseline;

// Read-only images use the same base64 representation for the document and its baseline.
export const decodeImage = (raw: ArrayBufferLike | string): string =>
    typeof raw === 'string' ? raw : binaryCodeEncodeBase64(raw);
export const encodeImage = (base64: string): string => base64;
export const isImageContentEqual = (base64: string, baseline: string): boolean => base64 === baseline;

// Unknown files are opaque. Do not parse, stringify or coerce binary data.
export const decodeUnknown = <T>(raw: T): T => raw;
export const encodeUnknown = <T>(content: T): T => content;
export const isUnknownContentEqual = (content: unknown, baseline: unknown): boolean => Object.is(content, baseline);
