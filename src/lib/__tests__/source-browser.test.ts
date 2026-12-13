/** @jest-environment node */

import { EnvHttpProxyAgent } from 'undici';

import type { ApiSite } from '@/lib/config';
import type { SourceCategory } from '@/lib/source-browser';
import { getSourceCategories, getSourceVideos } from '@/lib/source-browser';

jest.mock('@/lib/db', () => ({ db: {} }));
jest.mock('undici', () => ({ EnvHttpProxyAgent: jest.fn() }));

const proxyEnvKeys = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'http_proxy',
  'https_proxy',
] as const;
const originalProxyEnv = proxyEnvKeys.map(
  (key) => [key, process.env[key]] as const
);

const apiSite: ApiSite = {
  key: 'test-source',
  name: '测试采集源',
  api: 'https://cms.example/api.php?token=keep&custom=a%26b&ac=detail&wd=old&ids=8&t=9&pg=7&page=3&limit=1&offset=5&h=24',
};
const originalFetch = globalThis.fetch;
const fetchMock = jest.fn();

function respondWith(data: unknown) {
  fetchMock.mockResolvedValue({
    ok: true,
    json: jest.fn().mockResolvedValue(data),
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as typeof fetch;
  for (const key of proxyEnvKeys) delete process.env[key];
});

afterEach(() => {
  expect(jest.getTimerCount()).toBe(0);
  jest.useRealTimers();
  jest.restoreAllMocks();
  globalThis.fetch = originalFetch;
  for (const [key, value] of originalProxyEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('source proxy configuration', () => {
  it.each(proxyEnvKeys)(
    'uses an environment proxy configured by %s',
    async (key) => {
      process.env[key] = 'http://proxy.example:7890';
      respondWith({ class: [], list: [], pagecount: 0, total: 0 });
      await getSourceCategories(apiSite);
      await getSourceVideos(apiSite, '', 1);
      const categoryDispatcher = fetchMock.mock.calls[0][1].dispatcher;
      expect(categoryDispatcher).toBeInstanceOf(EnvHttpProxyAgent);
      expect(fetchMock.mock.calls[1][1].dispatcher).toBe(categoryDispatcher);
    }
  );

  it('uses direct requests when no proxy is configured', async () => {
    respondWith({ class: [] });
    await getSourceCategories(apiSite);
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty('dispatcher');
  });
});

describe('getSourceCategories', () => {
  it('normalizes category IDs and names and preserves parent IDs', async () => {
    respondWith({
      code: 1,
      class: [
        { type_id: 1, type_name: '  电影  ', type_pid: 0 },
        { type_id: '11', type_name: ' 动作\n  电影 ', type_pid: '1' },
        { type_id: 'tv', type_name: '电视剧' },
      ],
    });

    const categories: SourceCategory[] = await getSourceCategories(apiSite);
    expect(categories).toEqual([
      { id: '1', name: '电影', parentId: '0' },
      { id: '11', name: '动作 电影', parentId: '1' },
      { id: 'tv', name: '电视剧' },
    ]);
  });

  it('preserves unrelated URL parameters and clears conflicting parameters', async () => {
    respondWith({ code: '1', class: [] });
    await expect(getSourceCategories(apiSite)).resolves.toEqual([]);

    const [input, options] = fetchMock.mock.calls[0];
    const url = new URL(input as string);
    expect(url.origin + url.pathname).toBe('https://cms.example/api.php');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      token: 'keep',
      custom: 'a&b',
      ac: 'list',
    });
    expect(options).toEqual({
      headers: expect.objectContaining({ Accept: 'application/json' }),
      cache: 'no-store',
      signal: expect.any(AbortSignal),
    });
  });

  it.each([
    null,
    [],
    {},
    { class: {} },
    { class: [null] },
    { class: [{ type_name: '电影' }] },
    { class: [{ type_id: {}, type_name: '电影' }] },
    { class: [{ type_id: 1, type_name: ' ' }] },
    { class: [{ type_id: 1, type_name: '电影', type_pid: false }] },
  ])('rejects malformed category data %#', async (data) => {
    respondWith(data);
    await expect(getSourceCategories(apiSite)).rejects.toThrow();
  });
});

describe('getSourceVideos', () => {
  it('normalizes cards without playback links and numeric pagination strings', async () => {
    respondWith({
      code: 1,
      pagecount: '12',
      total: '235',
      list: [
        {
          vod_id: 42,
          vod_name: '  示例\n  电影  ',
          vod_pic: 'https://img.example/poster.jpg',
          vod_year: 2024,
          vod_content: '<p>剧情 &amp; 简介</p><p>第二行&nbsp;内容</p>',
          vod_class: '剧情',
          type_name: '电影',
          vod_douban_id: '12345',
        },
        { vod_id: '43', vod_name: '待补全影片', vod_play_url: '' },
      ],
    });

    const result = await getSourceVideos(apiSite, '科幻 & 动作', 2);
    expect(result).toEqual({
      pageCount: 12,
      total: 235,
      results: [
        {
          id: '42',
          title: '示例 电影',
          poster: 'https://img.example/poster.jpg',
          episodes: [],
          episodes_titles: [],
          source: 'test-source',
          source_name: '测试采集源',
          class: '剧情',
          year: '2024',
          desc: '剧情 & 简介\n第二行 内容',
          type_name: '电影',
          douban_id: 12345,
        },
        expect.objectContaining({
          id: '43',
          title: '待补全影片',
          poster: '',
          year: 'unknown',
          desc: '',
          episodes: [],
          episodes_titles: [],
        }),
      ],
    });
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      token: 'keep',
      custom: 'a&b',
      ac: 'videolist',
      t: '科幻 & 动作',
      pg: '2',
    });
    expect(fetchMock.mock.calls[0][1]).toEqual(
      expect.objectContaining({ cache: 'no-store' })
    );
  });

  it('uses the longest m3u8 playback group like search normalization', async () => {
    respondWith({
      pagecount: 1,
      total: 1,
      list: [
        {
          vod_id: '001',
          vod_name: '影片',
          vod_year: '上映于 2023 年',
          vod_play_url:
            '预告$https://video.example/trailer.mp4$$$正片$https://video.example/a.m3u8$$$上集$https://video.example/b.m3u8#下集$https://video.example/c.m3u8',
        },
      ],
    });
    const { results } = await getSourceVideos(apiSite, '1', 1);
    expect(results[0]).toEqual(
      expect.objectContaining({
        id: '001',
        year: '2023',
        episodes: [
          'https://video.example/b.m3u8',
          'https://video.example/c.m3u8',
        ],
        episodes_titles: ['上集', '下集'],
      })
    );
  });

  it('accepts empty pages and zero pagination', async () => {
    respondWith({ code: 1, pagecount: '0', total: '0', list: [] });
    await expect(getSourceVideos(apiSite, '1', 1)).resolves.toEqual({
      results: [],
      pageCount: 0,
      total: 0,
    });
  });

  it('browses all categories without a type filter', async () => {
    respondWith({ pagecount: 1, total: 0, list: [] });
    await expect(getSourceVideos(apiSite, '', 1)).resolves.toEqual({
      results: [],
      pageCount: 1,
      total: 0,
    });
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.searchParams.has('t')).toBe(false);
    expect(url.searchParams.get('ac')).toBe('videolist');
    expect(url.searchParams.get('pg')).toBe('1');
  });

  it.each(['', '  ', null])(
    'accepts absent optional Douban ID %s',
    async (id) => {
      respondWith({
        pagecount: 1,
        total: 1,
        list: [{ vod_id: 1, vod_name: '影片', vod_douban_id: id }],
      });
      const { results } = await getSourceVideos(apiSite, '', 1);
      expect(results[0].douban_id).toBeUndefined();
    }
  );

  it('fetches each browsing request independently', async () => {
    respondWith({ pagecount: 1, total: 0, list: [] });
    await getSourceVideos(apiSite, '1', 1);
    await getSourceVideos(apiSite, '1', 1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    {},
    { list: {}, pagecount: 1, total: 0 },
    { list: [], total: 0 },
    { list: [], pagecount: 1 },
    { list: [], pagecount: 'bad', total: 0 },
    { list: [], pagecount: 1.5, total: 0 },
    { list: [], pagecount: 1, total: -1 },
    { list: [], pagecount: 1, total: null },
    { list: [], pagecount: 1, total: '' },
    { list: [], pagecount: true, total: 0 },
    { list: [null], pagecount: 1, total: 1 },
    { list: [{ vod_name: '影片' }], pagecount: 1, total: 1 },
    { list: [{ vod_id: 1, vod_name: false }], pagecount: 1, total: 1 },
  ])('rejects malformed video data %#', async (data) => {
    respondWith(data);
    await expect(getSourceVideos(apiSite, '1', 1)).rejects.toThrow();
  });

  it.each([0, -1, 1.5, NaN, Infinity])(
    'rejects an invalid page %s before fetching',
    async (page) => {
      await expect(getSourceVideos(apiSite, '1', page)).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );
});

describe('upstream failures and timeout cleanup', () => {
  it.each([
    { code: 0, msg: '接口已关闭' },
    { code: '0', msg: '接口已关闭' },
    { code: 500, message: '接口已关闭' },
    { success: false, message: '接口已关闭' },
    { error: 'failure', message: '接口已关闭' },
  ])('rejects reported errors even with valid lists %#', async (error) => {
    respondWith({ ...error, class: [], list: [], pagecount: 0, total: 0 });
    await expect(getSourceCategories(apiSite)).rejects.toThrow('接口已关闭');
    await expect(getSourceVideos(apiSite, '1', 1)).rejects.toThrow(
      '接口已关闭'
    );
  });

  it('rejects HTTP errors and cleans up the timer', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503 });
    await expect(getSourceCategories(apiSite)).rejects.toThrow('503');
  });

  it('reports invalid JSON without exposing the response body', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: jest.fn().mockRejectedValue(new SyntaxError('Invalid JSON')),
    });
    await expect(getSourceCategories(apiSite)).rejects.toThrow(
      '视频源接口未返回有效 JSON'
    );
  });

  it('reports network failures without exposing connection details', async () => {
    fetchMock.mockRejectedValue(new Error('private upstream address'));
    await expect(getSourceVideos(apiSite, '1', 1)).rejects.toMatchObject({
      name: 'SourceBrowserRequestError',
      message: '无法连接视频源，请检查该站点是否可访问或服务器网络是否正常',
      status: 502,
    });
  });

  it('keeps the timeout active until JSON parsing completes', async () => {
    let resolveBody: (data: unknown) => void = () => undefined;
    const body = new Promise((resolve) => {
      resolveBody = resolve;
    });
    let markBodyStarted: () => void = () => undefined;
    const bodyStarted = new Promise<void>((resolve) => {
      markBodyStarted = resolve;
    });
    const json = jest.fn().mockImplementation(() => {
      markBodyStarted();
      return body;
    });
    fetchMock.mockResolvedValue({ ok: true, json });

    const request = getSourceCategories(apiSite);
    await bodyStarted;
    expect(json).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(1);
    resolveBody({ class: [] });
    await expect(request).resolves.toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('allows responses taking longer than eight seconds', async () => {
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(
            () => resolve({ ok: true, json: async () => ({ class: [] }) }),
            12000
          );
        })
    );
    const request = getSourceCategories(apiSite);
    const options = fetchMock.mock.calls[0][1] as RequestInit;
    jest.advanceTimersByTime(12000);
    await expect(request).resolves.toEqual([]);
    expect(options.signal?.aborted).toBe(false);
  });

  it('aborts a stalled response body and cleans up the timer', async () => {
    let markBodyStarted: () => void = () => undefined;
    const bodyStarted = new Promise<void>((resolve) => {
      markBodyStarted = resolve;
    });
    fetchMock.mockImplementation((_input: unknown, options?: RequestInit) =>
      Promise.resolve({
        ok: true,
        json: () =>
          new Promise((_resolve, reject) => {
            markBodyStarted();
            options?.signal?.addEventListener('abort', () => {
              const error = new Error('The operation was aborted');
              error.name = 'AbortError';
              reject(error);
            });
          }),
      })
    );

    const request = getSourceVideos(apiSite, '1', 1);
    const rejection = expect(request).rejects.toMatchObject({
      name: 'SourceBrowserRequestError',
      message: expect.stringContaining('超时（30 秒）'),
      status: 504,
    });
    await bodyStarted;
    const options = fetchMock.mock.calls[0][1] as RequestInit;
    jest.advanceTimersByTime(8000);
    expect(options.signal?.aborted).toBe(false);
    jest.advanceTimersByTime(22000);
    await rejection;
    expect(options.signal?.aborted).toBe(true);
  });

  it('aborts a stalled fetch and cleans up the timer', async () => {
    fetchMock.mockImplementation(
      (_input: unknown, options?: RequestInit) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            const error = new Error('The operation was aborted');
            error.name = 'AbortError';
            reject(error);
          });
        })
    );

    const request = getSourceCategories(apiSite);
    const rejection = expect(request).rejects.toMatchObject({
      name: 'SourceBrowserRequestError',
      message: expect.stringContaining('超时（30 秒）'),
      status: 504,
    });
    jest.advanceTimersByTime(30000);
    await rejection;
  });
});
