<?php
// =========================================================================
// Файл: /_workspace/_resources/_php/helpers.php (Часть 1 из 4)
// Описание: Базовые хелперы JSON, валидация путей и полная изоляция ядра IDE
// =========================================================================

if (!defined('WS_ENTRY')) {
    http_response_code(403);
    exit('Direct access forbidden');
}

function ws_json($data, $code = 200)
{
    if (ob_get_level()) {
        ob_clean();
    }
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function ws_starts_with($haystack, $needle)
{
    return $needle === '' || strncmp($haystack, $needle, strlen($needle)) === 0;
}

// Проверка принадлежности пути к скрытой директории самого редактора (_workspace)
function ws_is_self_workspace($absPath)
{
    if (!$absPath) {
        return true;
    }
    return $absPath === SELF_DIR || ws_starts_with($absPath, SELF_DIR . DIRECTORY_SEPARATOR);
}

// Защита критических системных узлов IDE от любых операций
function ws_is_system_protected($absPath)
{
    if (!$absPath || $absPath === PROJECT_ROOT || ws_is_self_workspace($absPath)) {
        return true;
    }

    $lockedDirs = [BACKUP_DIR, PHP_DIR, JSON_DIR, RES_DIR];
    foreach ($lockedDirs as $d) {
        if ($absPath === $d || ws_starts_with($absPath, $d . DIRECTORY_SEPARATOR)) {
            return true;
        }
    }
    return false;
}

// Запрет загрузки и распаковки файлов внутрь ядра IDE
function ws_is_upload_forbidden_dir($dirAbs)
{
    return ws_is_self_workspace($dirAbs);
}

function ws_resolve_path($relPath, $mustExist = true)
{
    $relPath = ltrim(str_replace(['\\', "\0"], ['/', ''], trim((string)$relPath)), '/');
    if ($relPath !== '') {
        foreach (explode('/', $relPath) as $seg) {
            if ($seg === '..' || $seg === '.') {
                return null;
            }
        }
    }

    $target = PROJECT_ROOT . ($relPath !== '' ? DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $relPath) : '');

    if ($mustExist) {
        $real = realpath($target);
        if ($real === false) {
            return null;
        }
        if ($real !== PROJECT_ROOT && !ws_starts_with($real, PROJECT_ROOT . DIRECTORY_SEPARATOR)) {
            return null;
        }
        if (ws_is_self_workspace($real)) {
            return null;
        }
        return $real;
    }

    // Проверяем отсутствие промежуточных символических ссылок на всём пути
    $checkWalk = PROJECT_ROOT;
    if ($relPath !== '') {
        foreach (explode('/', $relPath) as $seg) {
            if ($seg === '') {
                continue;
            }
            $checkWalk .= DIRECTORY_SEPARATOR . $seg;
            if (is_link($checkWalk)) {
                return null;
            }
        }
    }

    // Поднимаемся вверх до первой существующей родительской директории
    $probe       = dirname($target);
    $missingTail = [basename($target)];
    while ($probe !== '' && $probe !== '.' && !file_exists($probe)) {
        $parentProbe = dirname($probe);
        if ($parentProbe === $probe) {
            break;
        }
        array_unshift($missingTail, basename($probe));
        $probe = $parentProbe;
    }

    $realAncestor = realpath($probe);
    if ($realAncestor === false || !is_dir($realAncestor)) {
        return null;
    }
    if ($realAncestor !== PROJECT_ROOT && !ws_starts_with($realAncestor, PROJECT_ROOT . DIRECTORY_SEPARATOR)) {
        return null;
    }
    if (ws_is_self_workspace($realAncestor)) {
        return null;
    }

    $resolved = $realAncestor . DIRECTORY_SEPARATOR . implode(DIRECTORY_SEPARATOR, $missingTail);
    if (ws_is_self_workspace($resolved) || is_link($resolved)) {
        return null;
    }
    if (file_exists($resolved)) {
        $realExisting = realpath($resolved);
        if ($realExisting === false || ws_is_self_workspace($realExisting)) {
            return null;
        }
        if ($realExisting !== PROJECT_ROOT && !ws_starts_with($realExisting, PROJECT_ROOT . DIRECTORY_SEPARATOR)) {
            return null;
        }
    }
    return $resolved;
}

function ws_rel_path($absPath)
{
    return $absPath === PROJECT_ROOT ? '' : str_replace('\\', '/', substr($absPath, strlen(PROJECT_ROOT) + 1));
}
// =========================================================================
// Файл: /_workspace/_resources/_php/helpers.php (Часть 2 из 4)
// Описание: Создание, чтение, ротация и декодирование имён резервных копий
// =========================================================================

