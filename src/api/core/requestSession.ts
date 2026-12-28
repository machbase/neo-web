// HTTP retries and file queues must agree on the lifetime of a login.
let session = 0;

export const getRequestSession = (): number => session;
export const invalidateRequestSession = (): void => { session++; };

export type LoginTokens = { accessToken: string; refreshToken: string };

// Each storage write is atomic on its own. If the second one fails, restore
// the previous access token so the browser never keeps a mixed pair.
export function storeLoginTokens(tokens: LoginTokens) {
    const previous = localStorage.getItem('accessToken');
    localStorage.setItem('accessToken', tokens.accessToken);
    try {
        localStorage.setItem('refreshToken', tokens.refreshToken);
    } catch (error) {
        if (previous === null) localStorage.removeItem('accessToken');
        else localStorage.setItem('accessToken', previous);
        throw error;
    }
}
