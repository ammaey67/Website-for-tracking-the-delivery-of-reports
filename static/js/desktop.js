let allEmployeesData = [];
let uniqueDepartments = [];


let currentUser = JSON.parse(localStorage.getItem('user'));
if (!currentUser && !window.location.pathname.includes('login')) {
}

function checkAuth() {
    const user = localStorage.getItem('user');
    if (!user) {
        window.location.href = '/login';
    } else {
        const userData = JSON.parse(user);
        const nameEl = document.getElementById('current-user-name');
        const roleEl = document.getElementById('current-user-role');
        if (nameEl) nameEl.textContent = userData.full_name;
        if (roleEl) roleEl.textContent = userData.role === 'admin' ? 'Администратор' : 'Сотрудник';
    }
}

function logout() {
    if (confirm('Вы уверены, что хотите выйти?')) {
        localStorage.removeItem('user'); 
        window.location.href = '/login'; 
    }
}

checkAuth();

document.addEventListener('DOMContentLoaded', function() {
    console.log("Запуск системы...");

    if (typeof checkAuth === 'function') checkAuth();

    loadDevices('pc');
    loadDevices('monitor');
    loadDevices('printer');
    loadFilters('pc');
    updateClock();
    setInterval(updateClock, 1000);

    document.addEventListener('click', function(e) {
        
        const qrBtn = e.target.closest('.qr-btn');
        if (qrBtn) {
            e.preventDefault();
            const type = qrBtn.dataset.type;
            const id = parseInt(qrBtn.dataset.id);
            const sd = qrBtn.dataset.sd;
            const name = qrBtn.dataset.name;
            generateAndShowQR(type, id, sd, name);
            return;
        }
    });

    console.log("Все слушатели событий запущены");
});

function updateClock() {
    const now = new Date();
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    document.getElementById('clock').textContent = `${hours}:${minutes}`;
}

function showToast(message, type = 'success') {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.className = `toast show ${type}`;
    setTimeout(() => {
        toast.classList.remove('show');
    }, 3000);
}

