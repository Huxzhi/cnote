import type { ViewFactory } from '../workspace/workspace.ts';
import type { PluginManager } from '../plugins.ts';
import { Component } from '../events.ts';

// 设置视图（core）：目前只有插件启停列表。
export function createSettingsView(manager: PluginManager): ViewFactory {
  return () => {
    const el = document.createElement('div');
    el.className = 'settings-view';
    const subs = new Component();

    function render(): void {
      el.innerHTML = '';
      const heading = document.createElement('h3');
      heading.className = 'settings-view__heading';
      heading.textContent = '插件';
      el.appendChild(heading);
      for (const { definition, enabled } of manager.list()) {
        const row = document.createElement('div');
        row.className = 'settings-view__row';
        const info = document.createElement('div');
        const name = document.createElement('div');
        name.className = 'settings-view__name';
        name.textContent = definition.name;
        const desc = document.createElement('div');
        desc.className = 'settings-view__desc';
        desc.textContent = definition.description;
        info.append(name, desc);
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = enabled;
        toggle.addEventListener('change', () => {
          if (toggle.checked) void manager.enable(definition.id);
          else manager.disable(definition.id);
        });
        row.append(info, toggle);
        el.appendChild(row);
      }
    }

    subs.register(manager.on('change', render));
    render();

    return {
      el,
      destroy() {
        subs.unload();
      },
    };
  };
}
