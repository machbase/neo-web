import { useTranslation } from 'react-i18next';
import { Checkbox, Input } from '@/design-system/components';
import type { PanelInfo } from '../../panelModel';
import { Section, Stack, Text } from '../../../ui/Presentation';
import styles from '../PanelEditorTab.module.scss';

export default function EditorGeneralTab({
    pTitle,
    pModeConfig,
    pDisplayConfig,
    pTimeConfig,
    pOnChangeTitle,
    pOnChangeModeConfig,
    pOnChangeDisplayConfig,
    pOnChangeTimeConfig,
    pIsActive,
}: EditorGeneralTabProps) {
    const { t } = useTranslation();
    if (!pIsActive) return null;
    return (
        <Section title={t('tag-editor.chart-title.label')}>
            <Input
                data-testid="editor-title-input"
                aria-label={t('tag-editor.chart-title.label')}
                value={pTitle}
                onChange={(event) => pOnChangeTitle(event.target.value)}
                size="md"
                className={styles.titleInput}
            />
            <Stack align="start">
                <Checkbox
                    data-testid="editor-use-zoom-checkbox"
                    checked={pDisplayConfig.useZoom}
                    onChange={(event) =>
                        pOnChangeDisplayConfig({
                            ...pDisplayConfig,
                            useZoom: event.target.checked,
                        })
                    }
                    label={t('tag-editor.zoom.label')}
                    size="sm"
                />
                <span
                    title={
                        pModeConfig.isRaw
                            ? undefined
                            : t('tag-editor.raw-only.label')
                    }
                >
                    <Checkbox
                        data-testid="editor-order-raw-checkbox"
                        checked={!pModeConfig.isRaw || pModeConfig.isOrderBy}
                        disabled={!pModeConfig.isRaw}
                        onChange={(event) =>
                            pModeConfig.isRaw &&
                            pOnChangeModeConfig({
                                ...pModeConfig,
                                isOrderBy: event.target.checked,
                            })
                        }
                        label={t('tag-editor.order-raw.label')}
                        size="sm"
                    />
                </span>
                <Checkbox
                    data-testid="editor-normalize-checkbox"
                    checked={pModeConfig.useNormalize}
                    onChange={(event) =>
                        pOnChangeModeConfig({
                            ...pModeConfig,
                            useNormalize: event.target.checked,
                        })
                    }
                    label={t('tag-editor.normalize.label')}
                    size="sm"
                />
                <Checkbox
                    data-testid="editor-save-visible-range-checkbox"
                    checked={pTimeConfig.useLastViewedRange}
                    onChange={(event) =>
                        pOnChangeTimeConfig({
                            ...pTimeConfig,
                            useLastViewedRange: event.target.checked,
                            lastViewedRange: event.target.checked
                                ? pTimeConfig.lastViewedRange
                                : undefined,
                        })
                    }
                    label={t('tag-editor.save-range.label')}
                    size="sm"
                />
                <Text as="div" variant="caption" tone="subtle" className={styles.savedRangeNote}>
                    {pTimeConfig.useLastViewedRange
                        ? t('tag-editor.range-visible.label')
                        : t('tag-editor.range-configured.label')}
                </Text>
            </Stack>
        </Section>
    );
}

// -------------------- Local --------------------

type EditorGeneralTabProps = {
    pTitle: PanelInfo['title'];
    pModeConfig: PanelInfo['mode'];
    pDisplayConfig: PanelInfo['display'];
    pTimeConfig: PanelInfo['time'];
    pOnChangeTitle: (title: PanelInfo['title']) => void;
    pOnChangeModeConfig: (modeConfig: PanelInfo['mode']) => void;
    pOnChangeDisplayConfig: (displayConfig: PanelInfo['display']) => void;
    pOnChangeTimeConfig: (timeConfig: PanelInfo['time']) => void;
    pIsActive: boolean;
};
