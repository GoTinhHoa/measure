/* ═══════════ CHỤP TỪNG LƯỢT (PA3, chốt 30-11-2026) — CHỈ KIỆN NGUYÊN ═══════════
   Thợ ghi phấn số đo lên từng tấm (dài dm ở trên, rộng cm ở dưới, viết XUÔI theo hướng chụp),
   xếp xong một lượt thì chụp 1 ảnh. Cuối kiện bấm "Đọc tất cả" → hàm máy chủ doc-so-tren-tam
   đọc từng ảnh → thợ soát TỪNG ảnh (chấm số ở mép trái tấm, số máy đọc ở mép phải) → gửi phiếu
   "chờ duyệt" → thủ kho duyệt ở GTH: Lò sấy › mẻ xếp › Đầu ra.

   Ràng buộc (đừng phá):
   · Ảnh nằm trong máy (IndexedDB) ngay khi chụp → mất mạng vẫn chụp được; đọc thì cần mạng.
   · Tải ảnh lên kho XONG mới ghi dòng phieu_do_anh_luot — hàm dọn ảnh chỉ thấy ảnh có dòng,
     ảnh không có dòng nằm mãi trong kho.
   · Chụp lại 1 lượt = ghi đè CÙNG đường dẫn (app không có quyền xoá ảnh) + mã ?v= để mạng phân
     phối không trả ảnh cũ.
   · Máy luôn báo "chắc chắn" kể cả khi đọc sai (thử 30-11) ⇒ phải soát MỌI tấm, không chỉ tấm nghi ngờ.
   · Danh sách tấm (boards) là KẾT QUẢ dựng lại từ các lượt — sửa ở lượt, đừng sửa boards trực tiếp.
   Dùng chung biến/hàm của app.js (boards, currentSessionId, sb, showConfirm, syncToSystem…). */

const CHUP_BUCKET = "do-go-anh-luot"
const CHUP_FN_URL = SUPABASE_URL + "/functions/v1/doc-so-tren-tam"
const CHUP_DAI = [10, 50], CHUP_RONG = [5, 70]
const CHUP_DOC_SONG_SONG = 2

let chupTurns = []        // [{turn, path, url, v, trangThai:'chua_doc'|'dang_doc'|'da_doc'|'loi', loi, may:[{l,w,y}], tam:[{l,w,y,sua}], soat}]
let chupSid = null        // session đang nạp
let chupView = "chup"     // 'chup' | 'soat' | 'gui'
let chupCur = 0           // lượt đang soát (chỉ số trong chupTurns)
let chupSel = null        // {i, k:'l'|'w'} ô đang sửa
let chupBuf = ""
let chupDangDoc = false
let chupServer = null     // {status, tra_lai_ly_do, tra_lai_by, duyet_by}
let chupAnhLocal = {}     // turn → objectURL ảnh trong máy

/* ── Lưu trữ: danh sách lượt (localStorage) + ảnh (IndexedDB) ── */
function chupKey(sid) { return "woodChup:" + sid }
function chupLuuState() {
    if (!chupSid) return
    try { localStorage.setItem(chupKey(chupSid), JSON.stringify({ turns: chupTurns, at: Date.now() })) } catch {}
}
function chupNapState(sid) {
    try { return (JSON.parse(localStorage.getItem(chupKey(sid))) || {}).turns || [] } catch { return [] }
}
let _chupDb = null
function chupDb() {
    if (_chupDb) return _chupDb
    _chupDb = new Promise((ok, loi) => {
        let r = indexedDB.open("woodChup", 1)
        r.onupgradeneeded = () => r.result.createObjectStore("anh")
        r.onsuccess = () => ok(r.result)
        r.onerror = () => loi(r.error)
    })
    return _chupDb
}
async function chupAnhGhi(key, blob) {
    let db = await chupDb()
    return new Promise((ok, loi) => { let tx = db.transaction("anh", "readwrite"); tx.objectStore("anh").put({ blob, at: Date.now() }, key); tx.oncomplete = ok; tx.onerror = () => loi(tx.error) })
}
async function chupAnhDoc(key) {
    let db = await chupDb()
    return new Promise(ok => { let rq = db.transaction("anh").objectStore("anh").get(key); rq.onsuccess = () => ok(rq.result ? rq.result.blob : null); rq.onerror = () => ok(null) })
}
async function chupAnhXoa(key) {
    let db = await chupDb()
    return new Promise(ok => { let tx = db.transaction("anh", "readwrite"); tx.objectStore("anh").delete(key); tx.oncomplete = ok; tx.onerror = ok })
}
/* Dọn ảnh trong máy quá 14 ngày — đã nằm trên kho của hệ thống, máy không cần giữ */
async function chupDonAnhCu() {
    try {
        Object.keys(localStorage).filter(k => k.startsWith("woodChup:")).forEach(k => {
            try { if ((JSON.parse(localStorage.getItem(k)) || {}).at < Date.now() - 14 * 864e5) localStorage.removeItem(k) } catch {}
        })
    } catch {}
    try {
        let db = await chupDb()
        let tx = db.transaction("anh", "readwrite")
        let st = tx.objectStore("anh")
        st.openCursor().onsuccess = e => {
            let c = e.target.result
            if (!c) return
            if (c.value && c.value.at < Date.now() - 14 * 864e5) c.delete()
            c.continue()
        }
    } catch {}
}

