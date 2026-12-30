import type { StageFile } from '@/api/repository/stages';
import { readStageBytes } from '@/api/repository/importData';
import type { Words } from './text';

// Where Import data (#1610) reads from: a file of this computer, or one of a stage. A stage's text file comes as its own
// bytes and goes through the same reader, so its lines, its bad rows and its encoding are told as those of any file. Only
// one with types of its own (Parquet) is read by the server there, and by parquetRows here. Both take the same files.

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

const GZIP = /\.(gz|gzip)$/i;
const ZSTD = /\.(zst|zstd)$/i;
/** The name without what it is packed in: `motor.csv.gz` as `motor.csv`. */
const plainName = (aName: string) => aName.replace(GZIP, '').replace(ZSTD, '');
export const isJsonFile = (aName: string) => /\.(json|jsonl|ndjson)$/i.test(plainName(aName));
/** Text of any kind: whether it is JSON is told by what it holds (readRows holdsJson). */
export const isTxtFile = (aName: string) => /\.txt$/i.test(plainName(aName));
export const isParquet = (aName: string) => /\.parquet$/i.test(aName);
/** What can be read, wherever it is: a text may be packed, too. */
const TEXT_FORMATS: Readonly<Record<string, string>> = { csv: 'CSV', tsv: 'TSV', txt: 'TXT', json: 'JSON', jsonl: 'JSON Lines', ndjson: 'JSON Lines' };
const PACKED_TYPES = ['.gz', '.gzip', '.zst', '.zstd'];
export const FILE_TYPES = [...Object.keys(TEXT_FORMATS).map((aType) => `.${aType}`), '.parquet', ...PACKED_TYPES];
/** What the file is by its name, when it can be read. */
export const importFormatOf = (aName: string): string | undefined => {
    if (isParquet(aName)) return 'Parquet';
    const sName = plainName(aName);
    const sAt = sName.lastIndexOf('.');
    return sAt < 0 ? undefined : TEXT_FORMATS[sName.slice(sAt + 1).toLowerCase()];
};
export const isReadableFile = (aName: string) => !!importFormatOf(aName);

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

interface RawPiece {
    data: Uint8Array;
    /** Where it ends in the file as it is stored. */
    end: number;
}

const localPieces = async function* (aFile: File, aPiece: number): AsyncGenerator<RawPiece> {
    for (let sAt = 0; sAt < aFile.size; sAt += aPiece) {
        const end = Math.min(sAt + aPiece, aFile.size);
        yield { data: new Uint8Array(await aFile.slice(sAt, end).arrayBuffer()), end };
    }
};
const stagePieces = async function* (aFile: StageSource, aPiece: number, aSignal?: AbortSignal): AsyncGenerator<RawPiece> {
    for await (const sPiece of readStageBytes(aFile, aPiece, undefined, aSignal, aFile.size)) {
        if (sPiece.size !== aFile.size) throw new FileFormatError((t) => t('workspace.import.file.changed.error'));
        yield sPiece;
    }
};

/** The pieces as a stream the browser unpacks; `aRead` is told how far each one goes. */
const gunzip = (aPieces: AsyncGenerator<RawPiece>, aRead: (aBytes: number) => void) => {
    const sStream = new ReadableStream<BufferSource>({
        pull: async (aControl) => {
            const { done, value } = await aPieces.next();
            if (done) return aControl.close();
            aRead(value.end);
            aControl.enqueue(value.data as BufferSource);
        },
        cancel: async () => void (await aPieces.return(undefined)),
    });
    return sStream.pipeThrough(new DecompressionStream('gzip'));
};

async function* readGzip(aPieces: AsyncGenerator<RawPiece>): AsyncGenerator<Omit<BytePiece, 'last'>> {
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
    const sReader = gunzip(watched, (aBytes) => (bytes = aBytes)).getReader();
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

/** A browser has nothing of its own for these. */
async function* readZstd(aPieces: AsyncGenerator<RawPiece>, aSize: number): AsyncGenerator<Omit<BytePiece, 'last'>> {
    const { Decompress } = await import('fzstd');
    let sOut: Uint8Array[] = [];
    // what it hands over is written again with the next block
    const sUnpack = new Decompress((aData) => void sOut.push(aData.slice()));
    for await (const { data, end } of aPieces) {
        try {
            sUnpack.push(data, end >= aSize);
        } catch {
            throw new FileFormatError((t) => t('workspace.import.file.bad-zstd.error'));
        }
        for (const sData of sOut) if (sData.length) yield { data: sData, bytes: end };
        sOut = [];
    }
}

/** The file's bytes, unpacked, a piece at a time. The last one says so; it may be empty. */
export async function* readBytes(aFile: ImportSource, aPiece: number, aSignal?: AbortSignal): AsyncGenerator<BytePiece> {
    const sPieces = isStageSource(aFile) ? stagePieces(aFile, aPiece, aSignal) : localPieces(aFile, aPiece);
    if (GZIP.test(aFile.name)) for await (const sPiece of readGzip(sPieces)) yield { ...sPiece, last: false };
    else if (ZSTD.test(aFile.name)) for await (const sPiece of readZstd(sPieces, aFile.size)) yield { ...sPiece, last: false };
    else if (!isStageSource(aFile)) {
        for await (const { data, end } of sPieces) yield { data, bytes: end, last: end >= aFile.size };
        return;
    } else for await (const { data, end } of sPieces) yield { data, bytes: end, last: false };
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
