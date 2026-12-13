'use client';

import { useEffect, useState } from 'react';

import { getAuthInfoFromBrowserCookie } from '@/lib/auth';

interface NavigationSource {
  key: string;
  name: string;
}

export function useSourceNavigation() {
  const [sources, setSources] = useState<NavigationSource[]>([]);

  useEffect(() => {
    if (!getAuthInfoFromBrowserCookie()?.username) return;

    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      try {
        const response = await fetch('/api/source-browser', {
          cache: 'no-store',
          signal: current.signal,
        });
        if (!response.ok) throw new Error('获取视频源失败');
        const data = await response.json();
        if (!current.signal.aborted) setSources(data.sources);
      } catch {
        if (!current.signal.aborted) setSources([]);
      }
    };

    void refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('source-navigation-updated', refresh);
    return () => {
      controller?.abort();
      window.removeEventListener('focus', refresh);
      window.removeEventListener('source-navigation-updated', refresh);
    };
  }, []);

  return sources;
}
