'use client';

import { Library, Loader2, RefreshCw } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';

import type { SourceCategory } from '@/lib/source-browser';
import type { SearchResult } from '@/lib/types';

import PageLayout from '@/components/PageLayout';
import SourceCategorySelector from '@/components/SourceCategorySelector';
import VideoCard from '@/components/VideoCard';
import VirtualGrid from '@/components/VirtualGrid';

interface CategoryData {
  source: { key: string; name: string };
  categories: SourceCategory[];
}

interface VideoData {
  results: SearchResult[];
  pageCount: number;
  total: number;
}

function SourceVideoList({
  sourceKey,
  category,
}: {
  sourceKey: string;
  category: string;
}) {
  const [videoData, setVideoData] = useState<VideoData | null>(null);
  const [videosLoading, setVideosLoading] = useState(true);
  const [videoError, setVideoError] = useState('');
  const paginationRef = useRef({ nextPage: 1, pageCount: Infinity });
  const requestInFlightRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);
  const loadingRef = useRef<HTMLDivElement>(null);
  const hasMore =
    paginationRef.current.nextPage <= paginationRef.current.pageCount;

  const loadMore = useCallback(async () => {
    const { nextPage, pageCount } = paginationRef.current;
    if (requestInFlightRef.current || nextPage > pageCount) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    requestInFlightRef.current = true;
    setVideosLoading(true);
    setVideoError('');
    try {
      if (!sourceKey) throw new Error('请从导航中选择视频源');
      const params = new URLSearchParams({
        source: sourceKey,
        category,
        page: String(nextPage),
      });
      const response = await fetch(`/api/source-browser?${params}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data: VideoData & { error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || '资源加载失败');
      if (controller.signal.aborted) return;
      paginationRef.current = {
        nextPage: nextPage + 1,
        pageCount: data.pageCount,
      };
      setVideoData((previous) => {
        const videos = new Map(
          (previous?.results || []).map((item) => [item.id, item])
        );
        for (const item of data.results) videos.set(item.id, item);
        return { ...data, results: Array.from(videos.values()) };
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        setVideoError(error instanceof Error ? error.message : '资源加载失败');
      }
    } finally {
      if (!controller.signal.aborted) {
        requestInFlightRef.current = false;
        setVideosLoading(false);
      }
    }
  }, [sourceKey, category]);

  useEffect(() => {
    void loadMore();
    return () => {
      controllerRef.current?.abort();
      requestInFlightRef.current = false;
    };
  }, [loadMore]);

  useEffect(() => {
    if (
      !videoData ||
      !hasMore ||
      videosLoading ||
      videoError ||
      !loadingRef.current
    )
      return;
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (active && entries.some((entry) => entry.isIntersecting))
          void loadMore();
      },
      { rootMargin: '200px', threshold: 0.1 }
    );
    observer.observe(loadingRef.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [videoData, hasMore, videosLoading, videoError, loadMore]);

  return (
    <div aria-busy={videosLoading}>
      {videosLoading && !videoData && (
        <>
          <p role='status' className='sr-only'>
            正在加载资源…
          </p>
          <div
            aria-hidden='true'
            className='grid grid-cols-3 gap-x-3 gap-y-8 sm:grid-cols-4 sm:gap-x-6 lg:grid-cols-5 xl:grid-cols-6'
          >
            {Array.from({ length: 12 }, (_, index) => (
              <div
                key={index}
                className='aspect-[2/3] animate-pulse rounded-lg bg-gray-200 dark:bg-gray-800'
              />
            ))}
          </div>
        </>
      )}
      {videoData && videoData.results.length > 0 && (
        <VirtualGrid
          items={videoData.results}
          className='grid-cols-3 gap-x-3 sm:grid-cols-4 sm:gap-x-6 lg:grid-cols-5 xl:grid-cols-6'
          rowGapClass='pb-14 sm:pb-20'
          renderItem={(item) => (
            <VideoCard
              key={item.id}
              id={item.id}
              title={item.title}
              poster={item.poster}
              source={item.source}
              source_name={item.source_name}
              episodes={item.episodes.length || undefined}
              year={item.year}
              douban_id={item.douban_id}
              from='search'
            />
          )}
        />
      )}
      {videoData && hasMore && !videoError && (
        <div
          ref={loadingRef}
          role='status'
          aria-live='polite'
          className='flex min-h-20 items-center justify-center gap-2 py-8 text-sm text-gray-500 dark:text-gray-400'
        >
          {videosLoading ? (
            <>
              <Loader2
                className='h-5 w-5 animate-spin text-green-500'
                aria-hidden='true'
              />
              正在加载更多…
            </>
          ) : (
            <span className='sr-only'>向下滚动加载更多</span>
          )}
        </div>
      )}
      {videoData && !hasMore && (
        <p className='py-8 text-center text-sm text-gray-500 dark:text-gray-400'>
          {videoData.results.length > 0
            ? '已加载全部内容'
            : '该分类下暂无可显示的资源'}
        </p>
      )}
      {videoError && (
        <div
          role='alert'
          className='mt-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300'
        >
          <p>{videoError}</p>
          <button
            type='button'
            aria-label='重试加载资源'
            onClick={() => void loadMore()}
            className='inline-flex items-center gap-2 rounded-lg px-3 py-2 font-medium hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-red-900/40'
          >
            <RefreshCw className='h-4 w-4' aria-hidden='true' />
            重试
          </button>
        </div>
      )}
    </div>
  );
}

function SourcePageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sourceKey = searchParams.get('key') || '';
  const category = searchParams.get('category') || '';
  const activePath = `/source?key=${encodeURIComponent(sourceKey)}`;
  const [categoryData, setCategoryData] = useState<CategoryData | null>(null);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoryError, setCategoryError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setCategoryData(null);
    setCategoryError('');
    setCategoriesLoading(true);
    const load = async () => {
      try {
        if (!sourceKey) throw new Error('请从导航中选择视频源');
        const params = new URLSearchParams({
          source: sourceKey,
          view: 'categories',
        });
        const response = await fetch(`/api/source-browser?${params}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || '分类加载失败');
        if (!controller.signal.aborted) setCategoryData(data);
      } catch (error) {
        if (!controller.signal.aborted) {
          setCategoryError(
            error instanceof Error ? error.message : '分类加载失败'
          );
        }
      } finally {
        if (!controller.signal.aborted) setCategoriesLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [sourceKey, retry]);

  const navigate = (nextCategory: string) => {
    const params = new URLSearchParams({ key: sourceKey });
    if (nextCategory) params.set('category', nextCategory);
    router.push(`/source?${params}`);
  };

  const selectedCategory = categoryData?.categories.find(
    (item) => item.id === category
  );

  return (
    <PageLayout activePath={activePath}>
      <div className='mx-auto max-w-[1600px] px-4 py-8 sm:px-10'>
        <header className='mb-8 pr-16'>
          <div className='mb-3 flex items-center gap-2 text-sm text-green-600 dark:text-green-400'>
            <Library className='h-4 w-4' aria-hidden='true' />
            <span>视频源</span>
          </div>
          <h1 className='text-2xl font-bold text-gray-900 dark:text-gray-100 sm:text-3xl'>
            {categoryData?.source.name || '视频源分类浏览'}
          </h1>
        </header>

        {categoriesLoading ? (
          <p
            role='status'
            className='mb-8 text-sm text-gray-500 dark:text-gray-400'
          >
            正在加载分类…
          </p>
        ) : (
          categoryData && (
            <SourceCategorySelector
              categories={categoryData.categories}
              value={category}
              onChange={navigate}
            />
          )
        )}

        {categoryError && (
          <div
            role='alert'
            className='mb-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300'
          >
            <p>{categoryError}</p>
            <button
              type='button'
              aria-label='重试加载分类'
              onClick={() => setRetry((value) => value + 1)}
              className='inline-flex items-center gap-2 rounded-lg px-3 py-2 font-medium hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-red-900/40'
            >
              <RefreshCw className='h-4 w-4' aria-hidden='true' />
              重试
            </button>
          </div>
        )}

        <section aria-label={selectedCategory?.name || '全部资源'}>
          <h2 className='mb-6 text-lg font-semibold text-gray-900 dark:text-gray-100'>
            {selectedCategory?.name || '全部资源'}
          </h2>
          <SourceVideoList
            key={JSON.stringify([sourceKey, category])}
            sourceKey={sourceKey}
            category={category}
          />
        </section>
      </div>
    </PageLayout>
  );
}

export default function SourcePage() {
  return (
    <Suspense
      fallback={
        <div role='status' className='p-8 text-gray-500'>
          加载中…
        </div>
      }
    >
      <SourcePageClient />
    </Suspense>
  );
}