/* ── Nén ảnh: cạnh dài ≤ 1600 px, JPEG 0,82 (ảnh điện thoại 4–8 MB → vài trăm KB) ──
   ⚠️ Ảnh chụp DỌC được điện thoại lưu thành ảnh NGANG + cờ xoay (EXIF Orientation). Phải vẽ qua thẻ
   <img> — trình duyệt hiện đại tự xoay theo cờ cả naturalWidth/Height lẫn drawImage. createImageBitmap
   trên Safari iPhone BỎ QUA cờ xoay ⇒ ảnh lưu ra nằm ngang, máy đọc + chấm số lệch hết (user báo
   30-11-2026). Ảnh nén ra không còn cờ xoay: điểm ảnh đã đúng chiều, máy đọc nhận đúng ảnh thợ thấy. */
async function chupVeLenCanvas(nguon, w, h, xoay90) {
    let k = Math.min(1, 1600 / Math.max(w, h))
    let cw = Math.round(w * k), ch = Math.round(h * k)
    let cv = document.createElement("canvas")
    cv.width = xoay90 ? ch : cw; cv.height = xoay90 ? cw : ch
    let g = cv.getContext("2d")
    if (xoay90) { g.translate(cv.width, 0); g.rotate(Math.PI / 2) }
    g.drawImage(nguon, 0, 0, cw, ch)
    return await new Promise(ok => cv.toBlob(ok, "image/jpeg", 0.82))
}
async function chupNen(file, xoay90) {
    let url = URL.createObjectURL(file)
    try {
        let img = new Image()
        img.src = url
        await img.decode()
        let blob = await chupVeLenCanvas(img, img.naturalWidth, img.naturalHeight, xoay90)
        if (blob) return blob
    } catch {} finally { URL.revokeObjectURL(url) }
    try {
        let bmp = await createImageBitmap(file, { imageOrientation: "from-image" })
        return (await chupVeLenCanvas(bmp, bmp.width, bmp.height, xoay90)) || file
    } catch { return file }
}

/* ── Danh sách tấm của phiếu = dựng lại từ các lượt ── */
function chupDungBoards() {
    boards = []
    chupTurns.forEach(t => (t.tam || []).forEach(b => {
        let x = { l: b.l, w: b.w, turn: t.turn }
        if (b.sua) x.sua = true
        boards.push(x)
    }))
    currentTurn = chupTurns.length ? Math.max(...chupTurns.map(t => t.turn)) : 1
    activeTurn = currentTurn
    updateSummary()
    saveState()
    chupLuuState()
}

/* Gửi được chưa — trả lý do chưa gửi được (rỗng = gửi được). syncToSystem gọi hàm này. */
function chupLyDoChuaGui() {
    if (!chupTurns.length) return "Chưa chụp lượt nào"
    let chuaDoc = chupTurns.filter(t => t.trangThai !== "da_doc").length
    if (chuaDoc) return chuaDoc + " ảnh chưa đọc xong — bấm Đọc tất cả"
    let chuaSoat = chupTurns.filter(t => !t.soat).length
    if (chuaSoat) return "Còn " + chuaSoat + " ảnh chưa soát"
    let sai = chupTurns.some(t => t.tam.some(b => !chupSoHopLe(b)))
    if (sai) return "Còn tấm có số ngoài khoảng (ô đỏ) — sửa trước khi gửi"
    if (!boards.length) return "Chưa có tấm nào"
    return ""
}
function chupSoHopLe(b) { return b.l >= CHUP_DAI[0] && b.l <= CHUP_DAI[1] && b.w >= CHUP_RONG[0] && b.w <= CHUP_RONG[1] }

