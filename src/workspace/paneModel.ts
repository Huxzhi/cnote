export type Direction = 'horizontal' | 'vertical';
export type Edge = 'top' | 'bottom' | 'left' | 'right';

export interface LeafState {
  type: string;
  state: { title: string };
}

export interface LeafNode {
  id: string;
  type: 'leaf';
  state: LeafState;
}

export interface TabsNode {
  id: string;
  type: 'tabs';
  children: LeafNode[];
  activeId: string;
}

export interface SplitNode {
  id: string;
  type: 'split';
  direction: Direction;
  children: PaneNode[];
  sizes: number[];
}

export type PaneNode = SplitNode | TabsNode;

export function createLeaf(title: string): LeafNode {
  return {
    id: crypto.randomUUID(),
    type: 'leaf',
    state: { type: 'placeholder', state: { title } },
  };
}

export function createTabs(leaves: LeafNode[]): TabsNode {
  return {
    id: crypto.randomUUID(),
    type: 'tabs',
    children: leaves,
    activeId: leaves[0]?.id ?? '',
  };
}

export function createSplit(direction: Direction, children: PaneNode[]): SplitNode {
  const count = children.length;
  return {
    id: crypto.randomUUID(),
    type: 'split',
    direction,
    children,
    sizes: children.map(() => 1 / count),
  };
}

export function findTabsNode(root: PaneNode, tabsId: string): TabsNode | null {
  if (root.type === 'tabs') return root.id === tabsId ? root : null;
  for (const child of root.children) {
    const found = findTabsNode(child, tabsId);
    if (found) return found;
  }
  return null;
}

export function findLeafOwner(root: PaneNode, leafId: string): TabsNode | null {
  if (root.type === 'tabs') {
    return root.children.some((leaf) => leaf.id === leafId) ? root : null;
  }
  for (const child of root.children) {
    const found = findLeafOwner(child, leafId);
    if (found) return found;
  }
  return null;
}

export function collectLeaves(root: PaneNode): LeafNode[] {
  if (root.type === 'tabs') return [...root.children];
  return root.children.flatMap((child) => collectLeaves(child));
}

export function removeLeaf(root: PaneNode, leafId: string): PaneNode | null {
  if (root.type === 'tabs') {
    const children = root.children.filter((leaf) => leaf.id !== leafId);
    if (children.length === 0) return null;
    const activeId = root.activeId === leafId ? children[0].id : root.activeId;
    return { ...root, children, activeId };
  }
  const newChildren: PaneNode[] = [];
  const newSizes: number[] = [];
  root.children.forEach((child, i) => {
    const result = removeLeaf(child, leafId);
    if (result) {
      newChildren.push(result);
      newSizes.push(root.sizes[i]);
    }
  });
  if (newChildren.length === 0) return null;
  if (newChildren.length === 1) return newChildren[0];
  const total = newSizes.reduce((a, b) => a + b, 0);
  return { ...root, children: newChildren, sizes: newSizes.map((s) => s / total) };
}

export function insertLeafIntoTabs(
  root: PaneNode,
  tabsId: string,
  leaf: LeafNode,
  index: number,
): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== tabsId) return root;
    const children = [...root.children];
    children.splice(index, 0, leaf);
    return { ...root, children, activeId: leaf.id };
  }
  return {
    ...root,
    children: root.children.map((child) => insertLeafIntoTabs(child, tabsId, leaf, index)),
  };
}

export function splitTabs(
  root: PaneNode,
  targetTabsId: string,
  edge: Edge,
  leaf: LeafNode,
): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== targetTabsId) return root;
    const direction: Direction = edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical';
    const newTabs = createTabs([leaf]);
    const first = edge === 'left' || edge === 'top';
    const children = first ? [newTabs, root] : [root, newTabs];
    return createSplit(direction, children);
  }
  return {
    ...root,
    children: root.children.map((child) => splitTabs(child, targetTabsId, edge, leaf)),
  };
}

export function reorderTab(
  root: PaneNode,
  tabsId: string,
  leafId: string,
  toIndex: number,
): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== tabsId) return root;
    const fromIndex = root.children.findIndex((leaf) => leaf.id === leafId);
    if (fromIndex === -1) return root;
    const children = [...root.children];
    const [moved] = children.splice(fromIndex, 1);
    const adjustedIndex = toIndex > fromIndex ? toIndex - 1 : toIndex;
    children.splice(adjustedIndex, 0, moved);
    return { ...root, children };
  }
  return { ...root, children: root.children.map((child) => reorderTab(child, tabsId, leafId, toIndex)) };
}

export function resizeSplit(root: PaneNode, splitId: string, sizes: number[]): PaneNode {
  if (root.type === 'split') {
    if (root.id === splitId) return { ...root, sizes };
    return { ...root, children: root.children.map((child) => resizeSplit(child, splitId, sizes)) };
  }
  return root;
}

export function activateTab(root: PaneNode, tabsId: string, leafId: string): PaneNode {
  if (root.type === 'tabs') {
    if (root.id !== tabsId) return root;
    return { ...root, activeId: leafId };
  }
  return { ...root, children: root.children.map((child) => activateTab(child, tabsId, leafId)) };
}
