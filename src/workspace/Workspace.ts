import { Ribbon } from './Ribbon.ts';
import { Region } from './Region.ts';
import { StatusBar } from './StatusBar.ts';
import { loadState, saveState, getActiveWorkspace } from './state.ts';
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
      id: 'demo',
      label: 'Demo',
      onClick: () => console.log('ribbon demo icon clicked'),
    });

    this.leftRegion = new Region({
      kind: 'left',
      initial: ws.left,
      onChange: (s: RegionState) => {
        getActiveWorkspace(this.root).left = s;
        this.persist();
      },
    });

    this.mainRegion = new Region({
      kind: 'main',
      initial: ws.main,
      onChange: (s: RegionState) => {
        getActiveWorkspace(this.root).main = s;
        this.persist();
      },
    });

    this.rightRegion = new Region({
      kind: 'right',
      initial: ws.right,
      onChange: (s: RegionState) => {
        getActiveWorkspace(this.root).right = s;
        this.persist();
      },
    });

    this.statusBar = new StatusBar();
    this.statusBar.setLeft('cnote workspace');
    this.statusBar.setRight('就绪');

    this.el.append(
      this.ribbon.el,
      this.leftRegion.el,
      this.mainRegion.el,
      this.rightRegion.el,
      this.statusBar.el,
    );
  }

  private persist(): void {
    saveState(this.storage, this.root);
  }
}
