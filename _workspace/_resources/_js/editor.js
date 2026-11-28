// =========================================================================
// Файл: /_workspace/_resources/_js/editor.js (Часть 1 из 4)
// Описание: Движок редактора CodeMirror, вкладки, черновики и режимы
// =========================================================================
import { state, apiGet, apiPost, toast, esc, detectMode, saveSessionState, saveDraft, loadDraft, removeDraft } from './api.js?v=21';
import { openModal, closeModal, showUnsavedDialog, openMediaModal, initInFileSearch } from '../_modals/modals.js?v=21';

let onEditorStateChange = null;
export function setEditorStateListener(fn) {
    onEditorStateChange = fn;
}

export const cm = CodeMirror.fromTextArea(document.getElementById('wsCodeArea'), {
    theme: 'material-darker',
    lineNumbers: true,
    indentUnit: 4,
    tabSize: 4,
    indentWithTabs: false,
    matchBrackets: true,
    autoCloseBrackets: true,
    lineWrapping: false,
    extraKeys: {
        'Ctrl-S': () => saveActiveFile(false),
        'Cmd-S': () => saveActiveFile(false),
        'Ctrl-F': () => openInFileSearch(),
        'Cmd-F': () => openInFileSearch(),
        'Ctrl-H': () => openInFileSearch(),
    },
});
cm.getWrapperElement().style.display = 'none';

const inFileFinder = initInFileSearch(cm);

export function openInFileSearch() {
    if (!getActiveTab()) return;
    const sel = cm.getSelection();
    inFileFinder.showBox(sel && !sel.includes('\n') ? sel : '');
}

export function getActiveTab() {
    return state.tabs.find(t => t.path === state.activePath) || null;
}

export function updateEditorControls() {
    const tab = getActiveTab();
    const isDirty = Boolean(tab && tab.content !== tab.savedContent);

    const saveBtn = document.getElementById('wsSaveBtn');
    const findBtn = document.getElementById('wsFileFindBtn');
    if (saveBtn) saveBtn.disabled = !isDirty;
    if (findBtn) findBtn.disabled = !tab;

    const gridEdDirty = document.getElementById('wsGridEdDirty');
    if (gridEdDirty) gridEdDirty.hidden = !isDirty;

    if (onEditorStateChange) onEditorStateChange();
}

let draftTimer = null;
cm.on('change', () => {
    const tab = getActiveTab();
    if (!tab) return;
    tab.content = cm.getValue();
    updateEditorControls();
    renderTabs();
    inFileFinder.refresh();

    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
        if (tab.content !== tab.savedContent) {
            saveDraft(tab.path, tab.content);
        } else {
            removeDraft(tab.path);
        }
    }, 400);
});

cm.on('cursorActivity', () => {
    const pos = cm.getCursor();
    const tab = getActiveTab();
    if (tab) {
        const sbMeta = document.getElementById('sbMeta');
        if (sbMeta) sbMeta.textContent = `Стр ${pos.line + 1}, Кол ${pos.ch + 1} | ${tab.perms} | ${tab.size}`;
    }
});
// =========================================================================
// Файл: /_workspace/_resources/_js/editor.js (Часть 2 из 4)
// Описание: Открытие текстовых/медиа файлов, восстановление черновиков и панели
// =========================================================================
export async function openFile(relPath, targetLine = 0, metaItem = null, silent = false) {
    const existing = state.tabs.find(t => t.path === relPath);
    if (existing) {
        activateTab(relPath, targetLine);
        return true;
    }

    const data = await apiGet({ api: 'read', path: relPath });
    if (!data.ok) {
        if (!silent) toast(data.error || 'Ошибка открытия файла', 'err');
        return false;
    }

    if (data.mediaKind && data.mediaKind !== 'code') {
        if (!silent) {
            openMediaModal({
                path: data.path,
                name: data.name,
                ext: data.ext,
                size: data.size,
                mediaKind: data.mediaKind,
                publicUrl: metaItem?.publicUrl || null,
            });
        }
        return false;
    }

    let initialContent = data.content;
    const draft = loadDraft(data.path);
    if (draft !== null && draft !== data.content) {
        initialContent = draft;
        toast(`Восстановлен несохранённый черновик: ${data.name}`, 'ok', 5500);
    } else if (draft !== null) {
        removeDraft(data.path);
    }

    state.tabs.push({
        path: data.path,
        name: data.name,
        ext: data.ext,
        content: initialContent,
        savedContent: data.content,
        perms: data.perms,
        size: data.size,
        cmMode: detectMode(data.ext),
    });
    activateTab(data.path, targetLine);
    return true;
}