function switchTab(tabId) {
    console.log("Переключение на:", tabId);

    document.querySelectorAll('.page-section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));

    const filterPanel = document.getElementById('filters-pc');
    if (filterPanel) {
        filterPanel.style.setProperty("display", "none", "important");
    }

    const section = document.getElementById(tabId);
    if (section) section.classList.add('active'); 
    else {
        console.error("Секция не найдена по ID:", tabId); 
        return; 
    }

    const nav = document.querySelector(`[data-tab="${tabId}"]`);
    if (nav) nav.classList.add('active');

    if (tabId === 'personnel') {
        loadPersonnel();
    }
    if (tabId === 'qrcodes') {
        loadQRCodes();
    }
    if (tabId === 'global-history') {
        loadGlobalHistory();
    }
}

async function loadGlobalHistory() {
    const tbody = document.getElementById('global-history-body');
    const counter = document.getElementById('history-total-count');
    
    if (!tbody) return;
    if (counter) counter.innerText = "...";

    const dateStart = document.getElementById('hist-date-start')?.value || "";
    const dateEnd = document.getElementById('hist-date-end')?.value || "";
    const category = window.currentHistoryCategory || (window.histFilter ? window.histFilter.category : 'all');

    let url = `/api/admin/global-history?category=${category}`;
    if (dateStart) url += `&start_date=${dateStart}`;
    if (dateEnd) url += `&end_date=${dateEnd}`;

    try {
        const surveys = await apiCall(url);
        
        if (counter) counter.innerText = surveys.length;

        if (!Array.isArray(surveys) || surveys.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:30px;">Записей не найдено</td></tr>';
            return;
        }

        tbody.innerHTML = surveys.map(s => {
            const isMatch = s.assigned_name === s.performer_name;
            const date = (s.end_time || s.start_time) ? new Date(s.end_time || s.start_time).toLocaleString('ru-RU') : '-';
            
            const reportData = JSON.stringify(s).replace(/"/g, '&quot;');

            return `
                <tr>
                    <td style="font-size:12px">${date}</td>
                    <td>
                        <strong>${s.device_name || 'Устройство'}</strong><br>
                        <small style="color:#666">SD: ${s.sd_number || '-'}</small>
                    </td>
                    <td>${s.site_name || '-'}</td>
                    <td style="color:#666; font-size:12px">${s.assigned_name || '—'}</td>
                    <td><strong>${s.performer_name || 'Неизвестно'}</strong></td>
                    <td>
                        <span class="qr-badge" style="background:${s.assigned_name ? (isMatch ? '#dcfce7':'#fef3c7') : '#f1f5f9'}; 
                                                     color:${s.assigned_name ? (isMatch ? '#166534':'#92400e') : '#64748b'};">
                            ${s.assigned_name ? (isMatch ? 'Планово':'Замена') : 'Вне плана'}
                        </span>
                    </td>
                    <td style="text-align: center;">
                        <button class="btn-icon" onclick="viewFullReport(${reportData})" title="Посмотреть детали">
                            <i class="fas fa-eye"></i>
                        </button>
                    </td>
                </tr>
            `;
        }).join('');

        console.log("История успешно загружена, кнопка 'Детали' добавлена");

    } catch (e) {
        console.error("Ошибка отрисовки истории:", e);
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:red; padding:20px;">Ошибка загрузки данных</td></tr>';
    }
}

window.currentHistoryCategory = 'all';

function setHistoryCategory(category, btnElement) {
    console.log("Выбрана категория истории:", category);
    
    window.currentHistoryCategory = category;

    const buttons = btnElement.parentElement.querySelectorAll('button');
    buttons.forEach(btn => {
        btn.classList.remove('active');
        btn.style.background = "transparent";
        btn.style.color = "var(--text-secondary)";
    });

    btnElement.classList.add('active');
    btnElement.style.background = "white"; 
    btnElement.style.color = "var(--primary)";
    btnElement.style.boxShadow = "var(--shadow-sm)";

    loadGlobalHistory();
}

window.currentHistoryCategory = 'all';
function setHistoryCategory(cat, btn) {
    window.currentHistoryCategory = cat;
    btn.parentElement.querySelectorAll('button').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    loadGlobalHistory();
}

function viewFullReport(report) {
    document.getElementById('det-device').innerText = `ТО: ${report.device_name} (SD: ${report.sd_number})`;
    document.getElementById('det-tech').innerText = report.performer_name || 'Неизвестно';
    document.getElementById('det-site').innerText = report.site_name || '-';
    document.getElementById('det-work').innerText = report.work_description || 'Нет описания';
    document.getElementById('det-materials').innerText = report.materials_used || 'Не использовались';
    
    const conc = document.getElementById('det-conclusion');
    if (conc) {
        conc.innerText = report.conclusion || 'Нет заключения';
        conc.style.color = report.conclusion === 'Исправен' ? '#10b981' : '#ef4444';
    }

    openModal('reportDetailModal');
}

function viewReport(id) {
    alert("Детальный просмотр отчета ID: " + id + "\n(Здесь можно открыть модалку с текстом работ)");
}


function toggleFilters(type) {
    const block = document.getElementById(`filters-${type}`);
    if (!block) return;

    const isHidden = block.style.display === 'none' || block.style.display === '';

    if (isHidden) {
        block.style.setProperty("display", "grid", "important");
    } else {
        block.style.setProperty("display", "none", "important");
    }
}

function clearFilters(type) {
    if (type === 'pc') {
        document.getElementById('filter-memory').value = '';
        document.getElementById('filter-disk').value = '';
        document.getElementById('filter-windows').value = '';
    }
    filterTable(type);
}

let histFilter = {
    category: 'all',
    start: null,
    end: null
};


function setHistoryPeriod(period, btn) {
    const end = new Date();
    let start = new Date();

    if (period === 'week') start.setDate(end.getDate() - 7);
    if (period === 'month') start.setMonth(end.getMonth() - 1);
    if (period === 'year') start.setFullYear(end.getFullYear() - 1);

    document.getElementById('hist-date-start').value = start.toISOString().split('T')[0];
    document.getElementById('hist-date-end').value = end.toISOString().split('T')[0];
    
    btn.parentElement.querySelectorAll('button').forEach(b => b.classList.remove('active', 'btn-primary'));
    btn.classList.add('active', 'btn-primary');
    
    loadGlobalHistory();
}

function resetHistoryFilters() {
    histFilter.category = 'all';
    document.getElementById('hist-date-start').value = '';
    document.getElementById('hist-date-end').value = '';
    document.querySelectorAll('.btn-group button').forEach(b => b.classList.remove('active', 'btn-primary'));
    loadGlobalHistory();
}


async function apiCall(url, method = 'GET', data = null) {
    try {
        const options = {
            method: method,
            headers: { 'Content-Type': 'application/json' }
        };
        if (data) options.body = JSON.stringify(data);
        
        const res = await fetch(url, options);
        const result = await res.json();
        
        if (!res.ok) {
            console.error("Ответ сервера с ошибкой:", result);
            throw new Error(result.error || `Ошибка ${res.status}`);
        }
        return result;
    } catch (err) {
        console.error("Ошибка API:", err);
        throw err;
    }
}

async function loadFilters(type) {
    if (type !== 'pc') return;
    
    try {
        const filters = await apiCall('/api/filters/pc');
        console.log("Фильтры получены:", filters);

        const memorySelect = document.getElementById('filter-memory');
        const diskSelect = document.getElementById('filter-disk');
        const windowsSelect = document.getElementById('filter-windows');

        console.log("Элементы:", memorySelect, diskSelect, windowsSelect);

        if (memorySelect && filters.memory && filters.memory.length > 0) {
            memorySelect.innerHTML = '<option value="Все">Все</option>' + 
                filters.memory.map(v => `<option value="${v}">${v}</option>`).join('');
        }
        if (diskSelect && filters.disk && filters.disk.length > 0) {
            diskSelect.innerHTML = '<option value="Все">Все</option>' + 
                filters.disk.map(v => `<option value="${v}">${v}</option>`).join('');
        }
        if (windowsSelect && filters.windows && filters.windows.length > 0) {
            windowsSelect.innerHTML = '<option value="Все">Все</option>' + 
                filters.windows.map(v => `<option value="${v}">${v}</option>`).join('');
        }
    } catch(e) {
        console.error("Ошибка loadFilters:", e);
    }
}

async function filterTable(type) {
    if (type !== 'pc') return;

    const search = document.getElementById('search-pcs')?.value || '';
    const memory = document.getElementById('filter-memory')?.value;
    const disk = document.getElementById('filter-disk')?.value;
    const windows = document.getElementById('filter-windows')?.value;

    console.log("Фильтрация:", { memory, disk, windows });

    let url = `/api/pcs?search=${encodeURIComponent(search)}`;
    
    if (memory && memory !== 'Все') url += `&memory=${encodeURIComponent(memory)}`;
    if (disk && disk !== 'Все') url += `&disk=${encodeURIComponent(disk)}`;
    if (windows && windows !== 'Все') url += `&windows=${encodeURIComponent(windows)}`;

    const devices = await apiCall(url);
    const tbody = document.getElementById('tbody-pcs');
    
    if (!devices || devices.length === 0) {
        tbody.innerHTML = '<tr><td colspan="10" style="text-align:center">Нет данных по фильтру</td></tr>';
        return;
    }
    
    tbody.innerHTML = devices.map((d, i) => createTableRow(d, 'pc', i)).join('');
}


async function loadDevices(type) {
    const devices = await apiCall(`/api/${type}s`);
    
    document.getElementById(`count-${type}s`).textContent = devices.length;
    const tbody = document.getElementById(`tbody-${type}s`);
    
    if (devices.length === 0) {
        const cols = type === 'pc' ? 10 : 5;
        tbody.innerHTML = `<tr><td colspan="${cols}" style="text-align: center; padding: 40px;">Нет данных</td></tr>`;
        return;
    }
    
    tbody.innerHTML = devices.map((device, i) => createTableRow(device, type, i)).join('');
}

function createTableRow(device, type, index = 0) {
    const delay = index * 0.05;
    
    let row = `
        <tr class="data-row-animate" style="animation-delay: ${delay}s">
            <td><input type="checkbox" class="row-checkbox" value="${device.id}"></td>
            <td><strong>${device.sd_number || '-'}</strong></td>
            <td>${device.inventory_number || '-'}</td>
            <td>${device.name || '-'}</td>
    `;
    
    if (type === 'pc') {
        row += `
            <td>${device.memory || '-'}</td>
            <td>${device.disk || '-'}</td>
            <td>${device.windows || '-'}</td>
            <td>${device.ip || '-'}</td>
            <td>${device.mac || '-'}</td>
        `;
    }
    
    row += `
            <td class="actions-cell">
                <button class="btn-icon qr-btn" data-type="${type}" data-id="${device.id}" data-sd="${device.sd_number}" data-name="${device.name}">
                    <i class="fas fa-qrcode"></i>
                </button>
                <button class="btn-icon edit-btn" onclick="editDevice('${type}', ${device.id})">
                    <i class="fas fa-edit"></i>
                </button>
                <button class="btn-icon delete-btn" onclick="deleteDevice('${type}', ${device.id})">
                    <i class="fas fa-trash"></i>
                </button>
            </td>
        </tr>
    `;
    return row;
}

function openSurveyModal(deviceId, deviceName, sdNumber) {
    currentComponent = {
        device_id: deviceId,
        name: deviceName,
        sd_number: sdNumber
    };
    alert(`Открываем форму ТО для ${deviceName}`);
}

async function exportEverything() {
    const res = await apiCall('/api/export/all', 'POST');
    if (res.status === 'success') {
        showToast(`Данные выгружены в папку: ${res.folder}`);
    }
}

let currentQRUrl = null;

async function generateAndShowQR(type, id, sd, name) {
    console.log("Генерация QR для:", {type, id, sd, name});
    
    try {
        const result = await apiCall('/api/generate-qr', 'POST', {
            device_type: type,
            device_id: id,
            sd_number: sd,
            name: name
        });

        if (result.status === 'success') {
            const qrImage = document.getElementById('qrImage');
            qrImage.innerHTML = `
                <div style="text-align: center;">
                    <h4 style="margin-bottom:10px;">${name}</h4>
                    <p style="color:#666; font-size:12px; margin-bottom:15px;">SD: ${sd}</p>
                    <img src="${result.qr_url}" style="max-width: 250px; border: 1px solid #eee; padding: 10px; border-radius: 8px;">
                </div>
            `;
            
            openModal('qrModal');
            showToast('QR код успешно создан', 'success');
            
            if (typeof loadQRCodes === 'function') loadQRCodes();
        }
    } catch (err) {
        console.error("Ошибка генерации QR:", err);
        showToast('Ошибка при создании QR кода', 'error');
    }
}
async function loadQRCodes() {
    try {
        console.log('Loading QR codes...');
        const qrcodes = await apiCall('/api/qrcodes');
        
        console.log('QR codes loaded:', qrcodes);
        
        document.getElementById('count-qrcodes').textContent = qrcodes.length;
        const grid = document.getElementById('qrCodesGrid');
        
        if (!qrcodes || qrcodes.length === 0) {
            grid.innerHTML = `
                <div class="empty-state-full">
                    <div class="empty-icon">📱</div>
                    <p>QR коды еще не созданы</p>
                </div>
            `;
            return;
        }
        
        grid.innerHTML = qrcodes.map(qr => {
            const deviceName = qr.device_name || 'Неизвестное устройство';
            const sdNumber = qr.sd_number || '-';
            const inventoryNumber = qr.inventory_number || '-';
            const deviceType = qr.device_type || 'unknown';
            const createdAt = qr.created_at ? new Date(qr.created_at).toLocaleString('ru-RU') : '-';
            const filePath = qr.file_path || '';
            
            const imgSource = filePath; 
            
            const typeIcon = deviceType === 'pc' ? '<i data-lucide="monitor"></i> ПК' : 
                            deviceType === 'monitor' ? '<i data-lucide="monitor-play"></i> Монитор' : 
                            deviceType === 'printer' ? '<i data-lucide="printer"></i> Принтер' : '❓ ' + deviceType;
            
            return `
                <div class="qr-card">
                    <div class="qr-header">
                        <h4>${deviceName}</h4>
                        <button class="btn-close" onclick="deleteQRCode(${qr.id})">
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                    
                    <div class="qr-info">
                        <div class="qr-info-item">
                            <span class="qr-label">SD №</span>
                            <span class="qr-value">${sdNumber}</span>
                        </div>
                        <div class="qr-info-item">
                            <span class="qr-label">Инвентарный №</span>
                            <span class="qr-value">${inventoryNumber}</span>
                        </div>
                        <div class="qr-info-item">
                            <span class="qr-label">Тип</span>
                            <span class="qr-badge">${typeIcon}</span>
                        </div>
                        <div class="qr-info-item">
                            <span class="qr-label">Дата создания</span>
                            <span class="qr-value">${createdAt}</span>
                        </div>
                    </div>
                    
                    <div class="qr-image">
                        <img src="${imgSource}" alt="QR Code" style="max-width: 100%; height: auto;">
                    </div>

                    <div class="qr-employee-section">
                        <div class="qr-employee-display" id="employee-display-${qr.id}">
                            <span class="qr-label">Сотрудник:</span>
                            <span class="qr-employee-name" id="employee-name-${qr.id}">Не назначен</span>
                            <button class="btn btn-secondary btn-sm" onclick="openEmployeeModal(${qr.id})" style="width: 100%; margin-top: 8px;">
                                <i class="fas fa-user-plus"></i> Назначить
                            </button>
                        </div>
                    </div>
                    
                    <div class="qr-actions">
                        <button class="btn btn-secondary btn-sm" onclick="downloadQRById('${imgSource}', '${sdNumber}')">
                            <i class="fas fa-download"></i> Скачать
                        </button>
                        <button class="btn btn-primary btn-sm" onclick="printQRById('${imgSource}')">
                            <i class="fas fa-print"></i> Печать
                        </button>
                    </div>
                </div>
            `;
        }).join('');
        
        qrcodes.forEach(qr => {
            loadQREmployee(qr.id);
        });
    } catch (error) {
        console.error('Error loading QR codes:', error);
    }
}

async function loadQREmployee(qrId) {
    try {
        const employee = await apiCall(`/api/qr/${qrId}/employee`);
        
        const nameElement = document.getElementById(`employee-name-${qrId}`);
        if (nameElement) {
            if (employee.full_name) {
                nameElement.textContent = employee.full_name;
            } else {
                nameElement.textContent = 'Не назначен';
            }
        }
    } catch (error) {
        console.error('Error loading employee:', error);
    }
}

async function openEmployeeModal(qrId) {
    let modal = document.getElementById('employee-assign-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.className = 'modal-overlay';
        modal.id = 'employee-assign-modal';
        document.body.appendChild(modal);
    }

    const employees = await apiCall('/api/admin/employees');
    window.tempEmployees = employees; 
    window.currentAssignQrId = qrId;

    modal.innerHTML = `
        <div class="modal-box">
            <div class="modal-header">
                <h3>Назначить сотрудника</h3>
                <button class="modal-close" onclick="closeModal('employee-assign-modal')">×</button>
            </div>
            <div class="modal-form">
                <div class="form-group">
                    <label>Поиск сотрудника</label>
                    <div class="input-wrapper">
                        <i class="fas fa-search"></i>
                        <input type="text" id="emp-search" class="form-input" placeholder="Начните вводить ФИО..." onkeyup="filterEmployeeList()">
                    </div>
                </div>
                <div id="emp-list-container" class="employee-list" style="max-height: 350px; overflow-y: auto; border: 1px solid var(--border); border-radius: 8px; margin-top: 10px;">
                    ${renderEmployeeItems(employees)}
                </div>
            </div>
        </div>
    `;

    modal.classList.add('show');
}

function filterEmployeeList() {
    const query = document.getElementById('emp-search').value.toLowerCase();
    const container = document.getElementById('emp-list-container');
    
    const filtered = window.tempEmployees.filter(emp => 
        emp.full_name.toLowerCase().includes(query) || 
        (emp.department && emp.department.toLowerCase().includes(query))
    );
    
    container.innerHTML = renderEmployeeItems(filtered);
}

function renderEmployeeItems(list) {
    if (list.length === 0) return '<p class="text-center" style="padding:20px;">Сотрудники не найдены</p>';
    
    return list.map(emp => `
        <div class="employee-item" onclick="assignEmployeeToQR(${window.currentAssignQrId}, ${emp.id}, '${emp.full_name}')" style="padding: 12px; border-bottom: 1px solid var(--border); cursor: pointer; transition: background 0.2s;">
            <div class="employee-item-name" style="font-weight: 500; color: var(--text-primary);">${emp.full_name}</div>
            <div style="font-size: 11px; color: var(--text-secondary);">${emp.department || 'Без отдела'}</div>
        </div>
    `).join('');
}

async function searchEmployeesForQR(qrId) {
    const searchInput = document.getElementById(`employee-search-${qrId}`);
    const query = searchInput.value;
    const listDiv = document.getElementById(`employee-list-${qrId}`);
    
    if (query.length < 1) {
        listDiv.innerHTML = '<p class="text-center">Начните вводить имя...</p>';
        return;
    }
    
    try {
        const employees = await apiCall(`/api/employees/search?q=${encodeURIComponent(query)}`);
        
        if (employees.length === 0) {
            listDiv.innerHTML = '<p class="text-center">Сотрудников не найдено</p>';
            return;
        }
        
        listDiv.innerHTML = employees.map(emp => `
            <div class="employee-item" onclick="assignEmployeeToQR(${qrId}, ${emp.id}, '${emp.full_name}')">
                <div class="employee-item-name">${emp.full_name}</div>
            </div>
        `).join('');
    } catch (error) {
        listDiv.innerHTML = '<p class="text-center">Ошибка при поиске</p>';
    }
}

async function assignEmployeeToQR(qrId, employeeId, employeeName) {
    try {
        console.log(`Назначение: QR ${qrId} сотруднику ${employeeId}`);
        
        const res = await apiCall('/api/admin/assign-task', 'POST', {
            qr_id: qrId,
            employee_id: employeeId
        });

        if (res.status === 'success') {
            showToast('Назначено!', 'success');
            closeModal('employee-assign-modal'); 
            loadQRCodes();
        }
        else {
            showToast('Ошибка при назначении', 'error');
        }
    } catch (error) {
        console.error('Error in assignEmployeeToQR:', error);
        showToast('Ошибка сервера', 'error');
    }
}

function filterQRCodes() {
    const search = document.getElementById('search-qrcodes').value.toLowerCase();
    const cards = document.querySelectorAll('.qr-card');
    
    cards.forEach(card => {
        const name = card.querySelector('h4').textContent.toLowerCase();
        const sd = card.querySelector('.qr-info-item:first-child .qr-value').textContent.toLowerCase();
        
        if (name.includes(search) || sd.includes(search)) {
            card.style.display = 'block';
        } else {
            card.style.display = 'none';
        }
    });
}

async function deleteQRCode(qrId) {
    if (!confirm('Удалить этот QR код?')) return;
    
    try {
        const result = await apiCall(`/api/qrcodes/${qrId}`, 'DELETE');
        
        if (result.status === 'success') {
            showToast('QR код удален!', 'success');
            loadQRCodes();
        } else {
            showToast('Ошибка: ' + result.error, 'error');
        }
    } catch (error) {
        showToast('Ошибка при удалении QR кода', 'error');
    }
}

function downloadQRById(filePath, sdNumber) {
    const link = document.createElement('a');
    link.href = filePath;
    link.download = `qr-${sdNumber || 'code'}.png`;
    link.click();
}

function printQRById(base64Data) {
    const printWindow = window.open('', '_blank');
    
    printWindow.document.write(`
        <html>
            <head>
                <title>Печать</title>
                <style>
                    body { display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; }
                    img { max-width: 100%; }
                </style>
            </head>
            <body>
                <img src="${base64Data}" onload="window.print(); window.close();">
            </body>
        </html>
    `);
    
    printWindow.document.close();
}

function downloadQR() {
    if (!currentQRUrl) return;
    const link = document.createElement('a');
    link.href = currentQRUrl;
    link.download = 'qr-code.png';
    link.click();
}

function printQR() {
    if (!currentQRUrl) return;
    const printWindow = window.open(currentQRUrl, '_blank');
    printWindow.addEventListener('load', () => {
        printWindow.print();
    });
}

async function loadPersonnel() {
    console.log("Вызов loadPersonnel: начало...");
    
    const empTable = document.getElementById('employees-table');
    const userTable = document.getElementById('users-table');

    if (!empTable || !userTable) {
        console.error("ОШИБКА: Таблицы не найдены. Проверьте ID в HTML!");
        return;
    }

    try {
        const employees = await apiCall('/api/admin/employees');
        const users = await apiCall('/api/admin/users');

        console.log("📦 Данные персонала получены:", { emps: employees.length, users: users.length });

        if (employees.length === 0) {
            empTable.innerHTML = '<tr><td colspan="2" style="text-align:center">Нет сотрудников</td></tr>';
        } else {
            empTable.innerHTML = employees.map(e => `
                <tr>
                    <td style="padding: 12px;"><strong>${e.full_name}</strong></td>
                    <td style="padding: 12px; color: #64748b; font-size: 13px;">${e.department || '-'}</td>
                </tr>
            `).join('');
        }

        if (users.length === 0) {
            userTable.innerHTML = '<tr><td colspan="3" style="text-align:center">Нет аккаунтов</td></tr>';
        } else {
            userTable.innerHTML = users.map(u => `
                <tr>
                    <td style="padding: 12px;">
                        <strong>${u.username}</strong><br>
                        <span class="qr-badge" style="font-size:10px">${u.role}</span>
                    </td>
                    <td style="padding: 12px;">${u.full_name || '<span style="color:red">Не привязан</span>'}</td>
                    <td style="padding: 12px; text-align: right;">
                        <button class="btn-icon" onclick="openAssignModal(${u.id}, '${u.username}')" title="Привязать сотрудника">
                            <i class="fas fa-link"></i>
                        </button>
                    </td>
                </tr>
            `).join('');
        }

        window.allEmployees = employees;

    } catch (err) {
        console.error("Ошибка в loadPersonnel:", err);
        empTable.innerHTML = '<tr><td colspan="2" style="color:red; text-align:center">Ошибка загрузки</td></tr>';
    }
}


async function openAddEmployee() {
    const modal = document.getElementById('addEmployeeModal');
    const deptListContainer = document.getElementById('dept_dropdown_list');
    
    document.getElementById('emp_full_name').value = '';
    document.getElementById('emp_dept_input').value = '';

    try {
        const response = await fetch('/api/admin/employees');
        const employees = await response.json();
        
        uniqueDepartments = [...new Set(employees.map(e => e.department).filter(d => d))];
        
        renderDeptItems(uniqueDepartments);
        modal.classList.add('show');
    } catch (error) {
        console.error("Ошибка:", error);
    }
}

function renderDeptItems(list) {
    const container = document.getElementById('dept_dropdown_list');
    container.innerHTML = list.map(dept => `
        <div class="dropdown-item" onclick="selectDept('${dept.replace(/'/g, "\\'")}')">
            ${dept}
        </div>
    `).join('');
}

function showDeptDropdown() {
    document.getElementById('dept_dropdown_list').classList.add('show');
}

function filterDeptDropdown() {
    const val = document.getElementById('emp_dept_input').value.toLowerCase();
    const filtered = uniqueDepartments.filter(d => d.toLowerCase().includes(val));
    renderDeptItems(filtered);
}

function selectDept(name) {
    document.getElementById('emp_dept_input').value = name;
    document.getElementById('dept_dropdown_list').classList.remove('show');
}

async function loadStats() {
    const response = await fetch('/api/admin/all-surveys'); 
    const surveys = await response.json();
    
    const tbody = document.getElementById('stats-body');
    tbody.innerHTML = surveys.map(s => {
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



async function saveEmployee(e) {
    e.preventDefault();
    
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn.disabled) return;

    submitBtn.disabled = true; 
    submitBtn.innerText = 'Сохранение...';

    const data = {
        full_name: document.getElementById('emp_full_name').value,
        department: document.getElementById('emp_dept_input').value
    };

    try {
        const res = await fetch('/api/admin/employees', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(data)
        }).then(r => r.json());

        if (res.status === 'success') {
            closeModal('addEmployeeModal');
            loadPersonnel();
            showToast('Сотрудник добавлен');
        }
    } catch (err) {
        showToast('Ошибка при сохранении', 'error');
    } finally {
        submitBtn.disabled = false; 
        submitBtn.innerText = 'Сохранить сотрудника';
    }
}

async function saveSurvey(e) {
    e.preventDefault();
    
    const user = JSON.parse(localStorage.getItem('user'));
    if (!user) {
        alert("Ошибка: вы не авторизованы!");
        window.location.href = '/login';
        return;
    }

    if (!selectedDevice || !selectedDevice.id) {
        alert("Ошибка: устройство не выбрано!");
        return;
    }

    const data = {
        component_id: selectedDevice.id,
        device_type: selectedDevice.type,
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

    console.log("Отправка данных ТО:", data);

    try {
        const res = await apiCall('/api/survey', 'POST', data);

        if (res && res.status === 'success') {
            alert('Отчет успешно сохранен!');
            closeModal('surveyModal');
            e.target.reset(); 
            
            if (typeof loadHistory === 'function') {
                loadHistory();
            }
        } else {
            alert('Ошибка сервера: ' + (res.error || 'Неизвестная ошибка'));
        }
    } catch (err) {
        console.error("Ошибка при отправке:", err);
        alert('Не удалось отправить отчет. Проверьте соединение.');
    }
}
async function openAddUser() {
    const modal = document.getElementById('addUserModal');
    const listContainer = document.getElementById('emp_dropdown_list');
    
    document.getElementById('emp_search_input').value = '';
    document.getElementById('u_employee_id').value = '';

    try {
        const response = await fetch('/api/admin/employees');
        allEmployeesData = await response.json();
        
        renderEmpItems(allEmployeesData);
        modal.classList.add('show');
    } catch (error) {
        alert("Ошибка при загрузке сотрудников");
    }
}

function renderEmpItems(list) {
    const listContainer = document.getElementById('emp_dropdown_list');
    listContainer.innerHTML = list.map(emp => `
        <div class="dropdown-item" onclick="selectEmployee(${emp.id}, '${emp.full_name}')">
            ${emp.full_name}
        </div>
    `).join('');
}

function selectEmployee(id, name) {
    document.getElementById('u_employee_id').value = id;
    document.getElementById('emp_search_input').value = name;
    document.getElementById('emp_dropdown_list').classList.remove('show');
}

document.addEventListener('click', (e) => {
    if (!e.target.closest('.searchable-select')) {
        document.getElementById('emp_dropdown_list').classList.remove('show');
    }
});

function filterEmpDropdown() {
    const input = document.getElementById('emp_search_input');
    const filter = input.value.toLowerCase();
    const filtered = allEmployeesData.filter(emp => 
        emp.full_name.toLowerCase().includes(filter)
    );
    renderEmpItems(filtered);
}

function showEmpDropdown() {
    document.getElementById('emp_dropdown_list').classList.add('show');
}

function closeModal(id) {
    const modal = document.getElementById(id);
    if (modal) {
        modal.classList.remove('show');
    }
}

function filterEmployees() {
    const val = document.getElementById('search-employee-input').value.toLowerCase();
    const rows = document.querySelectorAll('#employees-table tr');
    
    rows.forEach(row => {
        const text = row.innerText.toLowerCase();
        row.style.display = text.includes(val) ? '' : 'none';
    });
}


function openAssignModal(userId, username) {
    document.getElementById('assign_user_id').value = userId;
    document.getElementById('assign-title').innerText = `Привязать к аккаунту: ${username}`;
    
    const select = document.getElementById('assign_employee_id');
    select.innerHTML = '<option value="">-- Выберите сотрудника --</option>' + 
        window.allEmployees.map(e => `<option value="${e.id}">${e.full_name}</option>`).join('');
    
    document.getElementById('assignUserModal').classList.add('show');
}

async function saveUserLink() {
    const userId = document.getElementById('assign_user_id').value;
    const empId = document.getElementById('assign_employee_id').value;

    if (!empId) return alert("Выберите сотрудника!");

    const res = await fetch(`/api/admin/users/${userId}/assign`, {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ employee_id: empId })
    }).then(r => r.json());

    if (res.status === 'success') {
        closeModal('assignUserModal');
        loadPersonnel();
        showToast("Сотрудник успешно привязан");
    }
}

async function saveUser(e) {
    e.preventDefault();
    const empId = document.getElementById('u_employee_id').value;
    
    if (!empId) {
        alert("Пожалуйста, выберите сотрудника из списка!");
        return;
    }

    const data = {
        username: document.getElementById('u_login').value,
        password: document.getElementById('u_pass').value,
        role: document.getElementById('u_role').value,
        employee_id: empId
    };

    const res = await apiCall('/api/admin/users', 'POST', data);
    if (res.status === 'success') {
        closeModal('addUserModal');
        loadPersonnel();
        showToast('Аккаунт создан успешно');
    }
}


function openAddModal(type) {
    document.getElementById('modal-title').textContent = `Добавить ${getTypeLabel(type)}`;
    document.getElementById('deviceType').value = type;
    document.getElementById('deviceId').value = '';
    
    document.getElementById('deviceForm').reset();
    
    showFieldsForType(type);
    openModal('addEditModal');
}

function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.add('show');
    } else {
        console.error("Модальное окно не найдено:", modalId);
    }
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.remove('show');
    }
}

