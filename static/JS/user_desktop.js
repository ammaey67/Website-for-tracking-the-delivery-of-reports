let currentUser = JSON.parse(localStorage.getItem('user'));
let selectedDevice = null;

document.addEventListener('DOMContentLoaded', () => {
    if (!currentUser || currentUser.role !== 'user') {
        window.location.href = '/login';
    }
    document.getElementById('user-full-name').textContent = currentUser.full_name;
    document.getElementById('user-initials').textContent = currentUser.full_name[0];
    updateClock();
    setInterval(updateClock, 1000);
});

function updateClock() {
    document.getElementById('clock').textContent = new Date().toLocaleTimeString();
}

// Функция для кнопок автоответов
function setVal(fieldId, text) {
    console.log("Нажат автоответ для:", fieldId); // Для отладки
    const field = document.getElementById(fieldId);
    if (field) {
        if (field.value.trim() !== "") {
            field.value = field.value + "\n" + text;
        } else {
            field.value = text;
        }
        field.focus(); // Возвращаем фокус на поле
    } else {
        console.error("Поле не найдено:", fieldId);
    }
}

// Перед открытием любой формы сбрасываем время на текущее
function resetFormTime() {
    const now = new Date().toISOString().slice(0, 16);
    document.getElementById('start_time').value = now;
    document.getElementById('end_time').value = now;
}

function executeLogout() {
    localStorage.removeItem('user');
    window.location.href = '/login';
}
// Функция открытия модалки
function openModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.add('show');
}

// Функция закрытия модалки
function closeModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.remove('show');
}

// Функция выполнения выхода
function executeLogout() {
    localStorage.removeItem('user');
    window.location.href = '/login';
}
async function searchDevice() {
    const query = document.getElementById('search-input').value;
    if (query.length < 2) return; // Начинаем искать от 2-х символов

    // Кодируем запрос, чтобы пробелы в ФИО не ломали ссылку
    const q = encodeURIComponent(query);

    const [pcs, monitors, printers] = await Promise.all([
        fetch(`/api/pcs?search=${q}`).then(r => r.json()),
        fetch(`/api/monitors?search=${q}`).then(r => r.json()),
        fetch(`/api/printers?search=${q}`).then(r => r.json())
    ]);

    const results = [
        ...pcs.map(d => ({...d, type: 'pc', typeName: 'ПК'})),
        ...monitors.map(d => ({...d, type: 'monitor', typeName: 'Монитор'})),
        ...printers.map(d => ({...d, type: 'printer', typeName: 'Принтер'}))
    ];

    const tbody = document.getElementById('search-results');
    
    if (results.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center">Ничего не найдено</td></tr>';
        return;
    }

    tbody.innerHTML = results.map(d => `
        <tr>
            <td><strong>${d.sd_number}</strong></td>
            <td>
                <div style="font-weight:600">${d.name}</div>
                <div style="font-size:11px; color:var(--primary)">${d.typeName}</div>
            </td>
            <td><span class="qr-badge" style="background:#e0e7ff; color:#4338ca">Каб. ${d.cabinet || '—'}</span></td>
            <td style="font-size: 13px;">${d.responsible_person || '—'}</td>
            <td style="color: #64748b;">${d.inventory_number || '-'}</td>
            <td>
                <button class="btn btn-primary btn-sm"onclick="openSurvey('${d.id}', '${d.name}', '${d.type}', '${d.sd_number}', '${d.cabinet || ''}')">
                    <i class="fas fa-tools"></i> Провести ТО
                </button>
            </td>
        </tr>
    `).join('');
}

function openSurvey(id, name, type, sd, cabinet) {
    selectedDevice = { id, name, type, sd, cabinet };
    
    // Автозаполнение кабинета
    const siteInput = document.getElementById('site_name');
    if (siteInput) {
        siteInput.value = cabinet ? "Каб. " + cabinet : "";
    }
    document.getElementById('survey-device-name').textContent = `ТО: ${name} (${sd})`;
    
    const now = new Date().toISOString().slice(0, 16);
    document.getElementById('start_time').value = now;
    document.getElementById('end_time').value = now;
    
    // Логируем "сканирование"
    fetch('/api/user/log-scan', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ user_id: currentUser.id, device_id: id, device_type: type })
    });

    resetFormTime(); // сброс времени на текущее
    document.getElementById('surveyModal').classList.add('show');
}