export function syncWorkspaceLayout() {
    const tab = getActiveTab();
    const tabsBar = document.getElementById('wsTabsBar');
    const gridView = document.getElementById('wsGridView');
    const gridEdBar = document.getElementById('wsGridEditorBar');
    const gridEdTitle = document.getElementById('wsGridEdTitle');
    const edWrap = document.getElementById('wsEditorWrap');

    if (state.viewMode === 'grid') {
        if (tabsBar) tabsBar.hidden = true;
        if (tab) {
            if (gridView) gridView.hidden = true;
            if (gridEdBar) gridEdBar.hidden = false;
            if (gridEdTitle) gridEdTitle.textContent = tab.path;
            if (edWrap) edWrap.hidden = false;
            cm.refresh();
        } else {
            if (gridView) gridView.hidden = false;
            if (gridEdBar) gridEdBar.hidden = true;
            if (edWrap) edWrap.hidden = true;
            inFileFinder.hideBox();
        }
    } else {
        if (tabsBar) tabsBar.hidden = false;
        if (gridView) gridView.hidden = true;
        if (gridEdBar) gridEdBar.hidden = true;
        if (edWrap) edWrap.hidden = false;
        if (tab) {
            cm.refresh();
        } else {
            inFileFinder.hideBox();
        }
    }
}

export function activateTab(relPath, targetLine = 0) {
    state.activePath = relPath;
    saveSessionState();

    const tab = getActiveTab();
    const empty = document.getElementById('wsEmptyState');
    const cmWrap = cm.getWrapperElement();
    const sbPath = document.getElementById('sbPath');
    const sbMeta = document.getElementById('sbMeta');

    if (!tab) {
        if (empty) empty.style.display = 'flex';
        if (cmWrap) cmWrap.style.display = 'none';
        inFileFinder.hideBox();
        if (sbPath) sbPath.textContent = state.viewMode === 'grid' ? `Проводник: /${state.curDir}` : 'Готов к работе';
        if (sbMeta) sbMeta.textContent = '';
        renderTabs();
        updateEditorControls();
        syncWorkspaceLayout();
        return;
    }

    if (empty) empty.style.display = 'none';
    if (cmWrap) cmWrap.style.display = 'block';
    cm.setOption('mode', tab.cmMode);
    if (cm.getValue() !== tab.content) {
        cm.setValue(tab.content);
    }
    syncWorkspaceLayout();
    cm.refresh();

    if (targetLine > 0) {
        cm.setCursor({ line: targetLine - 1, ch: 0 });
        cm.scrollIntoView({ line: targetLine - 1, ch: 0 }, 120);
    }
    cm.focus();
    if (sbPath) sbPath.textContent = tab.path;
    if (sbMeta) sbMeta.textContent = `${tab.perms} | ${tab.size}`;
    renderTabs();
    updateEditorControls();
    inFileFinder.refresh();
}
// =========================================================================
// Файл: /_workspace/_resources/_js/editor.js (Часть 3 из 4)
// Описание: Закрытие вкладки и редактора с защитой от потери изменений
// =========================================================================
export function renderTabs() {
    const bar = document.getElementById('wsTabsBar');
    if (!bar) return;
    bar.innerHTML = state.tabs.map(t => {
        const active = t.path === state.activePath ? 'active' : '';
        const dirty = t.content !== t.savedContent ? 'is-dirty' : '';
        return `<div class="ws-tab ${active} ${dirty}" data-tab-path="${esc(t.path)}" data-tip="${esc(t.path)}">
            <span class="ws-tab-dirty"></span>
            <span class="ws-tab-name">${esc(t.name)}</span>
            <span class="ws-tab-close" data-tab-close="${esc(t.path)}">&times;</span>
        </div>`;
    }).join('');
}

