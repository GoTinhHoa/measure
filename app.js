function getDateTime() {
    let now = new Date()
    let d = String(now.getDate()).padStart(2, "0")
    let m = String(now.getMonth() + 1).padStart(2, "0")
    let y = now.getFullYear()
    let h = String(now.getHours()).padStart(2, "0")
    let min = String(now.getMinutes()).padStart(2, "0")
    return d + "/" + m + "/" + y + "  " + h + ":" + min
}

// Tính KL m³ từ list tấm — match công thức Excel lý lịch gỗ:
//   Mỗi cột dài: mid = ROUNDDOWN(SUM_widths × length × thickness / 10, 0) → cm³
//   Tổng: SUM(mid) / 10000 → m³ (4 chữ số chính xác)
// boards: [{l: dm, w: cm}], thickCm: cm. Khớp tuyệt đối với KL Excel cũ.
function calcVolumeFromBoards(boards, thickCm) {
    let t = parseFloat(thickCm) || 0
    if (!boards || !boards.length || t <= 0) return 0
    let byLen = {}
    for (let b of boards) {
        let l = parseFloat(b.l) || 0
        let w = parseFloat(b.w) || 0
        if (l <= 0 || w <= 0) continue
        byLen[l] = (byLen[l] || 0) + w
    }
    let midSum = 0
    for (let lStr in byLen) {
        midSum += Math.floor(byLen[lStr] * parseFloat(lStr) * t / 10)
    }
    return midSum / 10000
}

/* TURN */
let activeTurn = 1

function addNewTurn() {
    let lastTurnBoards = boards.filter(b => b.turn === currentTurn)
    if (lastTurnBoards.length < 1) {
        showToast("Lượt hiện tại chưa có tấm", "warning")
        return
    }
    currentTurn++
    activeTurn = currentTurn
    selectedLength = null
    document.querySelectorAll("#lengthGrid button")
        .forEach(x => x.classList.remove("selected"))
    widthGrid.classList.add("disabled")
    updateTurnSelect()
    renderPadView()
    showToast("Chuyển sang lượt " + currentTurn, "success")
}

function onTurnSelect() {
    activeTurn = parseInt(document.getElementById("turnSelect").value)
    renderPadView()
    showToast("Nhập vào lượt " + activeTurn, "success")
}

function updateTurnSelect() {
    let sel = document.getElementById("turnSelect")
    if (!sel) return
    sel.innerHTML = ""
    for (let t = currentTurn; t >= 1; t--) {
        let count = boards.filter(b => b.turn === t).length
        let opt = document.createElement("option")
        opt.value = t
        opt.innerText = "L" + t + " (" + count + ")"
        if (t === activeTurn) opt.selected = true
        sel.appendChild(opt)
    }
}

/* TOAST */
let toastTimer = null
function showToast(msg, type = "success", ms = 2500) {
    let t = document.getElementById("toast")
    t.innerText = msg
    t.className = "toast " + type
    t.style.display = "block"
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { t.style.display = "none" }, ms)
}

/* CONFIRM MODAL */
function showConfirm(title, desc, onConfirm, confirmLabel) {
    document.getElementById("modalTitle").innerText = title
    document.getElementById("modalDesc").innerText = desc
    document.getElementById("modalConfirmBtn").innerText = confirmLabel || "Xác nhận"
    document.getElementById("modalConfirmBtn").onclick = function () {
        closeConfirm()
        onConfirm()
    }
    document.getElementById("confirmModal").classList.add("open")
}

function closeConfirm() {
    document.getElementById("confirmModal").classList.remove("open")
    let inp = document.getElementById("modalInput")
    let err = document.getElementById("modalInputError")
    if (inp) { inp.style.display = "none"; inp.value = "" }
    if (err) err.style.display = "none"
}

function showConfirmWithInput(title, desc, placeholder, expectedValue, onConfirm) {
    document.getElementById("modalTitle").innerText = title
    document.getElementById("modalDesc").innerText = desc
    let inp = document.getElementById("modalInput")
    let err = document.getElementById("modalInputError")
    inp.style.display = "block"
    inp.value = ""
    inp.placeholder = placeholder
    err.style.display = "none"
    document.getElementById("modalConfirmBtn").innerText = "Xác nhận" // hộp "Bỏ tấm" dùng chung nút này
    document.getElementById("modalConfirmBtn").onclick = function () {
        if (inp.value.trim().toLowerCase() !== expectedValue.toLowerCase()) {
            err.style.display = "block"
            err.innerText = 'Nhập "' + expectedValue + '" để xác nhận'
            inp.focus()
            if (navigator.vibrate) navigator.vibrate(100)
            return
        }
        closeConfirm()
        onConfirm()
    }
    document.getElementById("confirmModal").classList.add("open")
    setTimeout(() => inp.focus(), 200)
}

/* SUPABASE */
const SUPABASE_URL = "https://tscddgjkelnmlitzcxyg.supabase.co"
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRzY2RkZ2prZWxubWxpdHpjeHlnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM1NzY3OTIsImV4cCI6MjA4OTE1Mjc5Mn0.ClRzHXGwMqRAc_ZMCGxBKfRJ5L2HmKdGMpzeFc9Mva0"
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
let currentUser = ""
let currentMeasurementType = "order_split" // 'order_split' | 'whole_bundle'

/* ===== ORIGINAL BAG — đối chiếu tấm soạn lẻ với list gốc ===== */
let originalBag = null          // Map<"l×w", count còn lại = gốc - đã bán>
let originalKeys = null         // Set<"l×w"> — các size TỪNG có ở gốc (kể cả đã bán hết)
let originalTotalCount = 0      // Tổng tấm trong gốc
let originalSoldCount = 0       // Tổng tấm đã bán qua các đơn trước
function bagKey(l, w) { return l + "×" + w }
/* Trả về null (OK/im lặng), "not_in_original", hoặc "sold_out" */
function checkBoardAgainstBag(l, w) {
    if (!originalBag) return null // không có gốc → im lặng
    let key = bagKey(l, w)
    let wasInOriginal = originalKeys && originalKeys.has(key)
    if (!wasInOriginal) return "not_in_original" // size chưa bao giờ có ở gốc
    let used = boards.filter(b => b.l === l && b.w === w).length
    let remaining = originalBag.get(key) || 0
    if (remaining - used <= 0) return "sold_out" // có gốc nhưng đã hết
    return null
}
function getMismatchCount() {
    return boards.filter(b => b.mismatch).length
}

/* ===== DEVICE CODE — mã thiết bị do admin quản lý ===== */
const DEVICE_CODE_KEY = "wood_device_code_hash"
const DEVICE_CACHE_KEY = "wood_device_cache"
const DEVICE_CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000 // 7 ngày
const DEVICE_FN_URL = SUPABASE_URL + "/functions/v1/device-manage"
const DEVICE_SECRET = "gth-device-secret-2026"

async function sha256(text) {
    let data = new TextEncoder().encode(text)
    let buf = await crypto.subtle.digest("SHA-256", data)
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("")
}

function getDeviceCodeHash() { try { return localStorage.getItem(DEVICE_CODE_KEY) } catch { return null } }
function saveDeviceCodeHash(h) { try { localStorage.setItem(DEVICE_CODE_KEY, h) } catch {} }

function getCachedDevice() { try { return JSON.parse(localStorage.getItem(DEVICE_CACHE_KEY)) } catch { return null } }
function saveCachedDevice(status, id) { try { localStorage.setItem(DEVICE_CACHE_KEY, JSON.stringify({ status, id, checkedAt: Date.now() })) } catch {} }
function isCacheValid(c) { return c && c.checkedAt && (Date.now() - c.checkedAt < DEVICE_CACHE_MAX_AGE) }

async function getGeo() {
    try {
        let r = await fetch("http://ip-api.com/json/?fields=query,city,regionName,country", { signal: AbortSignal.timeout(3000) })
        let j = await r.json()
        return { ip: j.query || "", city: j.city || "", region: j.regionName || "", country: j.country || "" }
    } catch { return { ip: "", city: "", region: "", country: "" } }
}

async function verifyDeviceCode(codeHash) {
    let { data } = await sb.from("device_codes")
        .select("id, status").eq("code_hash", codeHash).eq("app_source", "wood-measure").maybeSingle()
    if (!data) return { status: "invalid" }
    return { status: data.status, id: data.id }
}

async function activateDeviceCode(codeHash) {
    let res = await fetch(DEVICE_FN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-device-secret": DEVICE_SECRET },
        body: JSON.stringify({ action: "activate_code", codeHash, appSource: "wood-measure", deviceInfo: { user_agent: navigator.userAgent }, activatedBy: "device" })
    })
    return await res.json()
}

async function logLogin(deviceCodeId, username) {
    let geo = await getGeo()
    sb.from("device_login_history").insert({
        device_code_id: deviceCodeId, username, app_source: "wood-measure",
        ip_address: geo.ip, city: geo.city, region: geo.region, country: geo.country, user_agent: navigator.userAgent
    }).then(() => {}).catch(() => {})
}

async function fetchRestrictionOn() {
    let { data } = await sb.from("device_settings").select("value").eq("key", "restriction_wood_measure").maybeSingle()
    return data?.value === true || data?.value === "true"
}

function showDeviceStatus(type) {
    let el = document.getElementById("deviceStatusMsg")
    let formEls = document.querySelectorAll("#accessInput, #accessBtn, .accessDesc")
    if (!el) return
    if (type === "blocked") {
        formEls.forEach(e => e.style.display = "none")
        el.style.display = "block"
        el.style.background = "#FEE2E2"
        el.style.border = "1px solid #EF4444"
        el.style.color = "#991B1B"
        el.innerHTML = "<b>Thiết bị chưa được kích hoạt</b><br>Liên hệ quản trị viên để nhập mã kích hoạt.<br><button onclick='retryAccess()' style='margin-top:10px;padding:8px 20px;border-radius:8px;border:none;background:#991B1B;color:#fff;font-weight:700;font-size:0.82rem;cursor:pointer'>Thử lại</button>"
    } else {
        el.style.display = "none"
        formEls.forEach(e => e.style.display = "")
    }
}

function retryAccess() {
    showDeviceStatus(null)
    document.getElementById("accessLoading").innerText = "Đang kiểm tra..."
    verifySavedAccess().finally(() => {
        document.getElementById("accessLoading").innerText = ""
    })
}

/** Kiểm tra mã thiết bị — trả về true nếu cho vào app */
async function checkDeviceCode(showBlockUI) {
    let restrictionOn = false
    try { restrictionOn = await Promise.race([fetchRestrictionOn(), new Promise((_, rej) => setTimeout(() => rej(), 3000))]) } catch {}
    if (!restrictionOn) return true

    // Restriction ON
    let savedHash = getDeviceCodeHash()
    if (!savedHash) {
        if (showBlockUI) showDeviceStatus("blocked")
        return false
    }

    try {
        let result = await Promise.race([verifyDeviceCode(savedHash), new Promise((_, rej) => setTimeout(() => rej(), 3000))])
        if (result.status === "active") {
            saveCachedDevice("active", result.id)
            return true
        }
        // Mã không còn hợp lệ
        localStorage.removeItem(DEVICE_CODE_KEY)
        localStorage.removeItem(DEVICE_CACHE_KEY)
        if (showBlockUI) showDeviceStatus("blocked")
        return false
    } catch {
        // Offline — dùng cache
        let cache = getCachedDevice()
        if (isCacheValid(cache) && cache.status === "active") return true
        if (showBlockUI) showDeviceStatus("blocked")
        return false
    }
}

/* ACCESS — v2: dùng Supabase */
const ACCESS_KEY = "woodAccessCode_v2"

async function validateAccessCode(code) {
    try {
        // Đọc device_codes (nguồn chính), khớp mã không phân biệt hoa thường, loại mã đã thu hồi
        let { data } = await sb.from("device_codes")
            .select("user_name, default_type, status")
            .ilike("code", code.trim())
            .eq("app_source", "wood-measure")
            .neq("status", "revoked")
            .limit(1)
        let row = data && data[0]
        if (row) {
            currentUser = row.user_name || ""
            currentMeasurementType = row.default_type || "order_split"
            updateMeasurementTypeUI()
            return true
        }
        return false
    } catch (e) {
        return false
    }
}

