import { EnvHttpProxyAgent } from 'undici';

import type { ApiSite } from '@/lib/config';
import { API_CONFIG } from '@/lib/config';
import type { SearchResult } from '@/lib/types';
import { cleanHtmlTags } from '@/lib/utils';

export interface SourceCategory {
  id: string;
  name: string;
  parentId?: string;
}

const SOURCE_REQUEST_TIMEOUT_MS = 30000;
let sourceProxyAgent: EnvHttpProxyAgent | undefined;

export class SourceBrowserRequestError extends Error {
  constructor(message: string, public readonly status = 502) {
    super(message);
    this.name = 'SourceBrowserRequestError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeId(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  throw new Error('采集源返回的 ID 无效');
}

function normalizeName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('采集源返回的名称无效');
  }
  return value.trim().replace(/\s+/g, ' ');
}

function optionalText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new Error('采集源返回的文本字段无效');
  }
  return value;
}

function normalizeCount(value: unknown): number {
  if (
    typeof value !== 'number' &&
    !(typeof value === 'string' && /^\d+$/.test(value.trim()))
  ) {
    throw new Error('采集源返回的分页信息无效');
  }
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error('采集源返回的分页信息无效');
  }
  return count;
}

async function requestSource(
  apiSite: ApiSite,
  params: Record<string, string>
): Promise<Record<string, unknown>> {
  const url = new URL(apiSite.api);
  for (const key of [
    'ac',
    'wd',
    'ids',
    't',
    'pg',
    'page',
    'limit',
    'offset',
    'h',
  ]) {
    url.searchParams.delete(key);
  }
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  const proxyConfigured = Boolean(
    process.env.https_proxy ||
      process.env.HTTPS_PROXY ||
      process.env.http_proxy ||
      process.env.HTTP_PROXY
  );
  if (proxyConfigured) {
    sourceProxyAgent ??= new EnvHttpProxyAgent();
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    SOURCE_REQUEST_TIMEOUT_MS
  );
  try {
    const response = await fetch(url.toString(), {
      headers: API_CONFIG.search.headers,
      signal: controller.signal,
      cache: 'no-store',
      ...(proxyConfigured ? { dispatcher: sourceProxyAgent } : {}),
    }).catch(() => {
      throw new SourceBrowserRequestError(
        '无法连接视频源，请检查该站点是否可访问或服务器网络是否正常'
      );
    });
    if (!response.ok) {
      throw new SourceBrowserRequestError(
        `视频源接口返回 HTTP ${response.status}，请检查该站点的接口状态`
      );
    }

    const data: unknown = await response.json().catch(() => {
      throw new SourceBrowserRequestError(
        '视频源接口未返回有效 JSON，请检查接口地址是否正确或请求是否被站点拦截'
      );
    });
    if (!isRecord(data)) {
      throw new Error('采集源返回的数据格式无效');
    }
    if (
      (data.code !== undefined && data.code !== 1 && data.code !== '1') ||
      data.success === false ||
      data.error
    ) {
      const message =
        optionalText(data.msg ?? data.message) || '采集源报告错误';
      throw new Error(message);
    }
    return data;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new SourceBrowserRequestError(
        '视频源请求超时（30 秒），请稍后重试或检查该站点的连通性',
        504
      );
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function getSourceCategories(
  apiSite: ApiSite
): Promise<SourceCategory[]> {
  const data = await requestSource(apiSite, { ac: 'list' });
  if (!Array.isArray(data.class)) {
    throw new Error('采集源返回的分类列表无效');
  }
  return data.class.map((item: unknown) => {
    if (!isRecord(item)) {
      throw new Error('采集源返回的分类无效');
    }
    const category: SourceCategory = {
      id: normalizeId(item.type_id),
      name: normalizeName(item.type_name),
    };
    if (item.type_pid !== undefined && item.type_pid !== null) {
      category.parentId = normalizeId(item.type_pid);
    }
    return category;
  });
}

function normalizeVideo(item: unknown, apiSite: ApiSite): SearchResult {
  if (!isRecord(item)) {
    throw new Error('采集源返回的视频无效');
  }
  let episodes: string[] = [];
  let titles: string[] = [];
  const playUrl = optionalText(item.vod_play_url);
  for (const source of playUrl?.split('$$$') || []) {
    const sourceEpisodes: string[] = [];
    const sourceTitles: string[] = [];
    for (const entry of source.split('#')) {
      const parts = entry.split('$');
      if (parts.length === 2 && parts[1].endsWith('.m3u8')) {
        sourceTitles.push(parts[0]);
        sourceEpisodes.push(parts[1]);
      }
    }
    if (sourceEpisodes.length > episodes.length) {
      episodes = sourceEpisodes;
      titles = sourceTitles;
    }
  }

  const year = item.vod_year;
  if (year != null && typeof year !== 'string' && typeof year !== 'number') {
    throw new Error('采集源返回的年份无效');
  }
  const doubanId = item.vod_douban_id;
  return {
    id: normalizeId(item.vod_id),
    title: normalizeName(item.vod_name),
    poster: optionalText(item.vod_pic) || '',
    episodes,
    episodes_titles: titles,
    source: apiSite.key,
    source_name: apiSite.name,
    class: optionalText(item.vod_class),
    year: year ? String(year).match(/\d{4}/)?.[0] || '' : 'unknown',
    desc: cleanHtmlTags(optionalText(item.vod_content) || ''),
    type_name: optionalText(item.type_name),
    douban_id:
      doubanId == null || (typeof doubanId === 'string' && !doubanId.trim())
        ? undefined
        : normalizeCount(doubanId),
  };
}

export async function getSourceVideos(
  apiSite: ApiSite,
  category: string,
  page: number
): Promise<{ results: SearchResult[]; pageCount: number; total: number }> {
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new Error('页码必须是正整数');
  }
  const params: Record<string, string> = {
    ac: 'videolist',
    pg: String(page),
  };
  if (category.trim()) {
    params.t = normalizeId(category);
  }
  const data = await requestSource(apiSite, params);
  if (!Array.isArray(data.list)) {
    throw new Error('采集源返回的视频列表无效');
  }
  return {
    results: data.list.map((item: unknown) => normalizeVideo(item, apiSite)),
    pageCount: normalizeCount(data.pagecount),
    total: normalizeCount(data.total),
  };
}
