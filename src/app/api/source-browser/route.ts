import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { getAvailableApiSites, getConfig } from '@/lib/config';
import {
  getSourceCategories,
  getSourceVideos,
  SourceBrowserRequestError,
} from '@/lib/source-browser';
import { yellowWords } from '@/lib/yellow';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const privateHeaders = { 'Cache-Control': 'private, no-store' };

function getCategoryScope(
  categories: Awaited<ReturnType<typeof getSourceCategories>>,
  categoryId: string
): string[] {
  const scope = [categoryId];
  for (let index = 0; index < scope.length; index++) {
    const parentId = scope[index];
    for (const category of categories) {
      if (category.parentId === parentId && !scope.includes(category.id)) {
        scope.push(category.id);
      }
    }
  }
  return scope;
}

export async function GET(request: NextRequest) {
  const respond = (body: unknown, status = 200) =>
    NextResponse.json(body, { status, headers: privateHeaders });
  const auth = getAuthInfoFromCookie(request);
  if (!auth?.username) return respond({ error: '请先登录' }, 401);

  try {
    const config = await getConfig();
    const user = config.UserConfig.Users.find(
      (entry) => entry.username === auth.username
    );
    if (!user || user.banned) return respond({ error: '无权访问' }, 403);

    const sourceKey = request.nextUrl.searchParams.get('source');
    if (!config.SiteConfig.EnableSourceBrowser) {
      return sourceKey
        ? respond({ error: '视频源分类浏览尚未开启' }, 403)
        : respond({ sources: [] });
    }

    const sources = await getAvailableApiSites(auth.username);
    if (!sourceKey) {
      return respond({
        sources: sources.map(({ key, name }) => ({ key, name })),
      });
    }
    const source = sources.find((entry) => entry.key === sourceKey);
    if (!source) return respond({ error: '视频源已停用或无权访问' }, 404);

    const isAllowed = (name: string) =>
      config.SiteConfig.DisableYellowFilter ||
      !yellowWords.some((word) => name.includes(word));

    if (request.nextUrl.searchParams.get('view') === 'categories') {
      const categories = await getSourceCategories(source);
      return respond({
        source: { key: source.key, name: source.name },
        categories: categories.filter((category) => isAllowed(category.name)),
      });
    }

    const pageText = request.nextUrl.searchParams.get('page') || '1';
    const page = Number(pageText);
    if (!/^\d+$/.test(pageText) || !Number.isSafeInteger(page) || page < 1) {
      return respond({ error: '页码格式错误' }, 400);
    }
    const category = request.nextUrl.searchParams.get('category') || '';
    const categories = category ? await getSourceCategories(source) : [];
    const categoryScope = category
      ? getCategoryScope(categories, category)
      : [''];
    const pages = await Promise.all(
      categoryScope.map((categoryId) =>
        getSourceVideos(source, categoryId, page)
      )
    );
    const data = {
      results: pages.flatMap(({ results }) => results),
      pageCount: Math.max(...pages.map(({ pageCount }) => pageCount)),
      total: pages.reduce((total, result) => total + result.total, 0),
    };
    return respond({
      ...data,
      results: data.results.filter((item) => isAllowed(item.type_name || '')),
    });
  } catch (error) {
    if (error instanceof SourceBrowserRequestError) {
      return respond({ error: error.message }, error.status);
    }
    return respond(
      { error: '视频源请求失败，请稍后重试或检查该源是否支持分类接口' },
      502
    );
  }
}