async function checkAccessCode() {
    let input = document.getElementById("accessInput")
    let btn = document.getElementById("accessBtn")
    let error = document.getElementById("accessError")
    let loading = document.getElementById("accessLoading")
    let code = input.value.trim()
    if (!code) { error.innerText = "Vui lòng nhập mã truy cập"; return }
    btn.disabled = true
    loading.innerText = "Đang kiểm tra..."
    error.innerText = ""
    showDeviceStatus(null)

    let ok = await validateAccessCode(code)
    if (!ok) {
        btn.disabled = false; loading.innerText = ""
        error.innerText = "Mã không hợp lệ"
        if (navigator.vibrate) navigator.vibrate(200)
        input.focus()
        return
    }

    // Access code hợp lệ → migrate ngầm: hash access code làm device code
    let codeHash = await sha256(code.toLowerCase().trim())
    let savedHash = getDeviceCodeHash()
    if (!savedHash) {
        // Thiết bị chưa có device code → tự gán từ access code (migrate ngầm)
        saveDeviceCodeHash(codeHash)
        // Kích hoạt nếu chưa active
        activateDeviceCode(codeHash).catch(() => {})
    }

    // Device code check
    let deviceOk = await checkDeviceCode(true)
    btn.disabled = false; loading.innerText = ""
    if (deviceOk) {
        localStorage.setItem(ACCESS_KEY, JSON.stringify({ code: code.toLowerCase().trim(), user: currentUser, defaultType: currentMeasurementType }))
        document.getElementById("accessScreen").style.display = "none"
        // Ghi lịch sử
        let hash = getDeviceCodeHash()
        if (hash) verifyDeviceCode(hash).then(r => { if (r.id) logLogin(r.id, currentUser) }).catch(() => {})
    }
}

async function verifySavedAccess() {
    let raw = localStorage.getItem(ACCESS_KEY)
    if (!raw) {
        document.getElementById("accessScreen").style.display = "flex"
        setTimeout(() => accessInput.focus(), 200)
        return
    }
    try {
        let saved = JSON.parse(raw)
        // Validate access code (online) or fallback (offline)
        let ok = false
        try { ok = await Promise.race([validateAccessCode(saved.code), new Promise((_, rej) => setTimeout(() => rej(), 3000))]) } catch {
            currentUser = saved.user || ""
            currentMeasurementType = saved.defaultType || "order_split"
            ok = true
        }
        if (!ok) {
            localStorage.removeItem(ACCESS_KEY)
            document.getElementById("accessScreen").style.display = "flex"
            setTimeout(() => accessInput.focus(), 200)
            return
        }

        // Migrate ngầm: nếu chưa có device code hash → tạo từ access code
        if (!getDeviceCodeHash()) {
            let codeHash = await sha256(saved.code)
            saveDeviceCodeHash(codeHash)
            activateDeviceCode(codeHash).catch(() => {})
        }

        // Device code check
        let deviceOk = await checkDeviceCode(true)
        if (deviceOk) {
            document.getElementById("accessScreen").style.display = "none"
            // Ghi lịch sử
            let hash = getDeviceCodeHash()
            if (hash) verifyDeviceCode(hash).then(r => { if (r.id) logLogin(r.id, currentUser) }).catch(() => {})
        } else {
            document.getElementById("accessScreen").style.display = "flex"
        }
    } catch (e) {
        localStorage.removeItem(ACCESS_KEY)
        document.getElementById("accessScreen").style.display = "flex"
        setTimeout(() => accessInput.focus(), 200)
    }
}

/* WOOD TYPE PICKER — load danh sách gỗ từ DB */
async function loadWoodTypes() {
    try {
        let { data, error: e1 } = await sb.from("wood_types").select("id, name, product_form").order("name")
        if (e1) console.log("wood_types err:", e1.message)
        if (data && data.length) woodTypeList = data.map(w => ({ id: w.id, name: w.name, productForm: w.product_form || "" }))
        /* Cấu hình per-wood: chất lượng + loại gỗ có thuộc tính dong cạnh (NK cần dong) */
        let { data: cfgRows, error: e2 } = await sb.from("wood_config")
            .select("wood_id, attr_id, selected_values").in("attr_id", ["quality", "edging"])
        if (e2) { console.log("wood_config err:", e2.message); return }
        if (!cfgRows || !cfgRows.length) return // mạng chập / trả rỗng → giữ cfgLoaded=false để tự tải lại
        edgingWoodSet = new Set()
        qualityMap = {}
        cfgRows.forEach(r => {
            if (r.attr_id === "edging") edgingWoodSet.add(r.wood_id)
            if (r.attr_id === "quality") qualityMap[r.wood_id] = (r.selected_values || "").split(",").map(s => s.trim()).filter(Boolean)
        })
        cfgLoaded = true
        renderWoodTypeDropdown()
    } catch (e) { console.log("loadWoodTypes err:", e.message || e) }
}

/* Tự phục hồi: mở app lúc mạng chập → cấu hình chưa tải được thì tải lại khi cần dùng */
async function ensureCfgLoaded() {
    if (cfgLoaded) return
    if (!cfgLoadingPromise) cfgLoadingPromise = loadWoodTypes().finally(() => { cfgLoadingPromise = null })
    await cfgLoadingPromise
}

/* Kiện nguyên (mã mới nhập kho): chỉ cho gỗ xẻ sấy trong nước (processed)
   + gỗ NK có cấu hình dong cạnh (tần bì NK, beech NK, sồi đỏ/trắng NK Âu).
   Data-driven: thêm loại gỗ xẻ sấy mới / bật edging cho gỗ NK khác → tự xuất hiện. */
function allowedWoodsForWhole() {
    return woodTypeList.filter(w => w.productForm === "processed" || edgingWoodSet.has(w.id))
}

function renderWoodTypeDropdown() {
    // stub — suggest list updates on input/focus
}

function selectWoodType(id, name) {
    selectedWoodId = id
    woodType.value = name.toUpperCase()
    hideWoodSuggest()
    /* Kiện nguyên: đổi loại gỗ → chất lượng cũ không thuộc cấu hình loại mới thì xóa */
    if (currentMeasurementType === "whole_bundle" && quality.value.trim()) {
        let qList = qualityMap[id] || []
        if (!qList.some(q => q.toLowerCase() === quality.value.trim().toLowerCase())) quality.value = ""
    }
    saveState()
}

async function showWoodSuggest() {
    if (currentMeasurementType === "whole_bundle" && !cfgLoaded) {
        await ensureCfgLoaded() // thiếu cấu hình → danh sách lọc sẽ thiếu gỗ NK dong cạnh
    }
    updateWoodSuggest(woodType.value)
}

function onWoodTypeInput(val) {
    selectedWoodId = "" // clear selection khi user gõ tay
    updateWoodSuggest(val)
}

function updateWoodSuggest(query) {
    let container = document.getElementById("woodSuggestList")
    if (!container) return
    container.innerHTML = ""
    let q = (query || "").toLowerCase().trim()
    /* Kiện nguyên: chỉ hiện gỗ xẻ sấy + NK cần dong cạnh; Soạn lẻ: tất cả */
    let base = currentMeasurementType === "whole_bundle" ? allowedWoodsForWhole() : woodTypeList
    let filtered = q ? base.filter(w => w.name.toLowerCase().includes(q) || w.id.toLowerCase().includes(q)) : base
    if (!filtered.length) {
        container.classList.remove("open")
        return
    }
    filtered.forEach(w => {
        let item = document.createElement("div")
        item.className = "woodSuggestItem" + (selectedWoodId === w.id ? " active" : "")
        item.innerText = w.name
        item.onmousedown = function (e) { e.preventDefault() } // prevent blur
        item.onclick = function () { selectWoodType(w.id, w.name) }
        container.appendChild(item)
    })
    container.classList.add("open")
}

function hideWoodSuggest() {
    let container = document.getElementById("woodSuggestList")
    if (container) container.classList.remove("open")
}

/* QUALITY PICKER — kiện nguyên: chọn từ chất lượng cấu hình theo loại gỗ */
function onQualityInput(el) {
    if (currentMeasurementType === "order_split") {
        el.value = el.value.toUpperCase() // soạn lẻ: giữ hành vi cũ (gõ tay, viết hoa)
        return
    }
    updateQualitySuggest(el.value)
}

async function showQualitySuggest() {
    if (currentMeasurementType !== "whole_bundle") return
    if (!cfgLoaded) await ensureCfgLoaded()
    updateQualitySuggest(quality.value)
}

function updateQualitySuggest(query) {
    let container = document.getElementById("qualitySuggestList")
    if (!container) return
    container.innerHTML = ""
    let qList = qualityMap[selectedWoodId] || []
    if (!selectedWoodId || !qList.length) {
        let hint = document.createElement("div")
        hint.className = "woodSuggestItem"
        hint.style.color = "#92400E"
        hint.innerText = !selectedWoodId ? "Chọn loại gỗ trước"
            : (!cfgLoaded ? "Không tải được cấu hình — kiểm tra mạng, thử lại" : "Loại gỗ chưa cấu hình chất lượng — báo admin")
        container.appendChild(hint)
        container.classList.add("open")
        return
    }
    let q = (query || "").toLowerCase().trim()
    let filtered = q ? qList.filter(v => v.toLowerCase().includes(q)) : qList
    if (!filtered.length) filtered = qList // gõ lạ vẫn hiện đủ danh sách để chọn lại
    filtered.forEach(v => {
        let item = document.createElement("div")
        item.className = "woodSuggestItem" + (quality.value.trim().toLowerCase() === v.toLowerCase() ? " active" : "")
        item.innerText = v
        item.onmousedown = function (e) { e.preventDefault() }
        item.onclick = function () {
            quality.value = v // giữ đúng case cấu hình ("Đẹp" không thành "ĐẸP") — khớp SKU
            hideQualitySuggest()
            saveState()
        }
        container.appendChild(item)
    })
    container.classList.add("open")
}

function hideQualitySuggest() {
    let container = document.getElementById("qualitySuggestList")
    if (container) container.classList.remove("open")
}

// Ẩn suggest khi blur (trừ khi click vào item)
document.addEventListener("click", function (e) {
    if (!e.target.closest("#woodType") && !e.target.closest("#woodSuggestList")) {
        hideWoodSuggest()
    }
    if (!e.target.closest("#quality") && !e.target.closest("#qualitySuggestList")) {
        hideQualitySuggest()
    }
})

/* SYNC lên hệ thống */
function calcVolume() {
    // Excel-compat (khớp Lý lịch gỗ cũ) — group by length, ROUNDDOWN per length, sum, /10000
    return calcVolumeFromBoards(boards, thickness.value)
}

/* Đồng bộ phiếu đo — ca A1088 31/10/2026: phiếu 17 tấm KHÔNG lên hệ thống dù ảnh vẫn gửi Zalo được
   (Zalo tự giữ tin gửi sau, còn app chỉ gửi 1 lần, lỗi là mất; lý do chỉ hiện toast 4 giây).
   Nay: mỗi lần gửi tối đa SYNC_TIMEOUT_MS, lỗi mạng thì thử lại; vẫn lỗi → xếp hàng trong máy,
   tự gửi lại khi có mạng / mở app / mỗi phút, và có thanh "phiếu chưa gửi" để bấm gửi lại. */
const SYNC_TIMEOUT_MS = 10000
const SYNC_RETRY_DELAYS = [2000, 5000] // thử tối đa 3 lần
const SYNC_QUEUE_KEY = "woodSyncQueue"

// Chụp phiếu đang mở thành dòng bundle_measurements (giữ nguyên để gửi lại đúng cái đã chia sẻ)
function buildSyncRow() {
    return {
        session_id: currentSessionId,
        bundle_code: bundle.value.trim(),
        wood_type: woodType.value.trim(),
        wood_id: selectedWoodId || null,
        thickness: parseFloat(thickness.value) || 0,
        quality: quality.value.trim(),
        boards: boards,
        board_count: boards.length,
        volume: calcVolume(),
        measured_by: currentUser,
        measurement_type: currentMeasurementType,
        bundle_check: document.getElementById("bundleStatus").value || "-",
        mismatch_count: getMismatchCount(),
        // PA3 (chụp lượt, chỉ kiện nguyên) phải qua thủ kho duyệt — DB cũng chặn "chờ duyệt" cho soạn lẻ
        status: laChupLuot() ? "chờ duyệt" : "chờ gán",
        cach_do: laChupLuot() ? "chup" : inputMode === "grid" ? "luoi" : "phim",
        deleted: false
    }
}

