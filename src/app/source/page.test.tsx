import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import React from 'react';

import type { SearchResult } from '@/lib/types';

import SourcePage from './page';

const mockPush = jest.fn();
let mockParams = new URLSearchParams('key=demo');
const mockFetch = jest.fn();
const originalFetch = global.fetch;
const originalObserver = global.IntersectionObserver;
const mockObservers: {
  callback: IntersectionObserverCallback;
  observer: IntersectionObserver;
}[] = [];

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => mockParams,
}));
jest.mock('@/components/PageLayout', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
jest.mock('@/components/VideoCard', () => ({
  __esModule: true,
  default: (props: {
    title: string;
    source: string;
    id: string;
    from: string;
  }) => (
    <a
      href={`/play?source=${props.source}&id=${props.id}`}
      data-from={props.from}
    >
      {props.title}
    </a>
  ),
}));
jest.mock('@/components/VirtualGrid', () => ({
  __esModule: true,
  default: ({
    items,
    renderItem,
  }: {
    items: SearchResult[];
    renderItem: (item: SearchResult, index: number) => React.ReactNode;
  }) => (
    <div>
      {items.map((item, index) => (
        <React.Fragment key={item.id}>{renderItem(item, index)}</React.Fragment>
      ))}
    </div>
  ),
}));

function respond(body: unknown, ok = true) {
  return Promise.resolve({ ok, json: async () => body });
}

test('restores parent rows from a child URL and navigates to all parent resources', async () => {
  mockParams = new URLSearchParams('key=demo&category=11');
  mockFetch.mockImplementation((url: string) =>
    url.includes('view=categories')
      ? respond({
          source: { key: 'demo', name: '测试源' },
          categories: [
            { id: '7', name: '电影', parentId: '0' },
            { id: '11', name: '动作片', parentId: '7' },
          ],
        })
      : respond(resourcePage(1))
  );
  render(<SourcePage />);
  const root = within(await screen.findByRole('group', { name: '一级分类' }));
  expect(root.getByRole('button', { name: '电影' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  const children = within(screen.getByRole('group', { name: '电影子分类' }));
  expect(children.getByRole('button', { name: '动作片' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  fireEvent.click(children.getByRole('button', { name: '全部' }));
  expect(mockPush).toHaveBeenLastCalledWith('/source?key=demo&category=7');
});

function resourcePage(page: number, pageCount = 3) {
  return {
    results: [
      {
        id: String(41 + page),
        title: page === 1 ? '示例影片' : `第 ${page} 页影片`,
        source: 'demo',
        episodes: [],
        year: '2026',
      },
    ],
    pageCount,
    total: 60,
  };
}

beforeEach(() => {
  mockPush.mockReset();
  mockParams = new URLSearchParams('key=demo');
  mockFetch.mockReset();
  mockObservers.length = 0;
  global.fetch = mockFetch;
  global.IntersectionObserver = jest.fn(
    (callback: IntersectionObserverCallback) => {
      const observer = {
        observe: jest.fn(),
        disconnect: jest.fn(),
      } as unknown as IntersectionObserver;
      mockObservers.push({ callback, observer });
      return observer;
    }
  ) as unknown as typeof IntersectionObserver;
  mockFetch.mockImplementation((url: string) => {
    const params = new URL(url, 'http://localhost').searchParams;
    return params.get('view') === 'categories'
      ? respond({
          source: { key: 'demo', name: '测试源' },
          categories: [{ id: '11', name: '动作片' }],
        })
      : respond(resourcePage(Number(params.get('page'))));
  });
});

afterEach(() => {
  global.fetch = originalFetch;
  global.IntersectionObserver = originalObserver;
});

function reachListEnd() {
  const record = mockObservers[mockObservers.length - 1];
  expect(record).toBeDefined();
  act(() =>
    record.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      record.observer
    )
  );
}

function videoRequests() {
  return mockFetch.mock.calls.filter(
    ([url]: [string]) => !url.includes('view=categories')
  );
}
test('loads the first page and passes source/id to playback cards', async () => {
  mockParams = new URLSearchParams('key=demo&page=9');
  render(<SourcePage />);
  expect(
    await screen.findByRole('heading', { name: '测试源' })
  ).toBeInTheDocument();
  const card = await screen.findByRole('link', { name: '示例影片' });
  expect(card).toHaveAttribute('href', '/play?source=demo&id=42');
  expect(card).toHaveAttribute('data-from', 'search');
  expect(screen.getByRole('button', { name: '全部' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  expect(videoRequests()[0][0]).toContain('page=1');
  expect(
    screen.queryByRole('button', { name: '下一页' })
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: '上一页' })
  ).not.toBeInTheDocument();
});

test('appends pages on scroll and stops at the last page', async () => {
  render(<SourcePage />);
  await screen.findByRole('link', { name: '示例影片' });
  reachListEnd();
  await screen.findByRole('link', { name: '第 2 页影片' });
  expect(screen.getByRole('link', { name: '示例影片' })).toBeInTheDocument();
  expect(videoRequests()[1][0]).toContain('page=2');
  const observer = mockObservers[mockObservers.length - 1];
  reachListEnd();
  await screen.findByRole('link', { name: '第 3 页影片' });
  expect(screen.getByText('已加载全部内容')).toBeInTheDocument();
  act(() =>
    observer.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      observer.observer
    )
  );
  expect(videoRequests()).toHaveLength(3);
  expect(mockPush).not.toHaveBeenCalled();
});

test('prevents duplicate requests and removes duplicate videos across pages', async () => {
  render(<SourcePage />);
  await screen.findByRole('link', { name: '示例影片' });
  let resolvePage: (value: unknown) => void = () => undefined;
  mockFetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolvePage = resolve;
      })
  );
  const record = mockObservers[mockObservers.length - 1];
  act(() => {
    for (let count = 0; count < 3; count++) {
      record.callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        record.observer
      );
    }
  });
  expect(videoRequests()).toHaveLength(2);
  expect(screen.getByRole('link', { name: '示例影片' })).toBeInTheDocument();
  await act(async () => {
    resolvePage(
      respond({
        ...resourcePage(2),
        results: [...resourcePage(1).results, ...resourcePage(2).results],
      })
    );
  });
  await screen.findByRole('link', { name: '第 2 页影片' });
  expect(screen.getAllByRole('link', { name: '示例影片' })).toHaveLength(1);
});

test('preserves loaded cards and retries the failed page', async () => {
  render(<SourcePage />);
  await screen.findByRole('link', { name: '示例影片' });
  mockFetch.mockImplementationOnce(() => respond({ error: '加载失败' }, false));
  reachListEnd();
  expect(await screen.findByRole('alert')).toHaveTextContent('加载失败');
  expect(screen.getByRole('link', { name: '示例影片' })).toBeInTheDocument();
  const observersBeforeRetry = mockObservers.length;
  expect(videoRequests()[1][0]).toContain('page=2');
  fireEvent.click(screen.getByRole('button', { name: '重试加载资源' }));
  await screen.findByRole('link', { name: '第 2 页影片' });
  expect(videoRequests()[2][0]).toContain('page=2');
  expect(mockObservers.length).toBeGreaterThan(observersBeforeRetry);
  expect(
    mockFetch.mock.calls.filter(([url]: [string]) =>
      url.includes('view=categories')
    )
  ).toHaveLength(1);
});

test('resets the list and cancels loading when the category changes', async () => {
  const view = render(<SourcePage />);
  await screen.findByRole('link', { name: '示例影片' });
  let resolveOld: (value: unknown) => void = () => undefined;
  mockFetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve;
      })
  );
  reachListEnd();
  const signal = videoRequests()[1][1].signal as AbortSignal;
  fireEvent.click(screen.getByRole('button', { name: '动作片' }));
  expect(mockPush).toHaveBeenLastCalledWith('/source?key=demo&category=11');
  mockParams = new URLSearchParams('key=demo&category=11');
  mockFetch.mockImplementationOnce(() =>
    respond({
      ...resourcePage(1),
      results: [
        { ...resourcePage(1).results[0], id: 'new', title: '新分类影片' },
      ],
    })
  );
  view.rerender(<SourcePage />);
  await screen.findByRole('link', { name: '新分类影片' });
  expect(signal.aborted).toBe(true);
  expect(videoRequests()[2][0]).toContain('category=11&page=1');
  await act(async () => {
    resolveOld(respond(resourcePage(2)));
  });
  expect(
    screen.queryByRole('link', { name: '示例影片' })
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: '第 2 页影片' })
  ).not.toBeInTheDocument();
  reachListEnd();
  await screen.findByRole('link', { name: '第 2 页影片' });
  expect(videoRequests()[3][0]).toContain('category=11&page=2');
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  expect(mockPush).toHaveBeenLastCalledWith('/source?key=demo');
});

