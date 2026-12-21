import i18n, { type TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { ToastOptions } from '@/design-system/components/Toast';

type RenderText = (t: TFunction) => string;

export function LiveText({ render }: { render: RenderText }) {
    const { t } = useTranslation();
    return <>{render(t)}</>;
}

// The initial string keeps the toast API's empty-message check. Only the label
// rerenders on language changes. The action, timer and deduplication ID stay put.
export function showTranslatedToast(
    show: (message: string, options?: ToastOptions) => string | undefined,
    render: RenderText,
    options?: Omit<ToastOptions, 'content'>,
) {
    return show(render(i18n.t.bind(i18n)), { ...options, content: <LiveText render={render} /> });
}
