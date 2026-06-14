from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi import FastAPI, Request, HTTPException
import psycopg2
from psycopg2.extras import RealDictCursor
import qrcode
import json
from datetime import datetime
from pathlib import Path
import uuid
import os
import shutil
import io
import base64
import traceback
from fastapi.responses import RedirectResponse
from fastapi.responses import FileResponse
import shutil # для архивации при выгрузке
from fastapi import Cookie
from datetime import timedelta
import zipfile # для архивации (опционально)
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI()

DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    DATABASE_URL = "postgresql://postgres:maksim8897@localhost:5432/postgres"

def get_db_connection():
    db_url = DATABASE_URL.split('?')[0] 
    return psycopg2.connect(db_url, cursor_factory=RealDictCursor)


# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Статические файлы
Path("static").mkdir(exist_ok=True)
Path("static/qrcodes").mkdir(exist_ok=True)
app.mount("/static", StaticFiles(directory="static"), name="static")

@app.get('/favicon.ico', include_in_schema=False)
async def favicon():
    # Если у вас есть файл favicon.ico в папке static, укажите путь к нему
    # Если нет — просто возвращаем пустой ответ
    return FileResponse("static/favicon.ico") if os.path.exists("static/favicon.ico") else JSONResponse({})

# ========================
# 1. АВТОРИЗАЦИЯ
# ========================

