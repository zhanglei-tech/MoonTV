/** @jest-environment node */

import type { NextRequest } from 'next/server';

import type { AdminConfig } from '@/lib/admin.types';
import { getAuthInfoFromCookie } from '@/lib/auth';
import { getAvailableApiSites, getConfig } from '@/lib/config';
import {
  getSourceCategories,
  getSourceVideos,
  SourceBrowserRequestError,
} from '@/lib/source-browser';

import { GET } from './route';

jest.mock('next/server', () => ({
  NextResponse: {
    json: (
      body: unknown,
      init: { status?: number; headers?: Record<string, string> }
    ) => ({
      status: init.status || 200,
      headers: { get: (key: string) => init.headers?.[key] },
      json: async () => body,
    }),
  },
}));
jest.mock('undici', () => ({ EnvHttpProxyAgent: jest.fn() }));
jest.mock('@/lib/auth');
jest.mock('@/lib/config');
jest.mock('@/lib/source-browser', () => ({
  ...jest.requireActual('@/lib/source-browser'),
  getSourceCategories: jest.fn(),
  getSourceVideos: jest.fn(),
}));

const mockAuth = getAuthInfoFromCookie as jest.MockedFunction<
  typeof getAuthInfoFromCookie
>;
const mockConfig = getConfig as jest.MockedFunction<typeof getConfig>;
const mockSources = getAvailableApiSites as jest.MockedFunction<
  typeof getAvailableApiSites
>;
const mockCategories = getSourceCategories as jest.MockedFunction<
  typeof getSourceCategories
>;
const mockVideos = getSourceVideos as jest.MockedFunction<
  typeof getSourceVideos
>;
const source = {
  key: 'demo',
  name: '测试源',
  api: 'https://cms.example/api.php',
};

const request = (query = '') =>
  ({
    nextUrl: new URL(`http://localhost/api/source-browser${query}`),
  } as NextRequest);

beforeEach(() => {
  jest.resetAllMocks();
  mockAuth.mockReturnValue({ username: 'viewer' });
  mockConfig.mockResolvedValue({
    SiteConfig: { EnableSourceBrowser: true, DisableYellowFilter: false },
    UserConfig: { Users: [{ username: 'viewer', role: 'user' }] },
  } as AdminConfig);
  mockSources.mockResolvedValue([source]);
  mockCategories.mockResolvedValue([]);
});

test('requires authentication', async () => {
  mockAuth.mockReturnValue(null);
  expect((await GET(request())).status).toBe(401);
  expect(mockSources).not.toHaveBeenCalled();
});

test('rejects banned and removed users', async () => {
  const config = await mockConfig();
  config.UserConfig.Users[0].banned = true;
  expect((await GET(request())).status).toBe(403);
  config.UserConfig.Users = [];
  expect((await GET(request())).status).toBe(403);
  expect(mockSources).not.toHaveBeenCalled();
});

test('hides navigation and blocks browsing while disabled', async () => {
  const config = await mockConfig();
  config.SiteConfig.EnableSourceBrowser = false;
  expect(await (await GET(request())).json()).toEqual({ sources: [] });
  expect((await GET(request('?source=demo'))).status).toBe(403);
  expect(mockSources).not.toHaveBeenCalled();
});

test('returns only authorized source names and keys with private caching', async () => {
  const response = await GET(request());
  expect(await response.json()).toEqual({
    sources: [{ key: 'demo', name: '测试源' }],
  });
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(mockSources).toHaveBeenCalledWith('viewer');
});

test('blocks disabled or unauthorized sources before calling upstream', async () => {
  mockSources.mockResolvedValue([]);
  expect((await GET(request('?source=demo'))).status).toBe(404);
  expect(mockVideos).not.toHaveBeenCalled();
  expect(mockCategories).not.toHaveBeenCalled();
});

test('returns categories and applies the site content filter', async () => {
  mockCategories.mockResolvedValue([
    { id: '1', name: '电影' },
    { id: '2', name: '伦理片' },
  ]);
  const response = await GET(request('?source=demo&view=categories'));
  expect(await response.json()).toEqual({
    source: { key: 'demo', name: '测试源' },
    categories: [{ id: '1', name: '电影' }],
  });
});

