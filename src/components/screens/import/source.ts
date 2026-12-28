import type { StageFile } from '@/api/repository/stages';
import { readStageBytes } from '@/api/repository/importData';
import type { Words } from './text';

// Where Import data (#1610) reads from: a file of this computer, or one of a stage. A stage's text file comes as its own
// bytes and goes through the same reader, so its lines, its bad rows and its encoding are told as those of any file. Only
// one with types of its own (Parquet) is read by the server.

export interface StageSource {
    /** Without its folders. */
    name: string;
    size: number;
    lastModified: number;
    /** OWNER.NAME */
    stage: string;
    /** From the stage's folder. */
    path: string;
}
export type ImportSource = File | StageSource;

export const isStageSource = (aSource: ImportSource): aSource is StageSource => 'stage' in aSource;
export const baseName = (aPath: string) => aPath.slice(aPath.lastIndexOf('/') + 1);
export const stageSourceOf = ({ stage, path, size, modified }: Omit<StageFile, 'format'>): StageSource => ({
    name: baseName(path),
    size,
    lastModified: modified,
    stage,
    path,
});

const PACKED = /\.(gz|gzip)$/i;
export const isJsonFile = (aName: string) => /\.(json|jsonl|ndjson)(\.gz|\.gzip)?$/i.test(aName);
export const isParquet = (aName: string) => /\.parquet$/i.test(aName);
/** A browser cannot unpack it. */
export const isZstd = (aName: string) => /\.(zst|zstd)$/i.test(aName);
/** Files of this computer that can be read. */
export const FILE_TYPES = ['.csv', '.tsv', '.txt', '.json', '.jsonl', '.ndjson'];
export const isReadableFile = (aName: string) => FILE_TYPES.some((aType) => aName.toLowerCase().endsWith(aType));

/** The same file, as far as can be told without reading it. */
export const isSameFile = (a: ImportSource, b: ImportSource) =>
    a.name === b.name &&
    a.size === b.size &&
    a.lastModified === b.lastModified &&
    (isStageSource(a) ? isStageSource(b) && a.stage === b.stage && a.path === b.path : !isStageSource(b));

/** What is wrong with the file, in words for the screen. */
export class FileFormatError extends Error {
    constructor(readonly words: Exclude<Words, string>) {
        super('The file cannot be read as it is.');
    }
}

export interface BytePiece {
    data: Uint8Array;
    /** Bytes of the file read so far, as it is stored. */
    bytes: number;
    last: boolean;
}

/** The stage's pieces as a stream the browser unpacks; `aRead` is told how far each one goes. */
const unpack = (aPieces: ReturnType<typeof readStageBytes>, aRead: (aBytes: number) => void) => {
    const sStream = new ReadableStream<BufferSource>({
        pull: async (aControl) => {
            const { done, value } = await aPieces.next();
            if (done) return aControl.close();
            aRead(value.end);
            aControl.enqueue(value.data);
        },
        cancel: async () => void (await aPieces.return(undefined)),
    });
    return sStream.pipeThrough(new DecompressionStream('gzip'));
};

async function* readPacked(aPieces: ReturnType<typeof readStageBytes>): AsyncGenerator<Omit<BytePiece, 'last'>> {
    let bytes = 0;
    let sLost: unknown;
    const watched = (async function* () {
        try {
            yield* aPieces;
        } catch (aError) {
            sLost = aError;
            throw aError;
        }
    })();
    const sReader = unpack(watched, (aBytes) => (bytes = aBytes)).getReader();
    try {
        for (;;) {
            const { done, value } = await sReader.read().catch(() => {
                throw sLost ?? new FileFormatError((t) => t('workspace.import.file.bad-gzip.error'));
            });
            if (done) return;
            yield { data: value, bytes };
        }
    } finally {
        void sReader.cancel().catch(() => undefined);
    }
}

/** The file's bytes, unpacked, a piece at a time. The last one says so; it may be empty. */
export async function* readBytes(aFile: ImportSource, aPiece: number, aSignal?: AbortSignal): AsyncGenerator<BytePiece> {
    if (!isStageSource(aFile)) {
        for (let sAt = 0; sAt < aFile.size; sAt += aPiece) {
            const bytes = Math.min(sAt + aPiece, aFile.size);
            yield { data: new Uint8Array(await aFile.slice(sAt, bytes).arrayBuffer()), bytes, last: bytes >= aFile.size };
        }
        return;
    }
    const sPieces = (async function* () {
        for await (const sPiece of readStageBytes(aFile, aPiece, undefined, aSignal, aFile.size)) {
            if (sPiece.size !== aFile.size) throw new FileFormatError((t) => t('workspace.import.file.changed.error'));
            yield sPiece;
        }
    })();
    if (PACKED.test(aFile.name)) for await (const sPiece of readPacked(sPieces)) yield { ...sPiece, last: false };
    else for await (const { data, end } of sPieces) yield { data, bytes: end, last: false };
    yield { data: new Uint8Array(), bytes: aFile.size, last: true };
}

export const joinBytes = (a: Uint8Array, b: Uint8Array): Uint8Array => {
    if (!a.length) return b;
    const sJoined = new Uint8Array(a.length + b.length);
    sJoined.set(a);
    sJoined.set(b, a.length);
    return sJoined;
};

/** The first bytes, unpacked: about `aLength` of them. */
export const readHead = async (aFile: ImportSource, aLength: number, aSignal?: AbortSignal): Promise<Uint8Array> => {
    let sHead: Uint8Array = new Uint8Array();
    for await (const { data } of readBytes(aFile, aLength, aSignal)) {
        sHead = joinBytes(sHead, data);
        if (sHead.length >= aLength) break;
    }
    return sHead;
};