@app.post("/api/login")
async def login(data: dict):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    # Берем ФИО из связанной таблицы employee
    cur.execute("""
        SELECT u.id, u.username, u.role, e.full_name 
        FROM users u
        LEFT JOIN employee e ON u.employee_id = e.id
        WHERE u.username = %s AND u.password = %s
    """, (data.get("username"), data.get("password")))
    
    user = cur.fetchone()
    cur.close()
    conn.close()
    
    if user:
        return JSONResponse({"status": "success", "user": dict(user)})
    raise HTTPException(status_code=401, detail="Ошибка входа")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], # Разрешить запросы со всех адресов
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Получить или создать черновик при сканировании
@app.post("/api/survey/start")
async def start_survey(data: dict):
    conn = get_db_connection()
    # Здесь используется RealDictCursor, поэтому fetchone() вернет словарь
    cur = conn.cursor(cursor_factory=RealDictCursor) 
    try:
        # Проверяем существующий черновик
        cur.execute("""
            SELECT id FROM survey 
            WHERE user_id = %s AND component_id = %s AND is_completed = FALSE
        """, (data.get("user_id"), data.get("device_id")))
        
        existing = cur.fetchone()
        if existing:
            return JSONResponse({"survey_id": existing['id'], "status": "exists"})
        
        # Создаем новый
        cur.execute("""
            INSERT INTO survey (component_id, user_id, is_completed, start_time)
            VALUES (%s, %s, FALSE, NOW())
            RETURNING id
        """, (data.get("device_id"), data.get("user_id")))
        
        res = cur.fetchone()
        # ИСПРАВЛЕНИЕ ТУТ: обращаемся по имени ключа 'id'
        new_id = res['id'] 
        
        conn.commit()
        return JSONResponse({"survey_id": new_id, "status": "created"})
    except Exception as e:
        conn.rollback()
        print(f"   Ошибка start_survey: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)
    finally:
        cur.close()
        conn.close()

# Обновить данные в черновике (автосохранение)
@app.put("/api/survey/{survey_id}")
async def update_survey(survey_id: int, data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("""
            UPDATE survey SET 
                site_name = %s, work_description = %s, 
                materials_used = %s, defects_found = %s,
                is_completed = %s, end_time = %s
            WHERE id = %s
        """, (
            data.get("site_name"), data.get("work_description"),
            data.get("materials_used"), data.get("defects_found"),
            data.get("is_completed", False), 
            datetime.now() if data.get("is_completed") else None,
            survey_id
        ))
        conn.commit()
        return {"status": "success"}
    finally:
        cur.close()
        conn.close()

# Получить список всех черновиков пользователя (для ПК и мобилки)
@app.get("/api/user/{user_id}/drafts")
def get_user_drafts(user_id: int):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    cur.execute("""
        SELECT s.*, p.name as device_name, p.sd_number 
        FROM survey s
        JOIN pc p ON s.component_id = p.id
        WHERE s.user_id = %s AND s.is_completed = FALSE
    """, (user_id,))
    # Примечание: тут нужно добавить JOIN для мониторов и принтеров через UNION, 
    # либо упростить структуру таблиц. Для примера берем только ПК.
    return JSONResponse(cur.fetchall())


# ========================
# 2. ИСПРАВЛЕННЫЙ ПОИСК И ФИЛЬТРЫ (ПК)
# ========================

# --- ДЛЯ ПК ---
@app.get("/api/pcs")
def get_pcs(search: str = "", memory: str = "", disk: str = "", windows: str = ""):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    
    # 1. Базовый запрос (выбираем все колонки из вашего скриншота)
    query = "SELECT id, sd_number, inventory_number, name, memory, disk, windows, ip, mac, cabinet, responsible_person FROM pc WHERE 1=1"
    params = []
    
    # 2. Поиск по Кабинету и ФИО (как вы просили ранее)
    if search:
        query += " AND (cabinet ILIKE %s OR responsible_person ILIKE %s)"
        params.extend([f"%{search}%", f"%{search}%"])
    
    # 3. ФИЛЬТРЫ (используем точные названия из скриншота)
    if memory and memory != "Все":
        query += " AND memory = %s"
        params.append(memory)
        
    if disk and disk != "Все":
        query += " AND disk = %s" # Теперь точно disk
        params.append(disk)
        
    if windows and windows != "Все":
        query += " AND windows = %s"
        params.append(windows)
    
    query += " ORDER BY id DESC"
    
    try:
        cur.execute(query, params)
        pcs = cur.fetchall()
        return JSONResponse([dict(p) for p in pcs])
    finally:
        cur.close()
        conn.close()

# --- ДЛЯ МОНИТОРОВ ---
@app.get("/api/monitors")
def get_monitors(search: str = ""):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # Простой запрос, который вернет всё, что есть
        query = "SELECT * FROM monitor WHERE 1=1"
        params = []
        
        # Если поиск задан, используем только те колонки, которые ТОЧНО есть
        if search:
            # ПОМЕНЯЙТЕ names на те колонки, которые есть в вашей таблице мониторов
            query += " AND (name ILIKE %s OR sd_number ILIKE %s)" 
            params.extend([f"%{search}%", f"%{search}%"])
            
        cur.execute(query, params)
        res = cur.fetchall()
        return JSONResponse([dict(m) for m in res])
    except Exception as e:
        print(f"Ошибка в monitors: {e}")
        return JSONResponse([], status_code=200) # Возвращаем пустой список, чтобы фронт не ломался
    finally:
        cur.close()
        conn.close()

# --- ДЛЯ ПРИНТЕРОВ ---
@app.get("/api/printers")
def get_printers(search: str = ""):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    query = "SELECT * FROM printer WHERE 1=1"
    params = []
    if search:
        query += " AND (cabinet ILIKE %s OR responsible_person ILIKE %s)"
        params.extend([f"%{search}%", f"%{search}%"])
    cur.execute(query, params)
    res = cur.fetchall()
    cur.close()
    conn.close()
    return JSONResponse([dict(p) for p in res])

@app.get("/api/search")
def search_all_devices(search: str = ""):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # UNION ALL по трём таблицам. Для monitor и printer cabinet/responsible_person/inventory_number
        # могут отсутствовать — используем COALESCE + приведение типов чтобы не падать.
        query = """
            SELECT
                id,
                COALESCE(name, '')                            AS name,
                COALESCE(sd_number, '')                       AS sd_number,
                COALESCE(cabinet, '')                         AS cabinet,
                COALESCE(responsible_person, '')              AS responsible_person,
                COALESCE(CAST(inventory_number AS TEXT), '')  AS inventory_number,
                'pc'   AS type,
                'ПК'   AS type_name
            FROM pc
            WHERE name ILIKE %s OR sd_number ILIKE %s OR cabinet ILIKE %s
                  OR responsible_person ILIKE %s

            UNION ALL

            SELECT
                id,
                COALESCE(name, '')  AS name,
                COALESCE(sd_number, '') AS sd_number,
                ''   AS cabinet,
                ''   AS responsible_person,
                ''   AS inventory_number,
                'monitor' AS type,
                'Монитор' AS type_name
            FROM monitor
            WHERE name ILIKE %s OR sd_number ILIKE %s

            UNION ALL

            SELECT
                id,
                COALESCE(name, '')  AS name,
                COALESCE(sd_number, '') AS sd_number,
                COALESCE(cabinet, '') AS cabinet,
                COALESCE(responsible_person, '') AS responsible_person,
                ''   AS inventory_number,
                'printer' AS type,
                'Принтер' AS type_name
            FROM printer
            WHERE name ILIKE %s OR sd_number ILIKE %s OR cabinet ILIKE %s
                  OR responsible_person ILIKE %s

            ORDER BY name
        """
        s = f"%{search}%"
        params = [s, s, s, s,   # pc: name, sd_number, cabinet, responsible_person
                  s, s,          # monitor: name, sd_number
                  s, s, s, s]    # printer: name, sd_number, cabinet, responsible_person

        cur.execute(query, params)
        rows = cur.fetchall()
        return JSONResponse([dict(r) for r in rows])
    except Exception as e:
        print(f"❌ Ошибка поиска: {e}")
        import traceback; traceback.print_exc()
        return JSONResponse([], status_code=200)   # возвращаем [] чтобы JS не падал на .map()
    finally:
        cur.close()
        conn.close()
        
# Запись факта "сканирования" (выбора устройства пользователем)
@app.post("/api/user/log-scan")
async def log_user_scan(data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("""
            INSERT INTO user_scans (user_id, device_id, device_type)
            VALUES (%s, %s, %s)
        """, (data.get("user_id"), data.get("device_id"), data.get("device_type")))
        conn.commit()
        return {"status": "success"}
    except Exception as e:
        conn.rollback()
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

# Получение списка устройств, которые сканировал юзер
@app.get("/api/user/{user_id}/my-devices")
def get_my_devices(user_id: int):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # Собираем уникальные устройства из таблицы сканов и приклеиваем инфу о них
        cur.execute("""
            SELECT DISTINCT ON (device_id, device_type) 
                device_id, device_type, scanned_at 
            FROM user_scans 
            WHERE user_id = %s 
            ORDER BY device_id, device_type, scanned_at DESC
        """, (user_id,))
        scans = cur.fetchall()
        
        result = []
        for s in scans:
            table = "pc" if s['device_type'] == 'pc' else "monitor" if s['device_type'] == 'monitor' else "printer"
            cur.execute(f"SELECT id, name, sd_number, inventory_number FROM {table} WHERE id = %s", (s['device_id'],))
            device = cur.fetchone()
            if device:
                d_dict = dict(device)
                d_dict['type'] = s['device_type']
                result.append(d_dict)
        
        return JSONResponse(result)
    finally:
        cur.close()
        conn.close()

# --- СОТРУДНИКИ ---
@app.get("/api/admin/employees")
def get_all_employees():
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # Берем уникальных по ФИО и отделу
        cur.execute("SELECT DISTINCT ON (full_name, department) * FROM employee ORDER BY full_name")
        rows = cur.fetchall()
        
        result = []
        for r in rows:
            d = dict(r)
            # Конвертируем любые даты/объекты в строку
            for k, v in d.items():
                if hasattr(v, 'isoformat'): d[k] = v.isoformat()
                elif v is None: d[k] = ""
            result.append(d)
            
        return JSONResponse(result)
    except Exception as e:
        print(f"   Ошибка в get_all_employees: {e}")
        return JSONResponse([])
    finally:
        cur.close()
        conn.close()

@app.post("/api/admin/employees")
async def add_employee(data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("INSERT INTO employee (full_name, department) VALUES (%s, %s)", 
                    (data.get('full_name'), data.get('department')))
        conn.commit()
        return {"status": "success"}
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

# --- ПОЛЬЗОВАТЕЛИ ---
@app.get("/api/admin/users")
def get_system_users():
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        cur.execute("""
            SELECT u.id, u.username, u.role, u.employee_id, e.full_name 
            FROM users u
            LEFT JOIN employee e ON u.employee_id = e.id
            ORDER BY u.username
        """)
        rows = cur.fetchall()
        
        result = []
        for r in rows:
            d = dict(r)
            # Конвертируем любые даты в строку
            for k, v in d.items():
                if hasattr(v, 'isoformat'): d[k] = v.isoformat()
            result.append(d)
            
        return JSONResponse(result)
    except Exception as e:
        print(f"   Ошибка в get_system_users: {e}")
        return JSONResponse([])
    finally:
        cur.close()
        conn.close()

@app.post("/api/admin/users")
async def create_user(data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("""
            INSERT INTO users (username, password, role, employee_id) 
            VALUES (%s, %s, %s, %s)
        """, (data.get('username'), data.get('password'), data.get('role'), data.get('employee_id')))
        conn.commit()
        return {"status": "success"}
    except Exception as e:
        conn.rollback()
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

# Маршрут для привязки пользователя к сотруднику
@app.put("/api/admin/users/{user_id}/assign")
async def assign_user_to_employee(user_id: int, data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        employee_id = data.get('employee_id')
        if not employee_id:
            return JSONResponse({"error": "employee_id is required"}, status_code=400)
            
        cur.execute("UPDATE users SET employee_id = %s WHERE id = %s", (employee_id, user_id))
        conn.commit()
        print(f"   Пользователь {user_id} привязан к сотруднику {employee_id}")
        return {"status": "success"}
    except Exception as e:
        print(f"   Ошибка привязки: {e}")
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

# ========================
# 3. ОТЧЕТНОСТЬ И СТАТИСТИКА
# ========================

@app.get("/api/reports/stats")
def get_stats():
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    
    # Считаем сколько ТО сделал каждый юзер
    cur.execute("""
        SELECT u.full_name, COUNT(s.id) as total_surveys
        FROM users u
        LEFT JOIN survey s ON u.id = s.user_id
        GROUP BY u.full_name
    """)
    stats = cur.fetchall()
    cur.close()
    conn.close()
    return JSONResponse([dict(s) for s in stats])

# ========================
# АДМИН: СТАТИСТИКА
# ========================
@app.get("/api/admin/stats")
def get_admin_stats():
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # Статистика по пользователям: кто сколько ТО провел
        cur.execute("""
            SELECT u.full_name, COUNT(s.id) as total_surveys
            FROM users u
            LEFT JOIN survey s ON u.id = s.user_id
            GROUP BY u.id, u.full_name
            ORDER BY total_surveys DESC
        """)
        user_stats = cur.fetchall()

        # Статистика по типам оборудования (примерная логика)
        cur.execute("SELECT COUNT(*) as count FROM pc")
        pc_count = cur.fetchone()['count']
        cur.execute("SELECT COUNT(*) as count FROM survey")
        survey_count = cur.fetchone()['count']

        return JSONResponse({
            "users": user_stats,
            "counts": {"pcs": pc_count, "surveys": survey_count}
        })
    finally:
        cur.close()
        conn.close()
        
# ========================
# АДМИН: ЭКСПОРТ
# ========================
@app.post("/api/admin/export")
async def export_data():
    try:
        export_base = Path("exports")
        export_base.mkdir(exist_ok=True)
        
        timestamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
        folder_name = f"export_{timestamp}"
        target_dir = export_base / folder_name
        target_dir.mkdir()

        # 1. Выгрузка QR-кодов (копируем из static/qrcodes)
        qr_dir = target_dir / "qrcodes"
        if os.path.exists("static/qrcodes"):
            shutil.copytree("static/qrcodes", qr_dir)

        # 2. Выгрузка отчетов (создаем JSON файл)
        conn = get_db_connection()
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute("SELECT * FROM survey")
        surveys = cur.fetchall()
        
        # Превращаем в JSON строку (с поддержкой дат)
        def json_serial(obj):
            if isinstance(obj, (datetime)):
                return obj.isoformat()
            raise TypeError ("Type %s not serializable" % type(obj))

        with open(target_dir / "all_reports.json", "w", encoding="utf-8") as f:
            json.dump(surveys, f, ensure_ascii=False, indent=4, default=json_serial)

        return {"status": "success", "message": f"Данные выгружены в {target_dir}"}
    except Exception as e:
        return JSONResponse({"status": "error", "message": str(e)}, status_code=500)

# ========================
# ИСТОРИЯ ТО ПО ОБОРУДОВАНИЮ
# ========================
@app.get("/api/history/{device_id}")
def get_history(device_id: int, years: int = 1):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # Получаем ТО за последние N лет
        cur.execute("""
            SELECT s.*, u.full_name as tech_name
            FROM survey s
            LEFT JOIN users u ON s.user_id = u.id
            WHERE s.component_id = %s 
            AND s.start_time > CURRENT_DATE - ((%s || ' year')::interval)
            ORDER BY s.start_time DESC NULLS LAST
        """, (device_id, years))
        return JSONResponse(cur.fetchall())
    finally:
        cur.close()
        conn.close()


# ========================
# 5. ИСТОРИЯ ТО ПО ОБОРУДОВАНИЮ
# ========================

@app.get("/api/history/{device_id}")
def get_device_history(device_id: int, years: int = 3):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    
    cur.execute("""
        SELECT s.*, u.full_name as technician
        FROM survey s
        LEFT JOIN users u ON s.user_id = u.id
        WHERE s.component_id = %s 
        AND s.start_time > CURRENT_DATE - ((%s || ' year')::interval)
        ORDER BY s.start_time DESC NULLS LAST
    """, (device_id, years))
    
    history = cur.fetchall()
    cur.close()
    conn.close()
    return JSONResponse([dict(h) for h in history])

# ========================
# ПРОВЕРКА И ОБНОВЛЕНИЕ ТАБЛИЦЫ SURVEY
# ========================

def update_survey_table():
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        # Добавляем все нужные колонки, которых может не быть
        columns = [
            "device_type VARCHAR(50)",
            "employee_id INTEGER",
            "assigned_employee_id INTEGER",
            "conclusion TEXT",
            "site_name VARCHAR(255)",
            "work_description TEXT",
            "materials_used TEXT",
            "defects_found TEXT",
            "start_time TIMESTAMP",
            "end_time TIMESTAMP",
            "is_completed BOOLEAN DEFAULT FALSE",
            "location VARCHAR(255)"
        ]
        
        for col in columns:
            try:
                cur.execute(f"ALTER TABLE survey ADD COLUMN IF NOT EXISTS {col}")
            except Exception as e:
                print(f"Колонка уже существует или ошибка: {e}")
        
        conn.commit()
    except Exception as e:
        print(f"Ошибка обновления таблицы: {e}")
    finally:
        cur.close()
        conn.close()

update_survey_table()

@app.get("/login", response_class=HTMLResponse)
async def login_page():
    return open("templates/login.html", "r", encoding="utf-8").read()

# Корень сайта (теперь тут будет только перенаправление)
@app.get("/", response_class=HTMLResponse)
async def home(request: Request):
    user_agent = request.headers.get("user-agent", "").lower()
    
    # Если зашел с телефона
    if is_mobile(user_agent):
        return open("templates/mobile/index.html", "r", encoding="utf-8").read()
    
    # Если зашел с ПК (отдаем файл-регулятор, который мы создавали ранее)
    return open("templates/desktop/index.html", "r", encoding="utf-8").read()

# Страница админа
@app.get("/admin", response_class=HTMLResponse)
async def admin_page():
    return open("templates/desktop/admin.html", "r", encoding="utf-8").read()

# Страница юзера
@app.get("/user", response_class=HTMLResponse)
async def user_page():
    return open("templates/desktop/user.html", "r", encoding="utf-8").read()

@app.get("/api/user/{user_id}/assigned-qrs")
def get_assigned_qrcodes(user_id: int):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # DISTINCT ON (q.id) говорит базе: "Если ID кьюар-кода повторяется, возьми только один"
        # ORDER BY q.id, t.created_at DESC гарантирует, что мы возьмем самую последнюю задачу
        query = """
            SELECT DISTINCT ON (q.id) 
                q.id, q.qr_data, q.file_path, t.status, e.full_name as assigned_to
            FROM qr_code q
            JOIN tasks t ON q.id = t.qr_id
            JOIN employee e ON t.employee_id = e.id
            JOIN users u ON e.id = u.employee_id
            WHERE u.id = %s
            ORDER BY q.id, t.created_at DESC 
        """
        cur.execute(query, (user_id,))
        rows = cur.fetchall()
        
        result = []
        for r in rows:
            item = dict(r)
            try:
                # Конвертируем даты в текст
                for k, v in item.items():
                    if hasattr(v, 'isoformat'): item[k] = v.isoformat()
                
                content = json.loads(item['qr_data'])
                item['device_name'] = content.get('name', 'Устройство')
                item['device_type'] = content.get('device_type', 'pc')
                item['sd_number'] = content.get('sd_number', '-')
                item['device_id'] = content.get('device_id')
                
                # Подтягиваем кабинет
                table = item['device_type'] if item['device_type'] in ['pc', 'monitor', 'printer'] else 'pc'
                cur.execute(f"SELECT cabinet FROM {table} WHERE id = %s", (item['device_id'],))
                c_res = cur.fetchone()
                item['cabinet'] = c_res['cabinet'] if c_res else "-"
            except:
                continue # Если данные битые, просто пропускаем
            
            result.append(item)
            
        return JSONResponse(result)
    except Exception as e:
        print(f"   Ошибка в assigned-qrs: {e}")
        return JSONResponse([])
    finally:
        cur.close()
        conn.close()

@app.post("/api/admin/assign-task")
async def assign_task(data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        employee_id = data.get("employee_id")
        qr_id = data.get("qr_id")
        
        if not employee_id or not qr_id:
            return JSONResponse({"error": "Missing ID"}, status_code=400)

        # Привязываем сотрудника к QR
        cur.execute("DELETE FROM qr_employee WHERE qr_id = %s", (qr_id,))
        cur.execute("INSERT INTO qr_employee (qr_id, employee_id) VALUES (%s, %s)", (qr_id, employee_id))
        
        # Создаем запись в задачах
        cur.execute("INSERT INTO tasks (qr_id, employee_id, status) VALUES (%s, %s, 'pending')", 
                    (qr_id, employee_id))
        
        conn.commit()
        return {"status": "success"}
    except Exception as e:
        conn.rollback()
        print(f"Server Error: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)
    finally:
        cur.close()
        conn.close()

# ========================
# ОПРЕДЕЛЕНИЕ УСТРОЙСТВА
# ========================

def is_mobile(user_agent: str):
    """Определить мобильное устройство"""
    if user_agent is None:
        return False
    
    user_agent_lower = user_agent.lower()
    
    # Мобильные ключевые слова
    mobile_patterns = [
        r'mobile',
        r'android',
        r'iphone',
        r'ipod',
        r'ipad',
        r'webos',
        r'blackberry',
        r'windows phone',
        r'opera mini',
        r'opera mobi',
        r'kindle',
        r'playbook',
        r'nexus',
        r'silk',
        r'gt-',
        r'sm-t',
    ]
    
    import re
    for pattern in mobile_patterns:
        if re.search(pattern, user_agent_lower):
            print(f"   Mobile detected by pattern: {pattern}")
            return True
    
    # Если содержит Windows/Mac/Linux - это ПК
    desktop_patterns = ['windows', 'macintosh', 'linux', 'x11']
    for pattern in desktop_patterns:
        if pattern in user_agent_lower:
            print(f"💻 Desktop detected by pattern: {pattern}")
            return False
    
    # По умолчанию - ПК
    return False

# ========================
# ГЛАВНАЯ СТРАНИЦА
# ========================

@app.get("/", response_class=HTMLResponse)
async def home(request: Request):
    user_agent = request.headers.get("user-agent", "")
    
    if is_mobile(user_agent):
        return open("templates/mobile/index.html", "r", encoding="utf-8").read()
    else:
        return open("templates/desktop/admin.html", "r", encoding="utf-8").read()


@app.post("/api/pcs")
def create_pc(data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        # Проверьте, чтобы имена колонок в INSERT совпадали с вашей таблицей в БД
        # УБЕДИТЕСЬ, что тут 'disk', а не 'dick'
        cur.execute("""
            INSERT INTO pc (sd_number, inventory_number, name, memory, disk, windows, ip, mac)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id
        """, (
            data.get("sd_number"),
            data.get("inventory_number"),
            data.get("name"),
            data.get("memory"),
            data.get("disk"),
            data.get("windows"),
            data.get("ip"),
            data.get("mac")
        ))
        
        pc_id = cur.fetchone()[0]
        conn.commit()
        return {"status": "success", "id": pc_id}
    except Exception as e:
        conn.rollback()
        print(f"   ОШИБКА PYTHON: {e}") # ЭТО ВАЖНО!
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.put("/api/pcs/{pc_id}")
def update_pc(pc_id: int, data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        # ПРОВЕРЬТЕ: в SQL и в кортеже параметров должно быть 'disk'
        cur.execute("""
            UPDATE pc 
            SET sd_number=%s, inventory_number=%s, name=%s, memory=%s, disk=%s, windows=%s, ip=%s, mac=%s
            WHERE id=%s
        """, (
            data.get("sd_number"),
            data.get("inventory_number"),
            data.get("name"),
            data.get("memory"),
            data.get("disk"),
            data.get("windows"),
            data.get("ip"),
            data.get("mac"),
            pc_id
        ))
        conn.commit()
        return {"status": "success"}
    except Exception as e:
        conn.rollback()
        print(f"DEBUG ERROR: {e}") # ЭТО ВАЖНО: посмотрите в терминал сервера, что там написано!
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.delete("/api/pcs/{pc_id}")
def delete_pc(pc_id: int):
    conn = get_db_connection()
    cur = conn.cursor()
    
    try:
        cur.execute("DELETE FROM pc WHERE id=%s", (pc_id,))
        conn.commit()
        return JSONResponse({"status": "success"})
    except Exception as e:
        conn.rollback()
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

# ========================
# API: МОНИТОРЫ
# ========================

@app.get("/api/monitors")
def get_monitors(search: str = ""):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    
    query = "SELECT * FROM monitor WHERE 1=1"
    params = []
    
    if search:
        query += " AND (sd_number ILIKE %s OR inventory_number ILIKE %s OR name ILIKE %s)"
        params.extend([f"%{search}%", f"%{search}%", f"%{search}%"])
    
    query += " ORDER BY sd_number"
    
    cur.execute(query, params)
    monitors = cur.fetchall()
    
    cur.close()
    conn.close()
    
    return JSONResponse([dict(m) for m in monitors])

@app.post("/api/monitors")
def create_monitor(data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    
    try:
        cur.execute("""
            INSERT INTO monitor (sd_number, inventory_number, name)
            VALUES (%s, %s, %s)
            RETURNING id
        """, (
            data.get("sd_number"),
            data.get("inventory_number"),
            data.get("name")
        ))
        
        monitor_id = cur.fetchone()[0]
        conn.commit()
        
        return JSONResponse({"id": monitor_id, "status": "success"})
    except Exception as e:
        conn.rollback()
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.put("/api/monitors/{monitor_id}")
def update_monitor(monitor_id: int, data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    
    try:
        cur.execute("""
            UPDATE monitor 
            SET sd_number=%s, inventory_number=%s, name=%s
            WHERE id=%s
        """, (
            data.get("sd_number"),
            data.get("inventory_number"),
            data.get("name"),
            monitor_id
        ))
        
        conn.commit()
        return JSONResponse({"status": "success"})
    except Exception as e:
        conn.rollback()
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.delete("/api/monitors/{monitor_id}")
def delete_monitor(monitor_id: int):
    conn = get_db_connection()
    cur = conn.cursor()
    
    try:
        cur.execute("DELETE FROM monitor WHERE id=%s", (monitor_id,))
        conn.commit()
        return JSONResponse({"status": "success"})
    except Exception as e:
        conn.rollback()
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.post("/api/printers")
def create_printer(data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    
    try:
        cur.execute("""
            INSERT INTO printer (sd_number, inventory_number, name)
            VALUES (%s, %s, %s)
            RETURNING id
        """, (
            data.get("sd_number"),
            data.get("inventory_number"),
            data.get("name")
        ))
        
        printer_id = cur.fetchone()[0]
        conn.commit()
        
        return JSONResponse({"id": printer_id, "status": "success"})
    except Exception as e:
        conn.rollback()
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.put("/api/printers/{printer_id}")
def update_printer(printer_id: int, data: dict):
    conn = get_db_connection()
    cur = conn.cursor()
    
    try:
        cur.execute("""
            UPDATE printer 
            SET sd_number=%s, inventory_number=%s, name=%s
            WHERE id=%s
        """, (
            data.get("sd_number"),
            data.get("inventory_number"),
            data.get("name"),
            printer_id
        ))
        
        conn.commit()
        return JSONResponse({"status": "success"})
    except Exception as e:
        conn.rollback()
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.delete("/api/printers/{printer_id}")
def delete_printer(printer_id: int):
    conn = get_db_connection()
    cur = conn.cursor()
    
    try:
        cur.execute("DELETE FROM printer WHERE id=%s", (printer_id,))
        conn.commit()
        return JSONResponse({"status": "success"})
    except Exception as e:
        conn.rollback()
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

# ========================
# API: QR КОДЫ
# ========================
@app.post("/api/generate-qr")
def generate_qr(data: dict):
    try:
        device_type = data.get("device_type")
        device_id = data.get("device_id")
        sd_number = data.get("sd_number")
        name = data.get("name")
        
        qr_data = json.dumps({
            "device_type": device_type,
            "device_id": device_id,
            "sd_number": sd_number,
            "name": name,
            "timestamp": datetime.now().isoformat()
        }, ensure_ascii=False)
        
        # 1. Генерация QR
        qr = qrcode.QRCode(version=1, box_size=10, border=4)
        qr.add_data(qr_data)
        qr.make(fit=True)
        img = qr.make_image(fill_color="black", back_color="white")
        
        # 2. В Base64
        buffered = io.BytesIO()
        img.save(buffered, format="PNG")
        img_str = base64.b64encode(buffered.getvalue()).decode()
        data_url = f"data:image/png;base64,{img_str}"
        
        # 3. Сохранение в БД
        conn = get_db_connection()
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO qr_code (component_id, qr_data, file_path)
            VALUES (%s, %s, %s)
            RETURNING id
        """, (device_id, qr_data, data_url)) 
        
        result = cur.fetchone()
        if not result:
            raise Exception("Ошибка при получении ID из базы данных (запрос не вернул результат)")
        qr_id = result['id']
        conn.commit()
        cur.close()
        conn.close()
        
        return JSONResponse({
            "qr_id": qr_id,
            "qr_url": data_url,
            "status": "success"
        })
    except Exception as e:
        # ВАЖНО: это выведет реальную ошибку в логи Render
        err_msg = str(e)
        print(f"КРИТИЧЕСКАЯ ОШИБКА: {err_msg}")
        traceback.print_exc() 
        return JSONResponse({"error": err_msg, "status": "error"}, status_code=500)

@app.get("/api/qrcodes")
def get_all_qrcodes():
    """Получить все QR коды"""
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    
    try:
        # Получаем все QR коды с их данными
        cur.execute("""
            SELECT 
                id,
                component_id,
                qr_data,
                created_at,
                file_path
            FROM qr_code 
            ORDER BY created_at DESC
        """)
        
        qrcodes = cur.fetchall()
        
        result = []
        for qr in qrcodes:
            qr_dict = dict(qr)
            
            # Парсим qr_data чтобы получить правильные данные
            device_type = 'unknown'
            device_name = 'Неизвестное устройство'
            sd_number = '-'
            inventory_number = '-'
            
            try:
                qr_content = json.loads(qr_dict.get('qr_data', '{}'))
                device_type = qr_content.get('device_type', 'unknown')
                device_name = qr_content.get('name', 'Неизвестное устройство')
                sd_number = qr_content.get('sd_number', '-')
                
                print(f"📖 Parsed QR: type={device_type}, name={device_name}, sd={sd_number}")
            except Exception as e:
                print(f"⚠️ Error parsing QR data: {e}")
            
            # Получить инвентарный номер из БД по component_id и device_type
            try:
                if device_type == 'pc':
                    cur.execute("SELECT inventory_number FROM pc WHERE id = %s", (qr_dict['component_id'],))
                elif device_type == 'monitor':
                    cur.execute("SELECT inventory_number FROM monitor WHERE id = %s", (qr_dict['component_id'],))
                elif device_type == 'printer':
                    cur.execute("SELECT inventory_number FsurveyROM printer WHERE id = %s", (qr_dict['component_id'],))
                else:
                    result_inv = None
                
                result_inv = cur.fetchone()
                if result_inv:
                    inventory_number = result_inv.get('inventory_number', '-')
            except:
                inventory_number = '-'
            
            # Преобразовать datetime
            if qr_dict.get('created_at'):
                qr_dict['created_at'] = qr_dict['created_at'].isoformat()
            
            # Добавить информацию об устройстве
            qr_dict['device_type'] = device_type
            qr_dict['device_name'] = device_name
            qr_dict['sd_number'] = sd_number
            qr_dict['inventory_number'] = inventory_number
            
            result.append(qr_dict)
        
        return JSONResponse(result)
    except Exception as e:
        print(f"   Ошибка получения QR кодов: {e}")
        import traceback
        traceback.print_exc()
        return JSONResponse({"error": str(e), "qrcodes": []}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.get("/api/qrcodes/{device_type}/{device_id}")
def get_device_qrcodes(device_type: str, device_id: int):
    """Получить QR коды для конкретного устройства"""
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    
    try:
        cur.execute("""
            SELECT * FROM qr_code 
            WHERE component_id=%s 
            ORDER BY created_at DESC
        """, (device_id,))
        
        qrcodes = cur.fetchall()
        
        # Преобразовать datetime
        result = []
        for qr in qrcodes:
            qr_dict = dict(qr)
            if qr_dict.get('created_at'):
                qr_dict['created_at'] = qr_dict['created_at'].isoformat()
            result.append(qr_dict)
        
        return JSONResponse(result)
    except Exception as e:
        print(f"   Ошибка: {e}")
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.delete("/api/qrcodes/{qr_id}")
def delete_qrcode(qr_id: int):
    """Удалить QR код"""
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    
    try:
        # Получить путь файла
        cur.execute("SELECT file_path FROM qr_code WHERE id=%s", (qr_id,))
        result = cur.fetchone()
        
        if result and result.get('file_path'):
            file_path = result['file_path']
            if os.path.exists(file_path):
                os.remove(file_path)
        
        # Удалить из БД
        cur.execute("DELETE FROM qr_code WHERE id=%s", (qr_id,))
        conn.commit()
        
        return JSONResponse({"status": "success"})
    except Exception as e:
        conn.rollback()
        print(f"   Ошибка удаления QR: {e}")
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

# ========================
# API: КРЕПЛЕНИЕ СОТРУДНИКА К QR
# ========================

@app.post("/api/qr/{qr_id}/assign-employee")
def assign_employee_to_qr(qr_id: int, data: dict):
    """Привязать сотрудника к QR коду"""
    conn = get_db_connection()
    cur = conn.cursor()
    
    try:
        employee_id = data.get("employee_id")
        
        # Удалить старое назначение если есть
        cur.execute("DELETE FROM qr_employee WHERE qr_id = %s", (qr_id,))
        
        # Добавить новое назначение
        if employee_id:
            cur.execute("""
                INSERT INTO qr_employee (qr_id, employee_id)
                VALUES (%s, %s)
            """, (qr_id, employee_id))
        
        conn.commit()
        return JSONResponse({"status": "success"})
    except Exception as e:
        conn.rollback()
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.get("/api/qr/{qr_id}/employee")
def get_qr_employee(qr_id: int):
    """Получить назначенного сотрудника для QR"""
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    
    try:
        cur.execute("""
            SELECT e.id, e.full_name 
            FROM employee e
            JOIN qr_employee qe ON e.id = qe.employee_id
            WHERE qe.qr_id = %s
        """, (qr_id,))
        
        result = cur.fetchone()
        
        if result:
            return JSONResponse(dict(result))
        else:
            return JSONResponse({"id": None, "full_name": None})
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

@app.get("/api/employees/search")
def search_employees(q: str = ""):
    """Поиск сотрудников"""
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    
    try:
        if q:
            cur.execute("""
                SELECT id, full_name 
                FROM employee 
                WHERE full_name ILIKE %s
                ORDER BY full_name
                LIMIT 10
            """, (f"%{q}%",))
        else:
            cur.execute("""
                SELECT id, full_name 
                FROM employee 
                ORDER BY full_name
                LIMIT 20
            """)
        
        employees = cur.fetchall()
        return JSONResponse([dict(e) for e in employees])
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    finally:
        cur.close()
        conn.close()

# ========================
# API: ПОЛУЧИТЬ ФИЛЬТРЫ
# ========================

@app.get("/api/filters/pc")
def get_pc_filters():
    conn = get_db_connection()
    # Используем обычный курсор, чтобы проще достать список
    cur = conn.cursor()
    try:
        # 1. Получаем RAM (игнорируем пустые)
        cur.execute("SELECT DISTINCT memory FROM pc WHERE memory IS NOT NULL AND memory != '' AND memory != '-' ORDER BY memory")
        memories = [row[0] for row in cur.fetchall()]
        
        # 2. Получаем Диски
        cur.execute("SELECT DISTINCT disk FROM pc WHERE disk IS NOT NULL AND disk != '' AND disk != '-' ORDER BY disk")
        disks = [row[0] for row in cur.fetchall()]
        
        # 3. Получаем Windows
        cur.execute("SELECT DISTINCT windows FROM pc WHERE windows IS NOT NULL AND windows != '' AND windows != '-' ORDER BY windows")
        windows_versions = [row[0] for row in cur.fetchall()]
        
        print(f"DEBUG FILTERS: Найдено {len(memories)} RAM, {len(disks)} дисков")
        
        return {
            "memory": memories,
            "disk": disks,
            "windows": windows_versions
        }
    except Exception as e:
        print(f"   Ошибка фильтров: {e}")
        return {"memory": [], "disk": [], "windows": []}
    finally:
        cur.close()
        conn.close()

# ========================
# API: СОТРУДНИКИ
# ========================

@app.get("/api/employees")
def get_employees():
    """Получить список сотрудников"""
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    
    try:
        cur.execute("SELECT id, full_name, department FROM employee ORDER BY full_name")
        employees = cur.fetchall()
        
        cur.close()
        conn.close()
        
        return JSONResponse([dict(e) for e in employees])
    except Exception as e:
        print(f"   Ошибка получения сотрудников: {e}")
        return JSONResponse({"error": str(e), "employees": []}, status_code=400)

# ========================
# API: ОПРОСЫ
# ========================

@app.post("/api/survey")
def create_survey(data: dict):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        user_id = data.get("user_id")
        comp_id = data.get("component_id")
        d_type = data.get("device_type")

        # 1. Ищем, какой сотрудник привязан к этому аккаунту (Исполнитель)
        cur.execute("SELECT employee_id FROM users WHERE id = %s", (user_id,))
        u_res = cur.fetchone()
        performer_id = u_res['employee_id'] if u_res else None

        # 2. Ищем ID самого QR-кода
        cur.execute("SELECT id FROM qr_code WHERE component_id = %s AND qr_data LIKE %s LIMIT 1", 
                    (comp_id, f"%{d_type}%"))
        qr_res = cur.fetchone()
        qr_id = qr_res['id'] if qr_res else None

        # 3. Ищем, кто БЫЛ НАЗНАЧЕН на этот QR в таблице qr_employee
        assigned_id = None
        if qr_id:
            cur.execute("SELECT employee_id FROM qr_employee WHERE qr_id = %s", (qr_id,))
            a_res = cur.fetchone()
            assigned_id = a_res['employee_id'] if a_res else None

        # 4. Сохраняем отчет (заполняем ВСЕ поля)
        query = """
            INSERT INTO survey (
                component_id, device_type, user_id, employee_id, assigned_employee_id,
                site_name, work_description, start_time, end_time, 
                materials_used, defects_found, location, conclusion, is_completed
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """
        cur.execute(query, (
            comp_id, d_type, user_id, performer_id, assigned_id,
            data.get("site_name"), data.get("work_description"),
            data.get("start_time"), data.get("end_time"),
            data.get("materials_used"), data.get("defects_found"),
            data.get("location"), data.get("conclusion"), True
        ))

        # 5. Помечаем задачу как выполненную
        if qr_id:
            cur.execute("UPDATE tasks SET status = 'completed' WHERE qr_id = %s", (qr_id,))

        conn.commit()
        print(f"   Отчет сохранен: Исполнитель {performer_id}, Был назначен {assigned_id}")
        return {"status": "success"}

    except Exception as e:
        conn.rollback()
        print(f"   Ошибка сохранения отчета: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)
    finally:
        cur.close()
        conn.close()

@app.get("/api/admin/all-surveys")
def get_all_surveys_admin():
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        cur.execute("""
            SELECT 
                s.start_time, s.component_id, s.device_type, s.site_name,
                e_perf.full_name as performer_name,
                e_ass.full_name as assigned_name
            FROM survey s
            LEFT JOIN employee e_perf ON s.employee_id = e_perf.id
            LEFT JOIN employee e_ass ON s.assigned_employee_id = e_ass.id
            ORDER BY s.start_time DESC NULLS LAST
        """)
        surveys = cur.fetchall()
        
        # Добавляем названия устройств (как в предыдущих шагах)
        for s in surveys:
            table = s['device_type'] if s['device_type'] in ['pc', 'monitor', 'printer'] else 'pc'
            cur.execute(f"SELECT name, sd_number FROM {table} WHERE id = %s", (s['component_id'],))
            dev = cur.fetchone()
            s['device_name'] = dev['name'] if dev else "Удалено"
            s['sd_number'] = dev['sd_number'] if dev else "-"
            s['start_time'] = s['start_time'].isoformat() if s.get('start_time') else None
            
        return JSONResponse(surveys)
    finally:
        cur.close()
        conn.close()

@app.get("/api/admin/all-surveys")
def get_all_surveys_for_admin():
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # Тянем данные, соединяя таблицу отчетов с сотрудниками (дважды)
        cur.execute("""
            SELECT 
                s.*, 
                e_perf.full_name as performer_name,
                e_ass.full_name as assigned_name
            FROM survey s
            LEFT JOIN employee e_perf ON s.employee_id = e_perf.id
            LEFT JOIN employee e_ass ON s.assigned_employee_id = e_ass.id
            ORDER BY s.start_time DESC NULLS LAST
        """)
        surveys = cur.fetchall()
        
        # Добавляем инфо об устройствах (имена и SD номера)
        for s in surveys:
            table = s['device_type'] if s['device_type'] in ['pc', 'monitor', 'printer'] else 'pc'
            cur.execute(f"SELECT name, sd_number FROM {table} WHERE id = %s", (s['component_id'],))
            dev = cur.fetchone()
            s['device_name'] = dev['name'] if dev else "Удалено"
            s['sd_number'] = dev['sd_number'] if dev else "-"
            # Превращаем даты в строку для JS
            s['start_time'] = s['start_time'].strftime("%d.%m.%Y %H:%M") if s.get('start_time') else "-"
            
        return JSONResponse(surveys)
    finally:
        cur.close()
        conn.close()

from datetime import timedelta

@app.get("/api/admin/global-history")
def get_global_history(category: str = "all", start_date: str = None, end_date: str = None):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        # 1. Базовый запрос с джоинами сотрудников
        # ВАЖНО: сортируем по start_time (created_at в таблице survey отсутствует)
        query = """
            SELECT s.*, 
                   e_perf.full_name as performer_name,
                   e_ass.full_name as assigned_name
            FROM survey s
            LEFT JOIN employee e_perf ON s.employee_id = e_perf.id
            LEFT JOIN employee e_ass ON s.assigned_employee_id = e_ass.id
            WHERE 1=1
        """
        params = []

        # 2. Фильтр по категории
        if category and category != "all":
            query += " AND s.device_type = %s"
            params.append(category)

        # 3. Фильтр по датам (с проверкой на пустые строки)
        if start_date and start_date != "undefined" and start_date != "":
            query += " AND s.start_time >= %s"
            params.append(start_date)
        if end_date and end_date != "undefined" and end_date != "":
            # +1 day чтобы захватить весь последний день
            query += " AND s.start_time <= %s::date + interval '1 day'"
            params.append(end_date)

        query += " ORDER BY s.start_time DESC NULLS LAST"
        
        cur.execute(query, params)
        surveys = cur.fetchall()
        
        result = []
        for s in surveys:
            d = dict(s)
            
            # Конвертируем все даты в ISO формат для JSON
            for k, v in d.items():
                if hasattr(v, 'isoformat'):
                    d[k] = v.isoformat()
            
            # Подтягиваем данные устройства
            try:
                d_type = d.get('device_type', 'pc')
                # Безопасная проверка типа
                table = d_type if d_type in ['pc', 'monitor', 'printer'] else 'pc'
                
                cur.execute(f"SELECT name, sd_number FROM {table} WHERE id = %s", (d['component_id'],))
                dev = cur.fetchone()
                if dev:
                    d['device_name'] = dev['name']
                    d['sd_number'] = dev['sd_number']
                else:
                    d['device_name'] = "Устройство удалено"
                    d['sd_number'] = "-"
            except Exception as dev_err:
                print(f"⚠️ Ошибка поиска девайса: {dev_err}")
                d['device_name'] = "Ошибка данных"
                d['sd_number'] = "-"

            result.append(d)
            
        return JSONResponse(result)

    except Exception as e:
        # ЕСЛИ ВСЁ ЖЕ ОШИБКА - выводим её в терминал
        print(f"   КРИТИЧЕСКАЯ ОШИБКА ИСТОРИИ: {e}")
        import traceback
        traceback.print_exc() # Выведет полный путь ошибки
        return JSONResponse({"error": str(e)}, status_code=500)
    finally:
        cur.close()
        conn.close()

@app.post("/api/admin/export")
def run_export():
    try:
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        export_dir = Path(f"exports/export_{timestamp}")
        export_dir.mkdir(parents=True, exist_ok=True)
        
        # 1. Копируем QR-коды
        if os.path.exists("static/qrcodes"):
            shutil.copytree("static/qrcodes", export_dir / "qrcodes")
            
        # 2. Сохраняем все ТО в файл
        conn = get_db_connection()
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute("SELECT * FROM survey")
        data = cur.fetchall()
        
        with open(export_dir / "maintenance_reports.json", "w", encoding="utf-8") as f:
            # Превращаем в JSON (с обработкой дат)
            json.dump(data, f, ensure_ascii=False, indent=4, default=str)
            
        return {"status": "success", "message": f"Данные сохранены в папку exports/export_{timestamp}"}
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=500)

import shutil

@app.post("/api/admin/export")
def run_export():
    try:
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        export_dir = Path(f"exports/export_{timestamp}")
        export_dir.mkdir(parents=True, exist_ok=True)
        
        # 1. Копируем QR-коды
        if os.path.exists("static/qrcodes"):
            shutil.copytree("static/qrcodes", export_dir / "qrcodes")
            
        # 2. Сохраняем все ТО в файл
        conn = get_db_connection()
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute("SELECT * FROM survey")
        data = cur.fetchall()
        
        with open(export_dir / "maintenance_reports.json", "w", encoding="utf-8") as f:
            # Превращаем в JSON (с обработкой дат)
            json.dump(data, f, ensure_ascii=False, indent=4, default=str)
            
        return {"status": "success", "message": f"Данные сохранены в папку exports/export_{timestamp}"}
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=500)

# --- ИСТОРИЯ ДЛЯ ЮЗЕРА ---
@app.get("/api/user/{user_id}/surveys")
def get_user_surveys(user_id: int):
    conn = get_db_connection()
    cur = conn.cursor(cursor_factory=RealDictCursor)
    try:
        cur.execute("SELECT * FROM survey WHERE user_id = %s ORDER BY start_time DESC NULLS LAST", (user_id,))
        rows = cur.fetchall()
        
        result = []
        for r in rows:
            d = dict(r)
            # Превращаем все даты в текст, чтобы JSON не выдавал ошибку
            for key in ['created_at', 'start_time', 'end_time']:
                if d.get(key) and hasattr(d[key], 'isoformat'):
                    d[key] = d[key].isoformat()
                else:
                    d[key] = str(d[key]) if d.get(key) else None

            # Подтягиваем названия устройств
            try:
                d_type = d.get('device_type', 'pc') or 'pc'
                table = d_type if d_type in ['pc', 'monitor', 'printer'] else 'pc'
                cur.execute(f"SELECT name, sd_number FROM {table} WHERE id = %s", (d['component_id'],))
                dev = cur.fetchone()
                d['device_name'] = dev['name'] if dev else "Удалено"
                d['sd_number'] = dev['sd_number'] if dev else "-"
            except:
                d['device_name'] = "Неизвестно"
                d['sd_number'] = "-"
            
            result.append(d)
        return JSONResponse(result)
    except Exception as e:
        print(f"   Ошибка в user-surveys: {e}")
        return JSONResponse([])
    finally:
        cur.close()

# Этот блок заставит сервер показать все пути при старте
@app.on_event("startup")
async def debug_routes():
    print("\n" + "="*50)
    print("СПИСОК ДОСТУПНЫХ АДРЕСОВ НА СЕРВЕРЕ:")
    for route in app.routes:
        methods = getattr(route, "methods", "GET")
        print(f"URL: {route.path} | Метод: {methods}")
    print("="*50 + "\n")
# ========================
# ЗАПУСК
# ========================

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=3000)
