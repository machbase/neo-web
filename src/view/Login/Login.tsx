import { useTranslation } from 'react-i18next';
import React, { ChangeEvent, useState, useEffect, useLayoutEffect, useRef } from 'react';
import LoginLogo from '@/assets/image/logo_machbaseNeo_general_a.png?inline';

import './Login.scss';
import { postLogin, startAuthenticatedSession } from '../../api/repository/login';
import { useNavigate } from 'react-router-dom';
import LOGIN_BG_IMG from '@/assets/image/neow_img_login_bg.webp?inline';
import { useExperiment } from '@/hooks/useExperiment';
import { Input } from '@/design-system/components/Input';
import { Alert } from '@/design-system/components/Alert';
import { Button, Page, PasswordInput, Checkbox } from '@/design-system/components';
import { consumeViewPath } from './loginRedirect';
import { applyThemeState, readThemePicture, themeLoginPicture } from '@/design-system/theme';

const Login = () => {
    const { t } = useTranslation();
    const sNavigate = useNavigate();
    // The theme in use may bring its own picture, set in the Theme Builder and kept in IndexedDB: read
    // once the page is up — until then (undefined) no picture shows, so the built-in one does not
    // flash first. One that does not load gives way to the built-in picture.
    const [sPictureRef] = useState(() => themeLoginPicture());
    const [sThemeImage, setThemeImage] = useState<string | null | undefined>(() => (sPictureRef ? undefined : null));
    useEffect(() => {
        if (!sPictureRef) return;
        let sLive = true;
        let sUrl: string | null = null;
        readThemePicture(sPictureRef).then((aBlob) => {
            if (!sLive) return;
            sUrl = aBlob ? URL.createObjectURL(aBlob) : null;
            setThemeImage(sUrl);
        });
        return () => {
            sLive = false;
            if (sUrl) URL.revokeObjectURL(sUrl);
        };
    }, [sPictureRef]);

    const [sLoginId, setLoginId] = useState<string>('');
    const [sPassword, setPassword] = useState<string>('');
    const [sRememberId, setRememberId] = useState(false);
    const sIdRef = useRef<HTMLInputElement>(null);
    const sPasswordRef = useRef<HTMLInputElement>(null);
    const submittingRef = useRef(false);
    const mountedRef = useRef(false);
    const [sIsLogin, setIsLogin] = useState<any>(undefined);
    const { setExperiment, rmExperiment } = useExperiment();

    const handleLoginId = (aEvent: ChangeEvent<HTMLInputElement>) => {
        setLoginId(aEvent.target.value);
    };

    const handleRememberId = (aEvent: any) => {
        setRememberId(aEvent.target.checked);
    };

    const handlePassword = (aEvent: ChangeEvent<HTMLInputElement>) => {
        setPassword(aEvent.target.value);
    };

    useEffect(() => {
        const sData = localStorage.getItem('rememberId');
        if (sData) {
            setRememberId(true);
            setLoginId(sData);
            if (sPasswordRef.current) sPasswordRef.current.focus();
        } else {
            if (sIdRef.current) sIdRef.current.focus();
        }
    }, []);

    useLayoutEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);

    const login = async () => {
        // Both Enter and click can arrive before the next render. A successful
        // submission owns this form until navigation removes it.
        if (submittingRef.current || !mountedRef.current) return;
        submittingRef.current = true;
        let navigated = false;
        try {
            const sReturn = await postLogin({ loginName: sLoginId, password: sPassword });
            if (!mountedRef.current) return;
            if (!sReturn?.success) {
                setIsLogin(sReturn?.data?.reason || { connectionError: true });
                return;
            }
            setIsLogin(undefined);
            if (sRememberId) {
                localStorage.setItem('rememberId', sLoginId);
            } else {
                localStorage.removeItem('rememberId');
            }
            // PKG URL REDIRECTION
            const sPkg = localStorage.getItem('package');
            startAuthenticatedSession(sReturn);
            sReturn.option && sReturn.option.experimentMode ? setExperiment(sReturn.option.experimentMode) : rmExperiment();
            // Themes are an experiment: the server has just said whether it is on (the browser's theme, or the dark defaults).
            applyThemeState();
            const sViewPath = consumeViewPath();
            if (sViewPath) {
                sNavigate(sViewPath);
            } else if (sPkg) {
                window.location.replace(sPkg);
                localStorage.removeItem('package');
            } else {
                sNavigate('/');
            }
            navigated = true;
        } catch {
            if (mountedRef.current) setIsLogin({ connectionError: true });
        } finally {
            if (!navigated) submittingRef.current = false;
        }
    };

    const keyDownLogin = (aEvent: React.KeyboardEvent) => {
        if (aEvent.nativeEvent.isComposing || aEvent.keyCode === 229) return;
        if (aEvent.key === 'Enter') {
            aEvent.preventDefault();
            login();
        }
    };

    return (
        <div className="login-form">
            <img
                className={sThemeImage ? 'login-bg-img login-bg-img--theme' : 'login-bg-img'}
                alt=""
                src={sThemeImage === undefined ? undefined : (sThemeImage ?? LOGIN_BG_IMG)}
                onError={sThemeImage ? () => setThemeImage(null) : undefined}
                data-testid="login-bg-img"
            />
            <Page style={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                <div className="login-card">
                    <Page.Body fullHeight>
                        <Page.ContentBlock pHoverNone style={{ padding: '20px 12px' }}>
                            <Page.DpRow>
                                <img alt="" src={LoginLogo} />
                            </Page.DpRow>
                            <Page.Space pHeight="30px" />
                            <Input
                                data-testid="login-username-input"
                                ref={sIdRef}
                                className="input-id"
                                placeholder={t('login.user.placeholder')}
                                type="text"
                                onKeyDown={keyDownLogin}
                                value={sLoginId}
                                onInput={handleLoginId}
                                size="lg"
                                fullWidth
                            />
                            <Page.Space />
                            <PasswordInput
                                data-testid="login-password-input"
                                ref={sPasswordRef}
                                className="input-password"
                                value={sPassword}
                                onInput={handlePassword}
                                onKeyDown={keyDownLogin}
                                placeholder={t('login.password.placeholder')}
                                size="lg"
                                fullWidth
                                style={{ height: '39px' }}
                            />
                            <Page.Space />
                            <Checkbox checked={sRememberId} onChange={handleRememberId} label={t('login.remember-user.label')} size="sm" />
                            <Page.Space />
                            <Page.Space />
                            {sIsLogin ? <Alert variant="error" message={sIsLogin.connectionError ? t('login.connection.error') : sIsLogin} /> : null}
                            <Page.Space />
                            <Button data-testid="login-submit" size="lg" fullWidth variant="primary" type="submit" onKeyDown={keyDownLogin} onClick={login}>
                                {t('login.submit.label')}
                            </Button>
                        </Page.ContentBlock>
                    </Page.Body>
                </div>
            </Page>
        </div>
    );
};

export default Login;
