<?php
// =========================================================================
// Файл: /_workspace/_resources/_php/api_search.php (Часть 1 из 5)
// Описание: Глобальный поиск по всем кодовым и текстовым файлам проекта
// =========================================================================

if (!defined('WS_ENTRY')) {
    http_response_code(403);
    exit('Direct access forbidden');
}

function ws_is_valid_backup_id($id)
{
    if ($id === '' || strpos($id, "\0") !== false) {
        return false;
    }
    return substr($id, -8) === '.bak.php' || substr($id, -4) === '.bak';
}

if ($api === 'search') {
    $query    = isset($_POST['query']) ? (string)$_POST['query'] : '';
    $caseSens = (isset($_POST['case']) && $_POST['case'] === '1');
    $extRaw   = trim(isset($_POST['ext']) ? (string)$_POST['ext'] : '');
    $subDir   = trim(isset($_POST['dir']) ? (string)$_POST['dir'] : '');

    if (mb_strlen($query) < 2) {
        ws_json(['ok' => false, 'error' => 'Минимум 2 символа для поиска.'], 400);
    }

    $root = $subDir !== '' ? ws_resolve_path($subDir, true) : PROJECT_ROOT;
    if (!$root || !is_dir($root) || is_link($root)) {
        ws_json(['ok' => false, 'error' => 'Папка поиска не найдена.'], 404);
    }

    $allowed = $extRaw !== ''
        ? array_filter(array_map(function ($v) { return ltrim(strtolower(trim($v)), '.'); }, explode(',', $extRaw)))
        : [];

    $skipExts = [
        'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'svg',
        'mp3', 'mp4', 'webm', 'ogg', 'wav', 'flac', 'avi', 'mov', 'mkv', 'aac', 'm4a',
        'zip', 'gz', 'tar', 'rar', '7z', 'bz2', 'pdf',
        'ttf', 'otf', 'woff', 'woff2', 'eot', 'exe', 'dll', 'bin', 'so'
    ];

    $results = [];
    $hits    = 0;

    $it = new RecursiveIteratorIterator(new RecursiveCallbackFilterIterator(
        new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS),
        function ($c) {
            if ($c->isLink()) {
                return false;
            }
            $p = $c->getPathname();
            if (ws_is_self_workspace($p) || $p === BACKUP_DIR || $p === JSON_DIR) {
                return false;
            }
            return !($c->isDir() && in_array($c->getFilename(), ['.git', 'node_modules', 'vendor'], true));
        }
    ));

    foreach ($it as $f) {
        if ($f->isLink() || !$f->isFile() || $f->getSize() > 2 * 1024 * 1024) continue;
        $ext = strtolower($f->getExtension());
        if (in_array($ext, $skipExts, true) || (!empty($allowed) && !in_array($ext, $allowed, true))) continue;

        $txt = @file_get_contents($f->getPathname());
        if ($txt === false || strpos($txt, "\0") !== false) continue;
        if (($caseSens ? strpos($txt, $query) : stripos($txt, $query)) === false) continue;

        $matches = [];
        $lines   = explode("\n", $txt);
        foreach ($lines as $idx => $rawLine) {
            $line  = rtrim($rawLine, "\r");
            $found = $caseSens ? (strpos($line, $query) !== false) : (stripos($line, $query) !== false);
            if ($found) {
                $matches[] = ['line' => $idx + 1, 'text' => mb_substr(trim($line), 0, 180)];
                $hits++;
                if (count($matches) >= 35) break;
            }
        }
        if ($matches) {
            $results[] = ['path' => ws_rel_path($f->getPathname()), 'matches' => $matches];
        }
        if (count($results) >= 150) break;
    }

    ws_json(['ok' => true, 'totalHits' => $hits, 'filesCnt' => count($results), 'results' => $results]);
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_search.php (Часть 2 из 5)
// Описание: Массовая замена в файлах с созданием бэкапа и проверкой PHP
// =========================================================================

