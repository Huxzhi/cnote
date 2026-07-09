import type { PluginManager } from '../plugins.ts';
import { Component } from '../events.ts';
import { Modal } from './modal.ts';

// 设置：以模态框呈现（不保存到工作区），目前只有插件启停列表。
export function openSettingsModal(root: HTMLElement, manager: PluginManager): void {
  const modal = new Modal(root);
  modal.contentEl.classList.add('settings-modal');
  const subs = new Component();

  function render(): void {
    modal.contentEl.innerHTML = '';
    const heading = document.createElement('h3');
    heading.className = 'settings-view__heading';
    heading.textContent = '插件';
    modal.contentEl.appendChild(heading);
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
      modal.contentEl.appendChild(row);
    }
  }

  subs.register(manager.on('change', render));
  modal.onClose(() => subs.unload());
  render();
  modal.open();
}