async function loadDrafts() {
    const user = JSON.parse(localStorage.getItem('user'));
    const drafts = await apiCall(`/api/user/${user.id}/drafts`);
    
    const container = document.getElementById('drafts-list');
    container.innerHTML = drafts.map(d => `
        <div class="draft-card">
            <h4>${d.device_name} (SD: ${d.sd_number})</h4>
            <p>Начато: ${new Date(d.start_time).toLocaleString()}</p>
            <button class="btn btn-primary" onclick="resumeSurvey(${d.id})">
                Продолжить заполнение
            </button>
        </div>
    `).join('');
}

function resumeSurvey(surveyId) {
    // Открываем ту же модалку ТО, но подтягиваем в неё данные из базы по surveyId
    // После нажатия "Сохранить" вызываем PUT /api/survey/{surveyId} с is_completed = true
}

async function handleFormSubmit(e) {
    // 1. Останавливаем перезагрузку страницы
    e.preventDefault();
    console.log("🚀 Запуск отправки отчета ТО...");

    // 2. Получаем данные текущего пользователя
    const userStr = localStorage.getItem('user');
    if (!userStr) {
        alert("Ошибка: Вы не авторизованы. Пожалуйста, войдите в систему заново.");
        window.location.href = '/login';
        return;
    }
    const user = JSON.parse(userStr);

    // 3. Проверяем, выбрано ли устройство
    if (!selectedDevice || !selectedDevice.id) {
        alert("Ошибка: Устройство не выбрано. Попробуйте открыть форму еще раз.");
        return;
    }

    // 4. Собираем данные из полей формы
    const data = {
        component_id: selectedDevice.id,
        device_type: selectedDevice.type,
        user_id: user.id,
        // Мы добавили логику, чтобы employee_id брался из данных юзера
        employee_id: user.employee_id || null, 
        
        site_name: document.getElementById('site_name').value,
        work_description: document.getElementById('work_description').value,
        start_time: document.getElementById('start_time').value,
        end_time: document.getElementById('end_time').value,
        materials_used: document.getElementById('materials_used').value,
        defects_found: document.getElementById('defects_found').value,
        conclusion: document.getElementById('conclusion').value,
        
        // Дополнительные поля для совместимости
        location: document.getElementById('site_name').value,
        is_completed: true
    };

    console.log("📦 Данные к отправке:", data);

    try {
        // 5. Отправляем запрос на сервер
        const response = await fetch('/api/survey', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(data)
        });

        const result = await response.json();

        if (response.ok && (result.status === 'success' || result.id)) {
            // 6. Успешное завершение
            alert('Акт технического обслуживания успешно сохранен!');
            
            // Закрываем модальное окно
            if (document.getElementById('surveyModal')) {
                document.getElementById('surveyModal').classList.remove('show');
            }
            
            // Сбрасываем форму
            e.target.reset();

            // Обновляем списки (чтобы статус сменился на "Выполнено")
            if (typeof loadRecent === 'function') loadRecent();
            if (typeof loadHistory === 'function') loadHistory();
            
        } else {
            // Ошибка от сервера
            console.error("Ошибка сервера:", result);
            alert('Ошибка при сохранении: ' + (result.message || result.error || 'Неизвестная ошибка'));
        }
    } catch (err) {
        // Ошибка сети или выполнения скрипта
        console.error("Критическая ошибка:", err);
        alert('Ошибка сети: Не удалось связаться с сервером. Попробуйте позже.');
    }
}