test('forwards category and page and filters resource types', async () => {
  const videos = {
    results: [
      { id: '1', type_name: '电影' },
      { id: '2', type_name: '伦理片' },
    ],
    pageCount: 3,
    total: 45,
  } as Awaited<ReturnType<typeof getSourceVideos>>;
  mockVideos.mockResolvedValue(videos);
  const response = await GET(request('?source=demo&category=11&page=2'));
  expect(mockVideos).toHaveBeenCalledWith(source, '11', 2);
  expect(await response.json()).toEqual({
    ...videos,
    results: [videos.results[0]],
  });
});

test('loads all descendants when browsing a parent category', async () => {
  mockCategories.mockResolvedValue([
    { id: '7', name: '连续剧', parentId: '0' },
    { id: '11', name: '国产剧', parentId: '7' },
    { id: '12', name: '海外剧', parentId: '7' },
    { id: '13', name: '日剧', parentId: '12' },
  ]);
  mockVideos.mockImplementation(async (_source, category, page) => ({
    results: [
      {
        id: `${category}-${page}`,
        title: category,
        poster: '',
        episodes: [],
        episodes_titles: [],
        source: 'demo',
        source_name: '测试源',
        year: '2026',
        type_name: category,
      },
    ],
    pageCount: category === '12' ? 4 : 2,
    total: category === '12' ? 30 : 15,
  }));

  const response = await GET(request('?source=demo&category=7&page=2'));

  expect(
    mockVideos.mock.calls.map(([, category, page]) => [category, page])
  ).toEqual([
    ['7', 2],
    ['11', 2],
    ['12', 2],
    ['13', 2],
  ]);
  expect(await response.json()).toEqual({
    results: [
      {
        id: '7-2',
        title: '7',
        poster: '',
        episodes: [],
        episodes_titles: [],
        source: 'demo',
        source_name: '测试源',
        year: '2026',
        type_name: '7',
      },
      {
        id: '11-2',
        title: '11',
        poster: '',
        episodes: [],
        episodes_titles: [],
        source: 'demo',
        source_name: '测试源',
        year: '2026',
        type_name: '11',
      },
      {
        id: '12-2',
        title: '12',
        poster: '',
        episodes: [],
        episodes_titles: [],
        source: 'demo',
        source_name: '测试源',
        year: '2026',
        type_name: '12',
      },
      {
        id: '13-2',
        title: '13',
        poster: '',
        episodes: [],
        episodes_titles: [],
        source: 'demo',
        source_name: '测试源',
        year: '2026',
        type_name: '13',
      },
    ],
    pageCount: 4,
    total: 75,
  });
});

test.each(['0', '-1', '1.5', 'abc', '9007199254740992'])(
  'rejects invalid page %s',
  async (page) => {
    expect((await GET(request(`?source=demo&page=${page}`))).status).toBe(400);
    expect(mockVideos).not.toHaveBeenCalled();
  }
);

test('allows content when the site filter is disabled', async () => {
  const config = await mockConfig();
  config.SiteConfig.DisableYellowFilter = true;
  mockCategories.mockResolvedValue([{ id: '2', name: '伦理片' }]);
  expect(
    (await (await GET(request('?source=demo&view=categories'))).json())
      .categories
  ).toHaveLength(1);
});

test.each(['?source=demo', '?source=demo&view=categories'])(
  'returns a specific timeout response for %s',
  async (query) => {
    const error = new SourceBrowserRequestError('视频源请求超时（30 秒）', 504);
    mockVideos.mockRejectedValue(error);
    mockCategories.mockRejectedValue(error);
    const response = await GET(request(query));
    expect(response.status).toBe(504);
    expect(await response.json()).toEqual({ error: error.message });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  }
);

test('returns a specific connection failure', async () => {
  mockVideos.mockRejectedValue(new SourceBrowserRequestError('无法连接视频源'));
  const response = await GET(request('?source=demo'));
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: '无法连接视频源' });
});

test('returns an actionable upstream failure without exposing upstream details', async () => {
  mockVideos.mockRejectedValue(new Error('private upstream address'));
  const response = await GET(request('?source=demo'));
  expect(response.status).toBe(502);
  expect((await response.json()).error).toContain('视频源请求失败');
});
