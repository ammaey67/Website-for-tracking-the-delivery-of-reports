let currentComponent = null;
let scannerActive = false;
let videoStream = null;
let currentScanMode = 'live';
let activeFormComponent = null;
let track = null;
let isProcessing = false; 

// Во вкладке Reporting
async function loadStats() {
    // Получаем расширенную историю всех ТО
    const response = await fetch('/api/admin/all-surveys'); // Нужно создать этот эндпоинт
    const surveys = await response.json();
    
    const tbody = document.getElementById('stats-body');
    tbody.innerHTML = surveys.map(s => {
        // Проверяем, совпадает ли назначенный с исполнителем
        const isMatch = s.assigned_name === s.performer_name;
        const assignedDisplay = s.assigned_name 
            ? s.assigned_name 
            : '<span style="color: #999;">Не назначалось</span>';

        return `
            <tr>
                <td>
                    <div style="font-weight: 600;">${s.device_name}</div>
                    <div style="font-size: 11px; color: #666;">SD: ${s.sd_number}</div>
                </td>
                <td>${assignedDisplay}</td>
                <td style="color: ${isMatch ? 'green' : 'orange'}">
                    <strong>${s.performer_name}</strong>
                    ${!isMatch && s.assigned_name ? '<br><small>(Выполнил за другого)</small>' : ''}
                </td>
                <td>${new Date(s.created_at).toLocaleDateString()}</td>
            </tr>
        `;
    }).join('');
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
// Выгрузка в папку
async function runExport() {
    if(!confirm("Начать выгрузку всех данных в папку сервера?")) return;
    
    const res = await fetch('/api/admin/export', {method: 'POST'}).then(r => r.json());
    if(res.status === 'success') {
        alert(res.message);
    } else {
        alert("Ошибка: " + res.message);
    }
}

// Работа с историей
let currentHistoryDeviceId = null;

async function openHistory(deviceId) {
    currentHistoryDeviceId = deviceId;
    document.getElementById('historyModal').classList.add('show');
    refreshHistory();
}

async function refreshHistory() {
    const years = document.getElementById('history-years').value;
    const data = await fetch(`/api/history/${currentHistoryDeviceId}?years=${years}`).then(r => r.json());
    
    const container = document.getElementById('history-content');
    if (data.length === 0) {
        container.innerHTML = "<p>За указанный период работ не обнаружено.</p>";
        return;
    }

    container.innerHTML = data.map(h => `
        <div style="border-bottom: 1px solid #eee; padding: 10px 0;">
            <div style="display:flex; justify-content:space-between; margin-bottom:5px;">
                <strong>${new Date(h.created_at).toLocaleDateString()}</strong>
                <span class="qr-badge">${h.tech_name}</span>
            </div>
            <p style="font-size: 14px; margin: 5px 0;"><strong>Работы:</strong> ${h.work_description}</p>
            <p style="font-size: 12px; color: #666;"><strong>Объект:</strong> ${h.site_name}</p>
        </div>
    `).join('');
}

// ========================
// ИНИЦИАЛИЗАЦИЯ
// ========================

document.addEventListener('DOMContentLoaded', function() {
    loadEmployees();
    loadSurveysHistory();
    
    const now = new Date().toISOString().slice(0, 16);
    document.getElementById('start_time').value = now;
    document.getElementById('end_time').value = now;
    
    console.log('<i data-lucide="qr-code"></i> Mobile app initialized');
});

// ========================
// УТИЛИТЫ
// ========================

function showMobileToast(message, type = 'success') {
    const toast = document.getElementById('mobileToast');
    toast.textContent = message;
    toast.className = `mobile-toast show ${type}`;
    setTimeout(() => {
        toast.classList.remove('show');
    }, 3000);
}

async function apiCall(url, method = 'GET', data = null) {
    const options = {
        method: method,
        headers: { 'Content-Type': 'application/json' }
    };
    
    if (data) {
        options.body = JSON.stringify(data);
    }
    
    const res = await fetch(url, options);
    return res.json();
}

// ========================
// ТАБЫ
// ========================

function switchMobileTab(tab) {
    // Проверить - активна ли форма
    if (tab !== 'form' && activeFormComponent) {
        if (!confirm('У вас есть незавершенный опрос. Вы уверены что хотите его отменить?')) {
            return;
        }
        resetForm();
    }
    
    document.querySelectorAll('.tab-content').forEach(el => {
        el.classList.remove('active');
    });
    
    document.querySelectorAll('.tab-btn').forEach(el => {
        el.classList.remove('active');
    });
    
    document.getElementById(tab).classList.add('active');
    event.target.closest('.tab-btn').classList.add('active');
    
    if (tab !== 'scanner' && scannerActive) {
        stopScanner();
    }
}

// ========================
// РЕЖИМЫ СКАНЕРА
// ========================

function switchScanMode(mode) {
    currentScanMode = mode;
    
    if (scannerActive) {
        stopScanner();
    }
    
    document.getElementById('liveScanBtn').classList.toggle('active', mode === 'live');
    document.getElementById('savedQRBtn').classList.toggle('active', mode === 'saved');
    
    document.getElementById('liveScanMode').style.display = mode === 'live' ? 'block' : 'none';
    document.getElementById('savedQRMode').style.display = mode === 'saved' ? 'block' : 'none';
    
    if (mode === 'saved') {
        loadSavedQRCodes();
    }
}

// ========================
// СОХРАНЕННЫЕ QR КОДЫ
// ========================

// Заменяем старую функцию loadSavedQRCodes
async function loadSavedQRCodes() {
    try {
        const user = JSON.parse(localStorage.getItem('user'));
        if (!user) return;

        // Запрашиваем только назначенные мне QR коды
        const qrcodes = await apiCall(`/api/user/${user.id}/assigned-qrs`);
        const container = document.getElementById('savedQRCodes');
        
        // Меняем заголовок в HTML динамически (опционально)
        const header = document.querySelector('#savedQRMode h3');
        if(header) header.textContent = "Назначенные мне устройства";

        if (!qrcodes || qrcodes.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <p>У вас пока нет назначенных устройств для проверки.</p>
                </div>
            `;
            return;
        }
        
        container.innerHTML = qrcodes.map(qr => {
            const deviceTypeIcon = qr.device_type === 'pc' ? 'ПК' : 
                                  qr.device_type === 'monitor' ? 'Монитор' : 
                                  qr.device_type === 'printer' ? 'Принтер' : '❓';
            
            // Превращаем данные обратно в формат, который понимает форма ТО
            const qrDataForSurvey = JSON.stringify({
                device_type: qr.device_type,
                device_id: qr.device_id,
                sd_number: qr.sd_number,
                name: qr.device_name
            });

            return `
                <div class="qr-item">
                    <div class="qr-item-header">
                        <div class="qr-item-info">
                            <h4 style="color:var(--primary)">${qr.device_name}</h4>
                            <p><strong>SD:</strong> ${qr.sd_number}</p>
                            <p><strong>Тип:</strong> ${deviceTypeIcon}</p>
                        </div>
                        <img src="${qr.file_path}" alt="QR" class="qr-item-image">
                    </div>
                    <button class="btn btn-primary btn-full" onclick="selectAssignedQR('${encodeURIComponent(qrDataForSurvey)}')">
                        <i class="fas fa-clipboard-check"></i> Начать ТО
                    </button>
                </div>
            `;
        }).join('');
    } catch (error) {
        console.error('Error loading assigned QRs:', error);
        document.getElementById('savedQRCodes').innerHTML = '<p class="text-center">Ошибка загрузки заданий</p>';
    }
}

// Функция для выбора назначенного QR
// Внутри selectAssignedQR (или там, где вы кликаете на задание)
function selectAssignedQR(encodedData) {
    const data = JSON.parse(decodeURIComponent(encodedData));
    currentComponent = data; // Здесь уже должен быть .cabinet из API
    
    showFormTab();
}

function selectSavedQR(qrDataEncoded) {
    try {
        const qrData = JSON.parse(decodeURIComponent(qrDataEncoded));
        
        currentComponent = {
            device_type: qrData.device_type,
            device_id: qrData.component_id,
            sd_number: qrData.sd_number,
            name: qrData.device_name,
            inventory_number: qrData.inventory_number,
            employee_name: qrData.employee_name || null,
            employee_id: qrData.employee_id || null
        };
        
        showFormTab();
        showMobileToast('QR код выбран!', 'success');
    } catch (error) {
        console.error('Error selecting QR:', error);
        showMobileToast('Ошибка при выборе QR кода', 'error');
    }
}

// ========================
// СКАНЕР
// ========================
async function startScanner() {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { 
                facingMode: "environment",
                width: { ideal: 1920 }, // Запрашиваем высокое разрешение
                height: { ideal: 1920 } 
            }
        });
        
        videoStream = stream;
        track = stream.getVideoTracks()[0]; // Сохраняем трек для управления фонариком
        const video = document.getElementById('video');
        video.srcObject = stream;
        scannerActive = true;
        
        scanTick();
    } catch (err) {
        console.error(err);
        alert("Ошибка доступа к камере");
    }
}

// Улучшенная функция сканирования
function scanTick() {
    if (!scannerActive) return;

    const video = document.getElementById('video');
    
    if (video.videoWidth === 0) {
        requestAnimationFrame(scanTick);
        return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(imageData.data, imageData.width, imageData.height);

    if (code) {
        try {
            const data = JSON.parse(code.data);
            onQRScanned(data);
        } catch (e) {
            console.error("Ошибка парсинга JSON из QR");
            requestAnimationFrame(scanTick); // Продолжаем искать, если JSON битый
        }
    } else {
        requestAnimationFrame(scanTick); // Продолжаем искать
    }
}

// Включение фонарика
async function toggleFlash() {
    if (!track) return;
    try {
        const capabilities = track.getCapabilities();
        if (capabilities.torch) {
            const enabled = !track.getSettings().torch;
            await track.applyConstraints({ advanced: [{ torch: enabled }] });
        }
    } catch (e) {
        console.log("Фонарик не поддерживается на этом устройстве");
    }
}

function handleRawTextCode(text) {
    alert("Распознан текст: " + text);
    // Здесь можно логику: если в тексте есть ID, искать его
}

// Что делать после успешного сканирования
async function handleScannedData(data) {
    stopScanner(); // Выключаем камеру
    
    // Записываем данные в глобальную переменную
    currentComponent = {
        device_id: data.device_id,
        device_type: data.device_type,
        name: data.name,
        sd_number: data.sd_number
    };

    // Пытаемся получить доп. инфо (например кабинет) с сервера перед открытием формы
    const user = JSON.parse(localStorage.getItem('user'));
    try {
        // Опционально: создаем черновик ТО сразу при сканировании
        await apiCall('/api/survey/start', 'POST', {
            user_id: user.id,
            device_id: data.device_id
        });
    } catch (e) {}

    showFormTab(); // Мгновенно открываем форму
    showMobileToast('Устройство распознано!');
}

function stopScanner() {
    scannerActive = false;
    
    const video = document.getElementById('video');
    if (videoStream) {
        videoStream.getTracks().forEach(track => track.stop());
        videoStream = null;
    }
    
    video.srcObject = null;
    
    document.getElementById('startBtn').style.display = 'block';
    document.getElementById('stopBtn').style.display = 'none';
}

function scanQRCode() {
    const video = document.getElementById('video');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    
    const checkQR = () => {
        if (!scannerActive) return;
        
        if (video.readyState === video.HAVE_ENOUGH_DATA) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            ctx.drawImage(video, 0, 0);
            
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imageData.data, imageData.width, imageData.height);
            
            if (code) {
                try {
                    const data = JSON.parse(code.data);
                    onQRScanned(data);
                    stopScanner();
                    return;
                } catch (e) {
                    console.log('Invalid QR data');
                }
            }
        }
        
        requestAnimationFrame(checkQR);
    };
    
    checkQR();
}

function executeLogout() {
    localStorage.removeItem('user');
    window.location.href = '/login';
}

function onQRScanned(data) {
    currentComponent = data;
    
    const resultDiv = document.getElementById('scan-result');
    const componentDiv = document.getElementById('scannedInfo');
    
    const deviceTypeIcon = data.device_type === 'pc' ? 'ПК' : 
                          data.device_type === 'monitor' ? 'Монитор' : 
                          data.device_type === 'printer' ? 'Принтер' : '❓';
    
    componentDiv.innerHTML = `
        <p><strong>Устройство:</strong> ${data.name}</p>
        <p><strong>SD №:</strong> ${data.sd_number}</p>
        <p><strong>Тип:</strong> ${deviceTypeIcon}</p>
    `;
    
    resultDiv.style.display = 'block';
    showMobileToast('QR код отсканирован!', 'success');
}

async function showFormTab() {
    console.log("Попытка открытия формы. Данные:", currentComponent);

    // 1. Проверяем наличие данных
    if (!currentComponent) {
        console.warn("Данные отсутствуют, переход невозможен");
        const formCont = document.getElementById('formContainer');
        const noMsg = document.getElementById('noFormMessage');
        if (formCont) formCont.style.display = 'none';
        if (noMsg) noMsg.style.display = 'block';
        switchMobileTab('form');
        return; 
    }
    
    // 2. Устанавливаем активный компонент
    activeFormComponent = currentComponent;
    
    // 3. Управляем видимостью
    const formCont = document.getElementById('formContainer');
    const noMsg = document.getElementById('noFormMessage');
    if (formCont) formCont.style.display = 'block';
    if (noMsg) noMsg.style.display = 'none';
    
    // 4. Заполняем информацию
    const nameEl = document.getElementById('form-device-name');
    const sdEl = document.getElementById('form-device-sd');
    const typeEl = document.getElementById('form-device-type');
    
    if (nameEl) nameEl.textContent = currentComponent.name || "Устройство";
    if (sdEl) sdEl.textContent = currentComponent.sd_number || "-";
    
    if (typeEl) {
        // Используем innerHTML вместо textContent, чтобы иконка прорисовалась
        const typeIcon = currentComponent.device_type === 'pc' ? '<i data-lucide="monitor"></i> ПК' : 
                        currentComponent.device_type === 'monitor' ? '<i data-lucide="monitor-play"></i> Монитор' : 
                        currentComponent.device_type === 'printer' ? '<i data-lucide="printer"></i> Принтер' : '❓';
        typeEl.innerHTML = typeIcon;
    }
    
    // 5. Автозаполнение локации
    const siteInput = document.getElementById('site_name');
    if (siteInput && !siteInput.value) { // Заполняем только если поле пустое
        if (currentComponent.cabinet) {
            siteInput.value = "Каб. " + currentComponent.cabinet;
        } else {
            try {
                const location = await getLocationFromBrowser();
                siteInput.value = location;
            } catch (e) {
                siteInput.value = "";
            }
        }
    }
    
    // 6. Назначенный сотрудник
    const empNameEl = document.getElementById('form-employee-name');
    if (empNameEl) {
        empNameEl.textContent = currentComponent.employee_name || "Не назначен";
    }
    
    // 7. Переключаем вкладку
    if (typeof switchMobileTab === 'function') {
        switchMobileTab('form');
    }

    // ВАЖНО: После того как вставили innerHTML с иконкой, говорим Lucide перерисовать её
    if (typeof lucide !== 'undefined') {
        lucide.createIcons();
    }
}

async function mobileLogin() {
    const username = document.getElementById('m_user').value;
    const password = document.getElementById('m_pass').value;
    
    const res = await apiCall('/api/login', 'POST', {username, password});
    if(res.status === 'success') {
        localStorage.setItem('user', JSON.stringify(res.user));
        document.getElementById('mobileLogin').style.display = 'none';
        showMobileToast("Добро пожаловать, " + res.user.full_name);
    }
}

// При сканировании QR на мобилке:
function onQRScanned(data) {
    if (isProcessing) return;
    isProcessing = true;

    // ПРИНУДИТЕЛЬНО СОХРАНЯЕМ В ПАМЯТЬ
    currentComponent = data;
    localStorage.setItem('temp_device', JSON.stringify(data)); 
    
    showMobileToast('Код распознан!');

    setTimeout(() => {
        stopScanner();
        showFormTab();
        isProcessing = false;
    }, 300);
}

function mobileLogout() {
    if (confirm("Вы действительно хотите выйти из аккаунта?")) {
        localStorage.removeItem('user');
        window.location.href = '/login';
    }
}

// ========================
// ГЕОЛОКАЦИЯ
// ========================

function getLocationFromBrowser() {
    return new Promise((resolve) => {
        if (!navigator.geolocation) {
            resolve('Местоположение не определено');
            return;
        }
        
        navigator.geolocation.getCurrentPosition(
            (position) => {
                const lat = position.coords.latitude;
                const lon = position.coords.longitude;
                resolve(`${lat.toFixed(6)}, ${lon.toFixed(6)}`);
            },
            (error) => {
                console.log('Ошибка геолокации:', error);
                resolve('Местоположение не определено');
            },
            { timeout: 5000, enableHighAccuracy: false }
        );
    });
}

// ========================
// БЫСТРЫЕ ОТВЕТЫ
// ========================

function setAnswer(fieldId, answer) {
    const field = document.getElementById(fieldId);
    if (field) {
        field.value = answer;
        field.scrollIntoView({ behavior: 'smooth' });
    }
}

// ========================
// ФОРМА
// ========================

async function loadEmployees() {
    try {
        const employees = await apiCall('/api/employees');
        const select = document.getElementById('employee_id');
        
        select.innerHTML = '<option value="">Выберите сотрудника</option>' +
            employees.map(e => `<option value="${e.id}">${e.full_name}</option>`).join('');
    } catch (error) {
        console.error('Error loading employees:', error);
    }
}

function triggerButtonEffect(btn) {
    btn.style.transform = "scale(0.95)";
    setTimeout(() => btn.style.transform = "scale(1)", 200);
    if (navigator.vibrate) navigator.vibrate(50); // Легкий виброотклик
}

async function handleFormSubmit(e) {
    e.preventDefault();
    triggerButtonEffect(e.target.querySelector('button[type="submit"]'));
    console.log("Отправка формы с мобильного...");

    const user = JSON.parse(localStorage.getItem('user'));
    if (!user || !currentComponent) {
        showMobileToast('Ошибка данных', 'error');
        return;
    }

    const data = {
        component_id: currentComponent.device_id || currentComponent.id,
        device_type: currentComponent.device_type || currentComponent.type,
        user_id: user.id,
        site_name: document.getElementById('site_name').value,
        work_description: document.getElementById('work_description').value,
        start_time: document.getElementById('start_time').value,
        end_time: document.getElementById('end_time').value,
        materials_used: document.getElementById('materials_used').value,
        defects_found: document.getElementById('defects_found').value,
        conclusion: document.getElementById('conclusion').value,
        location: document.getElementById('site_name').value,
        is_completed: true
    };

    try {
        const response = await fetch('/api/survey', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        if (response.ok) {
            showMobileToast('Отчет сохранен!', 'success');
            document.getElementById('unifiedSurveyForm').reset();
            switchMobileTab('search-assets'); // Возвращаемся на главную или в поиск
        } else {
            showMobileToast('Ошибка сервера', 'error');
        }
    } catch (error) {
        showMobileToast('Ошибка сети', 'error');
    }
}

function resetForm() {
    document.getElementById('surveyForm').reset();
    document.getElementById('scan-result').style.display = 'none';
    document.getElementById('formContainer').style.display = 'none';
    document.getElementById('noFormMessage').style.display = 'block';
    
    const now = new Date().toISOString().slice(0, 16);
    document.getElementById('start_time').value = now;
    document.getElementById('end_time').value = now;
    
    currentComponent = null;
    activeFormComponent = null;
}

// ========================
// ИСТОРИЯ
// ========================

async function loadSurveysHistory() {
    try {
        const surveys = await apiCall('/api/survey/history');
        displayHistory(surveys);
    } catch (error) {
        console.error('Error loading history:', error);
    }
}

function displayHistory(surveys) {
    // Безопасная проверка: если это не массив, принудительно делаем его массивом
    const safeSurveys = Array.isArray(surveys) ? surveys : [];
    
    const completed = safeSurveys.filter(s => s.is_completed);
    const pending = safeSurveys.filter(s => !s.is_completed);
    
    window.allSurveys = { completed, pending };
    filterHistoryTab('completed');
}

function filterHistoryTab(type) {
    const surveys = window.allSurveys[type] || [];
    const historyDiv = document.getElementById('surveysHistory');
    
    document.querySelectorAll('.history-tab-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    event.target.classList.add('active');
    
    if (surveys.length === 0) {
        historyDiv.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon"><i data-lucide="scroll-text"></i></div>
                <p>Нет данных</p>
            </div>
        `;
        return;
    }
    
    historyDiv.innerHTML = surveys.map(survey => `
        <div class="survey-card">
            <h4>${survey.site_name || 'Без названия'}</h4>
            <p><strong>Компонент ID:</strong> ${survey.component_id}</p>
            <p><strong>Начало:</strong> ${new Date(survey.start_time).toLocaleString('ru-RU')}</p>
            <p><strong>Окончание:</strong> ${new Date(survey.end_time).toLocaleString('ru-RU')}</p>
            <p><strong>Работы:</strong> ${survey.work_description || '-'}</p>
            <p><strong>Статус:</strong> ${survey.is_completed ? 'Завершен' : 'В процессе'}</p>
        </div>
    `).join('');
}
