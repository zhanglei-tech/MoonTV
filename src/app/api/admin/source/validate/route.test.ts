/** @jest-environment node */

import type { NextRequest } from 'next/server';
import { ReadableStream } from 'stream/web';
import { runInThisContext } from 'vm';

import type { AdminConfig } from '@/lib/admin.types';
import { getAuthInfoFromCookie } from '@/lib/auth';
import { getConfig } from '@/lib/config';

import { GET } from './route';

jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status || 200,
      json: async () => body,
    }),
  },
}));
jest.mock('@/lib/auth');
jest.mock('@/lib/config', () => ({
  getConfig: jest.fn(),
  API_CONFIG: { search: { headers: { Accept: 'application/json' } } },
}));

const mockAuth = getAuthInfoFromCookie as jest.MockedFunction<
  typeof getAuthInfoFromCookie
>;
const mockConfig = getConfig as jest.MockedFunction<typeof getConfig>;
// Jest 27 的沙箱未暴露 Node 的原生 Response。
const Response = runInThisContext('Response') as typeof globalThis.Response;
const fetchMock = jest.fn();
const originalFetch = globalThis.fetch;
const originalResponse = globalThis.Response;
const originalStream = globalThis.ReadableStream;
const source = {
  key: 'demo',
  name: '测试源',
  api: 'https://cms.example/api.php?token=demo&wd=old&ids=1&t=2&pg=8&ac=detail',
};
const request = {
  url: 'http://localhost/api/admin/source/validate',
} as NextRequest;

async function readEvents() {
  const response = await GET(request);
  expect(response.headers.get('Content-Type')).toBe('text/event-stream');
  return (await response.text())
    .trim()
    .split('\n\n')
    .map((event) => JSON.parse(event.replace(/^data: /, '')));
}

beforeEach(() => {
  jest.clearAllMocks();
  globalThis.fetch = fetchMock;
  globalThis.Response = Response as unknown as typeof globalThis.Response;
  globalThis.ReadableStream =
    ReadableStream as unknown as typeof globalThis.ReadableStream;
  mockAuth.mockReturnValue({ username: 'owner' });
  mockConfig.mockResolvedValue({
    SourceConfig: [source],
  } as unknown as AdminConfig);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.Response = originalResponse;
  globalThis.ReadableStream = originalStream;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('requires authentication before checking sources', async () => {
  mockAuth.mockReturnValue(null);
  expect((await GET(request)).status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  { code: 1, list: [{ vod_id: 1, vod_name: '任意影片' }] },
  { code: '1', list: [] },
  { list: [] },
])('accepts valid list responses without a keyword: %j', async (body) => {
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body)));
  const events = await readEvents();
  expect(events).toEqual([
    { type: 'start', totalSources: 1 },
    {
      type: 'source_result',
      source: 'demo',
      status: 'valid',
      message: 'API 响应正常',
    },
    { type: 'complete', completedSources: 1 },
  ]);
  const [url, options] = fetchMock.mock.calls[0];
  const params = new URL(url).searchParams;
  expect(Object.fromEntries(params)).toEqual({
    token: 'demo',
    ac: 'list',
    pg: '1',
  });
  expect(options.cache).toBe('no-store');
});

test.each([
  ['<html>Bad gateway</html>', 200, '接口未返回有效 JSON'],
  ['null', 200, '接口返回的数据格式无效'],
  ['[]', 200, '接口返回的数据格式无效'],
  ['{}', 200, '接口未返回有效的视频列表'],
  ['{"list":{}}', 200, '接口未返回有效的视频列表'],
  ['{"code":0,"list":[]}', 200, '接口返回错误状态'],
  ['{"success":false,"list":[]}', 200, '接口返回错误状态'],
  ['{"error":"denied","list":[]}', 200, '接口返回错误状态'],
  ['{}', 503, '接口返回 HTTP 503'],
])(
  'rejects invalid upstream responses: %s (%s)',
  async (body, status, message) => {
    fetchMock.mockResolvedValue(new Response(body, { status }));
    const events = await readEvents();
    expect(events[1]).toEqual({
      type: 'source_error',
      source: 'demo',
      status: 'invalid',
      message,
    });
    expect(events[2]).toEqual({ type: 'complete', completedSources: 1 });
  }
);

test('reports network errors', async () => {
  fetchMock.mockRejectedValue(new Error('fetch failed'));
  expect((await readEvents())[1]).toMatchObject({
    status: 'invalid',
    message: 'fetch failed',
  });
});

test('keeps the timeout active while reading the response body', async () => {
  const timeoutSpy = jest.spyOn(globalThis, 'setTimeout');
  let notifyBodyStarted: () => void = () => undefined;
  const bodyStarted = new Promise<void>((resolve) => {
    notifyBodyStarted = resolve;
  });
  fetchMock.mockImplementation(async (_url, { signal }) => ({
    ok: true,
    json: () =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
        notifyBodyStarted();
      }),
  }));
  const pending = readEvents();
  await bodyStarted;
  expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 10000);
  const abortRequest = timeoutSpy.mock.calls[0][0];
  abortRequest();
  expect((await pending)[1]).toMatchObject({
    status: 'invalid',
    message: '接口请求超时（10 秒）',
  });
});

test('completes an empty source configuration', async () => {
  mockConfig.mockResolvedValue({ SourceConfig: [] } as unknown as AdminConfig);
  expect(await readEvents()).toEqual([
    { type: 'start', totalSources: 0 },
    { type: 'complete', completedSources: 0 },
  ]);
  expect(fetchMock).not.toHaveBeenCalled();
});

test('continues checking other sources after a failure', async () => {
  mockConfig.mockResolvedValue({
    SourceConfig: [source, { ...source, key: 'second' }],
  } as unknown as AdminConfig);
  fetchMock.mockRejectedValueOnce(new Error('fetch failed'));
  fetchMock.mockResolvedValueOnce(new Response('{"list":[]}'));
  const events = await readEvents();
  expect(events).toContainEqual(
    expect.objectContaining({ source: 'demo', status: 'invalid' })
  );
  expect(events).toContainEqual(
    expect.objectContaining({ source: 'second', status: 'valid' })
  );
  expect(events[events.length - 1]).toEqual({
    type: 'complete',
    completedSources: 2,
  });
});
