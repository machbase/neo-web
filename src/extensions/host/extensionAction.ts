import toast from 'react-hot-toast';

export function reportExtensionError(error: unknown, fallback: string) {
    let message = fallback;
    try { message = String(error) || fallback; } catch { /* A package may throw an object without toString. */ }
    toast(message);
}

export function runExtensionAction(action: () => unknown, fallback: string, onFailure?: () => void) {
    const failed = (error: unknown) => {
        reportExtensionError(error, fallback);
        onFailure?.();
    };
    try {
        const result = action();
        if (result && typeof result === 'object' && 'then' in result) void Promise.resolve(result).catch(failed);
    } catch (error) {
        failed(error);
    }
}