/* ── Vào màn (app.js applyInputModeUI gọi khi cách đo = chụp lượt) ── */
async function chupVao() {
    if (!currentSessionId) currentSessionId = Date.now()
    if (chupSid !== currentSessionId) {
        Object.values(chupAnhLocal).forEach(u => { try { URL.revokeObjectURL(u) } catch {} })
        chupAnhLocal = {}
        chupSid = currentSessionId
        chupTurns = chupNapState(chupSid)
        chupView = chupTurns.length && chupTurns.every(t => t.trangThai === "da_doc") ? (chupTurns.every(t => t.soat) ? "gui" : "soat") : "chup"
        chupCur = 0; chupSel = null; chupBuf = ""; chupServer = null
        chupDungBoards()
        chupDonAnhCu()
    }
    await Promise.all(chupTurns.map(async t => {
        if (chupAnhLocal[t.turn]) return
        let b = await chupAnhDoc(chupSid + "_" + t.turn)
        if (b) chupAnhLocal[t.turn] = URL.createObjectURL(b)
    }))
    chupVe()
    chupHoiTrangThai()
}
async function chupHoiTrangThai() {
    try {
        let { data } = await sb.from("bundle_measurements").select("status, tra_lai_ly_do, tra_lai_by, duyet_by, deleted").eq("session_id", chupSid).maybeSingle()
        chupServer = data || null
        chupVe()
    } catch {}
}
function chupDaKhoa() { return chupServer && !chupServer.deleted && (chupServer.status === "chờ gán" || chupServer.status === "đã gán") }

/* ── Vẽ ── */
function chupVe() {
    let el = document.getElementById("chupCard")
    if (!el) return
    let h = chupBang()
    h += "<div class='chTabs'>" +
        ["chup:① Chụp", "soat:② Soát", "gui:③ Gửi"].map(x => { let [k, n] = x.split(":"); return "<button type='button' class='" + (chupView === k ? "on" : "") + "' onclick='chupDoiView(\"" + k + "\")'>" + n + "</button>" }).join("") + "</div>"
    if (chupView === "chup") h += chupVeChup()
    else if (chupView === "soat") h += chupVeSoat()
    else h += chupVeGui()
    el.innerHTML = h
    if (chupView === "soat") chupGanSuKienSoat()
}
function chupBang() {
    if (!chupServer || chupServer.deleted) return ""
    if (chupServer.status === "trả lại") return "<div class='chBang err'>↩ Thủ kho <b>" + chupEsc(chupServer.tra_lai_by || "") + "</b> trả lại: " + chupEsc(chupServer.tra_lai_ly_do || "") + "<br>Sửa theo lý do rồi bấm ③ Gửi lại.</div>"
    if (chupServer.status === "chờ duyệt") return "<div class='chBang wn'>⏳ Đã gửi — chờ thủ kho duyệt. Sửa tiếp được, gửi lại sẽ cập nhật phiếu.</div>"
    if (chupDaKhoa()) return "<div class='chBang ok'>✓ Thủ kho " + chupEsc(chupServer.duyet_by || "") + " đã duyệt — phiếu không sửa được nữa. Bấm \"Kiện mới\" để làm kiện khác.</div>"
    return ""
}
function chupEsc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])) }
function chupDoiView(v) { chupView = v; chupSel = null; chupBuf = ""; chupVe() }
function chupThumbs(soat) {
    if (!chupTurns.length) return ""
    return "<div class='chThumbs'>" + chupTurns.map((t, i) => {
        let cls = "chTh"
        let ic = ""
        if (t.trangThai === "loi") { cls += " err"; ic = "!" }
        else if (t.trangThai === "dang_doc") ic = "…"
        else if (soat && t.soat) { cls += " ok"; ic = "✓" }
        else if (!soat && t.trangThai === "da_doc") { cls += " ok"; ic = "✓" }
        if (soat && i === chupCur) cls += " cur"
        let src = chupAnhLocal[t.turn] || t.url || ""
        let n = t.trangThai === "da_doc" ? t.tam.length + "t" : ""
        return "<div class='" + cls + "' onclick='" + (soat ? "chupDenLuot(" + i + ")" : "chupMenuLuot(" + i + ")") + "'>" +
            (src ? "<img src='" + src + "'>" : "") + "<b>L" + t.turn + (n ? "·" + n : "") + "</b>" + (ic ? "<i>" + ic + "</i>" : "") + "</div>"
    }).join("") + "</div>"
}
function chupVeChup() {
    let khoa = chupDaKhoa()
    let soTiep = chupTurns.length ? Math.max(...chupTurns.map(t => t.turn)) + 1 : 1
    let chuaDoc = chupTurns.filter(t => t.trangThai !== "da_doc").length
    let h = "<div class='chTip'>✍️ Viết <b>xuôi</b> theo hướng chụp · <b>dài trên, rộng dưới</b><br>📷 Chụp lọt trọn số của mọi tấm trong lượt</div>"
    if (!khoa) {
        h += "<label class='chShutter'><input type='file' accept='image/*' capture='environment' onchange='chupNhanAnh(this, null)' style='display:none'>📷 CHỤP LƯỢT " + soTiep + "</label>"
    }
    h += "<div class='chDem'>Đã chụp <b>" + chupTurns.length + "</b> lượt" + (chupTurns.length ? " · bấm vào ảnh để chụp lại / xoá" : "") + "</div>"
    h += chupThumbs(false)
    if (chupTurns.length && !khoa) {
        if (chuaDoc) h += "<button type='button' class='chBig acc' onclick='chupDocTatCa()'" + (chupDangDoc ? " disabled" : "") + ">" + (chupDangDoc ? "Đang đọc…" : "🔎 Đọc tất cả (" + chuaDoc + " ảnh)") + "</button>"
        else h += "<button type='button' class='chBig pri' onclick='chupDoiView(\"soat\")'>Soát từng ảnh →</button>"
    }
    h += "<div class='chProg' id='chupProg'></div>"
    h += "<p class='chMut'>Mất mạng vẫn chụp được — ảnh nằm trong máy, có mạng thì bấm đọc.</p>"
    return h
}

