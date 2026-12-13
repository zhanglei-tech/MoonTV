/* eslint-disable no-console */

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { API_CONFIG, getConfig } from '@/lib/config';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo || !authInfo.username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const config = await getConfig();
  const apiSites = config.SourceConfig;
  let streamClosed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const sendEvent = (event: Record<string, unknown>) => {
        if (streamClosed) return;
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
          );
        } catch {
          streamClosed = true;
        }
      };

      sendEvent({ type: 'start', totalSources: apiSites.length });
      let completedSources = 0;

      await Promise.allSettled(
        apiSites.map(async (site) => {
          const requestController = new AbortController();
          const timeoutId = setTimeout(() => requestController.abort(), 10000);

          try {
            // 使用第一页列表检查 API，保留认证等自定义查询参数。
            const url = new URL(site.api);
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
            url.searchParams.set('ac', 'list');
            url.searchParams.set('pg', '1');

            const response = await fetch(url.toString(), {
              headers: API_CONFIG.search.headers,
              signal: requestController.signal,
              cache: 'no-store',
            });
            if (!response.ok) {
              throw new Error(`接口返回 HTTP ${response.status}`);
            }

            const data: unknown = await response.json().catch(() => {
              throw new Error('接口未返回有效 JSON');
            });
            if (!data || typeof data !== 'object' || Array.isArray(data)) {
              throw new Error('接口返回的数据格式无效');
            }
            const result = data as Record<string, unknown>;
            if (
              (result.code !== undefined &&
                result.code !== 1 &&
                result.code !== '1') ||
              result.success === false ||
              result.error
            ) {
              throw new Error('接口返回错误状态');
            }
            if (!Array.isArray(result.list)) {
              throw new Error('接口未返回有效的视频列表');
            }

            // 空列表同样说明接口正常响应。
            sendEvent({
              type: 'source_result',
              source: site.key,
              status: 'valid',
              message: 'API 响应正常',
            });
          } catch (error) {
            const message = requestController.signal.aborted
              ? '接口请求超时（10 秒）'
              : error instanceof Error
              ? error.message
              : '接口连接失败';
            console.warn(`验证失败 ${site.name}:`, error);
            sendEvent({
              type: 'source_error',
              source: site.key,
              status: 'invalid',
              message,
            });
          } finally {
            clearTimeout(timeoutId);
            completedSources++;
          }
        })
      );

      // 包括未配置视频源的情况，均发送完成事件并关闭流。
      sendEvent({ type: 'complete', completedSources });
      if (!streamClosed) {
        streamClosed = true;
        controller.close();
      }
    },
    cancel() {
      streamClosed = true;
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}
