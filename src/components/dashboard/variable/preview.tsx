import './preview.scss';
import type { VARIABLE_TYPE } from '@/utils/dashboardTypes/variableTypes';
import { Tooltip } from 'react-tooltip';

export const VariablePreview = ({ pBoardInfo, callback }: { pBoardInfo: any; callback: (selectItem: string) => void }) => {
    return (
        <div className="board-header-variable-preview-wrap scrollbar-dark">
            <div className="board-header-variable-preview">
                {pBoardInfo &&
                    pBoardInfo?.dashboard &&
                    pBoardInfo?.dashboard?.variables &&
                    pBoardInfo?.dashboard?.variables?.map((variable: VARIABLE_TYPE, idx: number) => {
                        return (
                            <div
                                className={`board-header-variable-preview-item-${idx} board-header-variable-preview-item`}
                                key={'board-variable-item-' + idx.toString()}
                                data-testid={`variable-chip-${encodeURIComponent(variable.id)}`}
                                onClick={() => callback(variable.id)}
                            >
                                <div className="board-header-variable-preview-item-key">{variable.use.value}</div>
                                <Tooltip anchorSelect={`.board-header-variable-preview-item-${idx}`} content={variable.label} />
                            </div>
                        );
                    })}
            </div>
        </div>
    );
};