/* ── Chụp / chụp lại / xoá lượt ── */
async function chupNhanAnh(input, turnCu) {
    let f = input.files && input.files[0]
    input.value = ""
    if (!f) return
    let blob = await chupNen(f)
    let turn = turnCu != null ? turnCu : (chupTurns.length ? Math.max(...chupTurns.map(t => t.turn)) + 1 : 1)
    await chupAnhGhi(chupSid + "_" + turn, blob)
    if (chupAnhLocal[turn]) try { URL.revokeObjectURL(chupAnhLocal[turn]) } catch {}
    chupAnhLocal[turn] = URL.createObjectURL(blob)
    let t = chupTurns.find(x => x.turn === turn)
    if (t) { t.trangThai = "chua_doc"; t.loi = ""; t.may = []; t.tam = []; t.soat = false; t.url = ""; t.v = Date.now() }
    else chupTurns.push({ turn, path: "", url: "", v: Date.now(), trangThai: "chua_doc", loi: "", may: [], tam: [], soat: false })
    chupDungBoards()
    chupVe()
    if (navigator.vibrate) navigator.vibrate(40)
    showToast("Đã chụp lượt " + turn, "success", 1500)
}
function chupMenuLuot(i) {
    if (chupDaKhoa()) return
    let t = chupTurns[i]
    let el = document.getElementById("chupCard")
    let o = document.createElement("div")
    o.className = "chMenu"
    o.innerHTML = "<div class='in'><div class='tt'>Lượt " + t.turn + (t.trangThai === "da_doc" ? " · " + t.tam.length + " tấm" : "") + "</div>" +
        ((chupAnhLocal[t.turn] || t.url) ? "<img src='" + (chupAnhLocal[t.turn] || t.url) + "'>" : "") +
        (t.loi ? "<div class='chLoi'>" + chupEsc(t.loi) + "</div>" : "") +
        "<label class='chBig acc'><input type='file' accept='image/*' capture='environment' style='display:none'>📷 Chụp lại lượt này</label>" +
        "<button type='button' class='chBig sec'>⟳ Xoay ảnh 90° (ảnh bị nằm ngang)</button>" +
        "<button type='button' class='chBig dg'>🗑 Xoá lượt này</button><button type='button' class='chBig sec'>Đóng</button></div>"
    el.appendChild(o)
    let [inp] = o.querySelectorAll("input")
    let [btXoay, btXoa, btDong] = o.querySelectorAll("button")
    btXoay.onclick = async () => { o.remove(); await chupXoayLuot(t.turn) }
    inp.onchange = () => { chupNhanAnh(inp, t.turn); o.remove() }
    btDong.onclick = () => o.remove()
    btXoa.onclick = () => {
        o.remove()
        showConfirm("Xoá lượt " + t.turn + "?", (t.tam.length ? t.tam.length + " tấm của lượt này sẽ bị bỏ khỏi phiếu." : "Ảnh lượt này sẽ bị bỏ."), async () => {
            chupTurns.splice(i, 1)
            await chupAnhXoa(chupSid + "_" + t.turn)
            if (chupCur >= chupTurns.length) chupCur = Math.max(0, chupTurns.length - 1)
            chupDungBoards(); chupVe()
        }, "Xoá lượt")
    }
}

