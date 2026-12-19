import { System } from './System';
import { Assistant } from './Assistant';
import { Library } from './Library';
import { Import } from './Import';
import { Equipment } from './Equipment';
import { Catalog } from './Catalog';
import { type WorkspacePage, type ToolInfo } from './workspace';
import { History } from '../sql/History';
import { Overview } from './Overview';

export function Workspace({ info, active, tools }: { info: WorkspacePage; active: boolean; tools: ToolInfo[] }) {
    const content = () => {
        switch (info.page) {
            case 'history':
                return <History target={info.target} active={active} execution={info.view} />;
            case 'catalog':
                return <Catalog active={active} info={info} />;
            case 'assets':
            case 'monitor':
                return <Equipment info={info} active={active} />;
            case 'import':
                return <Import active={active} info={info} />;
            case 'library':
                return <Library active={active} info={info} />;
            case 'assistant':
                return <Assistant active={active} info={info} />;
            case 'system':
                return <System active={active} />;
            case 'home':
                return <Overview active={active} tools={tools} />;
        }
    };
    return (
        <div className="nw-page" data-testid={'workspace-' + info.page}>
            <div className="nw-inner">{content()}</div>
        </div>
    );
}