// So 2 danh sách tấm theo dài × rộng (không tính thứ tự / lượt đo)
function sameBoards(a, b) {
    let key = list => (Array.isArray(list) ? list : []).map(x => x.l + "x" + x.w).sort().join(",")
    return key(a) === key(b)
}

function isNetworkError(msg) {
    return !navigator.onLine || /fetch|network|load failed|abort|timeout|timed out|connection/i.test(msg || "")
}

// Gửi 1 lần. kind: "net" (mạng — nên thử lại) | "blocked" (guard từ chối — KHÔNG gửi lại) | "db" (lỗi hệ thống)
async function pushMeasurementRow(row) {
    let ctl = new AbortController()
    let timer = setTimeout(() => ctl.abort(), SYNC_TIMEOUT_MS)
    try {
        // Phiếu đã gán vào đơn / đã bị vô hiệu thì KHÔNG được ghi đè — bug A2037 25/07/2026:
        // chia sẻ lại phiên cũ upsert ép status về "chờ gán" → phiếu đã bán quay lại pool
        // chờ gán (không hoàn kho, không dấu vết) → nguy cơ gán bán lần 2
        let { data: existing, error: exErr } = await sb.from("bundle_measurements")
            .select("id, status, deleted, order_id, boards").eq("session_id", row.session_id)
            .abortSignal(ctl.signal).maybeSingle()
        if (exErr) return { ok: false, kind: isNetworkError(exErr.message) ? "net" : "db", reason: exErr.message }
        // Phiên bị khoá: danh sách GIỐNG HỆT phiếu trên hệ thống (chỉ chia sẻ lại ảnh) → unchanged, không
        // được đề nghị tách (tách = phiếu trùng → nguy cơ bán 2 lần); CÓ sửa → splittable (splitToNewSession)
        if (existing) {
            let unchanged = sameBoards(existing.boards, row.boards)
            if (row.status === "chờ duyệt") {
                if (existing.status === "chờ gán" || existing.status === "đã gán") {
                    return { ok: false, kind: "blocked", assigned: true, unchanged, splittable: false, short: "thủ kho đã duyệt", reason: unchanged ? "Thủ kho đã duyệt phiếu này" : "Thủ kho đã duyệt phiếu này — muốn sửa thì báo thủ kho xoá phiếu cũ trước" }
                }
                // "chờ duyệt" / "trả lại" → gửi lại bình thường (sửa xong theo lý do trả lại)
            } else if (existing.status === "chờ duyệt" || existing.status === "trả lại") {
                return { ok: false, kind: "blocked", unchanged, splittable: false, short: "phiếu chụp lượt", reason: "Phiếu này là phiếu chụp lượt — gửi bằng nút Gửi thủ kho duyệt" }
            } else if (existing.status !== "chờ gán") {
                return { ok: false, kind: "blocked", assigned: true, unchanged, splittable: !unchanged, short: "phiếu đã gán đơn", reason: "Phiếu này đã nằm trong đơn hàng, không sửa được nữa" }
            }
            if (existing.deleted && existing.order_id) {
                return { ok: false, kind: "blocked", unchanged, splittable: !unchanged, short: "phiếu đã bị vô hiệu", reason: "Phiếu này đã bị vô hiệu trên hệ thống" }
            }
            // Phiếu "chờ gán" chưa dính đơn (kể cả bị xóa nhầm khỏi pool) → cho gửi lại bình thường
        }
        // session_id unique per kiện (tạo 1 lần khi startMeasure, reset khi "Kiện mới")
        // Cùng session chia sẻ lại → upsert update (cập nhật số tấm/khối lượng)
        // Khác session cùng mã kiện → tạo record mới (soạn lẻ cho khách khác)
        let { error } = await sb.from("bundle_measurements")
            .upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: "session_id" })
            .abortSignal(ctl.signal)
        if (error) return { ok: false, kind: isNetworkError(error.message) ? "net" : "db", reason: error.message }
        markSessionSynced(row.session_id)
        return { ok: true }
    } catch (e) {
        return { ok: false, kind: "net", reason: e.message || "Lỗi kết nối" }
    } finally {
        clearTimeout(timer)
    }
}

async function syncToSystem() {
    if (!currentUser) return { ok: false, kind: "blocked", short: "chưa đăng nhập", reason: "Chưa đăng nhập (thiếu tên người đo)" }
    // Chụp lượt (phương án C): gửi được khi máy CHƯA đọc xong — thủ kho soát số; chupLyDoChuaGui chặn khi chưa có ảnh
    if (!currentSessionId || (boards.length === 0 && !laChupLuot())) return { ok: false, kind: "blocked", short: "chưa có dữ liệu", reason: "Chưa có dữ liệu để đồng bộ" }
    if (laChupLuot() && typeof chupLyDoChuaGui === "function") {
        let lyDo = chupLyDoChuaGui()
        if (lyDo) return { ok: false, kind: "blocked", short: "chưa soát xong", reason: lyDo }
    }
    let row = buildSyncRow()
    let res
    for (let i = 0; ; i++) {
        res = await pushMeasurementRow(row)
        if (res.ok || res.kind !== "net" || i >= SYNC_RETRY_DELAYS.length) break
        await new Promise(r => setTimeout(r, SYNC_RETRY_DELAYS[i]))
    }
    if (res.ok || res.kind === "blocked") {
        dequeueSync(row.session_id)
    } else {
        enqueueSync(row)
        res.queued = true
    }
    return res
}

/* Sửa phiên đã gán đơn — ca A1088 31/10/2026: phiếu 45 tấm đã gán đơn, thợ KHÔNG bấm "Kiện mới"
   mà xoá tấm trên chính phiên đó còn 17 tấm rồi chia sẻ → guard chặn, phiếu 17 tấm không lên
   hệ thống, bán hàng không thấy. Nay: (1) sửa tấm trên phiên đã từng gửi → hỏi hệ thống, nếu đã
   gán đơn thì báo ngay + đề nghị tách phiếu mới; (2) chia sẻ bị guard chặn → hỏi tách phiếu mới.
   Tách = cấp session_id mới → phiếu "chờ gán" mới, phiếu cũ trên đơn giữ nguyên (bán hàng tự xử lý). */
const SYNCED_SESSIONS_KEY = "woodSyncedSessions"
function getSyncedSessions() {
    try { return JSON.parse(localStorage.getItem(SYNCED_SESSIONS_KEY)) || [] } catch { return [] }
}
function markSessionSynced(sid) {
    let list = getSyncedSessions().filter(x => x !== sid)
    list.push(sid)
    try { localStorage.setItem(SYNCED_SESSIONS_KEY, JSON.stringify(list.slice(-50))) } catch {}
}

function splitToNewSession() {
    let oldSid = currentSessionId
    currentSessionId = Date.now()
    leHetOkCount = -1
    saveState()
    saveCurrentSession()
    restoreSavedFromServer(oldSid)
}

// saveState tự ghi danh sách đang sửa vào lịch sử phiên cũ → trước khi tách, mục lịch sử cũ đã bị
// ghi đè (VD 45 → 17 tấm). Lấy lại bản trên hệ thống (bản đã gán đơn) trả về cho mục lịch sử cũ.
async function restoreSavedFromServer(sid) {
    try {
        let { data } = await sb.from("bundle_measurements").select("boards").eq("session_id", sid).maybeSingle()
        if (!Array.isArray(data?.boards) || !data.boards.length) return
        let lists = getSavedLists()
        let s = lists.find(x => x.id === sid)
        if (!s) return
        s.boards = data.boards
        s.currentTurn = Math.max(1, ...data.boards.map(b => b.turn || 1))
        saveLists(lists)
    } catch {}
}

// Promise hoá confirm modal: true = Xác nhận, false = Hủy
function confirmAsync(title, desc) {
    return new Promise(resolve => {
        let cancelBtn = document.querySelector("#confirmModal .btnCancel")
        let prev = cancelBtn.onclick
        cancelBtn.onclick = () => { cancelBtn.onclick = prev; closeConfirm(); resolve(false) }
        showConfirm(title, desc, () => { cancelBtn.onclick = prev; resolve(true) })
    })
}

let lockCheckAt = {} // session_id → lần hỏi hệ thống gần nhất (ms)
let lockWarnedSid = null // đã cảnh báo + thợ chọn Hủy → không hỏi lại phiên này
async function checkEditOnLockedSession() {
    let sid = currentSessionId
    // Chỉ phiên đã từng gửi lên mới có thể bị gán → phiên đo mới không tốn request nào
    if (!sid || sid === lockWarnedSid || !getSyncedSessions().includes(sid)) return
    if (Date.now() - (lockCheckAt[sid] || 0) < 60000) return
    lockCheckAt[sid] = Date.now()
    try {
        let { data } = await sb.from("bundle_measurements")
            .select("status, deleted, order_id, board_count").eq("session_id", sid).maybeSingle()
        let locked = data && (data.status !== "chờ gán" || (data.deleted && data.order_id))
        if (!locked || sid !== currentSessionId) return
        let ok = await confirmAsync(
            "Phiếu này đã gán vào đơn",
            "Phiếu kiện " + bundle.value.trim() + " (" + data.board_count + " tấm) đã được gán vào đơn hàng — sửa ở đây sẽ KHÔNG cập nhật được đơn.\n\n" +
            "Xác nhận = tách danh sách đang sửa thành PHIẾU MỚI (phiếu cũ trên đơn giữ nguyên).\n" +
            "Hủy = để nguyên (khi chia sẻ app sẽ hỏi lại)."
        )
        if (ok) {
            splitToNewSession()
            showToast("Đã tách thành phiếu mới — chia sẻ để gửi lên hệ thống", "success", 4000)
        } else {
            lockWarnedSid = sid
        }
    } catch {}
}

/* Hàng đợi phiếu chưa gửi được (localStorage, 1 phiếu/session — bản mới thay bản cũ) */
function getSyncQueue() {
    try { return JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY)) || [] } catch { return [] }
}
function setSyncQueue(q) {
    try { localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(q)) } catch {}
    renderSyncQueueBar()
}
function enqueueSync(row) {
    let q = getSyncQueue().filter(x => x.row.session_id !== row.session_id)
    q.push({ row, queuedAt: Date.now() })
    setSyncQueue(q)
}
function dequeueSync(sessionId) {
    let q = getSyncQueue()
    if (q.some(x => x.row.session_id === sessionId)) setSyncQueue(q.filter(x => x.row.session_id !== sessionId))
}

let syncFlushing = false
async function flushSyncQueue(manual) {
    if (syncFlushing) return
    let q = getSyncQueue()
    if (!q.length) return
    syncFlushing = true
    renderSyncQueueBar()
    let sent = 0, blocked = [], lastErr = ""
    try {
        for (let item of q) {
            let res = await pushMeasurementRow(item.row)
            if (res.ok) { sent++; dequeueSync(item.row.session_id) }
            else if (res.kind === "blocked") { if (!res.unchanged) blocked.push(item.row.bundle_code); dequeueSync(item.row.session_id) }
            else lastErr = res.reason
        }
    } finally {
        syncFlushing = false
        renderSyncQueueBar()
    }
    if (sent) showToast("Đã gửi bù " + sent + " phiếu lên hệ thống ✓", "success")
    if (blocked.length) showToast("Bỏ phiếu " + blocked.join(", ") + ": đã gán đơn / bị vô hiệu trên hệ thống", "warning", 5000)
    else if (manual && lastErr) showToast("⚠ Vẫn chưa gửi được: " + lastErr, "error", 5000)
}

function renderSyncQueueBar() {
    let q = getSyncQueue()
    document.querySelectorAll(".syncQueueBar").forEach(el => {
        el.style.display = q.length ? "" : "none"
        el.innerText = syncFlushing
            ? "⏳ Đang gửi lại " + q.length + " phiếu..."
            : "⚠ " + q.length + " phiếu chưa lên hệ thống (" + q.map(x => x.row.bundle_code).join(", ") + ") — bấm để gửi lại"
    })
}