/* Xoay ảnh lượt 90° theo chiều kim đồng hồ — máy nào vẫn lưu lệch thì thợ tự xoay; xoay xong phải đọc lại
   (số đã đọc + chấm vị trí tính trên ảnh cũ). Ghi đè cùng đường dẫn khi tải lên, mã ?v= mới. */
async function chupXoayLuot(turn) {
    let blob = await chupAnhDoc(chupSid + "_" + turn)
    if (!blob) { showToast("Mất ảnh trong máy — chụp lại lượt này", "error"); return }
    let moi = await chupNen(new File([blob], "luot.jpg", { type: "image/jpeg" }), true)
    await chupAnhGhi(chupSid + "_" + turn, moi)
    if (chupAnhLocal[turn]) try { URL.revokeObjectURL(chupAnhLocal[turn]) } catch {}
    chupAnhLocal[turn] = URL.createObjectURL(moi)
    let t = chupTurns.find(x => x.turn === turn)
    if (t) { t.trangThai = "chua_doc"; t.loi = ""; t.may = []; t.tam = []; t.soat = false; t.url = ""; t.v = Date.now() }
    chupView = "chup"
    chupDungBoards(); chupVe()
    showToast("Đã xoay lượt " + turn + " — bấm Đọc tất cả để đọc lại", "success", 3000)
}

