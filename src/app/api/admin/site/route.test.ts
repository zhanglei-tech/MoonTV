/** @jest-environment node */

import type { NextRequest } from 'next/server';

import type { AdminConfig } from '@/lib/admin.types';
import { getAuthInfoFromCookie } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { db } from '@/lib/db';

import { POST } from './route';

jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status || 200,
      json: async () => body,
    }),
  },
}));
jest.mock('@/lib/auth');
jest.mock('@/lib/config');
jest.mock('@/lib/db', () => ({ db: { saveAdminConfig: jest.fn() } }));

const settings = {
  SiteName: '测试站点',
  Announcement: '',
  SearchDownstreamMaxPage: 5,
  SiteInterfaceCacheTime: 7200,
  DoubanProxyType: 'direct',
  DoubanProxy: '',
  DoubanImageProxyType: 'server',
  DoubanImageProxy: '',
  DisableYellowFilter: false,
  FluidSearch: true,
  EnableWebLive: false,
};
const originalStorage = process.env.NEXT_PUBLIC_STORAGE_TYPE;
const originalOwner = process.env.USERNAME;
const mockAuth = getAuthInfoFromCookie as jest.MockedFunction<
  typeof getAuthInfoFromCookie
>;
const mockConfig = getConfig as jest.MockedFunction<typeof getConfig>;
const request = (body: unknown) => ({ json: async () => body } as NextRequest);

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_STORAGE_TYPE = 'redis';
  process.env.USERNAME = 'owner';
  mockAuth.mockReturnValue({ username: 'owner' });
  mockConfig.mockResolvedValue({
    SiteConfig: { ...settings, EnableSourceBrowser: false },
    UserConfig: { Users: [] },
  } as unknown as AdminConfig);
});

afterAll(() => {
  if (originalStorage === undefined)
    delete process.env.NEXT_PUBLIC_STORAGE_TYPE;
  else process.env.NEXT_PUBLIC_STORAGE_TYPE = originalStorage;
  if (originalOwner === undefined) delete process.env.USERNAME;
  else process.env.USERNAME = originalOwner;
});

test.each([true, false])('persists EnableSourceBrowser=%s', async (enabled) => {
  const response = await POST(
    request({ ...settings, EnableSourceBrowser: enabled })
  );
  expect(response.status).toBe(200);
  expect(db.saveAdminConfig).toHaveBeenCalledWith(
    expect.objectContaining({
      SiteConfig: expect.objectContaining({ EnableSourceBrowser: enabled }),
    })
  );
});

test('preserves the existing switch when an older client omits the field', async () => {
  (await mockConfig()).SiteConfig.EnableSourceBrowser = true;
  expect((await POST(request(settings))).status).toBe(200);
  expect(db.saveAdminConfig).toHaveBeenCalledWith(
    expect.objectContaining({
      SiteConfig: expect.objectContaining({ EnableSourceBrowser: true }),
    })
  );
});

test.each(['true', 1, null])(
  'rejects invalid switch value %s',
  async (enabled) => {
    expect(
      (await POST(request({ ...settings, EnableSourceBrowser: enabled })))
        .status
    ).toBe(400);
    expect(db.saveAdminConfig).not.toHaveBeenCalled();
  }
);

test('rejects non-admin changes', async () => {
  mockAuth.mockReturnValue({ username: 'viewer' });
  expect(
    (await POST(request({ ...settings, EnableSourceBrowser: true }))).status
  ).toBe(401);
  expect(db.saveAdminConfig).not.toHaveBeenCalled();
});
