import {
    LuArrowUpRight,
    LuChartSpline,
    LuLayoutDashboard,
    LuNotebookText,
    LuSquareTerminal,
    LuTerminal,
    LuWorkflow,
} from 'react-icons/lu';
import { type ToolInfo } from '../../workspace/workspace';

const cards = {
    sql: [LuSquareTerminal, 'Query data and inspect results'],
    tql: [LuWorkflow, 'Build a data transformation'],
    taz: [LuChartSpline, 'Compare time series'],
    dsh: [LuLayoutDashboard, 'Monitor live measurements'],
    wrk: [LuNotebookText, 'Combine code and notes'],
    term: [LuTerminal, 'Start a terminal session'],
} as const;

export default function ShellMenu({ tool, onOpen }: { tool: ToolInfo; onOpen: () => void }) {
    const [Icon, help] = cards[tool.type] || cards.term;
    return (
        <button data-testid={'new-board-' + tool.type} onClick={onOpen}>
            <Icon />
            <span>
                <strong>{tool.label}</strong>
                <small>{help}</small>
            </span>
            <LuArrowUpRight />
        </button>
    );
}
