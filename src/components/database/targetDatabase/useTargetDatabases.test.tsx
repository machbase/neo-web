import { act, renderHook } from '@testing-library/react';
import request from '@/api/core';
import { getRequestSession, invalidateRequestSession } from '@/api/core/requestSession';
import * as api from '@/api/repository/api';
import { __resetCurrentDatabaseResolver, getDatabases, refreshDatabases, requireCurrentDatabase } from '@/api/repository/currentDatabase';
import { resetCurrentDatabase } from '@/utils/currentDatabaseState';
import { useTargetDatabases } from './useTargetDatabases';

jest.mock('@/api/core', () => jest.fn());

const primary = [1, 'MACHBASEDB', 'ACTIVE', 'READ_WRITE', 1, 1];
const factory = [2, 'FACTORY', 'ACTIVE', 'READ_WRITE', 0, 1];
const rows = (...rows: unknown[][]) => ({ success: true, data: { rows } });
const busy = { status: 500, headers: {}, data: { success: false, reason: 'busy' } };

afterEach(() => {
    jest.restoreAllMocks();
    jest.mocked(request).mockReset();
    __resetCurrentDatabaseResolver();
    resetCurrentDatabase();
});

test('a backup table lookup restores both targets and their grants after an initial catalogue 500', async () => {
    jest.mocked(request).mockResolvedValueOnce(busy).mockResolvedValueOnce(rows(primary, factory)).mockResolvedValueOnce(rows());
    const grants = jest.spyOn(api, 'getConnectableDatabases').mockResolvedValue(['MACHBASEDB']);
    const { result } = renderHook(useTargetDatabases);
    await act(async () => {});
    expect(result.current.databases).toEqual([]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(grants).not.toHaveBeenCalled();

    await act(async () => { await api.getAllowBackupTable(null); });
    expect(getDatabases().map(db => db.name)).toEqual(['MACHBASEDB', 'FACTORY']);
    expect(result.current.databases).toMatchObject([
        { name: 'MACHBASEDB', hasPrivilege: true },
        { name: 'FACTORY', hasPrivilege: false },
    ]);
    expect(grants).toHaveBeenCalledWith(getRequestSession());
    expect(grants).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(3);
});

test('a newer catalogue wins even when the previous grant lookup finishes late', async () => {
    jest.mocked(request).mockResolvedValueOnce(rows(primary, factory)).mockResolvedValueOnce(rows([2, 'FACTORY', 'ACTIVE', 'READ_WRITE', 1, 1]));
    let finish!: () => void;
    jest.spyOn(api, 'getConnectableDatabases').mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]); }));
    const { result } = renderHook(useTargetDatabases);
    await act(async () => {});
    await act(async () => { await refreshDatabases(); });
    await act(async () => { finish(); });
    expect(result.current.sessionDatabase).toBe('FACTORY');
    expect(result.current.databases).toMatchObject([{ name: 'FACTORY', hasPrivilege: true }]);
});

test('a target picker from an ended login ignores a later login’s catalogue', async () => {
    jest.mocked(request).mockResolvedValueOnce(busy).mockResolvedValueOnce(rows(primary, factory));
    const grants = jest.spyOn(api, 'getConnectableDatabases').mockResolvedValue([]);
    const { result } = renderHook(useTargetDatabases);
    await act(async () => {});
    invalidateRequestSession();
    await act(async () => { await requireCurrentDatabase(); });
    expect(getDatabases()).toHaveLength(2);
    expect(result.current.databases).toEqual([]);
    expect(grants).not.toHaveBeenCalled();
});
