import { consoleMessage } from './connectionMessages';
import { useTranslation } from 'react-i18next';
import './index.scss';
import { logLevelColor, logRepeatBadgeStyle, worstLogMark, type LogMark } from './logLevelColor';
import { useState, useEffect, useRef, useMemo } from 'react';
import { useRecoilState } from 'recoil';
import { gShellList } from '@/recoil/recoil';
import { VscAdd, VscChevronDown, VscTrash, VscChevronUp } from '@/assets/icons/Icon';
import { getId, isEmpty } from '@/utils';
import Shell from '../shell/Shell';
import ConsoleTab from './ConsoleTab';
import icons from '@/utils/icons';
import { stringParseNewDate } from '@/utils/helpers/date';
import moment from 'moment';
import { Button } from '@/design-system/components/Button';
import { Menu } from '@/design-system/components/Menu';
import { gWsLog } from '@/recoil/websocket';
import { ErrorBoundary, Page } from '@/design-system/components';
import { CONSOLE_FOLDED_SIZE } from './consoleSize';

const Console = ({ pSetTerminalSizes, pExtentionList, pTerminalSizes }: any) => {
    const { t } = useTranslation();
    const [sConsoleTab, setConsoleTab] = useState<any>([]);
    const [sSelectedTab, setSelectedTab] = useState('Console');
    const [sConsoleList, setConsoleList] = useRecoilState<any>(gWsLog);
    // the log line clicked: only that line is selected (the lines are kept as they came, so it stays the same object)
    const [sSelectLine, setSelectLine] = useState<any>(null);

    // A click anywhere but on a log line lets the selected line go; a click on a line selects it, or lets it go,
    // itself. (useOutsideClick watches one element; here it is "not on any line" — another line moves the selection.)
    useEffect(() => {
        if (!sSelectLine) return;
        const onClick = (aEvent: MouseEvent) => {
            if (!(aEvent.target instanceof Element && aEvent.target.closest('.is-console .task'))) setSelectLine(null);
        };
        document.addEventListener('click', onClick);
        return () => document.removeEventListener('click', onClick);
    }, [sSelectLine]);
    const consoleRef = useRef<any>(null);
    const [sShellList] = useRecoilState<any>(gShellList);
    // the worst level among the logs that came while the log lines were out of sight: null when there are none
    const [sUnseenLevel, setUnseenLevel] = useState<LogMark | null>(null);
    const sLastLogRef = useRef<any>(undefined);
    const sIsFolded = pTerminalSizes[1] === CONSOLE_FOLDED_SIZE;
    const sIsLogShown = !sIsFolded && (!sConsoleTab.length || sSelectedTab === sConsoleTab[0].id);

    const setColor = logLevelColor;

    useEffect(() => {
        const sNewLogs = sConsoleList.slice(sConsoleList.lastIndexOf(sLastLogRef.current) + 1);
        sLastLogRef.current = sConsoleList[sConsoleList.length - 1];
        if (!sIsLogShown && sNewLogs.length) setUnseenLevel((aPrev) => worstLogMark(aPrev, sNewLogs));
        sConsoleList[sConsoleList.length - 1] && sConsoleList[sConsoleList.length - 1].level === 'ERROR' && setSelectedTab(sConsoleTab[0]?.id);
        if (consoleRef.current) {
            consoleRef.current.scrollTo({
                top: consoleRef.current.scrollHeight,
                behavior: 'smooth',
            });
        }
    }, [sConsoleList]);

    // The log lines come into sight: from the last one, with nothing left to point at.
    useEffect(() => {
        if (!sIsLogShown) return;
        setUnseenLevel(null);
        if (consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
    }, [sIsLogShown]);

    useEffect(() => {
        const defaultTabId = getId();
        setConsoleTab([
            {
                id: defaultTabId,
                type: 'console',
                name: 'Console',
                shell: { icon: 'console', theme: '', id: 'SHELL' },
            },
        ]);
        setSelectedTab(defaultTabId);
    }, []);

    const unfold = () => pSetTerminalSizes(['72%', '28%']);

    // a folded console opens, or the tab picked would stay out of sight
    const handleSelectedTab = (aValue: string) => {
        setSelectedTab(aValue);
        if (sIsFolded) unfold();
    };

    const handleAddShell = (aItem: any) => {
        const sId = getId();
        setConsoleTab([
            ...sConsoleTab,
            {
                id: sId,
                type: 'shell',
                name: aItem.label,
                shell: { icon: aItem.icon, theme: aItem.theme, id: aItem.id },
            },
        ]);
        setSelectedTab(sId);
        if (sIsFolded) unfold();
    };

    const deleteConsoleTab = (aEvent: any, aValue: any) => {
        aEvent.stopPropagation();

        setConsoleTab(sConsoleTab.filter((aItem: any) => aItem.id !== aValue.id));

        // Closing a tab in the background keeps the one being viewed; only closing that one moves to Console (F-33).
        if (aValue.id === sSelectedTab) setSelectedTab(sConsoleTab[0].id);
    };

    const changeUtcToText = (aUtcDate: number): string => {
        const sNumberArr = stringParseNewDate(aUtcDate);
        if (
            typeof sNumberArr[0] === 'number' &&
            typeof sNumberArr[1] === 'number' &&
            typeof sNumberArr[2] === 'number' &&
            typeof sNumberArr[3] === 'number' &&
            typeof sNumberArr[4] === 'number' &&
            typeof sNumberArr[5] === 'number' &&
            typeof sNumberArr[6] === 'number'
        ) {
            const sMyDate = new Date(sNumberArr[0], sNumberArr[1] - 1, sNumberArr[2], sNumberArr[3], sNumberArr[4], sNumberArr[5], sNumberArr[6]);
            return moment(sMyDate).format('YYYY-MM-DD HH:mm:ss.SSS');
        } else return moment().format('YYYY-MM-DD HH:mm:ss SSS');
    };

    /** return shell list */
    const getShellList = useMemo((): any[] => {
        const sExtensionListWithoutTerm = pExtentionList && pExtentionList.filter((aExtension: any) => aExtension.type !== 'term');
        if (!sExtensionListWithoutTerm) return [];
        return sExtensionListWithoutTerm.concat(sShellList ?? []);
    }, [sShellList]);

    return (
        <Page>
            <div className="console-form" data-testid="console-panel">
                <div className={`console-header${sIsFolded ? ' console-header--folded' : ''}`}>
                    <div className="console-form-tab">
                        {sConsoleTab.map((aItem: any, aIdx: number) => {
                            return (
                                // Each console tab, log line and terminal keeps its own failure (#1547), so one of
                                // them breaking leaves the rest of the console where it was.
                                <ErrorBoundary
                                    key={aIdx}
                                    name={`console-tab:${aItem.id}`}
                                    variant="inline"
                                    resetKeys={[aItem]}
                                    actions={aItem.type === 'console' ? [] : [{ label: t('common.close.label'), testId: 'close-tab', onClick: () => deleteConsoleTab({ stopPropagation: () => undefined }, aItem) }]}
                                >
                                <ConsoleTab
                                    pDeleteConsoleTab={deleteConsoleTab}
                                    pSelectedTab={sSelectedTab}
                                    pUnseenLevel={sIsLogShown ? null : sUnseenLevel}
                                    pHandleSelectedTab={() => handleSelectedTab(aItem.id)}
                                    pTab={aItem}
                                />
                                </ErrorBoundary>
                            );
                        })}
                    </div>
                    <Button.Group>
                        <Menu.Root>
                            <Menu.Trigger>
                                <Button
                                    icon={
                                        <>
                                            <VscAdd size={14} />
                                            <VscChevronDown size={16} />
                                        </>
                                    }
                                    aria-label={t('shell-ui.open.label')}
                                    data-testid="open-shell"
                                    variant="ghost"
                                    size="fit"
                                    isToolTip
                                    toolTipContent={t('shell-ui.open.label')}
                                    toolTipPlace="bottom-end"
                                />
                            </Menu.Trigger>
                            <Menu.Content data-testid="console-shell-menu">
                                {getShellList.map((aItem: any) => {
                                    return (
                                        <Menu.Item key={aItem.id} onClick={() => handleAddShell(aItem)} icon={icons(aItem?.icon) ?? ''} data-testid={`shell-${encodeURIComponent(aItem.id)}`}>
                                            {aItem?.label ?? ''}
                                        </Menu.Item>
                                    );
                                })}
                            </Menu.Content>
                        </Menu.Root>
                        {sConsoleTab && sSelectedTab === sConsoleTab[0]?.id && (
                            <Button
                                icon={<VscTrash size={16} />}
                                aria-label={t('shell-ui.clear.label')}
                                variant="ghost"
                                size="icon"
                                isToolTip
                                toolTipContent={t('shell-ui.clear.label')}
                                toolTipPlace="bottom-end"
                                onClick={() => setConsoleList([])}
                            />
                        )}
                        <Button
                            icon={sIsFolded ? <VscChevronUp size={16} /> : <VscChevronDown size={16} />}
                            variant="ghost"
                            size="icon"
                            // isToolTip
                            // toolTipContent={sIsFolded ? 'Expand' : 'Collapse'}
                            // toolTipPlace="top"
                            onClick={sIsFolded ? unfold : () => pSetTerminalSizes(['', CONSOLE_FOLDED_SIZE])}
                        />
                    </Button.Group>
                </div>
                <div className="console-body">
                    {sConsoleTab.map((aItem: any) => {
                        return (
                            <div key={aItem.id} className="active-console" style={aItem.id === sSelectedTab ? {} : { display: 'none' }}>
                                <div
                                    ref={(el) => {
                                        if (aItem.id === sSelectedTab && aItem.type === 'console') consoleRef.current = el;
                                    }}
                                    className={aItem.type === 'console' ? 'is-console' : 'display-none'}
                                >
                                    {aItem.type === 'console' && isEmpty(sConsoleList) && <p className="no-logs">{t('shell-ui.no-logs.message')}</p>}
                                    {!isEmpty(sConsoleList) &&
                                        sConsoleList.map((bItem: any, aIdx: number) => {
                                            return (
                                                <ErrorBoundary key={aIdx} name={`console-log:${aIdx}`} variant="inline" resetKeys={[bItem]}>
                                                <div
                                                    // a click selects the line; a click on it again lets it go
                                                    onClick={() => setSelectLine((aPrev: any) => (aPrev === bItem ? null : bItem))}
                                                    className="task"
                                                    data-selected={sSelectLine === bItem ? 'true' : undefined}
                                                >
                                                    <span>{changeUtcToText(bItem.timestamp < 10000000000000 ? Math.floor(bItem.timestamp) : Math.floor(bItem.timestamp / 1000000))}</span>
                                                    <span style={{ color: setColor(bItem.level) }}>{bItem.level}</span>
                                                    <span>{bItem.task}</span>
                                                    <p>
                                                        {bItem.repeat && (
                                                            <span className="repeat" style={logRepeatBadgeStyle(bItem.level)}>
                                                                {bItem.repeat}
                                                            </span>
                                                        )}
                                                        {consoleMessage(bItem, t)}
                                                    </p>
                                                </div>
                                                </ErrorBoundary>
                                            );
                                        })}
                                </div>
                                {aItem.type === 'shell' && (
                                    <ErrorBoundary name={`console-shell:${aItem.id}`} variant="region">
                                        <Shell pSelectedTab={sSelectedTab} pType="bottom" pInfo={aItem} pId={aItem.id} />
                                    </ErrorBoundary>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>
        </Page>
    );
};

export default Console;