if ($api === 'replace_all') {
    $query    = isset($_POST['query']) ? (string)$_POST['query'] : '';
    $replace  = isset($_POST['replace']) ? (string)$_POST['replace'] : '';
    $caseSens = (isset($_POST['case']) && $_POST['case'] === '1');
    $paths    = json_decode(isset($_POST['paths']) ? (string)$_POST['paths'] : '[]', true);

    if ($query === '' || !is_array($paths) || empty($paths)) {
        ws_json(['ok' => false, 'error' => 'Нет данных для массовой замены.'], 400);
    }

    $updated = 0;
    $total   = 0;
    $errors  = [];

    foreach ($paths as $rel) {
        $abs = ws_resolve_path((string)$rel, true);
        if (!$abs || !is_file($abs) || is_link($abs) || ws_is_system_protected($abs)) continue;

        $txt = @file_get_contents($abs);
        if ($txt === false) continue;

        $cnt = 0;
        $new = $caseSens
            ? str_replace($query, $replace, $txt, $cnt)
            : str_ireplace($query, $replace, $txt, $cnt);

        if ($cnt > 0 && $new !== $txt) {
            if (strtolower(pathinfo($abs, PATHINFO_EXTENSION)) === 'php') {
                $err = ws_check_php_syntax($new);
                if ($err !== null) {
                    $errors[] = ws_rel_path($abs) . ': ' . $err;
                    continue;
                }
            }
            ws_backup_file($abs);
            if (@file_put_contents($abs, $new, LOCK_EX) !== false) {
                $updated++;
                $total += $cnt;
            }
        }
    }

    ws_json([
        'ok'           => true,
        'filesUpdated' => $updated,
        'replacements' => $total,
        'errors'       => $errors,
    ]);
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_search.php (Часть 3 из 5)
// Описание: Список резервных копий и предпросмотр (текст или медиа-бэкап)
// =========================================================================

if ($api === 'backups') {
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    $files = ws_list_backup_files();
    usort($files, function ($a, $b) {
        return (int)@filemtime($b) <=> (int)@filemtime($a);
    });

    $list = array_map(function ($f) {
        $id        = basename($f);
        $origPath  = ws_decode_backup_name($id) ?: $id;
        $ext       = strtolower(pathinfo($origPath, PATHINFO_EXTENSION));
        $mediaKind = ws_get_media_kind($ext);
        $rawSize   = (int)@filesize($f);
        if (substr($id, -8) === '.bak.php' && $rawSize >= 15) {
            $rawSize -= 15;
        }
        return [
            'id'        => $id,
            'name'      => $origPath,
            'ext'       => $ext,
            'mediaKind' => $mediaKind,
            'size'      => ws_format_size($rawSize),
            'time'      => date('d.m.Y H:i:s', (int)@filemtime($f)),
        ];
    }, array_slice($files, 0, 80));

    ws_json(['ok' => true, 'backups' => $list]);
}

if ($api === 'read_backup') {
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    $id  = basename(isset($_GET['id']) ? (string)$_GET['id'] : '');
    $bak = BACKUP_DIR . DIRECTORY_SEPARATOR . $id;

    if (!ws_is_valid_backup_id($id) || !is_file($bak) || is_link($bak)) {
        ws_json(['ok' => false, 'error' => 'Файл резервной копии не найден.'], 404);
    }

    $raw = ws_read_backup_content($bak);
    if ($raw === false) {
        ws_json(['ok' => false, 'error' => 'Не удалось прочитать резервную копию.'], 500);
    }

    $size      = strlen($raw);
    $origPath  = ws_decode_backup_name($id) ?: $id;
    $ext       = strtolower(pathinfo($origPath, PATHINFO_EXTENSION));
    $mediaKind = ws_get_media_kind($ext);

    if ($mediaKind === 'image') {
        $mime = ws_get_mime_type($origPath);
        $b64  = ($size > 0 && $size <= 6 * 1024 * 1024) ? base64_encode($raw) : '';
        ws_json([
            'ok'        => true,
            'id'        => $id,
            'name'      => $origPath,
            'ext'       => $ext,
            'mediaKind' => 'image',
            'isBinary'  => true,
            'dataUrl'   => $b64 !== '' ? ('data:' . $mime . ';base64,' . $b64) : '',
            'size'      => ws_format_size($size),
            'time'      => date('d.m.Y H:i:s', (int)@filemtime($bak)),
            'encoding'  => 'Бинарный файл (' . strtoupper($ext) . ')',
            'content'   => '',
        ]);
    }

    if ($size > 4 * 1024 * 1024) {
        ws_json([
            'ok'        => true,
            'id'        => $id,
            'name'      => $origPath,
            'ext'       => $ext,
            'mediaKind' => $mediaKind,
            'isBinary'  => true,
            'size'      => ws_format_size($size),
            'time'      => date('d.m.Y H:i:s', (int)@filemtime($bak)),
            'encoding'  => 'Крупный файл (> 4 МБ)',
            'content'   => '',
        ]);
    }

    if (strpos($raw, "\0") !== false) {
        ws_json([
            'ok'        => true,
            'id'        => $id,
            'name'      => $origPath,
            'ext'       => $ext,
            'mediaKind' => $mediaKind,
            'isBinary'  => true,
            'size'      => ws_format_size($size),
            'time'      => date('d.m.Y H:i:s', (int)@filemtime($bak)),
            'encoding'  => 'Бинарный файл',
            'content'   => '',
        ]);
    }

    ws_json([
        'ok'        => true,
        'id'        => $id,
        'name'      => $origPath,
        'ext'       => $ext,
        'mediaKind' => 'code',
        'isBinary'  => false,
        'size'      => ws_format_size($size),
        'time'      => date('d.m.Y H:i:s', (int)@filemtime($bak)),
        'encoding'  => ws_detect_encoding($raw),
        'content'   => $raw,
    ]);
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_search.php (Часть 4 из 5)
// Описание: Безопасный откат файла из _backups/
// =========================================================================

if ($api === 'restore_backup') {
    $id  = basename(isset($_POST['id']) ? (string)$_POST['id'] : '');
    $bak = BACKUP_DIR . DIRECTORY_SEPARATOR . $id;
    $rel = (ws_is_valid_backup_id($id) && is_file($bak) && !is_link($bak)) ? ws_decode_backup_name($id) : null;

    if ($rel === null) {
        ws_json(['ok' => false, 'error' => 'Некорректный идентификатор бэкапа.'], 400);
    }

    $abs = ws_resolve_path($rel, false);
    if (!$abs || is_link($abs) || ws_is_system_protected($abs)) {
        ws_json(['ok' => false, 'error' => 'Недопустимый или защищённый путь восстановления.'], 403);
    }

    $content = ws_read_backup_content($bak);
    if ($content === false) {
        ws_json(['ok' => false, 'error' => 'Не удалось прочитать данные резервной копии.'], 500);
    }

    if (!is_dir(dirname($abs))) {
        @mkdir(dirname($abs), 0755, true);
    }
    if (is_file($abs)) {
        ws_backup_file($abs);
    }
    if (@file_put_contents($abs, $content, LOCK_EX) === false) {
        ws_json(['ok' => false, 'error' => 'Ошибка при восстановлении файла.'], 500);
    }

    ws_json(['ok' => true, 'path' => ws_rel_path($abs)]);
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_search.php (Часть 5 из 5)
// Описание: Точечное удаление бэкапа и полная очистка папки _backups/
// =========================================================================

if ($api === 'delete_backup') {
    $id  = basename(isset($_POST['id']) ? (string)$_POST['id'] : '');
    $bak = BACKUP_DIR . DIRECTORY_SEPARATOR . $id;

    if (!ws_is_valid_backup_id($id) || !is_file($bak) || is_link($bak)) {
        ws_json(['ok' => false, 'error' => 'Резервная копия не найдена.'], 404);
    }

    if (!@unlink($bak)) {
        ws_json(['ok' => false, 'error' => 'Не удалось удалить файл резервной копии.'], 500);
    }

    ws_json(['ok' => true]);
}

if ($api === 'clear_backups') {
    $files   = ws_list_backup_files();
    $deleted = 0;

    foreach ($files as $f) {
        if ((is_file($f) || is_link($f)) && @unlink($f)) {
            $deleted++;
        }
    }

    ws_json(['ok' => true, 'deletedCnt' => $deleted]);
}
