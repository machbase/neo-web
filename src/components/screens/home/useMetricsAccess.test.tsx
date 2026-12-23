import { act, renderHook, waitFor } from '@testing-library/react';
import request from '@/api/core';
import { useMetricsAccess } from './useMetricsAccess';

jest.mock('@/api/core', () => jest.fn());
let mockAccount = '';
jest.mock('@/components/newBoard/layout/newTabStorage', () => ({ accountKey: () => mockAccount }));
const mockRequest = request as unknown as jest.Mock;

beforeEach(() => mockRequest.mockReset());

it('takes no answer for neither a yes nor a no, and asks again', async () => {
    mockAccount = 'LEE';
    mockRequest.mockResolvedValue(new Error('Network Error'));
    const { result } = renderHook(() => useMetricsAccess());
    expect(result.current.access).toBe('checking');
    await waitFor(() => expect(result.current.access).toBe('unanswered'));
    mockRequest.mockResolvedValue({ success: true, data: { rows: [] } });
    act(() => result.current.askAgain());
    await waitFor(() => expect(result.current.access).toBe('yes'));
});

it('asks once for each account', async () => {
    mockAccount = 'KEV';
    mockRequest.mockResolvedValue({ status: 500, data: { success: false, reason: 'no privileges' } });
    const sFirst = renderHook(() => useMetricsAccess());
    await waitFor(() => expect(sFirst.result.current.access).toBe('no'));
    expect(renderHook(() => useMetricsAccess()).result.current.access).toBe('no');
    expect(mockRequest).toHaveBeenCalledTimes(1);
});

it('is never a no for SYS, though a server in trouble refuses it too', () => {
    mockAccount = 'SYS';
    mockRequest.mockResolvedValue({ status: 500, data: { success: false, reason: 'server busy' } });
    expect(renderHook(() => useMetricsAccess()).result.current.access).toBe('yes');
    expect(mockRequest).not.toHaveBeenCalled();
});
