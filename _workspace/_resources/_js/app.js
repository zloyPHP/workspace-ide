// =========================================================================
// Файл: /_workspace/_resources/_js/app.js (Часть 1 из 4)
// Описание: Главный контроллер ES6-модулей, режимы IDE/Проводник/MySQL
// =========================================================================
import { state, ROOT_NAME, apiPost, toast, esc, saveSessionState, loadSessionState } from './api.js?v=21';
import {
    openFile,
    activateTab,
    closeTab,
    closeGridEditor,
    saveActiveFile,
    syncOpenTab,
    syncWorkspaceLayout,
    openInFileSearch,
    setEditorStateListener,
} from './editor.js?v=21';
import {
    loadDir,
    renderFileList,
    renderGridTiles,
    renderBreadcrumbs,
    triggerItemMenu,
    createNewFile,
    createNewDir,
    collapseSidebarOnMobile,
    toggleSelectionMode,
    toggleItemSelection,
    selectAllInCurrentDir,
    clearSelection,
    batchMoveSelected,
    batchDeleteSelected,
} from './filemanager.js?v=21';
import {
    showAlert,
    showConfirm,
    openPackModal,
    openUnpackModal,
    openUploadModal,
    openImportModal,
    openBackupsModal,
} from '../_modals/modals.js?v=21';
import { initMysqlSection } from './mysql.js?v=21';

const appEl = document.getElementById('wsApp');
if (appEl) {
    let mysqlInitialized = false;
    setEditorStateListener(() => renderFileList());

    const logoutForm = document.getElementById('wsLogoutForm');
    if (logoutForm) {
        logoutForm.addEventListener('submit', () => {
            try {
                localStorage.removeItem(`ws_ide_drafts_${ROOT_NAME}`);
                localStorage.removeItem(`ws_ide_state_${ROOT_NAME}`);
            } catch (e) {
                // Игнорируем ограничения приватного режима
            }
        });
    }

    function setMysqlWorkspaceVisible(showMysql) {
        const mysqlView = document.getElementById('wsMysqlView');
        const tabsBar   = document.getElementById('wsTabsBar');
        const gridBar   = document.getElementById('wsGridEditorBar');
        const gridView  = document.getElementById('wsGridView');
        const edWrap    = document.getElementById('wsEditorWrap');

        if (showMysql) {
            if (tabsBar) tabsBar.hidden = true;
            if (gridBar) gridBar.hidden = true;
            if (gridView) gridView.hidden = true;
            if (edWrap) edWrap.hidden = true;
            if (mysqlView) mysqlView.hidden = false;
            if (!mysqlInitialized) {
                mysqlInitialized = true;
                initMysqlSection();
            }
        } else {
            if (mysqlView) mysqlView.hidden = true;
            syncWorkspaceLayout();
        }
    }

    function switchViewMode(mode) {
        const mysqlView = document.getElementById('wsMysqlView');
        if (mysqlView) mysqlView.hidden = true;

        state.viewMode = mode === 'grid' ? 'grid' : 'ide';
        document.querySelectorAll('[data-view-mode]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.viewMode === state.viewMode);
        });

        if (state.viewMode === 'grid') {
            renderBreadcrumbs();
            renderGridTiles();
            activateTab(null);
        } else {
            const lastTab = state.tabs[state.tabs.length - 1] || null;
            activateTab(lastTab ? lastTab.path : null);
        }
        saveSessionState();
    }

    document.querySelectorAll('[data-view-mode]').forEach(btn => {
        btn.addEventListener('click', () => switchViewMode(btn.dataset.viewMode));
    });

    // Кнопки верхней панели
    document.getElementById('wsToggleSidebar').onclick = () => {
        document.getElementById('wsSidebar').classList.toggle('is-collapsed');
    };
    document.getElementById('wsFileFindBtn').onclick = () => openInFileSearch();
    document.getElementById('wsSaveBtn').onclick = () => saveActiveFile(false);
    document.getElementById('wsGridCloseEditorBtn').onclick = () => closeGridEditor();

    document.getElementById('wsBackupsBtn').onclick = () => {
        openBackupsModal(async (restoredPath) => {
            await loadDir(state.curDir);
            await syncOpenTab(restoredPath);
        });
    };

    // Кнопки плавающей панели массовых операций (wsBatchBar)
    const batchSelAllBtn = document.getElementById('wsBatchSelectAllBtn');
    const batchMoveBtn   = document.getElementById('wsBatchMoveBtn');
    const batchDelBtn    = document.getElementById('wsBatchDeleteBtn');
    const batchClearBtn  = document.getElementById('wsBatchClearBtn');

    if (batchSelAllBtn) batchSelAllBtn.onclick = selectAllInCurrentDir;
    if (batchMoveBtn)   batchMoveBtn.onclick = batchMoveSelected;
    if (batchDelBtn)    batchDelBtn.onclick = batchDeleteSelected;
    if (batchClearBtn)  batchClearBtn.onclick = clearSelection;
