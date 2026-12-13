'use client';

import { useMemo } from 'react';

import type { SourceCategory } from '@/lib/source-browser';

interface SourceCategorySelectorProps {
  categories: SourceCategory[];
  value: string;
  onChange: (category: string) => void;
}

export default function SourceCategorySelector({
  categories,
  value,
  onChange,
}: SourceCategorySelectorProps) {
  const { byId, parents, children } = useMemo(() => {
    const byId = new Map(categories.map((category) => [category.id, category]));
    const parents = new Map<string, string>();
    for (const category of Array.from(byId.values())) {
      if (
        category.parentId &&
        category.parentId !== '0' &&
        category.parentId !== category.id &&
        byId.has(category.parentId)
      ) {
        parents.set(category.id, category.parentId);
      }
    }
    // Break malformed cycles so every category remains reachable.
    for (const id of Array.from(byId.keys())) {
      const visited = new Set<string>([id]);
      let parent = parents.get(id);
      while (parent) {
        if (visited.has(parent)) {
          parents.delete(id);
          break;
        }
        visited.add(parent);
        parent = parents.get(parent);
      }
    }
    const children = new Map<string, SourceCategory[]>();
    for (const category of Array.from(byId.values())) {
      const parent = parents.get(category.id) || '';
      const siblings = children.get(parent) || [];
      siblings.push(category);
      children.set(parent, siblings);
    }
    return { byId, parents, children };
  }, [categories]);

  const path: SourceCategory[] = [];
  let selected = byId.get(value);
  while (selected) {
    path.unshift(selected);
    selected = byId.get(parents.get(selected.id) || '');
  }
  const rows = [
    { id: '', label: '分类', name: '一级分类' },
    ...path.map((category) => ({
      id: category.id,
      label: category.name,
      name: `${category.name}子分类`,
    })),
  ];

  return (
    <nav
      aria-label='资源分类'
      className='mb-8 space-y-3 rounded-2xl border border-gray-200/30 bg-white/60 p-4 backdrop-blur-sm dark:border-gray-700/30 dark:bg-gray-800/40 sm:space-y-4 sm:p-6'
    >
      {rows.map((row, index) => {
        const options = children.get(row.id) || [];
        if (row.id && options.length === 0) return null;
        const selectedId = path[index]?.id || '';
        return (
          <div
            key={row.id}
            role='group'
            aria-label={row.name}
            className='flex flex-col gap-2 sm:flex-row sm:items-start'
          >
            <span className='min-w-12 shrink-0 text-xs font-medium text-gray-600 dark:text-gray-400 sm:py-3 sm:text-sm'>
              {row.label}
            </span>
            <div className='min-w-0'>
              <div className='inline-flex flex-wrap gap-1 rounded-2xl bg-gray-200/60 p-1 dark:bg-gray-700/60 sm:rounded-3xl'>
                {[{ id: '', name: '全部' }, ...options].map((option) => (
                  <button
                    key={option.id}
                    type='button'
                    aria-pressed={selectedId === option.id}
                    onClick={() => onChange(option.id || row.id)}
                    className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-500 sm:px-4 sm:py-2 sm:text-sm ${
                      selectedId === option.id
                        ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-500 dark:text-gray-100'
                        : 'text-gray-700 hover:bg-white/40 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-600/50 dark:hover:text-gray-100'
                    }`}
                  >
                    {option.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}