function getTypeLabel(type) {
    const labels = {
        'pc': 'ПК',
        'monitor': 'Монитор',
        'printer': 'Принтер'
    };
    return labels[type] || type;
}

function showFieldsForType(type) {
    document.getElementById('group-memory').style.display = type === 'pc' ? 'block' : 'none';
    document.getElementById('group-disk').style.display = type === 'pc' ? 'block' : 'none';
    document.getElementById('group-windows').style.display = type === 'pc' ? 'block' : 'none';
    document.getElementById('group-ip').style.display = type === 'pc' ? 'block' : 'none';
    document.getElementById('group-mac').style.display = type === 'pc' ? 'block' : 'none';
}

async function editDevice(type, id) {
    const devices = await apiCall(`/api/${type}s`);
    const device = devices.find(d => d.id === id);
    
    if (!device) {
        alert('Устройство не найдено');
        return;
    }
    
    document.getElementById('modal-title').textContent = `Редактировать ${getTypeLabel(type)}`;
    document.getElementById('deviceType').value = type;
    document.getElementById('deviceId').value = id;
    
    document.getElementById('sd_number').value = device.sd_number;
    document.getElementById('inventory_number').value = device.inventory_number || '';
    document.getElementById('device_name').value = device.name;
    document.getElementById('memory').value = device.memory || '';
    document.getElementById('disk').value = device.disk || '';
    document.getElementById('windows').value = device.windows || '';
    document.getElementById('ip').value = device.ip || '';
    document.getElementById('mac').value = device.mac || '';
    
    showFieldsForType(type);
    openModal('addEditModal');
}