function initSyncQueue() {
    // Thanh báo ngay dưới header của mọi màn
    document.querySelectorAll(".screen > .header").forEach(h => {
        let bar = document.createElement("div")
        bar.className = "syncQueueBar"
        bar.style.display = "none"
        bar.onclick = () => flushSyncQueue(true)
        h.insertAdjacentElement("afterend", bar)
    })
    renderSyncQueueBar()
    window.addEventListener("online", () => flushSyncQueue(false))
    setInterval(() => flushSyncQueue(false), 60000)
    flushSyncQueue(false)
}

/* Measurement type toggle */
function updateMeasurementTypeUI() {
    let chk = document.getElementById("measureTypeCheck")
    let labelNK = document.querySelector("#measureTypeCheck")?.parentElement?.previousElementSibling
    let labelSL = document.querySelector("#measureTypeCheck")?.parentElement?.nextElementSibling
    if (!chk) return
    let isWhole = currentMeasurementType === "whole_bundle"
    chk.checked = !isWhole
    if (labelNK) labelNK.style.color = isWhole ? "#3D2010" : "#9A8878"
    if (labelNK) labelNK.style.fontWeight = isWhole ? "700" : "500"
    if (labelSL) labelSL.style.color = !isWhole ? "#3D2010" : "#9A8878"
    if (labelSL) labelSL.style.fontWeight = !isWhole ? "700" : "500"
    // Ẩn/hiện dropdown tình trạng kiện: chỉ hiện khi soạn lẻ
    let bs = document.getElementById("bundleStatus")
    if (bs) {
        bs.style.display = isWhole ? "none" : ""
        if (isWhole) bs.value = "-"
    }
    renderInputModeSetup()
}
function onMeasureTypeToggle() {
    let chk = document.getElementById("measureTypeCheck")
    let newType = chk.checked ? "order_split" : "whole_bundle"
    let isWhole = newType === "whole_bundle"
    let label = isWhole ? "Kiện nguyên (nhập kho)" : "Soạn lẻ (đơn hàng)"
    let keyword = isWhole ? "nguyên" : "lẻ"
    // revert toggle ngay, chỉ apply khi confirm thành công
    chk.checked = !chk.checked
    showConfirmWithInput(
        "Đổi loại kiện",
        'Chuyển sang: ' + label + '\nNhập "' + keyword + '" để xác nhận.',
        keyword,
        keyword,
        function () {
            currentMeasurementType = newType
            updateMeasurementTypeUI()
            saveState()
        }
    )
}

/* Load list gốc (từ wood_bundles.raw_measurements.boards) + tấm đã bán → bag còn lại */
async function loadOriginalBag(bundleCode) {
    originalBag = null
    originalKeys = null
    originalTotalCount = 0
    originalSoldCount = 0
    let bagEl = document.getElementById("bundleBagStatus")
    if (bagEl) bagEl.innerHTML = ""
    if (!bundleCode) return
    try {
        /* Lấy list gốc từ wood_bundles (raw_measurements.boards) */
        let { data: bundle } = await sb.from("wood_bundles")
            .select("id, raw_measurements")
            .eq("bundle_code", bundleCode)
            .limit(1)
            .maybeSingle()
        let gốcBoards = bundle?.raw_measurements?.boards
        if (!Array.isArray(gốcBoards) || gốcBoards.length === 0) return
        /* Lấy tất cả bundle_measurements đã gán cho bundle này (cả order_split + whole_bundle khi đem bán) */
        let { data: đã } = await sb.from("bundle_measurements")
            .select("boards")
            .eq("bundle_id", bundle.id)
            .eq("status", "đã gán")
            .eq("deleted", false)
            .not("order_id", "is", null)
        let bag = new Map()
        let keys = new Set()
        gốcBoards.forEach(b => {
            let k = bagKey(b.l, b.w)
            bag.set(k, (bag.get(k) || 0) + 1)
            keys.add(k)
        })
        originalTotalCount = gốcBoards.length
        ;(đã || []).forEach(row => {
            ;(row.boards || []).forEach(b => {
                let k = bagKey(b.l, b.w)
                bag.set(k, (bag.get(k) || 0) - 1)
                originalSoldCount++
            })
        })
        originalBag = bag
        originalKeys = keys
        renderBagStatus()
    } catch (e) {
        /* im lặng — không có gốc thì thôi */
    }
}

function renderBagStatus() {
    let bagEl = document.getElementById("bundleBagStatus")
    if (!bagEl) return
    if (!originalBag) { bagEl.innerHTML = ""; return }
    let remaining = originalTotalCount - originalSoldCount
    if (remaining <= 0) {
        bagEl.innerHTML = "<span style='color:#92400E;font-weight:600'>⚠ Kiện gốc đã bán hết " + originalSoldCount + "/" + originalTotalCount + " tấm — tấm đo thêm sẽ báo không khớp</span>"
    } else {
        let soldMsg = originalSoldCount > 0 ? " (đã bán " + originalSoldCount + " tấm)" : ""
        bagEl.innerHTML = "<span style='color:#1E5C38;font-weight:600'>📦 Kiện gốc " + originalTotalCount + " tấm · còn " + remaining + " tấm" + soldMsg + "</span>"
    }
}

/* ===== FB-0012: cảnh báo "Lẻ hết" khi kho vẫn còn tấm ===== */
// leHetOkCount = boards.length tại lúc "Lẻ hết" được xác nhận/kiểm tra hợp lệ. Khớp số tấm hiện
// tại thì khỏi hỏi lại; số tấm đổi (thêm/bớt) → không khớp → hỏi lại ở lưới an toàn lúc Chia sẻ.
let leHetOkCount = -1

// Tồn kho gốc CÒN LẠI sau khi trừ số tấm đang soạn. Trả số (>0 = còn tấm) hoặc null (không rõ tồn).
// Chưa nạp list gốc (F5 / mở từ Lịch sử) → nạp lại loadOriginalBag theo mã kiện đang nhập.
async function leHetRemainingAfter() {
    if (originalTotalCount === 0) {
        let el = document.getElementById("bundle")
        let code = el ? el.value.trim() : ""
        if (code) { try { await loadOriginalBag(code) } catch (e) { } }
    }
    if (originalTotalCount === 0) return null
    return (originalTotalCount - originalSoldCount) - boards.length
}

// Chọn ô tình trạng kiện (chỉ order_split). "Lẻ hết" mà kho còn tấm → cảnh báo ngay tại chỗ.
// Tạm lùi ô về "Kiện lẻ" (an toàn) rồi hỏi; Xác nhận mới đặt lại "Lẻ hết" (Hủy → giữ "Kiện lẻ").
async function onBundleStatusChange() {
    let sel = document.getElementById("bundleStatus")
    if (!sel) return
    if (currentMeasurementType !== "order_split" || sel.value !== "Lẻ hết") { saveState(); return }
    let remain = await leHetRemainingAfter()
    if (remain !== null && remain > 0) {
        sel.value = "Kiện lẻ"
        saveState()
        showConfirm(
            "Kiểm tra 'Lẻ hết'",
            "Sau khi trừ " + boards.length + " tấm vừa soạn, kho vẫn còn " + remain + " tấm. Nếu kiện đã hết thật, bấm Xác nhận để đặt 'Lẻ hết'. Nếu bấm nhầm, bấm Hủy để giữ 'Kiện lẻ'.",
            function () { sel.value = "Lẻ hết"; leHetOkCount = boards.length; saveState() }
        )
    } else {
        leHetOkCount = boards.length
        saveState()
    }
}

/* LOOKUP mã kiện NCC → auto-fill loại gỗ, dày, chất lượng */
let lastLookupCode = ""
async function lookupBundle() {
    let code = bundle.value.trim()
    if (!code || code === lastLookupCode) return
    if (currentMeasurementType === "whole_bundle") return // kiện nguyên không cần lookup
    lastLookupCode = code
    let statusEl = document.getElementById("bundleLookupStatus")
    statusEl.innerHTML = "<span style='color:#9A8878'>Đang tìm...</span>"
    try {
        /* Tìm theo bundle_code */
        let { data, error: e1 } = await sb.from("wood_bundles")
            .select("bundle_code, wood_id, attributes")
            .eq("bundle_code", code)
            .limit(1)
            .maybeSingle()
        if (e1) console.log("lookup err:", e1.message)
        if (data) {
            /* Lấy tên gỗ tiếng Việt từ wood_types */
            let wName = data.wood_id || ""
            try {
                let { data: wt } = await sb.from("wood_types").select("name").eq("id", data.wood_id).single()
                if (wt) wName = wt.name
            } catch (e2) {}
            let attrs = data.attributes || {}
            let thick = attrs.thickness || ""
            let qual = attrs.quality || ""
            if (wName) {
                woodType.value = wName.toUpperCase()
                selectedWoodId = data.wood_id || ""
                renderWoodTypeDropdown()
            }
            if (thick) {
                /* Thickness lưu dạng "2F" — lấy số trước ký tự F */
                let match = thick.match(/^([\d.]+)/)
                if (match) thickness.value = match[1]
                else thickness.value = thick
            }
            if (qual) quality.value = qual.toUpperCase()
            statusEl.innerHTML = "<span style='color:#1E5C38'>✓ " + wName + " · " + thick + " · " + qual + "</span>"
            saveState()
        } else {
            statusEl.innerHTML = "<span style='color:#92400E'>Không tìm thấy — nhập thủ công</span>"
        }
    } catch (e) {
        statusEl.innerHTML = "<span style='color:#92400E'>Không tìm thấy — nhập thủ công</span>"
    }
    /* Load list gốc của kiện để đối chiếu khi đo lẻ */
    if (currentMeasurementType === "order_split") {
        loadOriginalBag(code)
    }
}

/* STATE */
let boards = []
let selectedLength = null
let grid = 6
let currentTurn = 1
let lenMin = 20
let lenMax = 35
let widMin = 15
let widMax = 35
let woodUS = false
let currentSessionId = null
const MAX_SAVED_LISTS = 30
let woodTypeList = [] // [{id, name, productForm}] từ DB
let selectedWoodId = "" // wood_id đã chọn
let edgingWoodSet = new Set() // wood_id có cấu hình dong cạnh (NK cần dong)
let qualityMap = {} // wood_id → [chất lượng cấu hình]
let cfgLoaded = false // wood_config tải thành công chưa (false → ensureCfgLoaded tự tải lại)
let cfgLoadingPromise = null

/* LOCAL STORAGE */
function saveState() {
    let state = {
        boards: boards,
        currentTurn: currentTurn,
        grid: grid,
        lenMin: lenMin,
        lenMax: lenMax,
        widMin: widMin,
        widMax: widMax,
        woodUS: woodUS,
        bundle: bundle.value,
        woodType: woodType.value,
        thickness: thickness.value,
        quality: quality.value,
        sessionId: currentSessionId,
        measurementType: currentMeasurementType,
        woodId: selectedWoodId,
        bundleStatus: document.getElementById("bundleStatus")?.value || "-"
    }
    localStorage.setItem("woodMeasureState", JSON.stringify(state))
    /* Realtime sync vào saved lists */
    if (currentSessionId && boards.length > 0) {
        updateSavedSession()
    }
}
function loadState() {
    let raw = localStorage.getItem("woodMeasureState")
    if (!raw) return
    try {
        let state = JSON.parse(raw)
        boards = state.boards || []
        boards.forEach(b => {
            if (!b.turn) b.turn = 1
        })

        currentTurn = state.currentTurn || 1

        if (boards.length > 0) {
            currentTurn = Math.max(...boards.map(b => b.turn))
        }
        activeTurn = currentTurn
        grid = state.grid || 6
        lenMin = state.lenMin || 20
        lenMax = state.lenMax || 35
        widMin = state.widMin || 15
        widMax = state.widMax || 35
        woodUS = state.woodUS || false
        currentSessionId = state.sessionId || null
        bundle.value = state.bundle || ""
        woodType.value = state.woodType || ""
        thickness.value = state.thickness || ""
        quality.value = state.quality || ""
        document.getElementById("woodUS").checked = woodUS
        gridCount.innerText = grid
        if (state.measurementType) {
            currentMeasurementType = state.measurementType
            updateMeasurementTypeUI()
        }
        if (state.woodId) {
            selectedWoodId = state.woodId
            renderWoodTypeDropdown()
        }
        if (state.bundleStatus) {
            let sel = document.getElementById("bundleStatus")
            if (sel) sel.value = state.bundleStatus
        }
    } catch (e) { }
}

