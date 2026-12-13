import { act, renderHook, waitFor } from '@testing-library/react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';

import { useSourceNavigation } from './useSourceNavigation';

jest.mock('@/lib/auth');

const mockAuth = getAuthInfoFromBrowserCookie as jest.MockedFunction<
  typeof getAuthInfoFromBrowserCookie
>;
const mockFetch = jest.fn();
const originalFetch = global.fetch;

beforeEach(() => {
  mockFetch.mockReset();
  mockAuth.mockReturnValue({ username: 'viewer' });
  global.fetch = mockFetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

test('skips requests for password-only local storage sessions', () => {
  mockAuth.mockReturnValue({ password: 'local-test-password' });
  renderHook(() => useSourceNavigation());
  expect(mockFetch).not.toHaveBeenCalled();
});

test('updates enabled sources immediately after administration changes', async () => {
  mockFetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ sources: [] }),
  });
  const { result } = renderHook(() => useSourceNavigation());
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
  const sources = [{ key: 'demo', name: '测试源' }];
  mockFetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ sources }),
  });
  act(() => {
    window.dispatchEvent(new Event('source-navigation-updated'));
  });
  await waitFor(() => expect(result.current).toEqual(sources));
  mockFetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ sources: [] }),
  });
  act(() => {
    window.dispatchEvent(new Event('source-navigation-updated'));
  });
  await waitFor(() => expect(result.current).toEqual([]));
});

test('refreshes permissions on focus and aborts requests on unmount', async () => {
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => ({ sources: [{ key: 'demo', name: '测试源' }] }),
  });
  const { result, unmount } = renderHook(() => useSourceNavigation());
  await waitFor(() => expect(result.current).toHaveLength(1));
  mockFetch.mockResolvedValue({ ok: false });
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  await waitFor(() => expect(result.current).toEqual([]));
  const signal = mockFetch.mock.calls[1][1].signal as AbortSignal;
  unmount();
  expect(signal.aborted).toBe(true);
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(mockFetch).toHaveBeenCalledTimes(2);
});