// =========================================================================
// Файл: /_workspace/_resources/_js/app.js (Часть 2 из 4)
// Описание: Вкладки сайдбара (MySQL / Файлы / Поиск), загрузка и Drag & Drop
// =========================================================================
    document.querySelectorAll('[data-side-tab]').forEach(btn => {
        btn.onclick = () => {
            const tab = btn.dataset.sideTab;
            document.querySelectorAll('[data-side-tab]').forEach(b => b.classList.toggle('active', b === btn));
            const pMysql  = document.getElementById('panelMysql');
            const pFiles  = document.getElementById('panelFiles');
            const pSearch = document.getElementById('panelSearch');

            if (pMysql)  pMysql.classList.toggle('active', tab === 'mysql');
            if (pFiles)  pFiles.classList.toggle('active', tab === 'files');
            if (pSearch) pSearch.classList.toggle('active', tab === 'search');

            setMysqlWorkspaceVisible(tab === 'mysql');
        };
    });

    document.getElementById('fmNewFile').onclick = createNewFile;
    document.getElementById('fmNewDir').onclick = createNewDir;
    document.getElementById('fmRefreshBtn').onclick = () => loadDir(state.curDir);

    const fmSelectBtn = document.getElementById('fmSelectModeBtn');
    const gridSelectBtn = document.getElementById('gridSelectModeBtn');
    if (fmSelectBtn) fmSelectBtn.onclick = toggleSelectionMode;
    if (gridSelectBtn) gridSelectBtn.onclick = toggleSelectionMode;

    const triggerImport = () => openImportModal(state.curDir, () => loadDir(state.curDir));
    const fmImportBtn = document.getElementById('fmImportBtn');
    const gridImportBtn = document.getElementById('gridImportBtn');
    if (fmImportBtn) fmImportBtn.onclick = triggerImport;
    if (gridImportBtn) gridImportBtn.onclick = triggerImport;

    const uploadInput = document.getElementById('fmUploadInput');
    document.getElementById('fmUploadBtn').onclick = () => uploadInput.click();

    document.getElementById('gridNewFileBtn').onclick = createNewFile;
    document.getElementById('gridNewDirBtn').onclick = createNewDir;
    document.getElementById('gridUploadBtn').onclick = () => uploadInput.click();
    document.getElementById('gridPackCurBtn').onclick = () => {
        const folderName = state.curDir ? state.curDir.split('/').pop() : ROOT_NAME;
        openPackModal(state.curDir, folderName, () => loadDir(state.curDir));
    };

    function handleFilesUpload(fileList) {
        if (!fileList || !fileList.length) return;
        openUploadModal(state.curDir, fileList, async () => {
            await loadDir(state.curDir);
        });
    }

    uploadInput.onchange = (e) => {
        const files = e.target.files;
        handleFilesUpload(files);
        e.target.value = '';
    };

    // Перетаскивание файлов мышью (Drag & Drop) в сайдбар или сетку плиток
    [document.getElementById('panelFiles'), document.getElementById('wsGridView')].forEach(zone => {
        if (!zone) return;
        zone.addEventListener('dragover', (e) => {
            if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
                e.preventDefault();
                zone.style.outline = '2px dashed var(--neon-cyan)';
                zone.style.outlineOffset = '-4px';
            }
        });
        zone.addEventListener('dragleave', () => {
            zone.style.outline = '';
        });
        zone.addEventListener('drop', (e) => {
            zone.style.outline = '';
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                e.preventDefault();
                handleFilesUpload(e.dataTransfer.files);
            }
        });
    });
