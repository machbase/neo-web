import { useTranslation } from 'react-i18next';
import { Page } from '@/design-system/components';
import { ChartThemeList } from '@/utils/constants';

// The panel-level theme picker was removed (issue #1435) — a TQL chart's theme is owned by the
// .tql's own theme(), so this panel now only shows guidance and takes no props.
export const TqlOptions = () => {
    const { t } = useTranslation();
    return (
        <div>
            <Page.Collapse title={t('tql-options.theme.label')} pInitOpen data-testid="theme-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Page.ContentDesc>{t('tql-options.theme-guide.label')}</Page.ContentDesc>
                    <Page.Space />
                    <div style={{ display: 'flex', flexDirection: 'column', color: 'var(--neo-text-tertiary, #a3a3a3)' }}>
                        <Page.ContentText pContent="CHART(" />
                        <Page.ContentText pContent='theme("chalk"),' style={{ color: 'var(--neo-accent-text, #4199ff)', fontWeight: 'bold', fontFamily: 'codicon', margin: '0 0 4px 16px' }} />
                        <Page.ContentText pContent="chartOption({" style={{ margin: '0 0 0 16px' }} />
                        <Page.ContentText pContent="..." />
                    </div>
                    <Page.Space />
                    <Page.ContentText pContent={t('tql-options.available-themes.label')} />
                    <Page.ContentDesc>{ChartThemeList.join(', ')}</Page.ContentDesc>
                </Page.ContentBlock>
            </Page.Collapse>
            <Page.Divi />
            <Page.Collapse title={t('tql-options.parameters.label')} data-testid="parameter-variables-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Page.ContentText pContent={t('tql-options.time-range.label')} />
                    <Page.Space />
                    <Page.ContentText pContent={t('tql-options.from.label')} />
                    <Page.ContentDesc>{'{{from_str}}: ' + t('tql-options.date-string.label')}</Page.ContentDesc>
                    <Page.ContentDesc>{'{{from_s}}: ' + t('tql-options.timestamp.label')}</Page.ContentDesc>
                    <Page.ContentDesc>{'{{from_ms}}: ' + t('tql-options.ms.label')}</Page.ContentDesc>
                    <Page.ContentDesc>{'{{from_us}}: ' + t('tql-options.us.label')}</Page.ContentDesc>
                    <Page.ContentDesc>{'{{from_ns}}: ' + t('tql-options.ns.label')}</Page.ContentDesc>
                    <Page.Space />
                    <Page.ContentText pContent={t('tql-options.to.label')} />
                    <Page.ContentDesc>{'{{to_str}}: ' + t('tql-options.date-string.label')}</Page.ContentDesc>
                    <Page.ContentDesc>{'{{to_s}}: ' + t('tql-options.timestamp.label')}</Page.ContentDesc>
                    <Page.ContentDesc>{'{{to_ms}}: ' + t('tql-options.ms.label')}</Page.ContentDesc>
                    <Page.ContentDesc>{'{{to_us}}: ' + t('tql-options.us.label')}</Page.ContentDesc>
                    <Page.ContentDesc>{'{{to_ns}}: ' + t('tql-options.ns.label')}</Page.ContentDesc>
                    <Page.Space />
                    <Page.ContentText pContent={t('tql-options.period.label')} />
                    <Page.ContentDesc>{'{{period}}: ' + t('tql-options.duration.label')}</Page.ContentDesc>
                    <Page.ContentDesc>{'{{period_value}}: ' + t('tql-options.period-value.label')}</Page.ContentDesc>
                    <Page.ContentDesc>{'{{period_unit}}: ' + t('tql-options.period-unit.label')}</Page.ContentDesc>
                </Page.ContentBlock>
            </Page.Collapse>
            <Page.Divi />
            <Page.Collapse title={t('tql-options.plugins.label')} data-testid="plugins-section">
                <Page.ContentBlock pHoverNone style={{ padding: 0 }}>
                    <Page.ContentDesc>{t('tql-options.plugin-guide.label')}</Page.ContentDesc>
                    <Page.Space />
                    <div style={{ display: 'flex', flexDirection: 'column', color: 'var(--neo-text-tertiary, #a3a3a3)' }}>
                        <Page.ContentText pContent={t('tql-options.3d.label')} />
                        <Page.ContentText pContent="CHART(" />
                        <Page.ContentText pContent='plugins("gl"),' style={{ color: 'var(--neo-accent-text, #4199ff)', fontWeight: 'bold', fontFamily: 'codicon', margin: '0 0 4px 16px' }} />
                        <Page.ContentText pContent="chartOption({" style={{ margin: '0 0 0 16px' }} />
                        <Page.ContentText pContent="..." />
                        <Page.Space />
                        <Page.ContentText pContent={t('tql-options.liquid.label')} />
                        <Page.ContentText pContent="CHART(" />
                        <Page.ContentText pContent='plugins("liquidfill"),' style={{ color: 'var(--neo-accent-text, #4199ff)', fontWeight: 'bold', fontFamily: 'codicon', margin: '0 0 4px 16px' }} />
                        <Page.ContentText pContent="chartOption({" style={{ margin: '0 0 0 16px' }} />
                        <Page.ContentText pContent="..." />
                        <Page.Space />
                        <Page.ContentText pContent={t('tql-options.word-cloud.label')} />
                        <Page.ContentText pContent="CHART(" />
                        <Page.ContentText pContent='plugins("wordcloud"),' style={{ color: 'var(--neo-accent-text, #4199ff)', fontWeight: 'bold', fontFamily: 'codicon', margin: '0 0 4px 16px' }} />
                        <Page.ContentText pContent="chartOption({" style={{ margin: '0 0 0 16px' }} />
                        <Page.ContentText pContent="..." />
                    </div>
                </Page.ContentBlock>
            </Page.Collapse>
        </div>
    );
};
