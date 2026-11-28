// =========================================================================
// Файл: /_workspace/_resources/_js/setup.js (Часть 1 из 1)
// Описание: Первичная настройка мастер-пароля и генерация PNG-карточки
// =========================================================================

const setupForm = document.getElementById('wsSetupForm');

if (setupForm) {
    const pwdInp   = document.getElementById('wsSetupPwd');
    const confInp  = document.getElementById('wsSetupPwdConf');
    const genBtn   = document.getElementById('wsGenPwdBtn');
    const cardBtn  = document.getElementById('wsDownloadCardBtn');
    const subBtn   = document.getElementById('wsSetupSubmitBtn');
    const hintEl   = document.getElementById('wsPwdHint');
    const projName = setupForm.dataset.project || 'project';

    const weakList = new Set([
        '11111111', '12345678', '123456789', '1234567890',
        '1q2w3e4r', '1q2w3e4r5t', 'qwerty123', 'qwertyui',
        'password', 'password1', 'admin123', 'changeme',
    ]);

    function checkStrength(val) {
        if (!val || val.length < 8) return 'Минимум 8 символов.';
        if (weakList.has(val.toLowerCase())) return 'Этот пароль в списке запрещённых слабых паролей.';
        if (new Set(val.split('')).size < 4) return 'Слишком мало уникальных символов (нужно минимум 4).';
        return '';
    }

    function updateState() {
        const p1  = pwdInp.value;
        const p2  = confInp.value;
        const err = checkStrength(p1);

        cardBtn.disabled = (err !== '');

        if (err !== '') {
            hintEl.style.color = p1.length > 0 ? '#fda4af' : '#94a3b8';
            hintEl.textContent = err;
            subBtn.disabled = true;
            return;
        }
        if (p1 !== p2) {
            hintEl.style.color = p2.length > 0 ? '#fda4af' : '#38bdf8';
            hintEl.textContent = p2.length > 0 ? 'Пароли не совпадают.' : 'Пароль надёжный. Подтвердите его во втором поле.';
            subBtn.disabled = true;
            return;
        }
        hintEl.style.color = '#34d399';
        hintEl.textContent = 'Пароль надёжный и подтверждён. Рекомендуем скачать PNG-карточку перед входом.';
        subBtn.disabled = false;
    }

    genBtn.addEventListener('click', () => {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-';
        const arr = new Uint32Array(16);
        if (window.crypto && window.crypto.getRandomValues) {
            window.crypto.getRandomValues(arr);
        } else {
            arr.forEach((_, idx) => {
                arr[idx] = Math.floor(Math.random() * 4294967295);
            });
        }
        let res = '';
        Array.from(arr).forEach((num) => {
            res += chars.charAt(num % chars.length);
        });
        pwdInp.value  = res;
        confInp.value = res;
        updateState();
    });

    cardBtn.addEventListener('click', () => {
        const pwd = pwdInp.value;
        if (checkStrength(pwd) !== '') return;

        const canvas = document.createElement('canvas');
        canvas.width  = 860;
        canvas.height = 460;
        const ctx = canvas.getContext('2d');

        const grad = ctx.createLinearGradient(0, 0, 860, 460);
        grad.addColorStop(0, '#090d16');
        grad.addColorStop(1, '#111827');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 860, 460);

        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3;
        ctx.strokeRect(18, 18, 824, 424);

        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
        ctx.fillText('WORKSPACE IDE — КАРТОЧКА ДОСТУПА', 48, 76);

        ctx.fillStyle = '#94a3b8';
        ctx.font = '18px system-ui, -apple-system, sans-serif';
        ctx.fillText('Проект: ' + projName, 48, 118);
        ctx.fillText('Адрес входа: ' + window.location.origin + window.location.pathname, 48, 148);
        ctx.fillText('Создано: ' + new Date().toLocaleString('ru-RU'), 48, 178);

        ctx.fillStyle = '#0f172a';
        ctx.fillRect(48, 212, 764, 115);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 2;
        ctx.strokeRect(48, 212, 764, 115);

        ctx.fillStyle = '#94a3b8';
        ctx.font = '16px system-ui, -apple-system, sans-serif';
        ctx.fillText('МАСТЕР-ПАРОЛЬ АВТОРИЗАЦИИ:', 72, 246);

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 30px Consolas, Monaco, monospace';
        ctx.fillText(pwd, 72, 294);

        ctx.fillStyle = '#64748b';
        ctx.font = '15px system-ui, -apple-system, sans-serif';
        ctx.fillText('Храните эту карточку в надёжном месте. Сброс пароля: удалить _resources/_json/.master_pass.php', 48, 384);

        const link = document.createElement('a');
        const safeSlug = String(projName || 'project').replace(/[^a-zA-Z0-9._-]/g, '_');
        link.download = 'Workspace_Access_' + safeSlug + '.png';
        link.href = canvas.toDataURL('image/png');
        document.body.appendChild(link);
        link.click();
        link.remove();
    });

    pwdInp.addEventListener('input', updateState);
    confInp.addEventListener('input', updateState);
}