// =========================================================================
// Файл: /_workspace/_resources/_js/app.js (Часть 3 из 4)
// Описание: Глобальный поиск по проекту и массовая замена с подтверждением
// =========================================================================
    async function runGlobalSearch() {
        const query = document.getElementById('gsQuery').value;
        if (query.trim().length < 2) {
            toast('Введите минимум 2 символа для поиска', 'err');
            return;
        }
        const stat = document.getElementById('gsStat');
        const box = document.getElementById('gsResults');
        stat.textContent = 'Идёт поиск по файлам...';
        box.innerHTML = '';

        const data = await apiPost('search', {
            query,
            case: document.getElementById('gsCase').checked ? '1' : '0',
            ext: document.getElementById('gsExt').value,
            dir: document.getElementById('gsDir').value,
        });

        if (!data.ok) {
            stat.textContent = '';
            toast(data.error || 'Ошибка поиска', 'err');
            return;
        }

        state.searchHits = data.results || [];
        stat.textContent = `Найдено совпадений: ${data.totalHits} в ${data.filesCnt} файлах`;
        document.getElementById('gsReplaceAllBtn').disabled = state.searchHits.length === 0;

        box.innerHTML = state.searchHits.map(f => `
            <div>
                <div class="ws-sr-file">
                    <input type="checkbox" class="gs-file-chk" value="${esc(f.path)}" checked>
                    <span data-tip="${esc(f.path)}">${esc(f.path)} (${f.matches.length})</span>
                </div>
                ${f.matches.map(m => `<div class="ws-sr-hit" data-jump-file="${esc(f.path)}" data-jump-line="${m.line}">
                    <span class="ws-sr-line">${m.line}:</span>${esc(m.text)}
                </div>`).join('')}
            </div>
        `).join('');
    }

    async function runReplaceAll() {
        const query = document.getElementById('gsQuery').value;
        const replace = document.getElementById('gsReplace').value;
        const paths = Array.from(document.querySelectorAll('.gs-file-chk:checked')).map(el => el.value);

        if (!paths.length) {
            toast('Выберите хотя бы один файл галочкой', 'err');
            return;
        }

        const ok = await showConfirm(
            'Массовая замена по проекту',
            `Заменить «${query}» на «${replace}» в ${paths.length} отмеченных файлах?\nПеред изменением каждого файла будет создана резервная копия.`,
            'Заменить везде',
            true
        );
        if (!ok) return;

        const data = await apiPost('replace_all', {
            query,
            replace,
            case: document.getElementById('gsCase').checked ? '1' : '0',
            paths: JSON.stringify(paths),
        });

        if (!data.ok) {
            toast(data.error || 'Ошибка массовой замены', 'err');
            return;
        }

        toast(`Обновлено файлов: ${data.filesUpdated}, замен: ${data.replacements}`, 'ok');
        if (data.errors && data.errors.length) {
            await showAlert(
                'Пропущены файлы с ошибками PHP',
                data.errors.join('\n'),
                true
            );
        }

        for (const p of paths) {
            await syncOpenTab(p);
        }
        runGlobalSearch();
    }

    document.getElementById('gsSearchBtn').onclick = runGlobalSearch;
    document.getElementById('gsQuery').onkeydown = (e) => {
        if (e.key === 'Enter') runGlobalSearch();
    };
    document.getElementById('gsReplaceAllBtn').onclick = runReplaceAll;

    document.getElementById('gsResetBtn').onclick = () => {
        document.getElementById('gsQuery').value = '';
        document.getElementById('gsReplace').value = '';
        document.getElementById('gsExt').value = '';
        document.getElementById('gsDir').value = '';
        document.getElementById('gsCase').checked = false;
        document.getElementById('gsStat').textContent = '';
        document.getElementById('gsResults').innerHTML = '';
        document.getElementById('gsReplaceAllBtn').disabled = true;
        state.searchHits = [];
        document.getElementById('gsQuery').focus();
    };
