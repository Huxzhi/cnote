import { Ribbon } from './Ribbon.ts';
import { Region } from './Region.ts';
import type { RegionKind } from './Region.ts';
import { StatusBar } from './StatusBar.ts';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.ts';
import {
  loadState,
  saveState,
  getActiveWorkspace,
  switchWorkspace,
  createWorkspace,
  deleteWorkspace,
} from './state.ts';
import type { RootState, RegionState } from './state.ts';

export class Workspace {
  readonly el: HTMLElement;
  private storage: Storage;
  private root: RootState;
  private ribbon: Ribbon;
  private leftRegion: Region;
  private mainRegion: Region;
  private rightRegion: Region;
  private statusBar: StatusBar;
  private switcher: WorkspaceSwitcher;

  constructor(storage: Storage) {
    this.storage = storage;
    this.root = loadState(storage);

    this.el = document.createElement('div');
    this.el.className = 'workspace';

    const ws = getActiveWorkspace(this.root);

    this.ribbon = new Ribbon(ws.ribbon.hiddenItems, (id, hidden) => {
      getActiveWorkspace(this.root).ribbon.hiddenItems[id] = hidden;
      this.persist();
    });
    this.ribbon.addIcon({
      id: 'toggle-left-sidebar',
      label: '«',
      onClick: () => this.leftRegion.toggleCollapsed(),
    });
    this.ribbon.addIcon({
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });
    const workspacesIconBtn = this.ribbon.addIcon({
      id: 'workspaces',
      label: 'Workspaces',
      onClick: () => this.switcher.toggle(),
    });
    workspacesIconBtn.setAttribute('data-workspace-switcher-toggle', '');

    this.leftRegion = this.createRegion('left', ws.left);
    this.mainRegion = this.createRegion('main', ws.main);
    this.rightRegion = this.createRegion('right', ws.right);

    this.statusBar = new StatusBar();
    this.statusBar.setLeft('cnote workspace');
    this.statusBar.setRight('就绪');

    this.switcher = new WorkspaceSwitcher({
      getNames: () => Object.keys(this.root.workspaces).sort(),
      getActive: () => this.root.active,
      onSwitch: (name) => this.switchTo(name),
      onCreate: (name) => this.createAndSwitch(name),
      onDelete: (name) => this.deleteAndMaybeRebuild(name),
    });

    this.el.append(
      this.ribbon.el,
      this.leftRegion.el,
      this.mainRegion.el,
      this.rightRegion.el,
      this.statusBar.el,
      this.switcher.el,
    );
  }

  private createRegion(kind: RegionKind, initial: RegionState): Region {
    const region = new Region({
      kind,
      initial,
      onChange: (s) => {
        const activeWs = getActiveWorkspace(this.root);
        activeWs[kind] = s;
        this.persist();
      },
    });
    if (kind === 'main') this.attachMainRightToggle(region);
    return region;
  }

  // The right sidebar's collapse toggle lives on main's own right edge
  // rather than inside Region itself, so it survives even when the right
  // region is fully hidden (width:0) and has nothing left to click on.
  private attachMainRightToggle(mainRegion: Region): void {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'workspace-main-right-toggle';
    btn.title = '折叠/展开右侧栏';
    btn.textContent = '»';
    btn.addEventListener('click', () => this.rightRegion.toggleCollapsed());
    mainRegion.el.appendChild(btn);
  }

  private switchTo(name: string): void {
    this.root = switchWorkspace(this.root, name);
    this.persist();
    this.rebuildFromActiveWorkspace();
  }

  private createAndSwitch(name: string): void {
    this.root = createWorkspace(this.root, name);
    this.persist();
    this.rebuildFromActiveWorkspace();
  }

  private deleteAndMaybeRebuild(name: string): void {
    const wasActive = this.root.active === name;
    try {
      this.root = deleteWorkspace(this.root, name);
    } catch {
      return; // only remaining workspace - the switcher UI already disables the delete button for this case
    }
    this.persist();
    if (wasActive) this.rebuildFromActiveWorkspace();
  }

  private rebuildFromActiveWorkspace(): void {
    const ws = getActiveWorkspace(this.root);
    const newLeft = this.createRegion('left', ws.left);
    const newMain = this.createRegion('main', ws.main);
    const newRight = this.createRegion('right', ws.right);
    this.leftRegion.el.replaceWith(newLeft.el);
    this.mainRegion.el.replaceWith(newMain.el);
    this.rightRegion.el.replaceWith(newRight.el);
    this.leftRegion = newLeft;
    this.mainRegion = newMain;
    this.rightRegion = newRight;
    this.ribbon.setHiddenItems(ws.ribbon.hiddenItems);
  }

  private persist(): void {
    getActiveWorkspace(this.root).mtime = Date.now();
    saveState(this.storage, this.root);
  }
}
