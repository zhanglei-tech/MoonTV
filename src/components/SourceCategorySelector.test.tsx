import { fireEvent, render, screen, within } from '@testing-library/react';

import type { SourceCategory } from '@/lib/source-browser';

import SourceCategorySelector from './SourceCategorySelector';

const categories: SourceCategory[] = [
  { id: '7', name: '电影', parentId: '0' },
  { id: '8', name: '连续剧', parentId: '0' },
  { id: '10', name: '动作片', parentId: '7' },
  { id: '11', name: '喜剧片', parentId: '7' },
  { id: '26', name: '国产剧', parentId: '8' },
  { id: '100', name: '经典动作', parentId: '10' },
];

test('shows top-level categories initially', () => {
  render(
    <SourceCategorySelector
      categories={categories}
      value=''
      onChange={jest.fn()}
    />
  );
  expect(
    group('一级分类').getByRole('button', { name: '全部' })
  ).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: '电影' })).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: '动作片' })
  ).not.toBeInTheDocument();
});

test('expands the selected parent and changes the leaf selection', () => {
  const onChange = jest.fn();
  render(
    <SourceCategorySelector
      categories={categories}
      value='7'
      onChange={onChange}
    />
  );
  expect(
    group('一级分类').getByRole('button', { name: '电影' })
  ).toHaveAttribute('aria-pressed', 'true');
  expect(
    group('电影子分类').getByRole('button', { name: '全部' })
  ).toHaveAttribute('aria-pressed', 'true');
  expect(
    screen.queryByRole('button', { name: '国产剧' })
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '动作片' }));
  expect(onChange).toHaveBeenCalledWith('10');
});

test('restores ancestors for a deep selection', () => {
  render(
    <SourceCategorySelector
      categories={categories}
      value='100'
      onChange={jest.fn()}
    />
  );
  expect(
    group('一级分类').getByRole('button', { name: '电影' })
  ).toHaveAttribute('aria-pressed', 'true');
  expect(
    group('电影子分类').getByRole('button', { name: '动作片' })
  ).toHaveAttribute('aria-pressed', 'true');
  expect(
    group('动作片子分类').getByRole('button', { name: '经典动作' })
  ).toHaveAttribute('aria-pressed', 'true');
});

test('all selects the corresponding parent at each level', () => {
  const onChange = jest.fn();
  render(
    <SourceCategorySelector
      categories={categories}
      value='100'
      onChange={onChange}
    />
  );
  fireEvent.click(group('动作片子分类').getByRole('button', { name: '全部' }));
  expect(onChange).toHaveBeenLastCalledWith('10');
  fireEvent.click(group('电影子分类').getByRole('button', { name: '全部' }));
  expect(onChange).toHaveBeenLastCalledWith('7');
  fireEvent.click(group('一级分类').getByRole('button', { name: '全部' }));
  expect(onChange).toHaveBeenLastCalledWith('');
});

test('switching parent removes the previous branch', () => {
  const onChange = jest.fn();
  const view = render(
    <SourceCategorySelector
      categories={categories}
      value='10'
      onChange={onChange}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '连续剧' }));
  expect(onChange).toHaveBeenLastCalledWith('8');
  view.rerender(
    <SourceCategorySelector
      categories={categories}
      value='8'
      onChange={onChange}
    />
  );
  expect(
    screen.queryByRole('group', { name: '电影子分类' })
  ).not.toBeInTheDocument();
  expect(
    group('连续剧子分类').getByRole('button', { name: '国产剧' })
  ).toBeInTheDocument();
});

test('preserves categories with missing parents or flat data', () => {
  render(
    <SourceCategorySelector
      categories={[
        { id: '1', name: '平铺分类' },
        { id: '2', name: '父分类缺失', parentId: 'removed' },
        { id: '3', name: '自引用', parentId: '3' },
      ]}
      value='2'
      onChange={jest.fn()}
    />
  );
  expect(group('一级分类').getAllByRole('button')).toHaveLength(4);
  expect(
    group('一级分类').getByRole('button', { name: '父分类缺失' })
  ).toHaveAttribute('aria-pressed', 'true');
});

test('keeps cyclic categories reachable without looping', () => {
  render(
    <SourceCategorySelector
      categories={[
        { id: '1', name: '循环甲', parentId: '2' },
        { id: '2', name: '循环乙', parentId: '1' },
      ]}
      value='2'
      onChange={jest.fn()}
    />
  );
  expect(
    group('一级分类').getByRole('button', { name: '循环甲' })
  ).toHaveAttribute('aria-pressed', 'true');
  expect(
    group('循环甲子分类').getByRole('button', { name: '循环乙' })
  ).toHaveAttribute('aria-pressed', 'true');
});

function group(name: string) {
  return within(screen.getByRole('group', { name }));
}
