import { useTranslation } from 'react-i18next';
import './Footer.scss';
import favicon from '../../assets/neow_favicon.webp';

const Footer = () => {
    const { t } = useTranslation();
    return (
        <>
            <div className="footer-left">
                <a className="footer-left-link" href="https://neo.machbase.com" target="_blank" rel="noopener noreferrer">
                    <span className="footer-icon">
                        <img src={favicon} alt="Machbase Neo" />
                    </span>
                    <span className="footer-text">{t('public-footer.tagline.label')}</span>
                </a>
            </div>
            <div className="footer-right">
                <a className="footer-right-link" href="https://www.machbase.com/en" target="_blank" rel="noopener noreferrer">
                    {t('public-footer.powered.label')}
                </a>
            </div>
        </>
    );
};

export default Footer;