function switchTab(tabId) {
    // Скрываем все секции и убираем активные классы у кнопок
    document.querySelectorAll('.page-section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
    
    // Показываем нужную секцию
    const targetSection = document.getElementById(tabId);
    if (targetSection) targetSection.classList.add('active');
    
    const targetNav = document.querySelector(`[data-tab="${tabId}"]`);
    if (targetNav) targetNav.classList.add('active');

    // Если перешли на вкладку QR-кодов — загружаем их
    if (tabId === 'my-recent' || tabId === 'my-devices') {
        loadRecent(); 
    }
    
    // Если перешли в историю — грузим историю
    if (tabId === 'my-history') {
        loadHistory();
    }
}

async function loadHistory() {
    const user = JSON.parse(localStorage.getItem('user'));
    if (!user) return;

    try {
        const response = await fetch(`/api/user/${user.id}/surveys`);
        const surveys = await response.json();
        
        const container = document.getElementById('myHistoryList');
        if (!container) return;

        if (surveys.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <p>Вы еще не провели ни одного ТО.</p>
                </div>`;
            return;
        }

        container.innerHTML = surveys.map(s => `
            <div class="history-card">
                <div class="history-header">
                    <div class="device-info">
                        <span class="device-name">${s.device_name}</span>
                        <span class="device-meta">SD: ${s.sd_number} • ${s.site_name}</span>
                    </div>
                    <div class="history-date">${new Date(s.created_at).toLocaleDateString()}</div>
                </div>
                <div class="history-body">
                    <p>
                        <i data-lucide="wrench"></i>
                        <span><strong>Работы:</strong> Проведено плановое обслуживание...</span>
                    </p>
                    <p>
                        <i data-lucide="package"></i>
                        <span><strong>Материалы:</strong> Термопаста Arctic MX-4...</span>
                    </p>
                </div>
            </div>
        `).join('');
    lucide.createIcons();
    } catch (error) {
        console.error("Ошибка загрузки истории:", error);
    }
}
async function loadRecent() {
    const userStr = localStorage.getItem('user');
    if (!userStr) return;
    const user = JSON.parse(userStr);

    const grid = document.getElementById('myRecentGrid');
    if (!grid) return;

    try {
        const response = await fetch(`/api/user/${user.id}/assigned-qrs`);
        if (!response.ok) {
            grid.innerHTML = '<p class="text-center">Ошибка загрузки заданий</p>';
            return;
        }

        const qrcodes = await response.json();
        const dataList = Array.isArray(qrcodes) ? qrcodes : [];

        if (dataList.length === 0) {
            grid.innerHTML = `
                <div style="grid-column: 1/-1; text-align: center; padding: 50px; color: #64748b;">
                    <div style="font-size: 40px; margin-bottom: 10px;">📋</div>
                    <p>У вас пока нет назначенных устройств.</p>
                </div>`;
            return;
        }

        grid.innerHTML = dataList.map(qr => {
            // --- ОБЪЯВЛЯЕМ ПЕРЕМЕННЫЕ ПЕРЕД ИСПОЛЬЗОВАНИЕМ ---
            const typeIcon = qr.device_type === 'pc' ? '<i data-lucide="monitor"></i> ПК' : 
                             qr.device_type === 'monitor' ? '<i data-lucide="monitor-play"></i> Мон' : '<i data-lucide="printer"></i> Прн';
            
            const statusText = qr.status === 'completed' ? 'Выполнено' : 'Ожидает ТО';
            const statusColor = qr.status === 'completed' ? '#10b981' : '#f59e0b';
            // ------------------------------------------------

            return `
                <div class="qr-card">
                    <div class="qr-header">
                        <h4>${qr.device_name || 'Устройство'}</h4>
                        <span class="qr-badge">${typeIcon}</span>
                    </div>
                    
                    <div class="qr-info" style="padding: 15px; border-bottom: 1px solid #eee; background: #f8fafc;">
                        <div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
                            <span style="font-size: 12px; color: #64748b;">SD №:</span>
                            <span style="font-size: 13px; font-weight: 600;">${qr.sd_number}</span>
                        </div>
                        <div style="display: flex; justify-content: space-between;">
                            <span style="font-size: 12px; color: #64748b;">Статус:</span>
                            <span style="font-size: 13px; font-weight: 600; color: ${statusColor}">${statusText}</span>
                        </div>
                    </div>
                    
                    <div class="qr-image" style="text-align: center; padding: 15px;">
                        <img src="${qr.file_path}" alt="QR" style="max-width: 100px; border: 1px solid #eee; padding: 5px; border-radius: 4px;">
                    </div>
                    
                    <div class="qr-actions" style="padding: 10px;">
                        <button class="btn btn-primary btn-full" 
                                onclick="openSurvey('${qr.device_id}', '${qr.device_name}', '${qr.device_type}', '${qr.sd_number}', '${qr.cabinet || ''}')">
                            <i class="fas fa-tools"></i> Провести ТО
                        </button>
                    </div>
                </div>
            `;
        }).join('');

    } catch (error) {
        console.error("Критическая ошибка loadRecent:", error);
        grid.innerHTML = '<p class="text-center">Ошибка сети</p>';
    }
}

function logout() {
    localStorage.removeItem('user');
    window.location.href = '/login';
}

function closeModal(id) {
    document.getElementById(id).classList.remove('show');
}