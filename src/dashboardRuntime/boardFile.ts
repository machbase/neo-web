import { getFileRequestFailure } from '@/utils/fileRequestResult';
import { CheckDataCompatibility } from '@/utils/CheckDataCompatibility';

export type BoardFileError = 'missing' | 'load' | 'invalid';

export async function readBoardFile(read: () => Promise<unknown>) {
    try {
        const response = await read();
        const file = response as Partial<Response> | undefined;
        // Native Response exposes status and headers via prototype accessors.
        const failure = getFileRequestFailure(file && typeof file.ok === 'boolean'
            ? { status: file.status ?? (file.ok ? 200 : 0), headers: file.headers }
            : response);
        if (failure || file?.ok === false) return { error: file?.status === 404 ? 'missing' : 'load' } as const;
        const text = file?.ok ? await file.text?.() : response;
        if (typeof text !== 'string') return { error: 'load' } as const;
        try {
            const board = CheckDataCompatibility(text, 'dsh');
            if (!board?.dashboard?.timeRange) return { error: 'invalid' } as const;
            return { board } as const;
        } catch {
            return { error: 'invalid' } as const;
        }
    } catch {
        return { error: 'load' } as const;
    }
}