// =========================================================================
// Файл: /_workspace/_resources/_js/app.js (Часть 4 из 4)
// Описание: Обработчик кликов, чекбоксов, тултипов и восстановление сессии
// =========================================================================
    document.addEventListener('click', async (e) => {
        // 0. Чекбокс мультивыбора файла или папки
        const chk = e.target.closest('[data-select-path]');
        if (chk) {
            e.stopPropagation();
            toggleItemSelection(chk.dataset.selectPath, chk.checked);
            return;
        }

        // 1. Кнопка меню файла/папки (⋮)
        const menuBtn = e.target.closest('[data-item-menu]');
        if (menuBtn) {
            e.stopPropagation();
            const idx = Number(menuBtn.dataset.itemMenu);
            const item = state.items[idx];
            if (item) triggerItemMenu(item);
            return;
        }

        // 1.5. В активном режиме выбора клик по строке или плитке переключает галочку
        if (state.selectionMode) {
            const itemBox = e.target.closest('[data-item-idx]');
            if (itemBox) {
                const idx = Number(itemBox.dataset.itemIdx);
                const item = state.items[idx];
                if (item) {
                    e.preventDefault();
                    toggleItemSelection(item.path);
                }
                return;
            }
        }

        // 2. Навигация по хлебным крошкам
        const crumb = e.target.closest('[data-nav]');
        if (crumb) {
            setMysqlWorkspaceVisible(false);
            await loadDir(crumb.dataset.nav);
            if (state.viewMode === 'grid' && state.activePath) {
                await closeGridEditor();
            }
            return;
        }

        // 3. Открытие папки (из списка или плитки)
        const openDirEl = e.target.closest('[data-open-dir]');
        if (openDirEl) {
            setMysqlWorkspaceVisible(false);
            await loadDir(openDirEl.dataset.openDir);
            if (state.viewMode === 'grid' && state.activePath) {
                await closeGridEditor();
            }
            return;
        }

        // 4. Клик по архиву — окно распаковки
        const unpackEl = e.target.closest('[data-unpack-file]');
        if (unpackEl) {
            const relPath = unpackEl.dataset.unpackFile;
            const meta = state.items.find(it => it.path === relPath);
            openUnpackModal(relPath, meta ? meta.name : relPath.split('/').pop(), () => loadDir(state.curDir));
            return;
        }

        // 5. Открытие файла (из списка или плитки)
        const openFileEl = e.target.closest('[data-open-file]');
        if (openFileEl) {
            setMysqlWorkspaceVisible(false);
            const relPath = openFileEl.dataset.openFile;
            const meta = state.items.find(it => it.path === relPath) || null;
            await openFile(relPath, 0, meta);
            collapseSidebarOnMobile();
            return;
        }

        // 6. Закрытие вкладки
        const tabClose = e.target.closest('[data-tab-close]');
        if (tabClose) {
            e.stopPropagation();
            await closeTab(tabClose.dataset.tabClose);
            return;
        }

        // 7. Переключение вкладки
        const tabEl = e.target.closest('[data-tab-path]');
        if (tabEl) {
            setMysqlWorkspaceVisible(false);
            activateTab(tabEl.dataset.tabPath);
            return;
        }

        // 8. Переход к строке из глобального поиска
        const jumpEl = e.target.closest('[data-jump-file]');
        if (jumpEl) {
            setMysqlWorkspaceVisible(false);
            const relPath = jumpEl.dataset.jumpFile;
            const line = Number(jumpEl.dataset.jumpLine || 0);
            await openFile(relPath, line);
            collapseSidebarOnMobile();
        }
    });

    // Неоновые подсказки вместо стандартных браузерных title
    const tipEl = document.getElementById('wsTooltip');
    let tipTarget = null;

    document.addEventListener('mouseover', (e) => {
        const el = e.target.closest('[title], [data-tip]');
        if (!el || !tipEl) return;
        if (el.hasAttribute('title')) {
            const txt = el.getAttribute('title');
            if (txt) el.setAttribute('data-tip', txt);
            el.removeAttribute('title');
        }
        const text = el.getAttribute('data-tip');
        if (!text) return;
        tipTarget = el;
        tipEl.textContent = text;
        tipEl.classList.add('is-visible');

        const rect = el.getBoundingClientRect();
        const tipW = tipEl.offsetWidth;
        const tipH = tipEl.offsetHeight;
        let left = rect.left + (rect.width - tipW) / 2;
        left = Math.max(8, Math.min(window.innerWidth - tipW - 8, left));
        let top = rect.bottom + 7;
        if (top + tipH > window.innerHeight - 8) {
            top = rect.top - tipH - 7;
        }
        tipEl.style.left = `${Math.round(left)}px`;
        tipEl.style.top = `${Math.round(top)}px`;
    });

    document.addEventListener('mouseout', (e) => {
        if (!tipTarget || !tipEl) return;
        if (!tipTarget.contains(e.relatedTarget)) {
            tipEl.classList.remove('is-visible');
            tipTarget = null;
        }
    });

    document.addEventListener('mousedown', () => {
        if (tipEl) tipEl.classList.remove('is-visible');
    });

    // Восстановление сессии при старте / обновлении страницы
    (async function bootstrapWorkspace() {
        const saved = loadSessionState();
        const startDir = saved?.curDir || '';
        const startMode = saved?.viewMode === 'grid' ? 'grid' : 'ide';

        state.viewMode = startMode;
        document.querySelectorAll('[data-view-mode]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.viewMode === startMode);
        });

        await loadDir(startDir);

        if (saved && Array.isArray(saved.tabPaths) && saved.tabPaths.length > 0) {
            for (const p of saved.tabPaths) {
                await openFile(p, 0, null, true);
            }
            if (state.tabs.length > 0) {
                const targetPath = (saved.activePath && state.tabs.some(t => t.path === saved.activePath))
                    ? saved.activePath
                    : state.tabs[state.tabs.length - 1].path;

                if (startMode === 'grid' && !saved.activePath) {
                    activateTab(null);
                } else {
                    activateTab(targetPath);
                }
            } else {
                syncWorkspaceLayout();
            }
        } else {
            syncWorkspaceLayout();
        }
    })();
}
