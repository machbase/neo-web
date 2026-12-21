import { exitTabSession, SessionExitReason } from '@/features/tabs/runtime/sessionExit';
import { Component, ErrorInfo, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { needsLegacyBrowserNotice } from '@/components/LegacyBrowserNotice/featureDetection';

interface Props {
    children: ReactNode;
}

interface State {
    hasError: boolean;
    error: Error | null;
}

interface FallbackProps {
    error: Error | null;
    onHardReload: () => void;
    onRetry: () => void;
    onReload: () => void;
}

interface FallbackText {
    title: string;
    fallback: string;
    compatibility: string;
    legacyHint: string;
    reload: string;
    retry: string;
    login: string;
}

const ENGLISH_FALLBACK_TEXT: FallbackText = {
    title: 'An unexpected error occurred',
    fallback: 'Something went wrong while rendering the page.',
    compatibility: 'Browser compatibility',
    legacyHint: 'This error may be caused by your unsupported browser. Please update to Chrome/Edge 105+, Firefox 121+, or Safari 15.4+, then close all browser windows and reopen this page.',
    reload: 'Reload page',
    retry: 'Retry',
    login: 'Go to Login',
};

function ErrorBoundaryView({ error, text, onHardReload, onRetry, onReload }: FallbackProps & { text: FallbackText }) {
    const isLegacyBrowser = needsLegacyBrowserNotice();
    return (
        <div
            style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                width: '100vw',
                height: '100vh',
                backgroundColor: 'var(--neo-bg-canvas, var(--neo-bg-primary, #1e1e1e))',
                color: 'var(--neo-text-secondary, #c4c4c4)',
                fontFamily: 'sans-serif',
                padding: '20px',
                textAlign: 'center',
            }}
        >
            <h2 style={{ color: 'var(--neo-text-primary, #f1f1f1)', marginBottom: '16px' }}>{text.title}</h2>
            <p style={{ color: 'var(--neo-text-tertiary, #a3a3a3)', marginBottom: '24px', maxWidth: '500px' }}>
                {error?.message || text.fallback}
            </p>
            {isLegacyBrowser && (
                <div
                    style={{
                        marginBottom: '24px',
                        padding: '12px 16px',
                        maxWidth: '500px',
                        // a raised surface with the warning border
                        backgroundColor: 'var(--neo-bg-elevated, #2c2c2c)',
                        border: '1px solid var(--neo-warning-main, #d67f00)',
                        borderRadius: 'calc(4px * var(--neo-radius-scale, 1))',
                        color: 'var(--neo-text-primary, #f1f1f1)',
                        fontSize: '13px',
                        lineHeight: 1.5,
                        textAlign: 'left',
                    }}
                >
                    <strong style={{ color: 'var(--neo-warning-text, #ff9800)' }}>⚠ {text.compatibility}</strong>
                    <br />
                    {text.legacyHint}
                </div>
            )}
            <div style={{ display: 'flex', gap: '12px' }}>
                {isLegacyBrowser ? (
                    <button
                        onClick={onHardReload}
                        style={{
                            padding: '10px 24px',
                            backgroundColor: 'var(--neo-button-primary-bg, #005fb8)',
                            color: 'var(--neo-text-on-accent, #ffffff)',
                            border: 'none',
                            borderRadius: 'calc(4px * var(--neo-radius-scale, 1))',
                            cursor: 'pointer',
                            fontSize: '14px',
                        }}
                    >
                        {text.reload}
                    </button>
                ) : (
                    <>
                        <button
                            onClick={onRetry}
                            style={{
                                padding: '10px 24px',
                                backgroundColor: 'var(--neo-button-primary-bg, #005fb8)',
                                color: 'var(--neo-text-on-accent, #ffffff)',
                                border: 'none',
                                borderRadius: 'calc(4px * var(--neo-radius-scale, 1))',
                                cursor: 'pointer',
                                fontSize: '14px',
                            }}
                        >
                            {text.retry}
                        </button>
                        <button
                            onClick={onReload}
                            style={{
                                padding: '10px 24px',
                                backgroundColor: 'var(--neo-bg-elevated, #2c2c2c)',
                                color: 'var(--neo-text-primary, #f1f1f1)',
                                border: '1px solid var(--neo-border-color-strong, #767676)',
                                borderRadius: 'calc(4px * var(--neo-radius-scale, 1))',
                                cursor: 'pointer',
                                fontSize: '14px',
                            }}
                        >
                            {text.login}
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}

function ErrorBoundaryFallback(props: FallbackProps) {
    const { t } = useTranslation();
    const safeT = (key: `error-page.${'title' | 'fallback' | 'compatibility' | 'legacy-hint' | 'reload' | 'retry' | 'login'}.label`, fallback: string) => {
        try {
            return t(key);
        } catch {
            return fallback;
        }
    };
    return (
        <ErrorBoundaryView
            {...props}
            text={{
                title: safeT('error-page.title.label', ENGLISH_FALLBACK_TEXT.title),
                fallback: safeT('error-page.fallback.label', ENGLISH_FALLBACK_TEXT.fallback),
                compatibility: safeT('error-page.compatibility.label', ENGLISH_FALLBACK_TEXT.compatibility),
                legacyHint: safeT('error-page.legacy-hint.label', ENGLISH_FALLBACK_TEXT.legacyHint),
                reload: safeT('error-page.reload.label', ENGLISH_FALLBACK_TEXT.reload),
                retry: safeT('error-page.retry.label', ENGLISH_FALLBACK_TEXT.retry),
                login: safeT('error-page.login.label', ENGLISH_FALLBACK_TEXT.login),
            }}
        />
    );
}

class ErrorBoundaryFallbackGuard extends Component<FallbackProps, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError() {
        return { failed: true };
    }
    render() {
        if (this.state.failed) return <ErrorBoundaryView {...this.props} text={ENGLISH_FALLBACK_TEXT} />;
        return <ErrorBoundaryFallback {...this.props} />;
    }
}

class ErrorBoundary extends Component<Props, State> {
    constructor(props: Props) {
        super(props);
        this.state = { hasError: false, error: null };
    }

    static getDerivedStateFromError(error: Error): State {
        return { hasError: true, error };
    }

    componentDidCatch(_error: Error, _errorInfo: ErrorInfo) {}

    redirectToLogin() {
        window.location.href = '/web/ui/login';
    }

    handleReload = () => {
        exitTabSession(SessionExitReason.RootErrorLogin);
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        this.redirectToLogin();
    };

    // Re-rendering in place brought the same state straight back, and with it the same error.
    // Errors inside a tab, panel or side panel stop at their own boundary; one that reaches this
    // far needs a fresh load. Home's "leave site?" guard outlives its unmount; the work it guarded is
    // already gone, so it would only stand between the user and the reload.
    handleRetry = () => {
        window.onbeforeunload = null;
        window.location.reload();
    };

    handleHardReload = () => {
        window.location.reload();
    };

    render() {
        if (this.state.hasError) {
            return (
                <ErrorBoundaryFallbackGuard
                    error={this.state.error}
                    onHardReload={this.handleHardReload}
                    onRetry={this.handleRetry}
                    onReload={this.handleReload}
                />
            );
        }

        return this.props.children;
    }
}

export default ErrorBoundary;
