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