function ws_b64_encode($str)
{
    return rtrim(strtr(base64_encode($str), '+/', '-_'), '=');
}

function ws_b64_decode($str)
{
    if (!is_string($str) || $str === '') {
        return false;
    }
    $pad = strlen($str) % 4;
    if ($pad) {
        $str .= str_repeat('=', 4 - $pad);
    }
    return base64_decode(strtr($str, '-_', '+/'), true);
}

function ws_list_backup_files()
{
    $a = glob(BACKUP_DIR . DIRECTORY_SEPARATOR . '*.bak.php') ?: [];
    $b = glob(BACKUP_DIR . DIRECTORY_SEPARATOR . '*.bak') ?: [];
    return array_values(array_unique(array_merge($a, $b)));
}

function ws_read_backup_content($bakFile)
{
    if (!is_file($bakFile) || is_link($bakFile)) {
        return false;
    }
    $raw = @file_get_contents($bakFile);
    if ($raw === false) {
        return false;
    }
    $guard = "<?php exit; ?>\n";
    if (strncmp($raw, $guard, strlen($guard)) === 0) {
        return substr($raw, strlen($guard));
    }
    return $raw;
}

function ws_backup_file($absFile)
{
    if (!is_file($absFile) || is_link($absFile)) {
        return null;
    }
    $raw = @file_get_contents($absFile);
    if ($raw === false) {
        return null;
    }
    $rel     = ws_rel_path($absFile);
    $base    = preg_replace('/[^a-zA-Z0-9._-]/', '_', basename($absFile));
    $encoded = ws_b64_encode($rel);
    $name    = $base . '__' . date('Y-m-d_H-i-s') . '--' . $encoded . '.bak.php';
    $dst     = BACKUP_DIR . DIRECTORY_SEPARATOR . $name;

    if (@file_put_contents($dst, "<?php exit; ?>\n" . $raw, LOCK_EX) !== false) {
        @chmod($dst, 0640);
        $files = ws_list_backup_files();
        if (count($files) > 80) {
            usort($files, function ($a, $b) {
                return (int)@filemtime($a) <=> (int)@filemtime($b);
            });
            foreach (array_slice($files, 0, count($files) - 80) as $old) {
                @unlink($old);
            }
        }
        return $name;
    }
    return null;
}

function ws_decode_backup_name($id)
{
    $parts = explode('--', (string)$id);
    if (count($parts) >= 2) {
        $last = end($parts);
        $b64  = '';
        if (substr($last, -8) === '.bak.php') {
            $b64 = substr($last, 0, -8);
        } elseif (substr($last, -4) === '.bak') {
            $b64 = substr($last, 0, -4);
        }
        if ($b64 !== '') {
            $dec = ws_b64_decode($b64);
            if ($dec !== false && $dec !== '' && strpos($dec, "\0") === false) {
                $norm = ltrim(str_replace('\\', '/', $dec), '/');
                $abs  = ws_resolve_path($norm, false);
                if ($abs && !ws_is_system_protected($abs)) {
                    return ws_rel_path($abs);
                }
            }
        }
    }
    return null;
}
// =========================================================================
// Файл: /_workspace/_resources/_php/helpers.php (Часть 3 из 4)
// Описание: Рекурсивное удаление, копирование, смена прав и форматирование
// =========================================================================

function ws_delete_recursive($target)
{
    if (ws_is_system_protected($target)) {
        return false;
    }
    if (is_link($target) || is_file($target)) {
        return @unlink($target);
    }
    if (!is_dir($target)) {
        return false;
    }
    foreach (@scandir($target) ?: [] as $item) {
        if ($item !== '.' && $item !== '..') {
            ws_delete_recursive($target . DIRECTORY_SEPARATOR . $item);
        }
    }
    return @rmdir($target);
}

function ws_copy_recursive($src, $dst)
{
    if (is_link($src) || ws_is_self_workspace($src) || ws_is_system_protected($dst)) {
        return false;
    }
    if (is_file($src)) {
        if (!is_dir(dirname($dst))) {
            @mkdir(dirname($dst), 0755, true);
        }
        if (@copy($src, $dst)) {
            @chmod($dst, @fileperms($src) ?: 0644);
            return true;
        }
        return false;
    }
    if (!is_dir($src)) {
        return false;
    }
    if (!is_dir($dst) && !@mkdir($dst, 0755, true)) {
        return false;
    }
    foreach (@scandir($src) ?: [] as $item) {
        if ($item === '.' || $item === '..') {
            continue;
        }
        $childSrc = $src . DIRECTORY_SEPARATOR . $item;
        if (is_link($childSrc) || ws_is_self_workspace($childSrc)) {
            continue;
        }
        if (!ws_copy_recursive($childSrc, $dst . DIRECTORY_SEPARATOR . $item)) {
            return false;
        }
    }
    return true;
}

