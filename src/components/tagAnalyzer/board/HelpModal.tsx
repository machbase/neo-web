import {
    Calendar,
    Check,
    CiCircleMore,
    Delete,
    GearFill,
    GoArrowBoth,
    LuTimerReset,
    MdCenterFocusStrong,
    MdOutlineStackedLineChart,
    PiHighlighterLight,
    PiSelectionPlusBold,
    Refresh,
    Save,
    SaveAs,
    TbTimezone,
    VscChevronLeft,
    VscChevronRight,
    VscNote,
} from '@/assets/icons/Icon';
import ZoomInTwo from '@/assets/image/btn_zoom in x2@3x.png';
import ZoomInFour from '@/assets/image/btn_zoom in x4@3x.png';
import ZoomOutTwo from '@/assets/image/btn_zoom out x2@3x.png';
import ZoomOutFour from '@/assets/image/btn_zoom out x4@3x.png';
import GlyphImage from '@/components/common/GlyphImage';
import { Modal } from '@/design-system/components';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Inline, Stack, Text } from '../ui/Presentation';
import './Board.scss';

export function HelpModal({
    onClose,
}: {
    onClose: () => void;
}) {
    const { t } = useTranslation();
    return (
        <Modal.Root
            isOpen
            onClose={onClose}
            closeOnEscape
            closeOnOutsideClick
            data-testid="tag-analyzer-help-dialog"
        >
            <Modal.Header>
                <Modal.Title>{t('tag-help.header.title')}</Modal.Title>
                <Modal.Close data-testid="tag-analyzer-help-close-button" />
            </Modal.Header>
            <Modal.Body>
                <Stack gap={16} className="taz-help-modal">
                    {HELP_SECTIONS.map((section) => (
                        <Stack as="section" key={section.id} gap={8}>
                            <Text as="h3" variant="title" tone="warning"
                                data-testid={`tag-analyzer-help-${section.id}-heading`}
                            >
                                <Inline as="span">
                                    <Inline as="span" justify="center" className="taz-help-modal__icon">{section.icon}</Inline>
                                    {t(`tag-help.sections.${section.id}.title`)}
                                </Inline>
                            </Text>
                            <div className="taz-help-modal__item-grid">
                                {section.items.map((item) => (
                                    <div key={item.id} className="taz-help-modal__item">
                                        <Inline as="span" justify="center" className="taz-help-modal__icon">
                                            {item.icon}
                                        </Inline>
                                        <Stack as="span" gap={0}>
                                            <Text variant="label" tone="secondary" weight="semibold">{t(`tag-help.sections.${section.id}.items.${item.id}.title`)}</Text>
                                            <Text tone="secondary">{t(`tag-help.sections.${section.id}.items.${item.id}.description`)}</Text>
                                        </Stack>
                                    </div>
                                ))}
                            </div>
                        </Stack>
                    ))}
                </Stack>
            </Modal.Body>
        </Modal.Root>
    );
}

// -------------------- Local --------------------

function iconPair(first: ReactNode, second: ReactNode) {
    return <Inline as="span" gap={4}>{first}{second}</Inline>;
}

const HELP_SECTIONS = [
    {
        id: 'board-header',
        icon: <Calendar size={17} />,
        items: [
            {
                id: 'board-range',
                icon: <Calendar size={16} />,
            },
            {
                id: 'refresh-data',
                icon: <Refresh size={15} />,
            },
            {
                id: 'refresh-time',
                icon: <LuTimerReset size={16} />,
            },
            {
                id: 'full-range',
                icon: <GoArrowBoth size={16} />,
            },
            {
                id: 'save',
                icon: iconPair(<Save size={15} />, <SaveAs size={15} />),
            },
            {
                id: 'overlap',
                icon: <MdOutlineStackedLineChart size={16} />,
            },
        ],
    },
    {
        id: 'panel-header',
        icon: <CiCircleMore size={18} />,
        items: [
            {
                id: 'overlap',
                icon: <Check size={14} />,
            },
            {
                id: 'title',
                icon: <Text variant="label" weight="semibold">T</Text>,
            },
            {
                id: 'visible-range',
                icon: <Calendar size={16} />,
            },
            {
                id: 'extra',
                icon: <CiCircleMore size={17} />,
            },
            {
                id: 'refresh-time',
                icon: <LuTimerReset size={16} />,
            },
            {
                id: 'full-range',
                icon: <GoArrowBoth size={16} />,
            },
            {
                id: 'edit-delete',
                icon: iconPair(<GearFill size={15} />, <Delete size={16} />),
            },
        ],
    },
    {
        id: 'panel-control',
        icon: <PiSelectionPlusBold size={18} />,
        items: [
            {
                id: 'range-selection',
                icon: <PiSelectionPlusBold size={18} />,
            },
            {
                id: 'highlight',
                icon: <PiHighlighterLight size={17} />,
            },
            {
                id: 'annotation',
                icon: <VscNote size={16} />,
            },
            {
                id: 'global-time',
                icon: <TbTimezone size={16} />,
            },
            {
                id: 'raw',
                icon: <Text variant="caption" weight="semibold">RAW</Text>,
            },
        ],
    },
    {
        id: 'panel-range-controls',
        icon: <MdCenterFocusStrong size={18} />,
        items: [
            {
                id: 'zoom-in',
                icon: iconPair(
                    <GlyphImage src={ZoomInFour} className="taz-help-modal__zoom-icon" />,
                    <GlyphImage src={ZoomInTwo} className="taz-help-modal__zoom-icon" />,
                ),
            },
            {
                id: 'focus',
                icon: <MdCenterFocusStrong size={18} />,
            },
            {
                id: 'zoom-out',
                icon: iconPair(
                    <GlyphImage src={ZoomOutTwo} className="taz-help-modal__zoom-icon" />,
                    <GlyphImage src={ZoomOutFour} className="taz-help-modal__zoom-icon" />,
                ),
            },
            {
                id: 'move-navigator',
                icon: iconPair(
                    <VscChevronLeft size={16} />,
                    <VscChevronRight size={16} />,
                ),
            },
        ],
    },
];
