<?php
// =========================================================================
// Файл: /_workspace/_resources/_php/api_files.php (Часть 1 из 7)
// Описание: Скачивание файлов и потоковая передача медиа (Range support)
// =========================================================================

if (!defined('WS_ENTRY')) {
    http_response_code(403);
    exit('Direct access forbidden');
}

if ($api === 'download') {
    $abs = ws_resolve_path(isset($_GET['path']) ? $_GET['path'] : '', true);
    if (!$abs || !is_file($abs) || is_link($abs) || ws_is_system_protected($abs)) {
        http_response_code(404);
        exit('Файл не найден');
    }
    $encodedName = rawurlencode(basename($abs));
    header('Content-Type: application/octet-stream');
    header('X-Content-Type-Options: nosniff');
    header("Content-Disposition: attachment; filename=\"{$encodedName}\"; filename*=UTF-8''{$encodedName}");
    header('Content-Length: ' . filesize($abs));
    readfile($abs);
    exit;
}

if ($api === 'media') {
    $abs = ws_resolve_path(isset($_GET['path']) ? $_GET['path'] : '', true);
    if (!$abs || !is_file($abs) || is_link($abs) || ws_is_system_protected($abs)) {
        http_response_code(404);
        exit('Медиафайл не найден');
    }
    $size = (int)filesize($abs);
    $mime = ws_get_mime_type($abs);
    $baseMime = strtolower(trim(strtok($mime, ';')));

    header('Content-Type: ' . $mime);
    header('Accept-Ranges: bytes');
    header('Cache-Control: private, no-transform, max-age=3600');
    header('X-Content-Type-Options: nosniff');

    // Изолируем в sandbox любые форматы, способные выполнить активный код в браузере (SVG, HTML, XML, JS)
    $safeInlinePrefixes = array('image/', 'audio/', 'video/');
    $isSafeMedia = false;
    foreach ($safeInlinePrefixes as $pref) {
        if (strpos($baseMime, $pref) === 0 && $baseMime !== 'image/svg+xml') {
            $isSafeMedia = true;
            break;
        }
    }
    if (!$isSafeMedia && $baseMime !== 'application/pdf') {
        header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }

    $start = 0;
    $end   = max(0, $size - 1);

    if ($size > 0 && isset($_SERVER['HTTP_RANGE']) && preg_match('/bytes=(\d*)-(\d*)/', $_SERVER['HTTP_RANGE'], $m)) {
        $slice      = array_slice($m, 1, 2);
        $rangeStart = count($slice) >= 1 ? (string)reset($slice) : '';
        $rangeEnd   = count($slice) >= 2 ? (string)end($slice) : '';
        if ($rangeStart !== '') {
            $start = (int)$rangeStart;
        }
        if ($rangeEnd !== '') {
            $end = min($end, (int)$rangeEnd);
        } elseif ($rangeStart === '') {
            $start = max(0, $size - (int)$rangeEnd);
        }
        if ($start > $end || $start >= $size) {
            http_response_code(416);
            header("Content-Range: bytes */{$size}");
            exit;
        }
        http_response_code(206);
        header("Content-Range: bytes {$start}-{$end}/{$size}");
    }

    $len = $size > 0 ? (($end - $start) + 1) : 0;
    header('Content-Length: ' . $len);

    if ($len > 0) {
        $fp = @fopen($abs, 'rb');
        if ($fp) {
            fseek($fp, $start);
            $left = $len;
            while ($left > 0 && !feof($fp)) {
                $chunk = fread($fp, min(65536, $left));
                if ($chunk === false) break;
                echo $chunk;
                $left -= strlen($chunk);
                @flush();
            }
            fclose($fp);
        }
    }
    exit;
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_files.php (Часть 2 из 7)
// Описание: Навигация по папкам, чтение и атомарное сохранение файлов
// =========================================================================

if ($api === 'list') {
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Pragma: no-cache');

    $abs = ws_resolve_path(isset($_GET['path']) ? $_GET['path'] : '', true);
    if (!$abs || !is_dir($abs) || is_link($abs)) {
        ws_json(['ok' => false, 'error' => 'Папка не найдена'], 404);
    }
    $dirs  = [];
    $files = [];
    foreach (@scandir($abs) ?: [] as $name) {
        if ($name === '.' || $name === '..') continue;
        $full = $abs . DIRECTORY_SEPARATOR . $name;
        if (is_link($full) || ws_is_self_workspace($full) || $full === BACKUP_DIR || $full === RATE_FILE) continue;
        $isDir = is_dir($full);
        $ext   = $isDir ? '' : strtolower(pathinfo($name, PATHINFO_EXTENSION));
        $entry = [
            'name'      => $name,
            'path'      => ws_rel_path($full),
            'isDir'     => $isDir,
            'perms'     => ws_format_perms($full),
            'size'      => $isDir ? '' : ws_format_size((int)@filesize($full)),
            'ext'       => $ext,
            'mediaKind' => $isDir ? 'dir' : ws_get_media_kind($ext),
            'publicUrl' => ws_build_public_url(ws_rel_path($full)),
        ];
        if ($isDir) {
            $dirs[] = $entry;
        } else {
            $files[] = $entry;
        }
    }
    usort($dirs, function ($a, $b) { return strnatcasecmp($a['name'], $b['name']); });
    usort($files, function ($a, $b) { return strnatcasecmp($a['name'], $b['name']); });
    ws_json(['ok' => true, 'path' => ws_rel_path($abs), 'items' => array_merge($dirs, $files)]);
}

if ($api === 'dirs_tree') {
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    $dirs = [''];
    $it   = new RecursiveIteratorIterator(new RecursiveCallbackFilterIterator(
        new RecursiveDirectoryIterator(PROJECT_ROOT, FilesystemIterator::SKIP_DOTS),
        function ($c) {
            if (!$c->isDir() || $c->isLink()) return false;
            $p = $c->getPathname();
            if (ws_is_self_workspace($p)) return false;
            return !in_array($c->getFilename(), ['.git', 'node_modules', 'vendor'], true);
        }
    ), RecursiveIteratorIterator::SELF_FIRST);

    foreach ($it as $d) {
        $dirs[] = ws_rel_path($d->getPathname());
        if (count($dirs) >= 3000) break;
    }
    sort($dirs, SORT_NATURAL | SORT_FLAG_CASE);
    ws_json(['ok' => true, 'dirs' => $dirs]);
}

if ($api === 'read') {
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    $abs = ws_resolve_path(isset($_GET['path']) ? $_GET['path'] : '', true);
    if (!$abs || !is_file($abs) || is_link($abs)) {
        ws_json(['ok' => false, 'error' => 'Файл не найден'], 404);
    }
    $size      = (int)@filesize($abs);
    $ext       = strtolower(pathinfo($abs, PATHINFO_EXTENSION));
    $mediaKind = ws_get_media_kind($ext);

    if (in_array($mediaKind, ['image', 'audio', 'video', 'pdf', 'archive'], true)) {
        ws_json([
            'ok'        => true,
            'path'      => ws_rel_path($abs),
            'name'      => basename($abs),
            'ext'       => $ext,
            'perms'     => ws_format_perms($abs),
            'size'      => ws_format_size($size),
            'mediaKind' => $mediaKind,
            'content'   => '',
        ]);
    }

    if ($size > 4 * 1024 * 1024) {
        ws_json(['ok' => false, 'error' => 'Файл больше 4 МБ. Откройте его через скачивание.'], 400);
    }
    $raw = (string)@file_get_contents($abs);
    ws_json([
        'ok'        => true,
        'path'      => ws_rel_path($abs),
        'name'      => basename($abs),
        'ext'       => $ext,
        'perms'     => ws_format_perms($abs),
        'size'      => ws_format_size($size),
        'mediaKind' => 'code',
        'encoding'  => ws_detect_encoding($raw),
        'content'   => $raw,
    ]);
}

if ($api === 'save') {
    if (!isset($_POST['content']) || !is_string($_POST['content'])) {
        ws_json(['ok' => false, 'error' => 'Данные файла не получены сервером (возможно, превышен post_max_size).'], 400);
    }

    $abs     = ws_resolve_path(isset($_POST['path']) ? $_POST['path'] : '', true);
    $content = $_POST['content'];
    $force   = (isset($_POST['force']) && $_POST['force'] === '1');
    if (!$abs || !is_file($abs) || is_link($abs) || ws_is_system_protected($abs)) {
        ws_json(['ok' => false, 'error' => 'Файл не существует или защищён от перезаписи.'], 403);
    }

    if (strtolower(pathinfo($abs, PATHINFO_EXTENSION)) === 'php' && !$force) {
        $err = ws_check_php_syntax($content);
        if ($err !== null) {
            ws_json(['ok' => false, 'syntaxError' => true, 'error' => $err], 422);
        }
    }

    $bak = ws_backup_file($abs);
    $perms = @fileperms($abs);
    $tmpFile = dirname($abs) . DIRECTORY_SEPARATOR . '.ws_tmp_' . basename($abs) . '_' . uniqid('', true);

    $written = @file_put_contents($tmpFile, $content, LOCK_EX);
    if ($written === false || $written !== strlen($content)) {
        @unlink($tmpFile);
        ws_json(['ok' => false, 'error' => 'Ошибка атомарной записи во временный файл. Оригинал не затронут.'], 500);
    }

    if ($perms !== false) {
        @chmod($tmpFile, $perms & 0777);
    }

    if (!@rename($tmpFile, $abs)) {
        if (@file_put_contents($abs, $content, LOCK_EX) === false) {
            @unlink($tmpFile);
            ws_json(['ok' => false, 'error' => 'Ошибка замены целевого файла.'], 500);
        }
        if ($perms !== false) {
            @chmod($abs, $perms & 0777);
        }
        @unlink($tmpFile);
    }

    clearstatcache(true, $abs);
    ws_json(['ok' => true, 'size' => ws_format_size((int)@filesize($abs)), 'backup' => $bak]);
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_files.php (Часть 3 из 7)
// Описание: Свойства объекта, валидатор синтаксиса PHP и кодировка файла
// =========================================================================

if ($api === 'props') {
    $rel = isset($_GET['path']) ? (string)$_GET['path'] : '';
    $abs = ws_resolve_path($rel, true);
    if (!$abs || is_link($abs)) {
        ws_json(['ok' => false, 'error' => 'Объект не найден'], 404);
    }
    $isDir = is_dir($abs);
    $stat  = @stat($abs) ?: [];
    $size  = $isDir ? 0 : (int)($stat['size'] ?? 0);

    $owner = (string)($stat['uid'] ?? '-');
    if (function_exists('posix_getpwuid') && isset($stat['uid'])) {
        $pw = @posix_getpwuid((int)$stat['uid']);
        if ($pw && !empty($pw['name'])) $owner = $pw['name'] . ' (' . $stat['uid'] . ')';
    }

    $info = [
        'name'      => basename($abs),
        'relPath'   => ws_rel_path($abs),
        'absPath'   => $abs,
        'publicUrl' => ws_build_public_url(ws_rel_path($abs)),
        'isDir'     => $isDir,
        'perms'     => ws_format_perms($abs),
        'owner'     => $owner,
        'mtime'     => isset($stat['mtime']) ? date('d.m.Y H:i:s', (int)$stat['mtime']) : '-',
        'ctime'     => isset($stat['ctime']) ? date('d.m.Y H:i:s', (int)$stat['ctime']) : '-',
        'sizeText'  => $isDir ? 'Папка' : ws_format_size($size) . ' (' . number_format($size, 0, '.', ' ') . ' байт)',
    ];

    if (!$isDir) {
        $ext = strtolower(pathinfo($abs, PATHINFO_EXTENSION));
        $info['mime'] = ws_get_mime_type($abs);
        if ($size <= 4 * 1024 * 1024 && ws_get_media_kind($ext) === 'code') {
            $raw              = (string)@file_get_contents($abs);
            $info['encoding'] = ws_detect_encoding($raw);
            $info['lines']    = $raw === '' ? 0 : (substr_count($raw, "\n") + 1);
            $info['md5']      = md5($raw);
        } elseif ($size <= 20 * 1024 * 1024) {
            $info['md5'] = @md5_file($abs) ?: '-';
        }
    }

    ws_json(['ok' => true, 'props' => $info]);
}

if ($api === 'validate_php') {
    $abs = ws_resolve_path(isset($_GET['path']) ? $_GET['path'] : '', true);
    if (!$abs || !is_file($abs) || is_link($abs)) {
        ws_json(['ok' => false, 'error' => 'Файл не найден'], 404);
    }
    $code = (string)@file_get_contents($abs);
    $err  = ws_check_php_syntax($code);
    if ($err !== null) {
        ws_json(['ok' => true, 'valid' => false, 'message' => $err]);
    }
    ws_json(['ok' => true, 'valid' => true, 'message' => 'Синтаксис PHP корректен. Ошибок не обнаружено.']);
}

if ($api === 'encoding') {
    $abs    = ws_resolve_path(isset($_POST['path']) ? $_POST['path'] : '', true);
    $action = isset($_POST['mode']) ? (string)$_POST['mode'] : 'info';
    if (!$abs || !is_file($abs) || is_link($abs)) {
        ws_json(['ok' => false, 'error' => 'Файл не найден'], 404);
    }
    $raw = (string)@file_get_contents($abs);
    $cur = ws_detect_encoding($raw);

    if ($action === 'info') {
        ws_json(['ok' => true, 'encoding' => $cur]);
    }

    if (ws_is_system_protected($abs)) {
        ws_json(['ok' => false, 'error' => 'Системный файл защищён.'], 403);
    }

    $clean = strncmp($raw, "\xEF\xBB\xBF", 3) === 0 ? substr($raw, 3) : $raw;
    $isUtf = (bool)preg_match('//u', $clean);
    $out   = $clean;

    if ($action === 'utf8') {
        $out = $isUtf ? $clean : (function_exists('iconv') ? (string)@iconv('WINDOWS-1251', 'UTF-8//IGNORE', $clean) : $clean);
    } elseif ($action === 'utf8_bom') {
        $utf = $isUtf ? $clean : (function_exists('iconv') ? (string)@iconv('WINDOWS-1251', 'UTF-8//IGNORE', $clean) : $clean);
        $out = "\xEF\xBB\xBF" . $utf;
    } elseif ($action === 'cp1251') {
        if (!function_exists('iconv')) {
            ws_json(['ok' => false, 'error' => 'Расширение iconv недоступно на сервере.'], 500);
        }
        $out = $isUtf ? (string)@iconv('UTF-8', 'WINDOWS-1251//IGNORE', $clean) : $clean;
    } else {
        ws_json(['ok' => false, 'error' => 'Неизвестная кодировка.'], 400);
    }

    ws_backup_file($abs);
    if (@file_put_contents($abs, $out, LOCK_EX) === false) {
        ws_json(['ok' => false, 'error' => 'Не удалось сохранить файл.'], 500);
    }
    ws_json(['ok' => true, 'encoding' => ws_detect_encoding($out), 'message' => 'Кодировка успешно изменена (создан бэкап).']);
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_files.php (Часть 4 из 7)
// Описание: Создание и копирование файлов и папок
// =========================================================================

if ($api === 'create') {
    $parent = isset($_POST['parent']) ? (string)$_POST['parent'] : '';
    $name   = trim(isset($_POST['name']) ? (string)$_POST['name'] : '');
    $type   = isset($_POST['type']) ? (string)$_POST['type'] : 'file';
    if ($name === '' || strpbrk($name, "/\\\0") !== false || $name === '.' || $name === '..') {
        ws_json(['ok' => false, 'error' => 'Некорректное имя.'], 400);
    }
    $abs = ws_resolve_path(($parent !== '' ? $parent . '/' : '') . $name, false);
    if (!$abs || ws_is_system_protected($abs)) {
        ws_json(['ok' => false, 'error' => 'Недопустимый или защищённый путь.'], 400);
    }
    if (file_exists($abs) || is_link($abs)) {
        ws_json(['ok' => false, 'error' => 'Файл или папка с таким именем уже существует.'], 409);
    }

    if ($type === 'dir') {
        if (!@mkdir($abs, 0755, true)) ws_json(['ok' => false, 'error' => 'Ошибка создания папки.'], 500);
    } else {
        $tpl = substr(strtolower($name), -4) === '.php' ? "<?php\n\n" : '';
        if (@file_put_contents($abs, $tpl) === false) ws_json(['ok' => false, 'error' => 'Ошибка создания файла.'], 500);
        @chmod($abs, 0644);
    }
    ws_json(['ok' => true, 'path' => ws_rel_path($abs)]);
}

if ($api === 'copy') {
    $srcAbs  = ws_resolve_path(isset($_POST['path']) ? $_POST['path'] : '', true);
    $destDir = isset($_POST['destDir']) ? (string)$_POST['destDir'] : '';
    $newName = trim(isset($_POST['newName']) ? (string)$_POST['newName'] : '');
    if (!$srcAbs || is_link($srcAbs) || $srcAbs === PROJECT_ROOT || $srcAbs === SELF_DIR) {
        ws_json(['ok' => false, 'error' => 'Недопустимый исходный объект.'], 400);
    }
    if ($newName === '' || strpbrk($newName, "/\\\0") !== false || $newName === '.' || $newName === '..') {
        ws_json(['ok' => false, 'error' => 'Некорректное имя копии.'], 400);
    }
    $dstAbs = ws_resolve_path(($destDir !== '' ? $destDir . '/' : '') . $newName, false);
    if (!$dstAbs || ws_is_system_protected($dstAbs)) {
        ws_json(['ok' => false, 'error' => 'Целевой путь защищён.'], 403);
    }
    if (file_exists($dstAbs) || is_link($dstAbs)) {
        ws_json(['ok' => false, 'error' => 'В целевой папке уже есть объект с таким именем.'], 409);
    }
    if (is_dir($srcAbs) && ws_starts_with($dstAbs, $srcAbs . DIRECTORY_SEPARATOR)) {
        ws_json(['ok' => false, 'error' => 'Нельзя скопировать папку внутрь самой себя.'], 400);
    }
    if (!ws_copy_recursive($srcAbs, $dstAbs)) {
        ws_json(['ok' => false, 'error' => 'Ошибка при копировании.'], 500);
    }
    ws_json(['ok' => true, 'newPath' => ws_rel_path($dstAbs), 'message' => 'Скопировано успешно.']);
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_files.php (Часть 5 из 7)
// Описание: Одиночное и массовое перемещение и переименование объектов
// =========================================================================

if ($api === 'move') {
    $srcAbs  = ws_resolve_path(isset($_POST['path']) ? $_POST['path'] : '', true);
    $destDir = isset($_POST['destDir']) ? (string)$_POST['destDir'] : '';
    if (!$srcAbs || is_link($srcAbs) || ws_is_system_protected($srcAbs)) {
        ws_json(['ok' => false, 'error' => 'Объект защищён от перемещения.'], 403);
    }
    $dstDirAbs = ws_resolve_path($destDir, true);
    if (!$dstDirAbs || !is_dir($dstDirAbs) || is_link($dstDirAbs)) {
        ws_json(['ok' => false, 'error' => 'Целевая папка не найдена.'], 404);
    }
    $dstAbs = $dstDirAbs . DIRECTORY_SEPARATOR . basename($srcAbs);
    if ($dstAbs === $srcAbs) {
        ws_json(['ok' => false, 'error' => 'Объект уже находится в этой папке.'], 400);
    }
    if (ws_is_system_protected($dstAbs)) {
        ws_json(['ok' => false, 'error' => 'Целевая папка защищена.'], 403);
    }
    if (file_exists($dstAbs) || is_link($dstAbs)) {
        ws_json(['ok' => false, 'error' => 'В целевой папке уже существует файл или папка с таким именем.'], 409);
    }
    if (is_dir($srcAbs) && ws_starts_with($dstAbs, $srcAbs . DIRECTORY_SEPARATOR)) {
        ws_json(['ok' => false, 'error' => 'Нельзя переместить папку внутрь самой себя.'], 400);
    }
    if (!@rename($srcAbs, $dstAbs)) {
        ws_json(['ok' => false, 'error' => 'Не удалось переместить объект.'], 500);
    }
    ws_json(['ok' => true, 'newPath' => ws_rel_path($dstAbs), 'newName' => basename($dstAbs), 'message' => 'Перемещено успешно.']);
}

if ($api === 'move_batch') {
    $paths   = json_decode(isset($_POST['paths']) ? (string)$_POST['paths'] : '[]', true);
    $destDir = isset($_POST['destDir']) ? (string)$_POST['destDir'] : '';

    if (!is_array($paths) || empty($paths)) {
        ws_json(['ok' => false, 'error' => 'Не выбраны объекты для перемещения.'], 400);
    }
    $dstDirAbs = ws_resolve_path($destDir, true);
    if (!$dstDirAbs || !is_dir($dstDirAbs) || is_link($dstDirAbs)) {
        ws_json(['ok' => false, 'error' => 'Целевая папка не найдена.'], 404);
    }

    $moved  = [];
    $errors = [];

    foreach ($paths as $rel) {
        $srcAbs = ws_resolve_path((string)$rel, true);
        if (!$srcAbs || is_link($srcAbs) || ws_is_system_protected($srcAbs)) {
            $errors[] = basename((string)$rel) . ': защищён или не найден';
            continue;
        }
        $dstAbs = $dstDirAbs . DIRECTORY_SEPARATOR . basename($srcAbs);
        if ($dstAbs === $srcAbs) {
            continue;
        }
        if (ws_is_system_protected($dstAbs)) {
            $errors[] = basename($srcAbs) . ': целевой путь защищён';
            continue;
        }
        if (file_exists($dstAbs) || is_link($dstAbs)) {
            $errors[] = basename($srcAbs) . ': имя уже занято в целевой папке';
            continue;
        }
        if (is_dir($srcAbs) && ws_starts_with($dstAbs, $srcAbs . DIRECTORY_SEPARATOR)) {
            $errors[] = basename($srcAbs) . ': нельзя переместить внутрь себя';
            continue;
        }
        if (@rename($srcAbs, $dstAbs)) {
            $moved[] = [
                'oldPath' => ws_rel_path($srcAbs),
                'newPath' => ws_rel_path($dstAbs),
                'newName' => basename($dstAbs),
            ];
        } else {
            $errors[] = basename($srcAbs) . ': ошибка ФС';
        }
    }

    ws_json([
        'ok'       => count($moved) > 0,
        'moved'    => $moved,
        'movedCnt' => count($moved),
        'errors'   => $errors,
        'error'    => !empty($errors) && empty($moved) ? implode('; ', $errors) : null,
    ]);
}

if ($api === 'rename') {
    $oldAbs  = ws_resolve_path(isset($_POST['path']) ? $_POST['path'] : '', true);
    $newName = trim(isset($_POST['newName']) ? (string)$_POST['newName'] : '');
    if (!$oldAbs || is_link($oldAbs) || ws_is_system_protected($oldAbs)) {
        ws_json(['ok' => false, 'error' => 'Системный объект защищён.'], 403);
    }
    if ($newName === '' || strpbrk($newName, "/\\\0") !== false || $newName === '.' || $newName === '..') {
        ws_json(['ok' => false, 'error' => 'Некорректное имя.'], 400);
    }
    $newAbs = dirname($oldAbs) . DIRECTORY_SEPARATOR . $newName;
    if (file_exists($newAbs) || is_link($newAbs)) {
        ws_json(['ok' => false, 'error' => 'Имя занято.'], 409);
    }
    if (!@rename($oldAbs, $newAbs)) {
        ws_json(['ok' => false, 'error' => 'Ошибка переименования.'], 500);
    }
    ws_json(['ok' => true, 'newPath' => ws_rel_path($newAbs), 'newName' => $newName]);
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_files.php (Часть 6 из 7)
// Описание: Удаление, очистка, chmod и загрузка файлов (включая папки)
// =========================================================================

if ($api === 'delete') {
    $abs = ws_resolve_path(isset($_POST['path']) ? $_POST['path'] : '', true);
    if (!$abs || ws_is_system_protected($abs)) {
        ws_json(['ok' => false, 'error' => 'Системный объект защищён.'], 403);
    }
    if (is_file($abs) && !is_link($abs)) ws_backup_file($abs);
    if (!ws_delete_recursive($abs)) {
        ws_json(['ok' => false, 'error' => 'Не удалось удалить.'], 500);
    }
    ws_json(['ok' => true]);
}

if ($api === 'delete_batch') {
    $paths = json_decode(isset($_POST['paths']) ? (string)$_POST['paths'] : '[]', true);
    if (!is_array($paths) || empty($paths)) {
        ws_json(['ok' => false, 'error' => 'Не выбраны объекты для удаления.'], 400);
    }

    $deleted = [];
    $errors  = [];

    foreach ($paths as $rel) {
        $abs = ws_resolve_path((string)$rel, true);
        if (!$abs || ws_is_system_protected($abs)) {
            $errors[] = basename((string)$rel) . ': защищён или не найден';
            continue;
        }
        $relNorm = ws_rel_path($abs);
        if (is_file($abs) && !is_link($abs)) {
            ws_backup_file($abs);
        }
        if (ws_delete_recursive($abs)) {
            $deleted[] = $relNorm;
        } else {
            $errors[] = basename($abs) . ': не удалось удалить';
        }
    }

    ws_json([
        'ok'         => count($deleted) > 0,
        'deleted'    => $deleted,
        'deletedCnt' => count($deleted),
        'errors'     => $errors,
        'error'      => !empty($errors) && empty($deleted) ? implode('; ', $errors) : null,
    ]);
}

if ($api === 'clear') {
    $abs = ws_resolve_path(isset($_POST['path']) ? $_POST['path'] : '', true);
    if (!$abs || is_link($abs) || ws_is_system_protected($abs)) {
        ws_json(['ok' => false, 'error' => 'Системный объект защищён.'], 403);
    }
    if (is_file($abs)) {
        ws_backup_file($abs);
        if (@file_put_contents($abs, '', LOCK_EX) === false) ws_json(['ok' => false, 'error' => 'Ошибка очистки.'], 500);
        ws_json(['ok' => true, 'message' => 'Файл очищен (бэкап создан).']);
    }
    if (is_dir($abs)) {
        $cnt = 0;
        foreach (@scandir($abs) ?: [] as $item) {
            if ($item !== '.' && $item !== '..' && ws_delete_recursive($abs . DIRECTORY_SEPARATOR . $item)) $cnt++;
        }
        ws_json(['ok' => true, 'message' => "Папка очищена (удалено: {$cnt})."]);
    }
    ws_json(['ok' => false, 'error' => 'Не найдено.'], 404);
}

if ($api === 'chmod') {
    $abs     = ws_resolve_path(isset($_POST['path']) ? $_POST['path'] : '', true);
    $modeStr = trim(isset($_POST['mode']) ? (string)$_POST['mode'] : '');
    $rec     = (isset($_POST['recursive']) && $_POST['recursive'] === '1');
    if (!$abs || is_link($abs) || ws_is_system_protected($abs) || !preg_match('/^0?[0-7]{3}$/', $modeStr)) {
        ws_json(['ok' => false, 'error' => 'Некорректные параметры chmod или объект защищён.'], 400);
    }
    $modeInt = octdec($modeStr);
    if (is_dir($abs) && $rec) {
        $cnt = ws_chmod_recursive($abs, $modeInt, $modeInt & ~0111);
        ws_json(['ok' => true, 'perms' => ws_format_perms($abs), 'message' => "Права обновлены ({$cnt} объектов)."]);
    }
    if (!@chmod($abs, $modeInt)) {
        ws_json(['ok' => false, 'error' => 'Не удалось сменить права.'], 500);
    }
    ws_json(['ok' => true, 'perms' => ws_format_perms($abs), 'message' => 'Права обновлены.']);
}

if ($api === 'upload') {
    $dirRel = isset($_POST['path']) ? (string)$_POST['path'] : '';
    $dirAbs = ws_resolve_path($dirRel, true);
    if (!$dirAbs || !is_dir($dirAbs) || is_link($dirAbs) || ws_is_upload_forbidden_dir($dirAbs)) {
        ws_json(['ok' => false, 'error' => 'Папка недоступна или защищена от загрузки.'], 403);
    }
    if (empty($_FILES['files'])) {
        ws_json(['ok' => false, 'error' => 'Файл не передан (возможно, превышен upload_max_filesize).'], 400);
    }

    $uploaded = 0;
    $lastErr  = 'Ошибка загрузки файла';
    $relPaths = isset($_POST['relPaths']) ? (array)$_POST['relPaths'] : [];

    foreach ((array)$_FILES['files']['name'] as $i => $rawName) {
        $errCode = $_FILES['files']['error'][$i] ?? UPLOAD_ERR_NO_FILE;
        if ($errCode !== UPLOAD_ERR_OK) {
            if ($errCode === UPLOAD_ERR_INI_SIZE || $errCode === UPLOAD_ERR_FORM_SIZE) {
                $lastErr = 'Превышен максимальный размер файла на сервере';
            }
            continue;
        }

        $subRel = isset($relPaths[$i]) ? trim(str_replace(['\\', "\0"], ['/', ''], (string)$relPaths[$i]), '/') : '';
        if ($subRel !== '') {
            $baseDirRel = ws_rel_path($dirAbs);
            $fullRel    = ($baseDirRel !== '' ? $baseDirRel . '/' : '') . $subRel;
            $dest       = ws_resolve_path($fullRel, false);
            if (!$dest || is_link($dest) || ws_is_system_protected($dest)) {
                $lastErr = 'Путь назначения некорректен или защищён';
                continue;
            }
            $parentDir = dirname($dest);
            if (!is_dir($parentDir) && !@mkdir($parentDir, 0755, true)) {
                $lastErr = 'Не удалось создать подпапку для загрузки';
                continue;
            }
        } else {
            $safe = basename((string)$rawName);
            if ($safe === '' || $safe === '.' || $safe === '..' || strpbrk($safe, "/\\\0") !== false) {
                $lastErr = 'Недопустимое имя файла';
                continue;
            }
            $dest = $dirAbs . DIRECTORY_SEPARATOR . $safe;
            if (ws_is_system_protected($dest) || is_link($dest)) {
                $lastErr = 'Системный файл защищён от перезаписи';
                continue;
            }
        }

        if (is_file($dest)) {
            ws_backup_file($dest);
        }
        if (@move_uploaded_file((string)$_FILES['files']['tmp_name'][$i], $dest)) {
            @chmod($dest, 0644);
            $uploaded++;
        } else {
            $lastErr = 'Не удалось сохранить файл на диск';
        }
    }

    if ($uploaded === 0) {
        ws_json(['ok' => false, 'error' => $lastErr], 400);
    }
    ws_json(['ok' => true, 'uploaded' => $uploaded]);
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_files.php (Часть 7 из 7)
// Описание: Импорт удалённого файла по ссылке (SSRF + Redirect + DNS Pinning)
// =========================================================================

function ws_is_public_ip($ip)
{
    $ip = trim((string)$ip, '[]');
    if ($ip === '' || !filter_var($ip, FILTER_VALIDATE_IP)) {
        return false;
    }

    // Проверка IPv4-mapped IPv6 адресов вида ::ffff:127.0.0.1 или ::ffff:7f00:1
    if (stripos($ip, '::ffff:') === 0) {
        $tail = substr($ip, 7);
        if (filter_var($tail, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
            $ip = $tail;
        } else {
            return false;
        }
    }

    $lower = strtolower($ip);
    if ($lower === '::' || $lower === '::1' || $lower === '0.0.0.0'
        || strpos($lower, 'fe80:') === 0
        || strpos($lower, 'fc00:') === 0
        || strpos($lower, 'fd00:') === 0
        || strpos($lower, '64:ff9b:') === 0) {
        return false;
    }

    return filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false;
}

function ws_validate_external_url($url)
{
    if ($url === '' || !filter_var($url, FILTER_VALIDATE_URL)) {
        return array(null, 'Укажите корректную ссылку (http:// или https://).');
    }
    $parts  = parse_url($url);
    $scheme = strtolower(isset($parts['scheme']) ? $parts['scheme'] : '');
    $host   = strtolower(trim(isset($parts['host']) ? $parts['host'] : '', '[]'));
    $port   = isset($parts['port']) ? (int)$parts['port'] : ($scheme === 'https' ? 443 : 80);

    if (!in_array($scheme, array('http', 'https'), true) || $host === '') {
        return array(null, 'Поддерживаются только протоколы HTTP и HTTPS.');
    }
    if (isset($parts['user']) || isset($parts['pass'])) {
        return array(null, 'Учётные данные в URL запрещены.');
    }
    if ($port !== 80 && $port !== 443 && ($port < 1024 || $port > 65535)) {
        return array(null, 'Недопустимый сетевой порт в URL.');
    }
    if ($host === 'localhost' || substr($host, -6) === '.local' || substr($host, -9) === '.internal') {
        return array(null, 'Импорт с локальных и внутренних адресов запрещён.');
    }

    $ips = array();
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        $ips[] = $host;
    } else {
        if (function_exists('dns_get_record')) {
            $recs = @dns_get_record($host, DNS_A | DNS_AAAA) ?: array();
            foreach ($recs as $r) {
                if (!empty($r['ip'])) $ips[] = $r['ip'];
                if (!empty($r['ipv6'])) $ips[] = $r['ipv6'];
            }
        }
        if (empty($ips)) {
            $v4 = gethostbyname($host);
            if ($v4 !== $host) {
                $ips[] = $v4;
            }
        }
    }

    if (empty($ips)) {
        return array(null, 'Не удалось определить IP-адрес хоста.');
    }

    // Проверяем ВСЕ резолвящиеся IP-адреса, приоритет пиннинга отдаём IPv4 для максимальной совместимости хостингов
    $pinnedV4 = null;
    $pinnedV6 = null;
    foreach ($ips as $ip) {
        if (!ws_is_public_ip($ip)) {
            return array(null, 'Импорт с локальных, приватных и зарезервированных IP запрещён.');
        }
        if ($pinnedV4 === null && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
            $pinnedV4 = $ip;
        } elseif ($pinnedV6 === null && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6)) {
            $pinnedV6 = $ip;
        }
    }

    $pinnedIp = $pinnedV4 !== null ? $pinnedV4 : $pinnedV6;
    return array(array('url' => $url, 'scheme' => $scheme, 'host' => $host, 'port' => $port, 'ip' => $pinnedIp, 'parts' => $parts), null);
}

if ($api === 'import_url') {
    $dirAbs = ws_resolve_path(isset($_POST['path']) ? $_POST['path'] : '', true);
    if (!$dirAbs || !is_dir($dirAbs) || is_link($dirAbs) || ws_is_upload_forbidden_dir($dirAbs)) {
        ws_json(array('ok' => false, 'error' => 'Целевая папка недоступна или защищена.'), 403);
    }

    $rawUrl     = trim(isset($_POST['url']) ? (string)$_POST['url'] : '');
    $customName = trim(isset($_POST['name']) ? (string)$_POST['name'] : '');

    list($targetMeta, $urlErr) = ws_validate_external_url($rawUrl);
    if ($urlErr !== null) {
        ws_json(array('ok' => false, 'error' => $urlErr), 403);
    }

    $fileName = $customName;
    if ($fileName === '') {
        $urlPath  = isset($targetMeta['parts']['path']) ? $targetMeta['parts']['path'] : '';
        $fileName = rawurldecode(basename($urlPath));
    }
    $fileName = preg_replace('/[^\p{L}\p{N}._-]/u', '_', basename((string)$fileName));
    if ($fileName === '' || $fileName === '.' || $fileName === '..') {
        $fileName = 'imported_' . date('Y-m-d_H-i-s') . '.bin';
    }

    $destAbs = ws_resolve_path(ws_rel_path($dirAbs) !== '' ? ws_rel_path($dirAbs) . '/' . $fileName : $fileName, false);
    if (!$destAbs || is_link($destAbs) || ws_is_system_protected($destAbs)) {
        ws_json(array('ok' => false, 'error' => 'Целевой путь защищён.'), 403);
    }

    if (!function_exists('curl_init')) {
        ws_json(array('ok' => false, 'error' => 'Расширение PHP cURL не установлено на сервере.'), 500);
    }

    $tmpFile   = $dirAbs . DIRECTORY_SEPARATOR . '.ws_imp_' . uniqid('', true);
    $okFetch   = false;
    $errMsg    = 'Не удалось скачать файл по указанной ссылке.';
    $curUrl    = $targetMeta['url'];
    $curMeta   = $targetMeta;
    $maxRedirs = 5;
    $maxBytes  = 100 * 1024 * 1024; // Лимит 100 МБ на импортируемый файл

    for ($hop = 0; $hop <= $maxRedirs; $hop++) {
        $fp = @fopen($tmpFile, 'wb');
        if (!$fp) {
            ws_json(array('ok' => false, 'error' => 'Ошибка создания временного файла на сервере.'), 500);
        }

        $sizeExceeded = false;
        $resolveHost  = strpos($curMeta['ip'], ':') !== false ? "[{$curMeta['ip']}]" : $curMeta['ip'];
        $ch = curl_init($curUrl);
        curl_setopt_array($ch, array(
            CURLOPT_FILE             => $fp,
            CURLOPT_FOLLOWLOCATION   => false,
            CURLOPT_CONNECTTIMEOUT   => 15,
            CURLOPT_TIMEOUT          => 120,
            CURLOPT_MAXFILESIZE      => $maxBytes,
            CURLOPT_USERAGENT        => 'WorkspaceIDE/3.6',
            CURLOPT_SSL_VERIFYPEER   => true,
            CURLOPT_SSL_VERIFYHOST   => 2,
            CURLOPT_PROTOCOLS        => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_RESOLVE          => array("{$curMeta['host']}:{$curMeta['port']}:{$resolveHost}"),
            CURLOPT_NOPROGRESS       => false,
            CURLOPT_PROGRESSFUNCTION => function ($resource, $dlTotal, $dlNow) use ($maxBytes, &$sizeExceeded) {
                if ($dlTotal > $maxBytes || $dlNow > $maxBytes) {
                    $sizeExceeded = true;
                    return 1;
                }
                return 0;
            },
        ));
        $execRes  = curl_exec($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $redirUrl = (string)curl_getinfo($ch, CURLINFO_REDIRECT_URL);
        $curlErr  = curl_error($ch);
        curl_close($ch);
        fclose($fp);

        if ($sizeExceeded) {
            $errMsg = 'Превышен максимальный размер импортируемого файла (100 МБ).';
            break;
        }

        if (!$execRes) {
            $errMsg = $curlErr !== '' ? ('Ошибка cURL: ' . $curlErr) : 'Сбой соединения с удалённым сервером.';
            break;
        }

        if ($httpCode >= 300 && $httpCode < 400 && $redirUrl !== '') {
            if ($hop === $maxRedirs) {
                $errMsg = 'Превышено максимальное число редиректов.';
                break;
            }
            list($nextMeta, $redirErr) = ws_validate_external_url($redirUrl);
            if ($redirErr !== null) {
                $errMsg = 'Редирект заблокирован: ' . $redirErr;
                break;
            }
            if ($curMeta['scheme'] === 'https' && $nextMeta['scheme'] === 'http') {
                $errMsg = 'Редирект заблокирован: понижение протокола с HTTPS на HTTP запрещено.';
                break;
            }
            $curUrl  = $nextMeta['url'];
            $curMeta = $nextMeta;
            continue;
        }

        if ($httpCode >= 200 && $httpCode < 300) {
            $okFetch = true;
        } else {
            $errMsg = "Сервер вернул код HTTP {$httpCode}";
        }
        break;
    }

    if (!$okFetch || !is_file($tmpFile) || filesize($tmpFile) === 0) {
        @unlink($tmpFile);
        ws_json(array('ok' => false, 'error' => $errMsg), 400);
    }

    if (is_file($destAbs)) {
        ws_backup_file($destAbs);
    }
    if (!@rename($tmpFile, $destAbs)) {
        @unlink($tmpFile);
        ws_json(array('ok' => false, 'error' => 'Ошибка сохранения скачанного файла.'), 500);
    }

    @chmod($destAbs, 0644);
    clearstatcache(true, $destAbs);
    $finalSize = ws_format_size((int)@filesize($destAbs));

    ws_json(array(
        'ok'      => true,
        'name'    => $fileName,
        'path'    => ws_rel_path($destAbs),
        'size'    => $finalSize,
        'message' => "Импортирован файл: {$fileName} ({$finalSize})",
    ));
}