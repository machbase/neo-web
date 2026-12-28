import { BrowserRouter } from 'react-router-dom';
import { Routes } from '@/Routes';
import { useEffect } from 'react';
import { Toaster } from 'react-hot-toast';
import { initMermaid } from './plugin/mermaid';
import { THEME_CHANGE_EVENT } from './design-system/theme';
import LegacyBrowserNotice from '@/components/LegacyBrowserNotice';

const App = () => {
    initMermaid();
    // Mermaid's palette follows the scheme; diagrams already drawn redraw themselves (Markdown).
    useEffect(() => {
        window.addEventListener(THEME_CHANGE_EVENT, initMermaid);
        return () => window.removeEventListener(THEME_CHANGE_EVENT, initMermaid);
    }, []);
    return (
        <>
            <LegacyBrowserNotice />
            <BrowserRouter basename="/web/ui" future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <Routes />
            </BrowserRouter>
            <Toaster position="top-right" />
        </>
    );
};

export default App;
