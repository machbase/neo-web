// import './index.scss';
import { MonacoEditor } from '@/components/monaco/MonacoEditor';
import { Page } from '@/design-system/components';

export const UnknownExtension = ({ pIsActiveTab, pCode }: { pIsActiveTab: boolean; pCode: unknown }) => {
    const sText = typeof pCode === 'string' ? pCode : JSON.stringify(pCode, null, 4);

    return (
        <Page>
            <Page.Header />
            <Page.Body>
                <MonacoEditor pIsReadOnly={true} pIsActiveTab={pIsActiveTab} pText={sText} pLang="go" onSelectLine={() => null} onChange={() => null} onRunCode={() => null} />
            </Page.Body>
        </Page>
    );
};
