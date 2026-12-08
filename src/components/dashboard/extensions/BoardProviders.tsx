import type { ComponentProps } from 'react';
import { BoardActiveProvider, BoardRefreshContext, type BoardRefreshChannel } from '@/extensions/host/boardActivity';
import { BoardTimeGroups } from './BoardTimeGroups';

type Props = ComponentProps<typeof BoardTimeGroups> & { active?: boolean; refresh: BoardRefreshChannel };

export function BoardProviders({ active = true, refresh, children, ...time }: Props) {
    return (
        <BoardActiveProvider value={active}>
            <BoardRefreshContext.Provider value={refresh}>
                <BoardTimeGroups {...time}>{children}</BoardTimeGroups>
            </BoardRefreshContext.Provider>
        </BoardActiveProvider>
    );
}