function ws_chmod_recursive($target, $dirMode, $fileMode)
{
    if (is_link($target) || ws_is_system_protected($target)) {
        return 0;
    }
    $changed = 0;
    if (is_dir($target)) {
        if (@chmod($target, $dirMode)) {
            $changed++;
        }
        foreach (@scandir($target) ?: [] as $item) {
            if ($item !== '.' && $item !== '..') {
                $changed += ws_chmod_recursive($target . DIRECTORY_SEPARATOR . $item, $dirMode, $fileMode);
            }
        }
    } elseif (is_file($target) && @chmod($target, $fileMode)) {
        $changed++;
    }
    return $changed;
}

function ws_format_perms($path)
{
    $p = @fileperms($path);
    return $p !== false ? substr(sprintf('%o', $p), -4) : '----';
}

function ws_format_size($bytes)
{
    if ($bytes < 1024) return $bytes . ' Б';
    if ($bytes < 1048576) return round($bytes / 1024, 1) . ' КБ';
    return round($bytes / 1048576, 2) . ' МБ';
}
// =========================================================================
// Файл: /_workspace/_resources/_php/helpers.php (Часть 4 из 4)
// Описание: Валидатор PHP, определение кодировки, MIME и медиа-типов
// =========================================================================

function ws_check_php_syntax($code)
{
    if (!defined('TOKEN_PARSE')) {
        return null;
    }
    try {
        token_get_all($code, TOKEN_PARSE);
        return null;
    } catch (Throwable $e) {
        return 'Ошибка синтаксиса PHP (строка ' . $e->getLine() . '): ' . $e->getMessage();
    }
}

function ws_detect_encoding($bytes)
{
    if ($bytes === '') {
        return 'UTF-8 (пустой файл)';
    }
    if (strncmp($bytes, "\xEF\xBB\xBF", 3) === 0) {
        return 'UTF-8 (с BOM)';
    }
    if (preg_match('//u', $bytes)) {
        return 'UTF-8';
    }
    return 'Windows-1251 / ANSI';
}

function ws_get_media_kind($ext)
{
    $ext = strtolower((string)$ext);
    if (in_array($ext, ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp'], true)) {
        return 'image';
    }
    if (in_array($ext, ['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a'], true)) {
        return 'audio';
    }
    if (in_array($ext, ['mp4', 'webm', 'mov', 'avi', 'mkv'], true)) {
        return 'video';
    }
    if ($ext === 'pdf') {
        return 'pdf';
    }
    if (in_array($ext, ['zip', 'rar', '7z', 'tar', 'gz', 'bz2'], true)) {
        return 'archive';
    }
    return 'code';
}

function ws_get_mime_type($absFile)
{
    $ext = strtolower(pathinfo($absFile, PATHINFO_EXTENSION));
    $map = [
        'png'  => 'image/png',
        'jpg'  => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'gif'  => 'image/gif',
        'webp' => 'image/webp',
        'svg'  => 'image/svg+xml',
        'ico'  => 'image/x-icon',
        'bmp'  => 'image/bmp',
        'mp3'  => 'audio/mpeg',
        'wav'  => 'audio/wav',
        'ogg'  => 'audio/ogg',
        'flac' => 'audio/flac',
        'm4a'  => 'audio/mp4',
        'mp4'  => 'video/mp4',
        'webm' => 'video/webm',
        'mov'  => 'video/quicktime',
        'pdf'  => 'application/pdf',
    ];
    if (isset($map[$ext])) {
        return $map[$ext];
    }
    if (function_exists('mime_content_type')) {
        $m = @mime_content_type($absFile);
        if ($m) return $m;
    }
    return 'application/octet-stream';
}

function ws_build_public_url($relPath)
{
    $docRoot = isset($_SERVER['DOCUMENT_ROOT']) ? realpath($_SERVER['DOCUMENT_ROOT']) : false;
    $abs     = ws_resolve_path($relPath, true);
    if (!$docRoot || !$abs || ($abs !== $docRoot && !ws_starts_with($abs, $docRoot . DIRECTORY_SEPARATOR))) {
        return null;
    }
    $webPath = str_replace('\\', '/', substr($abs, strlen($docRoot)));
    $proto   = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    $host    = isset($_SERVER['HTTP_HOST']) ? preg_replace('/[^a-zA-Z0-9.\-:\[\]]/', '', (string)$_SERVER['HTTP_HOST']) : '';
    return ($host !== '' ? $proto . '://' . $host : '') . '/' . ltrim($webPath, '/');
}