/* SAVED LISTS */
function getSavedLists() {
    try {
        return JSON.parse(localStorage.getItem("woodSavedLists")) || []
    } catch (e) { return [] }
}
function saveLists(lists) {
    localStorage.setItem("woodSavedLists", JSON.stringify(lists))
}

function buildSessionData() {
    return {
        id: currentSessionId || Date.now(),
        bundle: bundle.value,
        woodType: woodType.value,
        thickness: thickness.value,
        quality: quality.value,
        woodUS: woodUS,
        boards: boards,
        currentTurn: currentTurn,
        grid: grid,
        lenMin: lenMin,
        lenMax: lenMax,
        widMin: widMin,
        widMax: widMax,
        updatedAt: Date.now()
    }
}

function saveCurrentSession() {
    if (boards.length === 0) return
    if (!currentSessionId) currentSessionId = Date.now()
    let lists = getSavedLists()
    let idx = lists.findIndex(s => s.id === currentSessionId)
    let session = buildSessionData()
    if (idx >= 0) {
        lists[idx] = session
    } else {
        if (lists.length >= MAX_SAVED_LISTS) {
            lists.shift()
            showToast("Đã xóa list cũ nhất (tối đa " + MAX_SAVED_LISTS + ")", "warning")
        }
        lists.push(session)
    }
    saveLists(lists)
}

function updateSavedSession() {
    if (!currentSessionId) return
    let lists = getSavedLists()
    let idx = lists.findIndex(s => s.id === currentSessionId)
    if (idx >= 0) {
        lists[idx] = buildSessionData()
        saveLists(lists)
    }
}

function loadSession(id) {
    let lists = getSavedLists()
    let session = lists.find(s => s.id === id)
    if (!session) return
    boards = session.boards || []
    boards.forEach(b => { if (!b.turn) b.turn = 1 })
    currentTurn = session.currentTurn || 1
    if (boards.length > 0) {
        currentTurn = Math.max(...boards.map(b => b.turn))
    }
    activeTurn = currentTurn
    grid = session.grid || 6
    lenMin = session.lenMin || 20
    lenMax = session.lenMax || 35
    widMin = session.widMin || 15
    widMax = session.widMax || 35
    woodUS = session.woodUS || false
    currentSessionId = session.id
    bundle.value = session.bundle || ""
    woodType.value = session.woodType || ""
    thickness.value = session.thickness || ""
    quality.value = session.quality || ""
    document.getElementById("woodUS").checked = woodUS
    gridCount.innerText = grid
    updateHeader()
    rebuild()
    go("measure")
    updateSummary()
    renderList()
    saveState()
    closeSavedLists()
    showToast("Đã mở: " + (session.bundle || ""), "success")
}

function deleteSavedSession(id) {
    let lists = getSavedLists()
    lists = lists.filter(s => s.id !== id)
    saveLists(lists)
    if (currentSessionId === id) currentSessionId = null
    renderSavedLists()
}

function formatDate(ts) {
    let d = new Date(ts)
    return String(d.getDate()).padStart(2, "0") + "/" +
        String(d.getMonth() + 1).padStart(2, "0") + "/" +
        d.getFullYear() + " " +
        String(d.getHours()).padStart(2, "0") + ":" +
        String(d.getMinutes()).padStart(2, "0")
}

function showSavedLists() {
    renderSavedLists()
    document.getElementById("savedListsPanel").style.display = "block"
}

function closeSavedLists() {
    document.getElementById("savedListsPanel").style.display = "none"
}

function renderSavedLists() {
    let el = document.getElementById("savedListsContent")
    let lists = getSavedLists()
    if (lists.length === 0) {
        el.innerHTML = "<div style='color:#9A8878;font-size:13px;padding:8px 0'>Chưa có lịch sử</div>"
        return
    }
    let html = ""
    lists.slice().reverse().forEach(s => {
        let info = [s.bundle, s.woodType, s.thickness ? s.thickness + "F" : "", s.quality]
            .filter(v => v).join(" · ")
        let active = s.id === currentSessionId ? " savedListActive" : ""
        html += "<div class='savedListRow" + active + "'>"
        html += "<div class='savedListInfo' onclick='loadSession(" + s.id + ")'>"
        html += "<div class='savedListTitle'>" + (info || "Không tên") + "</div>"
        html += "<div class='savedListMeta'>" + s.boards.length + " tấm · " + formatDate(s.updatedAt) + "</div>"
        html += "</div>"
        html += "<button class='deleteBoardBtn' onclick='confirmDeleteSession(" + s.id + ")'>×</button>"
        html += "</div>"
    })
    el.innerHTML = html
}

function confirmDeleteSession(id) {
    showConfirm("Xóa lịch sử", "List này sẽ bị xóa vĩnh viễn.", function () {
        deleteSavedSession(id)
    })
}

/* NAV */
function go(screen) {
    document.querySelectorAll(".screen").forEach(s => {
        s.classList.remove("active")
    })
    document.getElementById(screen).classList.add("active")
    if (screen === "measure") applyInputModeUI()
}

/* SPEAK */
// Đọc qua noi() ở giongDoc.js: giọng máy nếu có tiếng Việt, không thì tiếng thu sẵn giọng Linh (v33)
function speakNumber(n) { noi([n]) }
function numberToVi(n) {
    const digits = [
        "không", "một", "hai", "ba", "bốn",
        "năm", "sáu", "bảy", "tám", "chín"
    ]
    function readInt(num) {
        if (num < 10) return digits[num]
        if (num == 10) return "mười"
        if (num < 20) {
            return "mười " + (num % 10 === 5 ? "lăm" : digits[num % 10]) // 15 = "mười lăm"
        }
        let tens = Math.floor(num / 10)
        let unit = num % 10
        if (unit == 0) return digits[tens] + " mươi"
        if (unit == 1) return digits[tens] + " mốt"
        return digits[tens] + " " + (unit === 5 ? "lăm" : digits[unit]) // 25 = "hai lăm" (user chốt 30-11)
    }
    let text = ""
    let s = n.toString()
    if (s.includes(".")) {
        let parts = s.split(".")
        text = readInt(parseInt(parts[0])) + " phẩy " +
            parts[1].split("").map(d => digits[d]).join(" ")
    } else {
        text = readInt(parseInt(s))
    }
    return text
}

/* GRID */
function gridMinus() { if (grid > 4) grid--; gridCount.innerText = grid; saveState() }
function gridPlus() { if (grid < 8) grid++; gridCount.innerText = grid; saveState() }

/* WOOD US */
function toggleWoodUS() {
    woodUS = document.getElementById("woodUS").checked
    if (woodUS) {
        lenMin = 22
        lenMax = 25
        widMin = 15
        widMax = 25
    } else {
        lenMin = 20
        lenMax = 35
        widMin = 15
        widMax = 35
    }
    saveState()
}

/* START */
async function startMeasure() {
    if (bundle.value.trim() == "") {
        alert("Vui lòng nhập mã kiện")
        bundle.focus()
        return
    }
    if (thickness.value.trim() == "") {
        alert("Vui lòng nhập độ dày")
        thickness.focus()
        return
    }
    if (isNaN(thickness.value)) {
        alert("Độ dày phải là số")
        thickness.focus()
        return
    }
    /* Kiện nguyên (mã mới nhập kho): chặn cứng loại gỗ + chất lượng theo cấu hình — tránh kiện lệch SKU */
    if (currentMeasurementType === "whole_bundle") {
        if (!cfgLoaded) await ensureCfgLoaded()
        if (!cfgLoaded) { alert("Chưa tải được cấu hình loại gỗ/chất lượng — kiểm tra mạng rồi thử lại"); return }
        let allowed = allowedWoodsForWhole()
        let w = allowed.find(x => x.id === selectedWoodId)
        if (!w) {
            /* Gõ tay đúng tên đầy đủ mà chưa click chọn → tự khớp */
            let typed = woodType.value.trim().toLowerCase()
            w = allowed.find(x => x.name.toLowerCase() === typed)
            if (w) selectedWoodId = w.id
        }
        if (!w) {
            if (!woodTypeList.length) { alert("Chưa tải được danh sách loại gỗ — kiểm tra mạng rồi thử lại"); return }
            alert("Kiện nguyên: chọn loại gỗ trong danh sách\n(gỗ xẻ sấy trong nước hoặc gỗ NK cần dong cạnh)")
            woodType.focus()
            return
        }
        let qList = qualityMap[selectedWoodId] || []
        let qNorm = qList.find(v => v.toLowerCase() === quality.value.trim().toLowerCase())
        if (!qNorm) {
            alert("Chất lượng phải chọn theo cấu hình " + w.name + ":\n" + (qList.join(", ") || "(loại gỗ chưa cấu hình chất lượng — báo admin)"))
            quality.focus()
            showQualitySuggest()
            return
        }
        quality.value = qNorm // chuẩn hóa đúng case cấu hình ("Đẹp", không phải "ĐẸP") — khớp SKU
    }
    if (!currentSessionId) currentSessionId = Date.now()
    updateHeader()
    rebuild()
    go("measure")
    updateSummary()
    renderList()
    saveState()
}

/* HEADER */
function updateHeader() {
    let info = [bundle.value, woodType.value, thickness.value + "F", quality.value]
        .filter(v => v != "")
        .join(" • ")
    headerInfo.innerText = info
}

/* EDIT RANGE — tap vào số min/max để nhập trực tiếp */
function getRangeVar(name) {
    if (name === "lenMin") return lenMin
    if (name === "lenMax") return lenMax
    if (name === "widMin") return widMin
    if (name === "widMax") return widMax
}
function setRangeVar(name, val) {
    if (name === "lenMin") lenMin = val
    else if (name === "lenMax") lenMax = val
    else if (name === "widMin") widMin = val
    else if (name === "widMax") widMax = val
}
function editRange(varName) {
    let labelEl = document.getElementById(varName + "Label")
    let currentVal = getRangeVar(varName)
    let input = document.createElement("input")
    input.type = "number"
    input.value = currentVal
    input.className = "rangeInput"
    input.id = varName + "Label"
    labelEl.replaceWith(input)
    input.focus()
    input.select()
    let applied = false
    function apply() {
        if (applied) return
        applied = true
        let val = parseInt(input.value)
        if (!isNaN(val) && val >= 0) {
            setRangeVar(varName, val)
        }
        rebuild()
        saveState()
    }
    input.onblur = apply
    input.onkeydown = function (e) {
        if (e.key === "Enter") { input.blur() }
    }
}

/* TAB STATE */
let lenActiveTab = "all"
let widActiveTab = "all"
const TAB_THRESHOLD = 24

/* BUILD GRID */
function rebuild() {
    setRangeLabel("lenMin", lenMin)
    setRangeLabel("lenMax", lenMax)
    setRangeLabel("widMin", widMin)
    setRangeLabel("widMax", widMax)
    createButtons()
    saveState()
}

function setRangeLabel(varName, value) {
    let el = document.getElementById(varName + "Label")
    if (!el || el.tagName === "INPUT") {
        let span = document.createElement("span")
        span.id = varName + "Label"
        span.className = "rangeVal"
        span.onclick = function () { editRange(varName) }
        span.innerText = value
        if (el) el.replaceWith(span)
    } else {
        el.innerText = value
    }
}

function buildValues(min, max, isUS) {
    let values = []
    for (let i = min; i <= max; i++) {
        values.push(i)
        if (isUS) {
            values.push(Number((i + 0.3).toFixed(1)))
            values.push(Number((i + 0.5).toFixed(1)))
            values.push(Number((i + 0.7).toFixed(1)))
        }
    }
    return values
}

function buildWidthValues(min, max, isUS) {
    let values = []
    for (let i = min; i <= max; i++) {
        values.push(i)
        if (isUS) {
            values.push(Number((i + 0.5).toFixed(1)))
        }
    }
    return values
}

function getDecadeTabs(values) {
    let decades = [...new Set(values.map(v => Math.floor(v / 10) * 10))]
    decades.sort((a, b) => a - b)
    return decades
}