function executeLogout() {
    localStorage.removeItem('user');
    window.location.href = '/login';
}

async function saveDevice(e) {
    e.preventDefault();
    
    const type = document.getElementById('deviceType').value;
    const id = document.getElementById('deviceId').value;
    
    const data = {
        sd_number: document.getElementById('sd_number').value,
        inventory_number: document.getElementById('inventory_number').value,
        name: document.getElementById('device_name').value,
        memory: document.getElementById('memory').value || null,
        disk: document.getElementById('disk').value || null,
        windows: document.getElementById('windows').value || null,
        ip: document.getElementById('ip').value || null,
        mac: document.getElementById('mac').value || null
    };
    
    console.log("Отправка на сервер, ID:", id, "Тип:", type, "Данные:", data);

    let url = id ? `/api/${type}s/${id}` : `/api/${type}s`;
    let method = id ? 'PUT' : 'POST';
    
    try {
        const result = await apiCall(url, method, data);
        console.log("Ответ сервера:", result);
        
        if (result && result.status === 'success') {
            showToast('Сохранено!', 'success');
            closeModal('addEditModal');
            loadDevices(type);
        } else {
            showToast('Ошибка: ' + (result.error || 'Неизвестная ошибка'), 'error');
        }
    } catch (err) {
        showToast('Ошибка сети', 'error');
    }
}

async function deleteDevice(type, id) {
    if (!confirm('Удалить это устройство?')) return;
    
    const result = await apiCall(`/api/${type}s/${id}`, 'DELETE');
    
    if (result.status === 'success') {
        showToast('Удалено!', 'success');
        loadDevices(type);
    } else {
        showToast('Ошибка: ' + result.error, 'error');
    }
}

function selectAllRows(checkbox, type) {
    const checkboxes = document.querySelectorAll(`#tbody-${type}s .row-checkbox`);
    checkboxes.forEach(cb => {
        cb.checked = checkbox.checked;
    });
}
