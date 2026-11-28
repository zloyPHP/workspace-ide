<?php
// =========================================================================
// Файл: /_workspace/_resources/_php/api_archive.php (Часть 1 из 6)
// Описание: Архиватор папок (ZIP Deflate Lv.9 / TAR.GZ / TAR) — подготовка
// =========================================================================

if (!defined('WS_ENTRY')) {
    http_response_code(403);
    exit('Direct access forbidden');
}

if ($api === 'pack') {
    $srcRel       = isset($_POST['path']) ? (string)$_POST['path'] : '';
    $format       = strtolower(trim(isset($_POST['format']) ? (string)$_POST['format'] : 'zip'));
    $customName   = trim(isset($_POST['name']) ? (string)$_POST['name'] : '');
    $excludeHeavy = (isset($_POST['excludeHeavy']) && $_POST['excludeHeavy'] === '1');

    if (!in_array($format, ['zip', 'tar.gz', 'tar'], true)) {
        ws_json(['ok' => false, 'error' => 'Неподдерживаемый формат архива.'], 400);
    }

    $srcAbs = ws_resolve_path($srcRel, true);
    if (!$srcAbs || !is_dir($srcAbs) || is_link($srcAbs)) {
        ws_json(['ok' => false, 'error' => 'Исходная папка не найдена.'], 404);
    }

    // Определяем папку, куда положим готовый архив (рядом с папкой или в корень проекта)
    $parentAbs  = ($srcAbs === PROJECT_ROOT) ? PROJECT_ROOT : dirname($srcAbs);
    $parentRel  = ws_rel_path($parentAbs);
    $folderSlug = preg_replace('/[^a-zA-Z0-9._-]/', '_', basename($srcAbs)) ?: 'project';

    if ($customName !== '') {
        $baseName = preg_replace('/[^a-zA-Z0-9._-]/', '_', basename($customName));
        $baseName = preg_replace('/\.(zip|tar\.gz|tgz|tar)$/i', '', $baseName);
    } else {
        $baseName = $folderSlug . '_' . date('Y-m-d_H-i-s');
    }

    if ($baseName === '' || $baseName === '.' || $baseName === '..') {
        $baseName = 'archive_' . date('Y-m-d_H-i-s');
    }

    $archiveFileName = $baseName . '.' . $format;
    $archiveRel      = ($parentRel !== '' ? $parentRel . '/' : '') . $archiveFileName;
    $archiveAbs      = ws_resolve_path($archiveRel, false);

    if (!$archiveAbs || ws_is_system_protected($archiveAbs)) {
        ws_json(['ok' => false, 'error' => 'Недопустимый путь для сохранения архива.'], 403);
    }

    if (file_exists($archiveAbs)) {
        $archiveFileName = $baseName . '_' . substr(uniqid(), -4) . '.' . $format;
        $archiveRel      = ($parentRel !== '' ? $parentRel . '/' : '') . $archiveFileName;
        $archiveAbs      = ws_resolve_path($archiveRel, false);
        if (!$archiveAbs || ws_is_system_protected($archiveAbs)) {
            ws_json(['ok' => false, 'error' => 'Недопустимый путь для сохранения архива.'], 403);
        }
    }
// =========================================================================
// Файл: /_workspace/_resources/_php/api_archive.php (Часть 2 из 6)
// Описание: Рекурсивное сканирование папки с исключением ядра IDE и симлинков
// =========================================================================

    $heavyDirs = ['.git', 'node_modules', 'vendor', '.idea', '.vscode', '__pycache__'];
    $entries   = []; // ['abs' => ..., 'rel' => ..., 'isDir' => bool]
    $filesCnt  = 0;
    $dirsCnt   = 0;

    $rootPrefixName = ($srcAbs === PROJECT_ROOT) ? '' : basename($srcAbs) . '/';

    $iterator = new RecursiveIteratorIterator(
        new RecursiveCallbackFilterIterator(
            new RecursiveDirectoryIterator($srcAbs, FilesystemIterator::SKIP_DOTS),
            function ($current) use ($archiveAbs, $excludeHeavy, $heavyDirs) {
                if ($current->isLink()) {
                    return false;
                }
                $p = $current->getPathname();
                if ($p === $archiveAbs || ws_is_self_workspace($p)) {
                    return false;
                }
                if ($p === BACKUP_DIR || $p === JSON_DIR || ws_starts_with($p, BACKUP_DIR . DIRECTORY_SEPARATOR) || ws_starts_with($p, JSON_DIR . DIRECTORY_SEPARATOR)) {
                    return false;
                }
                if ($excludeHeavy && $current->isDir() && in_array($current->getFilename(), $heavyDirs, true)) {
                    return false;
                }
                return true;
            }
        ),
        RecursiveIteratorIterator::SELF_FIRST
    );

    if ($rootPrefixName !== '') {
        $entries[] = ['abs' => $srcAbs, 'rel' => rtrim($rootPrefixName, '/'), 'isDir' => true];
        $dirsCnt++;
    }

    foreach ($iterator as $item) {
        if ($item->isLink()) {
            continue;
        }
        $itemAbs = $item->getPathname();
        $subRel  = str_replace('\\', '/', substr($itemAbs, strlen($srcAbs) + 1));
        $arcRel  = $rootPrefixName . $subRel;

        if ($item->isDir()) {
            $entries[] = ['abs' => $itemAbs, 'rel' => $arcRel, 'isDir' => true];
            $dirsCnt++;
        } elseif ($item->isFile()) {
            $entries[] = ['abs' => $itemAbs, 'rel' => $arcRel, 'isDir' => false];
            $filesCnt++;
        }
    }

    if ($filesCnt === 0 && $dirsCnt === 0) {
        ws_json(['ok' => false, 'error' => 'Папка пуста — нечего архивировать.'], 400);
    }
// =========================================================================
// Файл: /_workspace/_resources/_php/api_archive.php (Часть 3 из 6)
// Описание: Упаковка в формат .zip с уровнем сжатия Deflate 9
// =========================================================================

    if ($format === 'zip') {
        if (!class_exists('ZipArchive')) {
            ws_json(['ok' => false, 'error' => 'Расширение PHP ZipArchive не установлено на сервере.'], 500);
        }

        $zip = new ZipArchive();
        $res = $zip->open($archiveAbs, ZipArchive::CREATE | ZipArchive::OVERWRITE);
        if ($res !== true) {
            ws_json(['ok' => false, 'error' => 'Не удалось создать ZIP-файл (код: ' . $res . ').'], 500);
        }

        foreach ($entries as $e) {
            if ($e['isDir']) {
                $zip->addEmptyDir($e['rel']);
            } else {
                if ($zip->addFile($e['abs'], $e['rel'])) {
                    if (method_exists($zip, 'setCompressionName')) {
                        $zip->setCompressionName($e['rel'], ZipArchive::CM_DEFLATE, 9);
                    }
                }
            }
        }

        if (!$zip->close()) {
            @unlink($archiveAbs);
            ws_json(['ok' => false, 'error' => 'Ошибка финализации ZIP-архива.'], 500);
        }

        @chmod($archiveAbs, 0644);
        ws_json([
            'ok'       => true,
            'path'     => ws_rel_path($archiveAbs),
            'name'     => basename($archiveAbs),
            'size'     => ws_format_size((int)@filesize($archiveAbs)),
            'filesCnt' => $filesCnt,
            'dirsCnt'  => $dirsCnt,
            'message'  => "ZIP-архив создан ({$filesCnt} файлов, " . ws_format_size((int)@filesize($archiveAbs)) . ")",
        ]);
    }
// =========================================================================
// Файл: /_workspace/_resources/_php/api_archive.php (Часть 4 из 6)
// Описание: Упаковка в форматы .tar и .tar.gz через PharData
// =========================================================================

    if ($format === 'tar' || $format === 'tar.gz') {
        if (!class_exists('PharData')) {
            ws_json(['ok' => false, 'error' => 'Класс PharData недоступен на сервере. Выберите формат ZIP.'], 500);
        }

        $tarAbs = ($format === 'tar.gz')
            ? preg_replace('/\.tar\.gz$/i', '.tar', $archiveAbs)
            : $archiveAbs;

        try {
            if (is_file($tarAbs)) {
                @unlink($tarAbs);
            }
            $phar = new PharData($tarAbs);
            foreach ($entries as $e) {
                if ($e['isDir']) {
                    $phar->addEmptyDir($e['rel']);
                } else {
                    $phar->addFile($e['abs'], $e['rel']);
                }
            }

            if ($format === 'tar.gz') {
                $phar->compress(Phar::GZ);
                unset($phar);
                @unlink($tarAbs);
            } else {
                unset($phar);
            }
        } catch (Throwable $e) {
            @unlink($tarAbs);
            @unlink($archiveAbs);
            ws_json(['ok' => false, 'error' => 'Ошибка упаковки TAR: ' . $e->getMessage()], 500);
        }

        if (!is_file($archiveAbs)) {
            ws_json(['ok' => false, 'error' => 'Архив не был создан на диске.'], 500);
        }

        @chmod($archiveAbs, 0644);
        ws_json([
            'ok'       => true,
            'path'     => ws_rel_path($archiveAbs),
            'name'     => basename($archiveAbs),
            'size'     => ws_format_size((int)@filesize($archiveAbs)),
            'filesCnt' => $filesCnt,
            'dirsCnt'  => $dirsCnt,
            'message'  => strtoupper($format) . "-архив создан ({$filesCnt} файлов, " . ws_format_size((int)@filesize($archiveAbs)) . ")",
        ]);
    }
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_archive.php (Часть 5 из 6)
// Описание: Распаковка архивов — проверка формата и целевой папки (Zip-Slip)
// =========================================================================

if ($api === 'unpack') {
    $arcRel = isset($_POST['path']) ? (string)$_POST['path'] : '';
    $mode   = isset($_POST['mode']) ? (string)$_POST['mode'] : 'here'; // 'here' | 'folder'

    $arcAbs = ws_resolve_path($arcRel, true);
    if (!$arcAbs || !is_file($arcAbs) || is_link($arcAbs) || ws_is_system_protected($arcAbs)) {
        ws_json(['ok' => false, 'error' => 'Архив не найден или защищён.'], 404);
    }

    $lowerName = strtolower(basename($arcAbs));
    $arcType   = '';
    if (substr($lowerName, -4) === '.zip') {
        $arcType = 'zip';
    } elseif (substr($lowerName, -7) === '.tar.gz' || substr($lowerName, -4) === '.tgz') {
        $arcType = 'tar.gz';
    } elseif (substr($lowerName, -4) === '.tar') {
        $arcType = 'tar';
    } else {
        ws_json(['ok' => false, 'error' => 'Поддерживается распаковка только .zip, .tar, .tar.gz и .tgz.'], 400);
    }

    $targetBaseAbs = dirname($arcAbs);
    if ($mode === 'folder') {
        $folderName = preg_replace('/\.(zip|tar\.gz|tgz|tar)$/i', '', basename($arcAbs));
        $folderName = preg_replace('/[^a-zA-Z0-9._-]/', '_', $folderName) ?: 'extracted';
        $candAbs    = $targetBaseAbs . DIRECTORY_SEPARATOR . $folderName;
        if (file_exists($candAbs) || is_link($candAbs)) {
            $candAbs = $targetBaseAbs . DIRECTORY_SEPARATOR . $folderName . '_' . substr(uniqid(), -4);
        }
        if (!@mkdir($candAbs, 0755, true)) {
            ws_json(['ok' => false, 'error' => 'Не удалось создать папку для распаковки.'], 500);
        }
        $targetBaseAbs = $candAbs;
    }

    if (ws_is_upload_forbidden_dir($targetBaseAbs)) {
        ws_json(['ok' => false, 'error' => 'Распаковка в служебную папку IDE запрещена.'], 403);
    }

    $targetBaseRel = ws_rel_path($targetBaseAbs);
    $extractedCnt  = 0;
    $skippedCnt    = 0;
// =========================================================================
// Файл: /_workspace/_resources/_php/api_archive.php (Часть 6 из 6)
// Описание: Безопасное извлечение файлов из ZIP и TAR/TAR.GZ на диск
// =========================================================================

    $resolveSafeTarget = function ($entryName) use ($targetBaseRel) {
        $clean = str_replace(['\\', "\0"], ['/', ''], (string)$entryName);
        $clean = trim($clean, '/');
        if ($clean === '' || strpos($clean, '..') !== false) {
            return null;
        }
        $fullRel = ($targetBaseRel !== '' ? $targetBaseRel . '/' : '') . $clean;
        $abs     = ws_resolve_path($fullRel, false);
        if (!$abs || is_link($abs) || ws_is_system_protected($abs)) {
            return null;
        }
        return $abs;
    };

    $maxUnpackBytes      = 512 * 1024 * 1024; // Лимит 512 МБ (защита от Zip Bomb)
    $totalExtractedBytes = 0;
    $bombTriggered       = false;

    if ($arcType === 'zip') {
        if (!class_exists('ZipArchive')) {
            ws_json(['ok' => false, 'error' => 'Расширение PHP ZipArchive недоступно на сервере.'], 500);
        }

        $zip = new ZipArchive();
        if ($zip->open($arcAbs) !== true) {
            ws_json(['ok' => false, 'error' => 'Не удалось открыть ZIP-архив (файл повреждён).'], 400);
        }

        for ($i = 0; $i < $zip->numFiles; $i++) {
            $rawEntry = $zip->getNameIndex($i);
            if ($rawEntry === false) continue;

            $isDirEntry = substr($rawEntry, -1) === '/' || substr($rawEntry, -1) === '\\';
            $destAbs    = $resolveSafeTarget($rawEntry);
            if (!$destAbs) {
                $skippedCnt++;
                continue;
            }

            if ($isDirEntry) {
                if (!is_dir($destAbs)) {
                    @mkdir($destAbs, 0755, true);
                }
                continue;
            }

            $parentDir = dirname($destAbs);
            if (!is_dir($parentDir)) {
                @mkdir($parentDir, 0755, true);
            }

            $stream = $zip->getStream($rawEntry);
            if (!$stream) {
                $skippedCnt++;
                continue;
            }
            if (is_file($destAbs)) {
                ws_backup_file($destAbs);
            }
            $outFp = @fopen($destAbs, 'wb');
            if ($outFp) {
                while (!feof($stream)) {
                    $chunk = fread($stream, 65536);
                    if ($chunk === false) break;
                    $totalExtractedBytes += strlen($chunk);
                    if ($totalExtractedBytes > $maxUnpackBytes) {
                        $bombTriggered = true;
                        break;
                    }
                    fwrite($outFp, $chunk);
                }
                fclose($outFp);
                if ($bombTriggered) {
                    @unlink($destAbs);
                    fclose($stream);
                    break;
                }
                @chmod($destAbs, 0644);
                $extractedCnt++;
            } else {
                $skippedCnt++;
            }
            fclose($stream);
        }

        $zip->close();
    } else {
        if (!class_exists('PharData')) {
            ws_json(['ok' => false, 'error' => 'Класс PharData недоступен на сервере.'], 500);
        }

        try {
            $phar     = new PharData($arcAbs);
            $prefix   = 'phar://' . str_replace('\\', '/', $arcAbs) . '/';
            $iterator = new RecursiveIteratorIterator($phar, RecursiveIteratorIterator::SELF_FIRST);

            foreach ($iterator as $item) {
                if ($item->isLink()) {
                    $skippedCnt++;
                    continue;
                }
                $pathName = str_replace('\\', '/', $item->getPathname());
                $entryRel = strncmp($pathName, $prefix, strlen($prefix)) === 0
                    ? substr($pathName, strlen($prefix))
                    : $item->getFilename();

                $destAbs = $resolveSafeTarget($entryRel);
                if (!$destAbs) {
                    $skippedCnt++;
                    continue;
                }

                if ($item->isDir()) {
                    if (!is_dir($destAbs)) {
                        @mkdir($destAbs, 0755, true);
                    }
                    continue;
                }

                $itemSize = (int)$item->getSize();
                if (($totalExtractedBytes + $itemSize) > $maxUnpackBytes) {
                    $bombTriggered = true;
                    break;
                }

                $parentDir = dirname($destAbs);
                if (!is_dir($parentDir)) {
                    @mkdir($parentDir, 0755, true);
                }
                if (is_file($destAbs)) {
                    ws_backup_file($destAbs);
                }
                if (@copy($item->getPathname(), $destAbs)) {
                    $totalExtractedBytes += $itemSize;
                    @chmod($destAbs, 0644);
                    $extractedCnt++;
                } else {
                    $skippedCnt++;
                }
            }
        } catch (Throwable $e) {
            ws_json(['ok' => false, 'error' => 'Ошибка распаковки TAR: ' . $e->getMessage()], 500);
        }
    }

    if ($bombTriggered) {
        ws_json(['ok' => false, 'error' => 'Распаковка прервана: превышен лимит объёма извлекаемых данных (512 МБ).'], 400);
    }

    $msg = "Распаковано файлов: {$extractedCnt}";
    if ($skippedCnt > 0) {
        $msg .= " (пропущено защищённых/некорректных: {$skippedCnt})";
    }

    ws_json([
        'ok'           => true,
        'extractedCnt' => $extractedCnt,
        'skippedCnt'   => $skippedCnt,
        'targetDir'    => $targetBaseRel,
        'message'      => $msg,
    ]);
}