function renderTabs(tabBarId, values, activeTab, onSelect) {
    let tabBar = document.getElementById(tabBarId)
    tabBar.innerHTML = ""
    if (values.length <= TAB_THRESHOLD) return
    let decades = getDecadeTabs(values)
    decades.forEach(d => {
        let btn = document.createElement("button")
        btn.className = "tabBtn" + (activeTab === d ? " activeTab" : "")
        btn.innerText = d + "s"
        btn.onclick = () => onSelect(d)
        tabBar.appendChild(btn)
    })
}

function createButtons() {
    lengthGrid.innerHTML = ""
    widthGrid.innerHTML = ""
    lengthGrid.style.gridTemplateColumns = "repeat(" + grid + ",1fr)"
    widthGrid.style.gridTemplateColumns = "repeat(" + grid + ",1fr)"

    /* Dài */
    let allLengths = buildValues(lenMin, lenMax, woodUS)
    renderTabs("lenTabs", allLengths, lenActiveTab, function (d) {
        lenActiveTab = d; createButtons()
    })
    let lengths = allLengths
    if (allLengths.length > TAB_THRESHOLD) {
        if (lenActiveTab === "all") lenActiveTab = getDecadeTabs(allLengths)[0]
        lengths = allLengths.filter(v => Math.floor(v / 10) * 10 === lenActiveTab)
    }

    lengths.forEach(v => {
        let b = document.createElement("button")
        b.innerText = v
        if (woodUS && Number.isInteger(v)) {
            b.classList.add("usWhole")
        }
        if (v === selectedLength) b.classList.add("selected")
        b.onclick = () => {
            speakNumber(v)
            selectedLength = v
            document.querySelectorAll("#lengthGrid button")
                .forEach(x => x.classList.remove("selected"))
            b.classList.add("selected")
            widthGrid.classList.remove("disabled")
        }
        lengthGrid.appendChild(b)
    })

    /* Rộng */
    let allWidths = buildWidthValues(widMin, widMax, woodUS)
    renderTabs("widTabs", allWidths, widActiveTab, function (d) {
        widActiveTab = d; createButtons()
    })
    let widths = allWidths
    if (allWidths.length > TAB_THRESHOLD) {
        if (widActiveTab === "all") widActiveTab = getDecadeTabs(allWidths)[0]
        widths = allWidths.filter(v => Math.floor(v / 10) * 10 === widActiveTab)
    }

    widths.forEach(v => {
        let b = document.createElement("button")
        b.innerText = v
        if (woodUS && Number.isInteger(v)) {
            b.classList.add("usWhole")
        }
        b.onclick = () => {
            if (selectedLength == null) return
            speakNumber(v)
            let l = selectedLength
            selectedLength = null
            document.querySelectorAll("#lengthGrid button")
                .forEach(x => x.classList.remove("selected"))
            widthGrid.classList.add("disabled")
            addBoard(l, v)
        }
        widthGrid.appendChild(b)
    })
}

/* THÊM 1 TẤM — dùng chung cho lưới nút + bàn phím số (cùng đối chiếu gốc, cùng lưu) */
function addBoard(l, w) {
    let mismatch = checkBoardAgainstBag(l, w)
    let newBoard = { l: l, w: w, turn: activeTurn }
    if (mismatch) newBoard.mismatch = mismatch
    boards.push(newBoard)
    checkEditOnLockedSession()
    if (mismatch) {
        let reason = mismatch === "not_in_original"
            ? "không có trong kiện gốc"
            : "đã bán hết"
        if (inputMode === "pad") {
            padCanhBao("⚠ " + padFmt(l) + " × " + padFmt(w) + " " + reason)
            if (navigator.vibrate) navigator.vibrate([120, 80, 120])
        } else {
            showToast("⚠ " + l + " × " + w + " " + reason, "warning")
            if (navigator.vibrate) navigator.vibrate(80)
        }
    }
    updateSummary()
    renderList(true)
    saveState()
    return newBoard
}

/* ═══════════ BÀN PHÍM SỐ (PA2, chốt 30-11-2026) ═══════════
   Gỗ thường gõ 4 số "DDRR" (3021 = dài 30 dm, rộng 21 cm); gỗ Mỹ 6 số "DDdRRr" (225185 = 22,5 × 18,5).
   Đủ số là tấm TỰ vào list (không nút Lưu), đọc "Dài …" rồi "Rộng …". Số sai không vào list.
   Bỏ tấm luôn qua hộp xác nhận. Lựa chọn cách đo + kiểu xem nhớ theo máy (localStorage). */
const INPUT_MODE_KEY = "woodInputMode"
const PAD_VIEW_KEY = "woodPadView"
let inputMode = (() => { try { return localStorage.getItem(INPUT_MODE_KEY) || "pad" } catch { return "pad" } })()
let padView = (() => { try { return localStorage.getItem(PAD_VIEW_KEY) || "cot" } catch { return "cot" } })()
let padBuf = ""
let padTimer = null
let padLastIndex = -1

function setInputMode(m) {
    if (m === "chup" && currentMeasurementType !== "whole_bundle") { showToast("Chụp lượt chỉ dùng cho Kiện nguyên", "warning"); return }
    if (m !== inputMode && (m === "chup" || inputMode === "chup") && boards.length > 0) {
        showToast("Kiện đang có " + boards.length + " tấm — bấm \"Kiện mới\" rồi mới đổi sang/khỏi Chụp lượt", "warning", 4000)
        return
    }
    inputMode = m
    try { localStorage.setItem(INPUT_MODE_KEY, m) } catch {}
    renderInputModeSetup()
}
/* PA3 chỉ cho kiện nguyên (user chốt 30-11-2026) */
function laChupLuot() { return inputMode === "chup" && currentMeasurementType === "whole_bundle" }
function renderInputModeSetup() {
    let isWhole = currentMeasurementType === "whole_bundle"
    // Soạn lẻ mà máy còn nhớ "Chụp lượt" → về bàn phím số (không lưu, đổi lại Kiện nguyên là chụp tiếp)
    let hien = inputMode === "chup" && !isWhole ? "pad" : inputMode
    let a = document.getElementById("cachDoPad"), b = document.getElementById("cachDoGrid"), c = document.getElementById("cachDoChup")
    if (a) a.classList.toggle("on", hien === "pad")
    if (b) b.classList.toggle("on", hien === "grid")
    if (c) { c.style.display = isWhole ? "" : "none"; c.classList.toggle("on", hien === "chup") }
    let gr = document.getElementById("gridCountRow")
    if (gr) gr.style.display = hien === "grid" ? "" : "none"
}
function applyInputModeUI() {
    let chup = laChupLuot()
    let pad = !chup && inputMode !== "grid"
    ;["gridLenCard", "gridWidCard", "gridListCard"].forEach(id => {
        let el = document.getElementById(id)
        if (el) el.style.display = pad || chup ? "none" : ""
    })
    let pc = document.getElementById("padCard")
    if (pc) pc.style.display = pad ? "" : "none"
    // v37: bàn phím số = màn KHÍT một màn hình (bàn phím dính đáy, danh sách co giãn) — chỉ khi màn đo đang mở
    document.getElementById("measure").classList.toggle("padMode", pad)
    padDoCao()
    let cc = document.getElementById("chupCard")
    if (cc) cc.style.display = chup ? "" : "none"
    // Chụp lượt: lượt do mỗi ảnh quyết định → ẩn ô chọn lượt + nút "+ Lượt"
    let ts = document.getElementById("turnSelect")
    if (ts && ts.parentElement) ts.parentElement.style.display = chup ? "none" : "flex"
    if (pad) { padBuf = ""; buildPadKeys(); renderPad(); renderPadView() }
    if (chup && typeof chupVao === "function") chupVao()
}
/* Chiều cao màn đo = chiều cao THẬT của khung nhìn (Safari co giãn thanh địa chỉ; 100vh của iOS tính cả phần bị che).
 * Đo bằng JS thay vì chỉ dùng dvh để chạy cả Android/Chrome cũ. */
function padDoCao() {
    let m = document.getElementById("measure")
    if (!m) return
    let h = (window.visualViewport && window.visualViewport.height) || window.innerHeight
    m.style.setProperty("--hm", Math.round(h) + "px")
}
window.addEventListener("resize", padDoCao)
window.addEventListener("orientationchange", () => setTimeout(padDoCao, 300))
if (window.visualViewport) window.visualViewport.addEventListener("resize", padDoCao)

function setPadView(v) {
    padView = v
    try { localStorage.setItem(PAD_VIEW_KEY, v) } catch {}
    renderPadView()
}
function padDigitsPer() { return woodUS ? 3 : 2 }

function buildPadKeys() {
    let el = document.getElementById("padKeys")
    if (!el || el.childElementCount) return
    ;["1", "2", "3", "4", "5", "6", "7", "8", "9", "undo", "0", "del"].forEach(k => {
        let b = document.createElement("button")
        b.type = "button"
        b.innerText = k === "del" ? "⌫" : k === "undo" ? "↶ Bỏ tấm" : k
        if (k.length > 1) b.className = "fn"
        b.onclick = () => onPadKey(k)
        el.appendChild(b)
    })
}
function padMsg(text, cls) {
    let m = document.getElementById("padMsg")
    if (!m) return
    m.innerText = text
    m.className = "padMsg" + (cls ? " " + cls : "")
}
function padFmt(v) { return String(v).replace(".", ",") }
function renderPad(state) {
    let n = padDigitsPer()
    function draw(id, s) {
        let h = ""
        for (let i = 0; i < n; i++) {
            if (woodUS && i === n - 1) h += "<i>,</i>"
            h += "<span class='" + (s[i] ? "f" : "") + "'>" + (s[i] || "") + "</span>"
        }
        document.getElementById(id).innerHTML = h
    }
    draw("padDai", padBuf.slice(0, n))
    draw("padRong", padBuf.slice(n))
    let bD = document.getElementById("padBoxDai"), bR = document.getElementById("padBoxRong")
    bD.className = "padBox" + (state ? " " + state : padBuf.length < n ? " act" : "")
    bR.className = "padBox" + (state ? " " + state : padBuf.length >= n ? " act" : "")
    if (!state) padMsg("") // v37: bỏ dòng nhắc "Gõ 4 số…" (user chốt 01-12) — ô đang gõ đã tô cam
}
function parsePad(s) {
    if (woodUS) return { l: parseFloat(s.slice(0, 2) + "." + s[2]), w: parseFloat(s.slice(3, 5) + "." + s[5]), dl: s[2], dw: s[5] }
    return { l: parseInt(s.slice(0, 2), 10), w: parseInt(s.slice(2, 4), 10) }
}
function checkPad(x) {
    if (x.l < 10 || x.l > 60) return "Dài " + padFmt(x.l) + " dm ngoài khoảng 10–60" // v40: có kiện 5,4 m (user 02-12)
    if (x.w < 7 || x.w > 70) return "Rộng " + padFmt(x.w) + " cm ngoài khoảng 7–70" // v40: rộng nhỏ nhất thực tế 7 cm (user 02-12)
    if (woodUS && "0357".indexOf(x.dl) < 0) return "Dài gỗ Mỹ chỉ lẻ ,0 ,3 ,5 ,7"
    if (woodUS && "05".indexOf(x.dw) < 0) return "Rộng gỗ Mỹ chỉ lẻ ,0 ,5"
    return ""
}
function onPadKey(k) {
    if (padTimer) { clearTimeout(padTimer); padTimer = null }
    let need = padDigitsPer() * 2
    if (k === "del") { padBuf = padBuf.slice(0, -1); renderPad(); return }
    if (k === "undo") {
        if (padBuf) { padBuf = ""; renderPad(); return }
        if (boards.length) confirmRemoveBoard(boards.length - 1, "Bỏ tấm vừa nhập?")
        return
    }
    if (padBuf.length >= need) padBuf = ""
    padBuf += k
    if (padBuf.length < need) { renderPad(); return }
    let x = parsePad(padBuf)
    let err = checkPad(x)
    if (err) {
        renderPad("err")
        padMsg("✕ " + err + " — gõ lại", "err")
        noi(["sai"])
        if (navigator.vibrate) navigator.vibrate([80, 60, 80])
        padTimer = setTimeout(() => { padBuf = ""; renderPad() }, 1200)
        return
    }
    noi([x.l, x.w]) // chỉ đọc số: 2523 → "hai lăm" · "hai ba" (user chốt 30-11)
    let nb = addBoard(x.l, x.w)
    if (nb.mismatch) {
        renderPad("warn")
        padMsg("⚠ " + padFmt(x.l) + " × " + padFmt(x.w) + (nb.mismatch === "not_in_original" ? " không có trong kiện gốc" : " — kiện gốc đã bán hết cỡ này"), "err")
    } else {
        renderPad("ok")
        padMsg("✓ Dài " + padFmt(x.l) + " · Rộng " + padFmt(x.w), "ok")
    }
    padTimer = setTimeout(() => { padBuf = ""; renderPad() }, 700)
}
/* Soạn lẻ: tấm không có trong kiện gốc / đã bán hết — dải đỏ phủ ĐÚNG thanh tiêu đề trong 2 giây
   (user chốt 30-11-2026: đậm hơn toast cũ, không che nội dung đang gõ). */
