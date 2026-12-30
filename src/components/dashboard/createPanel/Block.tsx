import { Page } from '@/design-system/components';
import TagSelectDialog from '@/components/inputs/TagSelectDialog';
import { BlockChrome } from './Block/BlockChrome';
import { BlockSections } from './Block/BlockSections';
import { useBlockBodies } from './Block/BlockBodies';
import type { BlockProps } from './Block/types';
import fieldStyles from './fields.module.scss';
import { FIELD_STACK_STYLE } from './layout';
import { Duration } from './Duration';

export function Block(props: BlockProps) {
    const view = useBlockBodies(props);
    if (props.pVisible === false) return null;
    const { pBlockInfo, rowKey, rowIndex, pBlockOrder, pSetPanelOption } = props;
    return <>
        <Page className={fieldStyles['series-card']} style={{ gap: '6px', height: 'auto', display: 'table' }}
            data-testid={`series-block-${encodeURIComponent(pBlockInfo.id)}`}>
            <Page.ContentBlock style={{ padding: '4px', ...FIELD_STACK_STYLE }} pHoverNone>
                <BlockChrome view={view} />
                <BlockSections view={view} />
                {view.body}
            </Page.ContentBlock>
            {pBlockInfo.useCustom && !pBlockInfo.customFullTyping.use && view.getUseDuration() &&
                <Duration {...{ rowKey, rowIndex, pBlockOrder, pBlockInfo, pSetPanelOption }} />}
        </Page>
        {view.sIsTagDialogOpen && !view.sIsTaglessTable && (
            <TagSelectDialog pTable={pBlockInfo.table} pCallback={view.handleTagSelect} pBlockOption={pBlockInfo}
                pIsOpen={view.sIsTagDialogOpen} pCloseModal={() => view.setIsTagDialogOpen(false)} pInitialTag={pBlockInfo.tag} />
        )}
    </>;
}
