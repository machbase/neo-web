import { useState } from 'react';
import { useRecoilValue } from 'recoil';
import { LuFileClock, LuRefreshCw } from 'react-icons/lu';
import { isCurUserEqualAdmin } from '@/utils';
import { gServerVersion } from '@/recoil/appStore';
import { queryLog } from '../sql/queryLog';
import { SERVER_VERSION_SQL } from '../sql/sqlAdvice';
import { useWorkspace } from './workspace';
import { useGrid, readableGrid } from './catalog';
import { Metrics } from './Metrics';
import { DataGrid, Empty, PageTitle } from './ui';

export function System({ active }: { active: boolean }) {
    const { page } = useWorkspace();
    const version = useRecoilValue(gServerVersion);
    const [revision, refresh] = useState(0);
    const errors = useRecoilValue(queryLog).filter((q) => q.status === 'Failed');
    const admin = isCurUserEqualAdmin();
    const engine = useGrid(active && admin ? SERVER_VERSION_SQL : undefined, revision);
    const sessions = useGrid(
        active && admin
            ? 'SELECT ID,USER_NAME,CLIENT_TYPE,CURRENT_DB_NAME,LOGIN_TIME,TIMEZONE FROM V$SESSION WHERE CLOSED=0 ORDER BY ID LIMIT 200'
            : undefined,
        revision,
    );
    return (
        <>
            <PageTitle
                title="System status"
                group="Monitor"
                description={[window.location.host, version, ...(engine.data?.rows?.[0] || [])].join(' · ')}
                actions={
                    <>
                        <button className="nw-btn" onClick={() => page('history')}>
                            <LuFileClock />
                            Query history
                        </button>
                        <button className="nw-btn" onClick={() => refresh((r) => r + 1)}>
                            <LuRefreshCw />
                            Refresh
                        </button>
                    </>
                }
            />
            <div className="nw-stack">
                <Metrics active={active} key={revision} />
                {admin && (
                    <>
                        <h2>Open database sessions</h2>
                        {sessions.error ? (
                            <Empty error>{sessions.error}</Empty>
                        ) : sessions.data ? (
                            <DataGrid columns={sessions.data.columns} rows={readableGrid(sessions.data).rows} />
                        ) : (
                            <Empty>Reading sessions…</Empty>
                        )}
                    </>
                )}
                <h2>SQL errors this session</h2>
                {errors.length ? (
                    <DataGrid
                        columns={['Time', 'Tab', 'Error']}
                        rows={errors.map((e) => [new Date(e.at).toLocaleString(), e.file, e.error])}
                    />
                ) : (
                    <Empty>No failed statements in your current history.</Empty>
                )}
            </div>
        </>
    );
}