export async function closeTab(relPath) {
    const idx = state.tabs.findIndex(t => t.path === relPath);
    if (idx === -1) return false;
    const tab = state.tabs[idx];

    if (tab.content !== tab.savedContent) {
        const choice = await showUnsavedDialog(tab.name);
        if (choice === 'cancel') return false;
        if (choice === 'save') {
            state.activePath = relPath;
            const saved = await saveActiveFile(false);
            if (!saved) return false;
        } else if (choice === 'discard') {
            removeDraft(relPath);
        }
    } else {
        removeDraft(relPath);
    }

    const freshIdx = state.tabs.findIndex(t => t.path === relPath);
    if (freshIdx !== -1) state.tabs.splice(freshIdx, 1);

    if (state.activePath === relPath) {
        inFileFinder.hideBox();
        if (state.viewMode === 'grid') {
            activateTab(null);
        } else {
            const next = state.tabs[freshIdx] || state.tabs[freshIdx - 1] || null;
            activateTab(next ? next.path : null);
        }
    } else {
        renderTabs();
        saveSessionState();
    }
    return true;
}

export async function closeGridEditor() {
    const tab = getActiveTab();
    if (!tab) {
        activateTab(null);
        return;
    }
    await closeTab(tab.path);
}
// =========================================================================
// Файл: /_workspace/_resources/_js/editor.js (Часть 4 из 4)
// Описание: Сохранение файла, обработка ошибок PHP и синхронизация вкладок
// =========================================================================
export async function saveActiveFile(force = false) {
    const tab = getActiveTab();
    if (!tab) return false;

    const data = await apiPost('save', {
        path: tab.path,
        content: tab.content,
        force: force ? '1' : '0',
    });

    if (!data.ok) {
        if (data.syntaxError) {
            openModal('Синтаксическая ошибка PHP', `
                <p class="ws-modal-text" style="color:#fda4af;">${esc(data.error)}</p>
                <p class="ws-modal-text" style="font-size:0.82rem;color:#94a3b8;">Сохранение заблокировано, чтобы сайт не выдал критическую ошибку.</p>
                <div class="ws-modal-footer">
                    <button type="button" class="ws-btn ws-btn-ghost" id="wsSyntaxFixBtn">Вернуться и исправить</button>
                    <button type="button" class="ws-btn ws-btn-danger" id="wsForceSaveBtn">Сохранить принудительно</button>
                </div>
            `);
            document.getElementById('wsSyntaxFixBtn').onclick = () => closeModal(null);
            document.getElementById('wsForceSaveBtn').onclick = () => {
                closeModal(null);
                saveActiveFile(true);
            };
        } else {
            toast(data.error || 'Ошибка сохранения', 'err');
        }
        return false;
    }

    tab.savedContent = tab.content;
    tab.size = data.size;
    removeDraft(tab.path);
    updateEditorControls();
    renderTabs();
    const sbMeta = document.getElementById('sbMeta');
    if (sbMeta) sbMeta.textContent = `${tab.perms} | ${tab.size}`;
    toast(`Сохранено: ${tab.name}`, 'ok');
    return true;
}

export async function syncOpenTab(relPath) {
    const tab = state.tabs.find(t => t.path === relPath);
    if (!tab) return;
    const fresh = await apiGet({ api: 'read', path: relPath });
    if (fresh.ok && fresh.mediaKind === 'code') {
        tab.content = fresh.content;
        tab.savedContent = fresh.content;
        tab.size = fresh.size;
        tab.perms = fresh.perms;
        removeDraft(relPath);
        if (tab.path === state.activePath) {
            cm.setValue(fresh.content);
            const sbMeta = document.getElementById('sbMeta');
            if (sbMeta) sbMeta.textContent = `${tab.perms} | ${tab.size}`;
        }
        renderTabs();
        updateEditorControls();
    }
}