let padCanhTimer = null
function padCanhBao(text) {
    let el = document.getElementById("padCanh")
    if (!el) {
        el = document.createElement("div")
        el.id = "padCanh"
        el.className = "padCanh"
        document.body.appendChild(el)
    }
    let hd = document.querySelector("#measure .header")
    // phủ tới mép dưới thanh tiêu đề (thanh tiêu đề nằm cách mép màn bằng lề trang, cuộn thì lên theo)
    let day = hd ? hd.getBoundingClientRect().bottom : 52
    el.style.height = Math.max(44, Math.round(day)) + "px"
    el.innerText = text
    el.style.display = "flex"
    clearTimeout(padCanhTimer)
    padCanhTimer = setTimeout(() => { el.style.display = "none" }, 2000)
}
function confirmRemoveBoard(i, title) {
    let b = boards[i]
    if (!b) return
    noi(["bo_tam", b.l, b.w])
    showConfirm(title || ("Bỏ tấm " + padFmt(b.l) + " × " + padFmt(b.w) + "?"),
        padFmt(b.l) + " × " + padFmt(b.w) + " · lượt " + b.turn,
        () => { deleteBoard(i); noi(["da_bo"]) }, "Bỏ tấm")
}
/* Khung xem trên bàn phím: theo cột dài (giống tờ Lý lịch gỗ) hoặc theo lượt */
function renderPadView(highlightNew) {
    let el = document.getElementById("padView")
    if (!el || inputMode !== "pad") return
    let a = document.getElementById("padViewCot"), b = document.getElementById("padViewLuot")
    if (a) a.classList.toggle("on", padView === "cot")
    if (b) b.classList.toggle("on", padView === "luot")
    padLastIndex = highlightNew ? boards.length - 1 : -1
    if (!boards.length) { el.innerHTML = "<div class='padEmpty'>Chưa có tấm nào</div>"; return }
    if (padView === "luot") {
        let h = ""
        let maxT = Math.max(currentTurn, ...boards.map(x => x.turn))
        for (let t = maxT; t >= 1; t--) {
            let items = []
            boards.forEach((x, i) => { if (x.turn === t) items.push(i) })
            if (!items.length && t !== activeTurn) continue
            h += "<div class='padLuot" + (t === activeTurn ? " cur" : "") + "'><span class='n'>Lượt " + t + "</span>" +
                (items.length ? items.map(i => "<span class='padChip" + (i === padLastIndex ? " new" : "") + (boards[i].mismatch ? " mm" : "") +
                    "' onclick='confirmRemoveBoard(" + i + ")'>" + padFmt(boards[i].l) + "×" + padFmt(boards[i].w) + "</span>").join("")
                    : "<span style='color:#9A8878;font-size:13px'>chưa có tấm</span>") + "</div>"
        }
        el.innerHTML = h
        el.scrollTop = 0
        return
    }
    let order = [], cols = {}
    boards.forEach((x, i) => { if (!cols[x.l]) { cols[x.l] = []; order.push(x.l) } cols[x.l].push(i) })
    let hot = padLastIndex >= 0 ? boards[padLastIndex].l : null
    el.innerHTML = "<div class='padPaper'>" + order.map(l =>
        "<div class='padCol" + (l === hot ? " hot" : "") + "'><div class='h'>" + padFmt(l) + "</div>" +
        cols[l].map(i => "<div class='v" + (i === padLastIndex ? " new" : "") + (boards[i].mismatch ? " mm" : "") + "'>" + padFmt(boards[i].w) + "</div>").join("") +
        "<div class='c'>" + cols[l].length + " t</div></div>").join("") + "</div>"
    if (hot !== null) {
        /* cuộn sau khi trình duyệt dựng xong khung — cuộn ngay lúc vẽ có khi chưa ăn */
        requestAnimationFrame(() => {
            let c = el.querySelector(".padCol.hot")
            if (c) el.scrollLeft = c.offsetLeft - el.clientWidth / 2 + c.offsetWidth / 2
            // khung danh sách co theo màn nên có khi thấp hơn cột — cuộn dọc cho thấy ô vừa gõ
            let v = el.querySelector(".padCol .v.new")
            if (v && v.offsetTop + v.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = v.offsetTop + v.offsetHeight - el.clientHeight + 24
        })
    }
}
/* Máy tính: gõ phím số cũng được (tiện thử) */
document.addEventListener("keydown", e => {
    if (inputMode !== "pad") return
    if (!document.getElementById("measure").classList.contains("active")) return
    if (document.getElementById("confirmModal").classList.contains("open")) return
    let tag = (e.target && e.target.tagName) || ""
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return
    if (/^[0-9]$/.test(e.key)) { onPadKey(e.key); e.preventDefault() }
    else if (e.key === "Backspace") { onPadKey("del"); e.preventDefault() }
})

/* SUMMARY */
function updateSummary() {
    let vol = calcVolumeFromBoards(boards, thickness.value) // Excel-compat
    summary.innerHTML = "<span class=nw>" + boards.length + " tấm</span> • <span class=nw>" + vol.toFixed(4) + " m³</span>" // ngắt dòng giữa 2 cụm, không bẻ giữa số (thanh trên chật ở máy 375px)
}

/* LIST */
function renderList(highlightNew) {
    boardList.innerHTML = ""
    document.getElementById("turnSummary").innerHTML = ""
    if (boards.length === 0) { renderPadView(); return }
    let lastIndex = highlightNew ? boards.length - 1 : -1
    let groups = {}
    boards.forEach(b => {
        if (!groups[b.turn]) groups[b.turn] = []
        groups[b.turn].push(b)
    })
    let turns = Object.keys(groups).sort((a, b) => b - a)
    turns.forEach(turn => {
        let arr = groups[turn]
        let header = document.createElement("div")
        header.className = "turnHeader"
        header.innerText = "Lượt " + turn + "  ·  " + arr.length + " tấm"
        boardList.appendChild(header)
        arr.slice().reverse().forEach((b) => {
            let index = boards.indexOf(b)
            let row = document.createElement("div")
            let mismatchCls = b.mismatch ? " boardMismatch" : ""
            row.className = "boardRow" + (index === lastIndex ? " newBoard" : "") + mismatchCls
            let warn = b.mismatch ? "<span class='boardWarn'>⚠</span> " : ""
            row.innerHTML =
                "<span>" + warn + b.l + " × " + b.w + "</span>" +
                "<button class='deleteBoardBtn' onclick='deleteBoard(" + index + ")'>×</button>"
            boardList.appendChild(row)
        })
    })
    renderTurnSummary(groups)
    updateTurnSelect()
    renderPadView(highlightNew)
}
function renderTurnSummary(groups) {
    let el = document.getElementById("turnSummary")
    el.innerHTML = ""
    let turns = Object.keys(groups).sort((a, b) => b - a)
    turns.forEach(turn => {
        let row = document.createElement("div")
        row.className = "turnSummaryRow"
        row.innerHTML = "<span class='turnSummaryLabel'>L" + turn + "</span>" +
            "<span class='turnSummaryVal'>" + groups[turn].length + " tấm</span>"
        el.appendChild(row)
    })
}
function deleteBoard(i) {
    let removed = boards[i]
    boards.splice(i, 1)
    updateSummary()
    renderList()
    saveState()
    checkEditOnLockedSession()
    showUndoToast("Đã xóa tấm " + removed.l + " × " + removed.w, () => {
        boards.splice(i, 0, removed)
        updateSummary()
        renderList()
        saveState()
    })
}

let _undoToastTimer = null
function showUndoToast(msg, onUndo) {
    let t = document.getElementById("undoToast")
    if (!t) {
        t = document.createElement("div")
        t.id = "undoToast"
        t.style.cssText = "position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#1C1209;color:#fff;padding:10px 14px 10px 18px;border-radius:12px;display:none;z-index:99999;font-size:14px;font-weight:500;box-shadow:0 4px 16px rgba(0,0,0,0.25);align-items:center;gap:14px;max-width:90vw"
        document.body.appendChild(t)
    }
    if (_undoToastTimer) clearTimeout(_undoToastTimer)
    t.innerHTML = ""
    let span = document.createElement("span")
    span.innerText = msg
    let btn = document.createElement("button")
    btn.innerText = "Hoàn tác"
    btn.style.cssText = "background:transparent;color:#F26522;border:none;font-size:14px;font-weight:700;padding:4px 8px;cursor:pointer;border-radius:6px;flex-shrink:0"
    btn.onclick = () => {
        onUndo()
        t.style.display = "none"
        if (_undoToastTimer) clearTimeout(_undoToastTimer)
    }
    t.appendChild(span)
    t.appendChild(btn)
    t.style.display = "flex"
    _undoToastTimer = setTimeout(() => { t.style.display = "none" }, 5000)
}
function confirmResetBoards() {
    if (boards.length === 0) { resetBoards(); return } // chưa có tấm đo → không mất gì, clear luôn không cần hỏi
    showConfirm("Lưu & Reset", "Session hiện tại sẽ được lưu vào lịch sử và bắt đầu kiện mới.", resetBoards)
}
function resetBoards() {
    /* Lưu session hiện tại trước khi reset */
    let hadBoards = boards.length > 0
    saveCurrentSession()
    boards = []
    currentTurn = 1
    activeTurn = 1
    currentSessionId = null
    selectedLength = null
    document.querySelectorAll("#lengthGrid button")
        .forEach(x => x.classList.remove("selected"))
    widthGrid.classList.add("disabled")
    bundle.value = ""
    woodType.value = ""
    selectedWoodId = ""
    thickness.value = ""
    quality.value = ""
    let bsSel = document.getElementById("bundleStatus")
    if (bsSel) bsSel.value = "-"
    /* Xóa triệt để dữ liệu kiện cũ: bag đối chiếu + trạng thái lookup (kẻo kiện mới bị mismatch giả / lookup bị skip) */
    originalBag = null
    originalKeys = null
    originalTotalCount = 0
    originalSoldCount = 0
    lastLookupCode = ""
    let lkEl = document.getElementById("bundleLookupStatus")
    if (lkEl) lkEl.innerHTML = ""
    let bagEl = document.getElementById("bundleBagStatus")
    if (bagEl) bagEl.innerHTML = ""
    hideQualitySuggest()
    renderWoodTypeDropdown()
    updateSummary()
    renderList()
    saveState()
    go("setup")
    showToast(hadBoards ? "Đã lưu kiện cũ vào lịch sử — bắt đầu kiện mới" : "Đã xóa thông tin — bắt đầu kiện mới", "success")
}
function undo() { boards.pop(); updateSummary(); renderList(); saveState(); checkEditOnLockedSession() }

/* MATRIX */
function showMatrix() {
    updateMatrixHeader()
    document.getElementById("matrixDate").innerText = getDateTime()
    renderMatrix()
    go("matrix")
}
function updateMatrixHeader() {
    let vol = calcVolumeFromBoards(boards, thickness.value) // Excel-compat
    let info = [bundle.value, woodType.value, thickness.value + "F", quality.value]
        .filter(v => v != "")
        .join(" • ")
    matrixHeader.innerText = info
    matrixPieces.innerText = boards.length + " tấm"
    matrixVolume.innerText = vol.toFixed(4) + " m³"
    /* Badge cảnh báo tấm không khớp gốc */
    let mismatchEl = document.getElementById("matrixMismatch")
    if (mismatchEl) {
        let n = getMismatchCount()
        if (n > 0) {
            mismatchEl.style.display = "block"
            mismatchEl.innerText = "⚠ " + n + " tấm không khớp kiện gốc — kiểm tra trước khi share"
        } else {
            mismatchEl.style.display = "none"
            mismatchEl.innerText = ""
        }
    }
}
function autoScaleMatrix() {
    let container = document.getElementById("matrixContainer")
    let table = container.querySelector("table")
    if (!table) return
    let maxHeight = window.innerHeight * 0.75
    let scale = Math.min(
        container.clientWidth / table.scrollWidth,
        maxHeight / table.scrollHeight
    )
    if (scale < 1) {
        table.style.transform = "scale(" + scale + ")"
        table.style.transformOrigin = "top left"
    }
}
function renderMatrix() {
    renderExcelMatrix()
    setTimeout(autoScaleMatrix, 50)
}

function renderExcelMatrix() {
    let groups = {}
    boards.forEach(b => {
        if (!groups[b.l]) groups[b.l] = []
        groups[b.l].push(b.w)
    })
    let lengths = Object.keys(groups).sort((a, b) => a - b)
    lengths.forEach(l => groups[l].sort((a, b) => a - b))
    let columns = []
    lengths.forEach(l => {
        let arr = groups[l]
        for (let i = 0; i < arr.length; i += 10) {
            columns.push({ length: l, values: arr.slice(i, i + 10) })
        }
    })
    let maxRows = Math.max(...columns.map(c => c.values.length))
    let html = "<table><tr>"
    /* CỘT MÔ TẢ */
    html += "<th>Dài</th>"
    columns.forEach(c => {
        html += "<th>" + c.length + "</th>"
    })
    html += "</tr>"
    /* HÀNG RỘNG — tự động theo cột dài nhất */
    for (let r = 0; r < maxRows; r++) {
        html += "<tr>"
        if (r == 0) {
            html += "<th rowspan='" + maxRows + "' class='axisLabel'>Rộng</th>"
        }
        columns.forEach(c => {
            html += "<td>" + (c.values[r] || "") + "</td>"
        })
        html += "</tr>"
    }
    /* HÀNG TỔNG */
    html += "<tr class='totalRow'>"
    html += "<th style='font-family:Arial;font-weight:bold'>Tổng</th>"
    columns.forEach(c => {
        let sumWidth = 0
        c.values.forEach(w => {
            if (w) sumWidth += Number(w)
        })
        let total = c.length * sumWidth * thickness.value
        html += "<th style='font-size:50%;font-weight:bold'>" + (sumWidth ? total.toFixed(0) : "") + "</th>"
    })
    html += "</tr>"
    html += "</table>"
    matrixContainer.innerHTML = html
}

/* SHARE */
async function shareMatrixZalo() {
    // Kiện lẻ: bắt buộc chọn tình trạng thực tế trước khi chia sẻ
    if (currentMeasurementType === "order_split") {
        let bs = document.getElementById("bundleStatus")
        if (bs && bs.value === "-") {
            let t = document.getElementById("toast")
            t.innerText = "Phải chọn tình trạng kiện trước (Kiện lẻ/Lẻ hết)"
            t.className = "toast warning"
            t.style.display = "block"
            setTimeout(() => { t.style.display = "none" }, 4000)
            bs.focus()
            if (navigator.vibrate) navigator.vibrate(200)
            return
        }
        // Lưới an toàn (FB-0012): vẫn "Lẻ hết" mà kho còn tấm & số tấm đã đổi so với lúc xác nhận
        // (VD sửa số tấm sau khi chọn "Lẻ hết") → cảnh báo, dừng chia sẻ; xác nhận rồi Chia sẻ lại.
        if (bs && bs.value === "Lẻ hết" && leHetOkCount !== boards.length) {
            let remain = await leHetRemainingAfter()
            if (remain !== null && remain > 0) {
                showConfirm(
                    "Kiểm tra 'Lẻ hết'",
                    "Kho vẫn còn " + remain + " tấm sau khi trừ " + boards.length + " tấm vừa soạn. Nếu hết thật, bấm Xác nhận rồi bấm Chia sẻ lại. Nếu nhầm, bấm Hủy rồi đổi ô tình trạng về 'Kiện lẻ'.",
                    function () { leHetOkCount = boards.length; showToast("Đã xác nhận 'Lẻ hết' — bấm Chia sẻ lại", "success") }
                )
                return
            }
            leHetOkCount = boards.length
        }
    }

    // Đồng bộ lên hệ thống TRƯỚC khi chia sẻ (không phụ thuộc share thành công)
    // Cả 2 mode đều sync: order_split → PgSales "DS kiện lẻ vừa soạn",
    // whole_bundle → PgKiln "mẻ xếp" (filter measurement_type)
    showToast("Đang đồng bộ...", "warning", 30000)
    let syncResult = await syncToSystem()
    // Phiên này đã gán đơn (sửa tiếp thay vì bấm "Kiện mới") → đề nghị tách thành phiếu mới
    if (!syncResult.ok && syncResult.splittable) {
        let split = await confirmAsync(
            "Phiếu đã nằm trong đơn hàng",
            "Kiện " + bundle.value.trim() + ": phiếu đo này đã được gán vào đơn (hoặc bị vô hiệu), danh sách vừa sửa không cập nhật vào đơn được.\n\n" +
            "• Xác nhận: gửi " + boards.length + " tấm này thành PHIẾU MỚI.\n" +
            "• Hủy: chỉ chia sẻ ảnh, không gửi lên hệ thống.\n\n" +
            "Nếu chỉ muốn sửa phiếu trong đơn: bấm Hủy, báo bán hàng gỡ phiếu khỏi đơn rồi chia sẻ lại."
        )
        if (split) {
            splitToNewSession()
            showToast("Đang đồng bộ phiếu mới...", "warning", 30000)
            syncResult = await syncToSystem()
        }
    }
    if (syncResult.ok) showToast("Đã đồng bộ ✓", "success")
    else if (syncResult.assigned && syncResult.unchanged) showToast("Phiếu đã nằm trong đơn hàng — chỉ chia sẻ lại ảnh", "success", 4000)
    else if (syncResult.queued) showToast("⚠ Chưa đồng bộ (" + syncResult.reason + ") — đã lưu, máy sẽ tự gửi lại khi có mạng", "error", 6000)
    else showToast("⚠ Chưa đồng bộ: " + syncResult.reason, "error", 6000)

    try {
        let el = document.getElementById("matrixCaptureArea")
        let table = el.querySelector("table")
        let oldTransform = table ? table.style.transform : ""
        if (table) {
            table.style.transform = "scale(1)"
            if (table.scrollWidth > el.offsetWidth) {
                el.style.width = table.scrollWidth + "px"
            }
        }
        /* html2canvas không render <select> — tạm thay bằng <span> */
        let sel = document.getElementById("bundleStatus")
        // Xóa span cũ nếu còn sót từ lần trước (phòng trùng lặp)
        let oldSpans = sel.parentNode.querySelectorAll(".bundleStatus-text")
        oldSpans.forEach(s => s.remove())
        let tempSpan = document.createElement("span")
        tempSpan.innerText = sel.value
        tempSpan.className = "bundleStatus-text"
        sel.style.display = "none"
        sel.parentNode.insertBefore(tempSpan, sel.nextSibling)

        /* Nếu sync fail → chèn dòng cảnh báo nhỏ vào ảnh để quản trị viên biết */
        let syncWarn = null
        // Chia sẻ lại đúng phiếu đã gán đơn (không sửa gì) là bình thường → không chèn cảnh báo
        if (!syncResult.ok && !(syncResult.assigned && syncResult.unchanged)) {
            syncWarn = document.createElement("div")
            // Ghi rõ lý do trong ảnh — admin xem Zalo là biết mất mạng hay bị chặn
            let why = syncResult.kind === "net" ? "mất mạng — máy đã lưu, tự gửi lại khi có sóng"
                : syncResult.kind === "blocked" ? (syncResult.short || syncResult.reason)
                : "lỗi hệ thống: " + String(syncResult.reason || "").slice(0, 60)
            syncWarn.innerText = "⚠ CHƯA ĐỒNG BỘ HỆ THỐNG (" + why + ") — báo quản trị viên kiểm tra"
            syncWarn.style.cssText = "font-size:11px;font-weight:700;color:#B91C1C;background:#FEE2E2;padding:4px 8px;border-radius:4px;margin-top:6px;text-align:center"
            el.appendChild(syncWarn)
        }

        let canvas
        try {
            canvas = await html2canvas(el, {
                scale: 3,
                scrollX: 0,
                scrollY: 0,
                windowWidth: el.scrollWidth,
                windowHeight: el.scrollHeight
            })
        } finally {
            /* Luôn khôi phục — dù html2canvas thành công hay lỗi */
            tempSpan.remove()
            sel.style.display = ""
            el.style.removeProperty("width")
            if (table) table.style.transform = oldTransform
            if (syncWarn) syncWarn.remove()
        }

        canvas.toBlob(async function (blob) {
            let file = new File([blob], "matrix.png", { type: "image/png" })
            if (navigator.share) {
                try {
                    await navigator.share({ files: [file], title: "" })
                    showToast("Chia sẻ thành công", "success")
                } catch (shareErr) {
                    /* User cancel share dialog — không báo lỗi */
                }
            } else {
                showToast("Thiết bị không hỗ trợ chia sẻ", "warning")
            }
        })
    } catch (e) {
        showToast("Lỗi: " + e.message, "error")
    }
}

/* LOAD */
window.addEventListener("load", async function () {
    // Hiển thị phiên bản app ở góc phải header (3 màn)
    if (typeof APP_VERSION !== "undefined") {
        document.querySelectorAll(".appVersionPill").forEach(el => el.innerText = APP_VERSION)
    }
    await verifySavedAccess()
    loadWoodTypes()
    initSyncQueue()
    accessInput.addEventListener("keypress", function (e) {
        if (e.key === "Enter") {
            checkAccessCode()
        }
    })
    loadState()
    renderInputModeSetup()
    rebuild()
    updateSummary()
    renderList()
    /* Nếu đang có session → lưu & vào Measure */
    if (boards.length > 0 && bundle.value.trim() !== "") {
        saveCurrentSession()
        updateHeader()
        go("measure")
    }
})

/* CẬP NHẬT BẢN MỚI (v38, 01-12-2026) — trước đây đẩy bản mới mà máy thợ cần ~10 phút + mở lại 2 lần mới thấy:
 *  1. GitHub Pages cho trình duyệt giữ tệp 10 phút (max-age=600), mà version.js nạp qua importScripts mặc định
 *     đi qua bộ nhớ tạm đó ⇒ updateViaCache:"none" để luôn hỏi máy chủ.
 *  2. App mở lại từ nền (iOS) không phải điều hướng nên trình duyệt không tự soát bản mới ⇒ reg.update() mỗi lần quay lại.
 *  3. Bản mới nhận quyền (skipWaiting + clients.claim) nhưng trang vẫn chạy mã cũ ⇒ tự tải lại 1 lần;
 *     đang gõ dở số trên bàn phím thì chờ tới lúc ẩn app / gõ xong (list tấm đã lưu trong saveState). */
if ("serviceWorker" in navigator) {
    let coBanCu = !!navigator.serviceWorker.controller, daTaiLai = false, choTaiLai = false
    function taiLaiBanMoi() {
        if (daTaiLai) return
        if (typeof padBuf === "string" && padBuf) { choTaiLai = true; return }
        daTaiLai = true
        location.reload()
    }
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (coBanCu) taiLaiBanMoi() })
    navigator.serviceWorker.register("service-worker.js", { updateViaCache: "none" })
        .then(reg => {
            console.log("PWA ready")
            document.addEventListener("visibilitychange", () => {
                if (document.hidden) { if (choTaiLai) { choTaiLai = false; padBuf = ""; taiLaiBanMoi() } return }
                reg.update().catch(() => {})
            })
            setInterval(() => { if (!choTaiLai) return; if (!padBuf) { choTaiLai = false; taiLaiBanMoi() } }, 1500)
        })
}