/* ── Đọc tất cả: tải ảnh lên kho → ghi dòng ảnh lượt → gọi hàm đọc ── */
async function chupDocTatCa() {
    if (chupDangDoc) return
    if (!navigator.onLine) { showToast("Đang mất mạng — có mạng rồi bấm đọc lại", "error", 4000); return }
    let codeHash = getDeviceCodeHash()
    if (!codeHash) { showToast("Máy chưa có mã thiết bị — không đọc ảnh được", "error", 4000); return }
    let ds = chupTurns.filter(t => t.trangThai !== "da_doc")
    if (!ds.length) return
    chupDangDoc = true
    let xong = 0, hong = 0
    let ve = () => { let p = document.getElementById("chupProg"); if (p) p.innerHTML = "<div class='bar'><div style='width:" + Math.round(xong / ds.length * 100) + "%'></div></div>Đọc " + xong + " / " + ds.length + " ảnh" + (hong ? " · <b style='color:#DC2626'>" + hong + " hỏng</b>" : "") }
    chupVe(); ve()
    let hang = ds.slice()
    async function tho() {
        while (hang.length) {
            let t = hang.shift()
            t.trangThai = "dang_doc"; t.loi = ""
            try { await chupDocMot(t, codeHash) } catch (e) { t.trangThai = "loi"; t.loi = e.message || String(e); hong++ }
            xong++
            chupLuuState(); chupVe(); ve()
        }
    }
    await Promise.all(Array.from({ length: CHUP_DOC_SONG_SONG }, tho))
    chupDangDoc = false
    chupDungBoards()
    if (!hong) { chupView = "soat"; chupCur = 0; showToast("Đã đọc xong " + ds.length + " ảnh — soát từng ảnh", "success") }
    else showToast(hong + " ảnh đọc hỏng (ô đỏ) — bấm Đọc tất cả để đọc lại, hoặc soát rồi gõ tay", "error", 5000)
    chupVe()
}
async function chupDocMot(t, codeHash) {
    let blob = await chupAnhDoc(chupSid + "_" + t.turn)
    if (!t.url) {
        if (!blob) throw new Error("Mất ảnh trong máy — chụp lại lượt này")
        let path = chupSid + "/" + t.turn + ".jpg"
        let up = await sb.storage.from(CHUP_BUCKET).upload(path, blob, { upsert: true, contentType: "image/jpeg" })
        if (up.error) throw new Error("Tải ảnh lên: " + up.error.message)
        let pub = sb.storage.from(CHUP_BUCKET).getPublicUrl(path).data.publicUrl
        t.path = path
        t.url = pub + "?v=" + (t.v || Date.now())
        // Ghi dòng SAU khi ảnh đã lên — hàm dọn ảnh chỉ thấy ảnh có dòng
        let { error } = await sb.from("phieu_do_anh_luot").upsert({ session_id: chupSid, turn: t.turn, storage_path: path, url: t.url }, { onConflict: "session_id,turn" })
        if (error) throw new Error("Ghi ảnh lượt: " + error.message)
    }
    let ctl = new AbortController()
    let hen = setTimeout(() => ctl.abort(), 90000)
    let res, kq
    try {
        res = await fetch(CHUP_FN_URL, {
            method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
            body: JSON.stringify({ codeHash, imageUrl: t.url, sessionId: chupSid, turn: t.turn, nguoi: currentUser })
        })
        kq = await res.json()
    } finally { clearTimeout(hen) }
    if (!res.ok || !kq.success) throw new Error(kq && kq.error ? kq.error : "Máy chủ báo lỗi " + res.status)
    t.may = (kq.tam || []).map(b => ({ l: b.l, w: b.w, y: b.y }))
    t.tam = t.may.map(b => ({ l: b.l, w: b.w, y: b.y, sua: false }))
    t.trangThai = "da_doc"; t.soat = false
    sb.from("phieu_do_anh_luot").update({ may_doc: t.may, nha_ai: kq.provider, model: kq.model }).eq("session_id", chupSid).eq("turn", t.turn).then(() => {})
}

