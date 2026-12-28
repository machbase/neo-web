import { Blob as NodeBlob } from 'buffer';
import { TextDecoder as NodeDecoder, TextEncoder as NodeEncoder } from 'util';

// jsdom reads no file and has no decoder of its own
Object.assign(globalThis, { TextDecoder: NodeDecoder, TextEncoder: NodeEncoder });

export const testFile = (aName: string, aContent: string | Uint8Array): File =>
    Object.assign(new NodeBlob([aContent]), { name: aName, lastModified: 1 }) as unknown as File;