test('continues after a filtered empty page when the source has more pages', async () => {
  mockFetch.mockImplementation((url: string) => {
    if (url.includes('view=categories'))
      return respond({ source: { name: '测试源' }, categories: [] });
    const page = Number(
      new URL(url, 'http://localhost').searchParams.get('page')
    );
    return respond(
      page === 1 ? { results: [], pageCount: 2, total: 40 } : resourcePage(2, 2)
    );
  });
  render(<SourcePage />);
  await waitFor(() => expect(mockObservers.length).toBeGreaterThan(0));
  expect(
    screen.queryByText('该分类下暂无可显示的资源')
  ).not.toBeInTheDocument();
  reachListEnd();
  await screen.findByRole('link', { name: '第 2 页影片' });
  expect(screen.getByText('已加载全部内容')).toBeInTheDocument();
});

test('shows an empty state when the source has no pages', async () => {
  mockFetch.mockImplementation((url: string) =>
    url.includes('view=categories')
      ? respond({ source: { name: '测试源' }, categories: [] })
      : respond({ results: [], pageCount: 0, total: 0 })
  );
  render(<SourcePage />);
  await screen.findByText('该分类下暂无可显示的资源');
  expect(mockObservers).toHaveLength(0);
});

test('retries initial category and resource errors separately', async () => {
  mockFetch.mockImplementation(() =>
    respond({ error: '视频源请求失败' }, false)
  );
  render(<SourcePage />);
  await screen.findByRole('button', { name: '重试加载资源' });
  await screen.findByRole('button', { name: '重试加载分类' });
  const initialVideoCalls = videoRequests().length;
  fireEvent.click(screen.getByRole('button', { name: '重试加载分类' }));
  await waitFor(() => expect(mockFetch.mock.calls.length).toBe(3));
  expect(videoRequests()).toHaveLength(initialVideoCalls);
  mockFetch.mockImplementationOnce(() => respond(resourcePage(1)));
  fireEvent.click(screen.getByRole('button', { name: '重试加载资源' }));
  await screen.findByRole('link', { name: '示例影片' });
  expect(videoRequests()[1][0]).toContain('page=1');
});

test('aborts old source requests and ignores late responses', async () => {
  let resolveOld: (value: unknown) => void = () => undefined;
  const oldResponse = new Promise((resolve) => {
    resolveOld = resolve;
  });
  const signals: AbortSignal[] = [];
  mockFetch.mockImplementation(
    (url: string, options: { signal: AbortSignal }) => {
      if (url.includes('source=demo')) {
        signals.push(options.signal);
        return oldResponse;
      }
      return url.includes('view=categories')
        ? respond({
            source: { key: 'other', name: '另一个源' },
            categories: [],
          })
        : respond({ results: [], pageCount: 0, total: 0 });
    }
  );
  const view = render(<SourcePage />);
  mockParams = new URLSearchParams('key=other');
  view.rerender(<SourcePage />);
  await screen.findByRole('heading', { name: '另一个源' });
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  await act(async () => {
    resolveOld(
      respond({
        source: { name: '过期结果' },
        categories: [],
        ...resourcePage(1),
      })
    );
  });
  expect(
    screen.queryByRole('heading', { name: '过期结果' })
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: '示例影片' })
  ).not.toBeInTheDocument();
});