/* ── Soát từng ảnh ── */
function chupDenLuot(i) { chupCur = i; chupSel = null; chupBuf = ""; chupVe() }
function chupVeSoat() {
    if (!chupTurns.length) return "<p class='chMut'>Chưa chụp lượt nào.</p>"
    if (chupCur >= chupTurns.length) chupCur = 0
    let t = chupTurns[chupCur]
    let khoa = chupDaKhoa()
    let nhieu = t.tam.length > 4
    let src = chupAnhLocal[t.turn] || t.url || ""
    let h = chupThumbs(true)
    h += "<div class='chPhoto" + (nhieu ? " nho" : "") + "' id='chupPhoto'>" + (src ? "<img src='" + src + "'>" : "<div class='chMut' style='padding:40px 8px;color:#fff'>Không còn ảnh trong máy</div>")
    t.tam.forEach((b, i) => {
        let y = b.y != null ? b.y : Math.round((i + 0.5) * 100 / Math.max(1, t.tam.length))
        let chon = chupSel && chupSel.i === i
        h += "<div class='chMk" + (chon ? " sel" : "") + "' style='top:" + y + "%'>" + (i + 1) + "</div>"
        h += "<div class='chTg" + (chon ? " sel" : b.sua ? " sua" : "") + (chupSoHopLe(b) ? "" : " err") + "' style='top:" + y + "%'>" + b.l + "·" + b.w + "</div>"
    })
    h += "</div>"
    h += "<div class='chNav'><button type='button' onclick='chupDenLuot(" + Math.max(0, chupCur - 1) + ")'>◀</button><span>Lượt " + t.turn + " · " + (chupCur + 1) + "/" + chupTurns.length + " · " + t.tam.length + " tấm</span><button type='button' onclick='chupDenLuot(" + Math.min(chupTurns.length - 1, chupCur + 1) + ")'>▶</button></div>"
    if (t.trangThai === "loi") h += "<div class='chLoi'>Ảnh này đọc hỏng: " + chupEsc(t.loi) + " — bấm ＋ Thêm tấm để gõ tay, hoặc quay lại ① Chụp để đọc lại.</div>"
    if (t.trangThai === "chua_doc" || t.trangThai === "dang_doc") h += "<div class='chLoi'>Ảnh này chưa đọc — quay lại ① Chụp bấm Đọc tất cả.</div>"
    h += "<div class='chDs" + (nhieu ? " nho" : "") + "'>" + t.tam.map((b, i) => {
        let sl = chupSel && chupSel.i === i && chupSel.k === "l", sw = chupSel && chupSel.i === i && chupSel.k === "w"
        let vl = sl && chupBuf ? chupBuf : b.l, vw = sw && chupBuf ? chupBuf : b.w
        let sai = !chupSoHopLe(b)
        return "<div class='chTam'><span class='n'>" + (i + 1) + "</span>" +
            "<div class='o" + (sl ? " sel" : "") + (b.sua ? " sua" : "") + (sai && !sl ? " err" : "") + "' data-i='" + i + "' data-k='l'><small>dài</small>" + vl + "</div>" +
            "<div class='o" + (sw ? " sel" : "") + (b.sua ? " sua" : "") + (sai && !sw ? " err" : "") + "' data-i='" + i + "' data-k='w'><small>rộng</small>" + vw + "</div>" +
            (khoa ? "<span></span>" : "<button type='button' class='x' data-i='" + i + "'>✕</button>") + "</div>"
    }).join("") + "</div>"
    if (chupSel && !khoa) {
        h += "<div class='chMini'>" + ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "⌫", "Xong"].map(k => "<button type='button' class='" + (k.length > 1 ? "fn" : "") + "' data-k='" + k + "'>" + k + "</button>").join("") + "</div>"
    } else if (!khoa) {
        h += "<div class='chHai'><button type='button' onclick='chupThemTam()'>＋ Thêm tấm</button><button type='button' class='ok' onclick='chupDungHet()'>✓ Đúng hết → ảnh sau</button></div>"
    }
    return h
}
function chupGanSuKienSoat() {
    let el = document.getElementById("chupCard")
    if (chupDaKhoa()) return
    el.querySelectorAll(".chTam .o").forEach(o => o.onclick = () => { chupSel = { i: +o.dataset.i, k: o.dataset.k }; chupBuf = ""; chupVe() })
    el.querySelectorAll(".chTam .x").forEach(b => b.onclick = () => chupHoiBo(+b.dataset.i))
    el.querySelectorAll(".chMini button").forEach(b => b.onclick = () => chupPhim(b.dataset.k))
    let ph = document.getElementById("chupPhoto")
    if (ph) ph.onclick = chupPhongTo
}
function chupPhim(k) {
    if (!chupSel) return
    let t = chupTurns[chupCur], b = t.tam[chupSel.i]
    if (k === "⌫") { chupBuf = chupBuf.slice(0, -1); chupVe(); return }
    if (k === "Xong") { chupSel = null; chupBuf = ""; chupVe(); return }
    chupBuf += k
    if (chupBuf.length === 2) {
        let v = parseInt(chupBuf, 10)
        if (b[chupSel.k] !== v) { b[chupSel.k] = v; b.sua = true; t.soat = false }
        chupBuf = ""
        // gõ xong dài thì tự nhảy sang rộng cùng tấm; xong rộng thì đóng bàn phím
        chupSel = chupSel.k === "l" ? { i: chupSel.i, k: "w" } : null
        chupDungBoards()
        if (!chupSel) speakLines([numberToVi(b.l), numberToVi(b.w)])
    }
    chupVe()
}
function chupHoiBo(i) {
    let t = chupTurns[chupCur], b = t.tam[i]
    speakLines(["Bỏ tấm " + numberToVi(b.l) + ", " + numberToVi(b.w) + "?"])
    showConfirm("Bỏ tấm số " + (i + 1) + " của lượt " + t.turn + "?", b.l + " × " + b.w, () => {
        t.tam.splice(i, 1); t.soat = false; chupSel = null; chupDungBoards(); chupVe()
    }, "Bỏ tấm")
}
function chupThemTam() {
    let t = chupTurns[chupCur]
    t.tam.push({ l: 0, w: 0, y: null, sua: true })
    t.soat = false
    chupSel = { i: t.tam.length - 1, k: "l" }; chupBuf = ""
    chupDungBoards(); chupVe()
}
function chupDungHet() {
    let t = chupTurns[chupCur]
    if (t.trangThai !== "da_doc" && !t.tam.length) { showToast("Ảnh này chưa có tấm nào — đọc lại hoặc ＋ Thêm tấm", "warning"); return }
    if (t.tam.some(b => !chupSoHopLe(b))) { showToast("Còn tấm có số ngoài khoảng (ô đỏ) — dài 10–50, rộng 5–70", "error", 4000); return }
    if (t.trangThai !== "da_doc") t.trangThai = "da_doc" // ảnh hỏng nhưng thợ đã gõ tay đủ
    t.soat = true
    chupLuuState()
    let sau = chupTurns.findIndex((x, i) => i > chupCur && !x.soat)
    if (sau < 0) sau = chupTurns.findIndex(x => !x.soat)
    if (sau < 0) { chupView = "gui"; showToast("Đã soát hết " + chupTurns.length + " ảnh", "success") }
    else chupCur = sau
    chupSel = null
    chupVe()
}
function chupPhongTo() {
    let t = chupTurns[chupCur]
    let src = chupAnhLocal[t.turn] || t.url
    if (!src) return
    let o = document.createElement("div")
    o.className = "chZoom"
    o.innerHTML = "<button type='button'>✕ Đóng</button><div class='w'><img src='" + src + "'>" +
        t.tam.map((b, i) => "<div class='chTg' style='top:" + (b.y != null ? b.y : Math.round((i + 0.5) * 100 / t.tam.length)) + "%'>" + (i + 1) + ") " + b.l + "·" + b.w + "</div>").join("") + "</div>"
    o.querySelector("button").onclick = () => o.remove()
    document.body.appendChild(o)
}

