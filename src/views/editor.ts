import { EditorView, basicSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { oneDark } from '@codemirror/theme-one-dark';
import type { Vault } from '../vault/vault.ts';
import type { ViewFactory, Workspace } from '../workspace/workspace.ts';

export interface EditorContext {
  getVault(): Vault | null;
  workspace: Workspace;
  /** vault 打开/切换后通知（用于恢复布局时 vault 迟到的场景） */
  onVaultChanged(cb: () => void): void;
}

interface MarkdownLeafState {
  path: string;
}

// Markdown 编辑视图：CodeMirror 6 + 防抖自动保存。
// 内容只存在 vault 里，工作区持久化的 leaf state 仅存 { path }。
export function createMarkdownEditorView(ctx: EditorContext): ViewFactory {
  return () => {
    const el = document.createElement('div');
    el.className = 'markdown-editor';
    const message = document.createElement('div');
    message.className = 'markdown-editor__message';
    el.appendChild(message);

    let path = '';
    let cm: EditorView | null = null;
    let saveTimer: number | null = null;
    let loadVersion = 0;

    function showMessage(text: string): void {
      message.textContent = text;
      message.style.display = 'block';
    }

    async function save(): Promise<void> {
      if (!cm || path === '') return;
      const vault = ctx.getVault();
      if (!vault) return;
      // 文件已被删除时静默跳过：避免自动保存复活刚删掉的文件
      if (!(await vault.stat(path))) return;
      await vault.write(path, cm.state.doc.toString());
      const now = new Date();
      ctx.workspace.setStatusBar('right', `已保存 ${now.toLocaleTimeString('zh-CN', { hour12: false })}`);
    }

    function armSave(): void {
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        saveTimer = null;
        void save();
      }, 1500);
    }

    function cancelPendingSave(): void {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
    }

    async function load(target: string): Promise<void> {
      path = target;
      const version = ++loadVersion;
      const vault = ctx.getVault();
      if (!vault) {
        showMessage('尚未打开文件夹');
        return;
      }
      let content: string;
      try {
        content = await vault.read(target);
      } catch {
        if (version === loadVersion) showMessage(`文件不存在: ${target}`);
        return;
      }
      if (version !== loadVersion) return;
      message.style.display = 'none';
      if (!cm) {
        cm = new EditorView({
          doc: content,
          extensions: [
            basicSetup,
            markdown(),
            oneDark,
            EditorView.updateListener.of((update) => {
              if (update.docChanged) armSave();
            }),
          ],
          parent: el,
        });
      } else {
        cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: content } });
        cancelPendingSave(); // 载入不算编辑
      }
    }

    ctx.onVaultChanged(() => {
      // 恢复布局时 vault 可能迟到；就绪后补一次加载
      if (!cm && path !== '') void load(path);
    });

    return {
      el,
      setState(state: unknown) {
        const s = state as MarkdownLeafState | null;
        if (s && typeof s.path === 'string' && s.path !== '') void load(s.path);
        else showMessage('无效的文件路径');
      },
      getState() {
        return { path };
      },
      destroy() {
        if (saveTimer !== null) {
          cancelPendingSave();
          void save(); // 有未落盘的编辑才冲刷
        }
        cm?.destroy();
      },
    };
  };
}