/* ── Gửi ── */
function chupVeGui() {
    let lyDo = chupLyDoChuaGui()
    let sua = boards.filter(b => b.sua).length
    let vol = calcVolumeFromBoards(boards, thickness.value)
    let order = [], cols = {}
    boards.forEach(b => { if (!cols[b.l]) { cols[b.l] = []; order.push(b.l) } cols[b.l].push(b) })
    let h = "<div class='chKv'><span>Số lượt / ảnh</span><b>" + chupTurns.length + "</b></div>" +
        "<div class='chKv'><span>Tổng số tấm</span><b>" + boards.length + "</b></div>" +
        "<div class='chKv'><span>Khối lượng</span><b>" + vol.toFixed(4) + " m³</b></div>" +
        "<div class='chKv'><span>Tấm sửa tay</span><b>" + sua + "</b></div>"
    if (boards.length) h += "<div class='padView' style='height:auto;max-height:220px'><div class='padPaper'>" + order.map(l => "<div class='padCol'><div class='h'>" + l + "</div>" + cols[l].map(b => "<div class='v" + (b.sua ? " mm" : "") + "'>" + b.w + "</div>").join("") + "<div class='c'>" + cols[l].length + " t</div></div>").join("") + "</div></div>"
    if (chupDaKhoa()) return h
    if (lyDo) h += "<div class='chLoi'>Chưa gửi được: " + chupEsc(lyDo) + "</div>"
    let laGuiLai = chupServer && (chupServer.status === "chờ duyệt" || chupServer.status === "trả lại")
    h += "<button type='button' class='chBig pri' onclick='chupGui()'" + (lyDo ? " disabled" : "") + ">📤 " + (laGuiLai ? "Gửi lại cho thủ kho" : "Gửi thủ kho duyệt") + "</button>"
    h += "<p class='chMut'>Gửi xong vẫn sửa được cho tới khi thủ kho duyệt.</p>"
    return h
}
async function chupGui() {
    showToast("Đang gửi...", "warning", 30000)
    let r = await syncToSystem()
    if (r.ok) showToast("Đã gửi — chờ thủ kho duyệt ✓", "success", 3000)
    else if (r.queued) showToast("⚠ Chưa gửi được (" + r.reason + ") — máy sẽ tự gửi lại khi có mạng", "error", 6000)
    else showToast("⚠ " + r.reason, "error", 6000)
    await chupHoiTrangThai()
}
