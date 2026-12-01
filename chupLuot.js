/* ═══════════ CHỤP TỪNG LƯỢT (PA3) — CHỈ KIỆN NGUYÊN · phương án C (user chốt 30-11-2026) ═══════════
   Người xếp ghi phấn số đo lên từng tấm (dài dm trên, rộng cm dưới, viết XUÔI theo hướng chụp), xếp xong
   một lượt thì chụp. Việc của người xếp CHỈ là bảo đảm ảnh nhìn rõ hết số bằng mắt (máy chấm mờ/tối ngay
   khi chụp, thợ chọn Dùng / Chụp lại) rồi Gửi — KHÔNG soát, KHÔNG sửa số. Gửi xong điện thoại tự đọc ngầm
   (hàm máy chủ doc-so-tren-tam tự ghi kết quả vào phieu_do_anh_luot), THỦ KHO soát + sửa số + duyệt ở GTH:
   Lò sấy › mẻ xếp › Đầu ra › 📸 Chờ duyệt.

   Ràng buộc (đừng phá):
   · Ảnh nằm trong máy (IndexedDB) ngay khi chụp → mất mạng vẫn chụp được.
   · Tải ảnh lên kho XONG mới ghi dòng phieu_do_anh_luot — hàm dọn ảnh chỉ thấy ảnh có dòng.
   · Chụp lại / xoay = ghi đè CÙNG đường dẫn (app không có quyền xoá ảnh) + mã ?v= mới; hàm đọc chỉ ghi
     kết quả khi url dòng vẫn đúng ảnh vừa đọc.
   · Tự xoay: máy báo tấm nằm DỌC → xoay 90° rồi ĐỌC LẠI (ảnh nghiêng chỉ đọc đúng ~75%); có tấm bị báo
     chữ ngược → quay 180° rồi ĐỌC LẠI, giữ lần ít tấm ngược hơn (v32 — đọc ảnh ngược hay đảo dài/rộng,
     nhầm 1↔7). Đừng hỏi máy góc xoay (thử 30-11: luôn trả 0).
   · Nén ảnh qua thẻ <img> (chupNen) — createImageBitmap trên Safari bỏ qua cờ xoay EXIF (v30).
   · boards dựng lại từ số máy đọc các lượt (chupDungBoards) — đừng sửa boards trực tiếp ở chế độ này.
   Dùng chung biến/hàm của app.js (boards, currentSessionId, sb, showConfirm, syncToSystem…). */

const CHUP_BUCKET = "do-go-anh-luot"
const CHUP_FN_URL = SUPABASE_URL + "/functions/v1/doc-so-tren-tam"
const CHUP_DAI = [10, 50], CHUP_RONG = [5, 70]
const CHUP_DOC_SONG_SONG = 2

let chupTurns = []        // [{turn, path, url, v, trangThai:'chua_doc'|'dang_doc'|'da_doc'|'loi', loi, tam:[{l,w,y,nguoc}], xoay90, xoay180, canhBao}]
let chupSid = null        // session đang nạp
let chupView = "chup"     // 'chup' | 'gui'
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

/* ── Chấm ảnh mờ / tối ngay sau khi chụp (không cần mạng) ──
   Độ nét = phương sai Laplace trên ảnh xám thu nhỏ (cạnh dài 320 px); độ sáng = trung bình xám;
   chói = tỷ lệ điểm gần trắng tuyệt đối. ⚠️ NGƯỠNG TẠM (30-11-2026, chưa có ảnh mờ thật để chỉnh) —
   vân gỗ nhiều nét nhỏ nên ảnh hơi mờ vẫn có thể qua; đặt lỏng để không báo oan. Chỉ CẢNH BÁO, không chặn. */
const CHUP_NGUONG = { net: 60, toi: 70, choi: 0.25 } // đo 30-11 trên ảnh mẫu: nét 594–867 · nhoè nhẹ 91–165 (vẫn đọc được) · nhoè rõ 4–33 · sáng thường 150–168, tối 52–58
async function chupChamAnh(blob) {
    try {
        let url = URL.createObjectURL(blob)
        let img = new Image(); img.src = url; await img.decode(); URL.revokeObjectURL(url)
        let k = 320 / Math.max(img.naturalWidth, img.naturalHeight)
        let w = Math.max(8, Math.round(img.naturalWidth * k)), h = Math.max(8, Math.round(img.naturalHeight * k))
        let cv = document.createElement("canvas"); cv.width = w; cv.height = h
        let g = cv.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h)
        let px = g.getImageData(0, 0, w, h).data
        let xam = new Float32Array(w * h), tong = 0, choi = 0
        for (let i = 0; i < w * h; i++) {
            let v = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]
            xam[i] = v; tong += v; if (v > 250) choi++
        }
        let s = 0, s2 = 0, n = 0
        for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
            let i = y * w + x
            let lap = xam[i - w] + xam[i + w] + xam[i - 1] + xam[i + 1] - 4 * xam[i]
            s += lap; s2 += lap * lap; n++
        }
        let tb = s / n
        return { net: Math.round(s2 / n - tb * tb), sang: Math.round(tong / (w * h)), choi: choi / (w * h) }
    } catch { return null }
}
function chupLoiAnh(ch) {
    if (!ch) return ""
    if (ch.sang < CHUP_NGUONG.toi) return "Ảnh có vẻ TỐI — bật đèn / ra chỗ sáng rồi chụp lại"
    if (ch.choi > CHUP_NGUONG.choi) return "Ảnh có vẻ CHÓI — đổi góc chụp tránh ánh đèn"
    if (ch.net < CHUP_NGUONG.net) return "Ảnh có vẻ MỜ / RUNG — giữ chắc máy rồi chụp lại"
    return ""
}

/* ── Danh sách tấm của phiếu = dựng lại từ số MÁY đọc của các lượt (người xếp không sửa số —
   user chốt 30-11-2026; số do thủ kho soát + sửa trên GTH lúc duyệt) ── */
function chupDungBoards() {
    boards = []
    chupTurns.forEach(t => (t.tam || []).forEach(b => {
        let x = { l: b.l, w: b.w, turn: t.turn }
        if (b.nguoc) x.nguoc = true
        boards.push(x)
    }))
    currentTurn = chupTurns.length ? Math.max(...chupTurns.map(t => t.turn)) : 1
    activeTurn = currentTurn
    updateSummary()
    saveState()
    chupLuuState()
}

/* Gửi được chưa — syncToSystem gọi hàm này. Phương án C: chỉ cần có ảnh, KHÔNG cần đọc xong
   (điện thoại đọc ngầm sau khi gửi; thủ kho đọc lượt còn thiếu ngay trên GTH). */
function chupLyDoChuaGui() {
    if (!chupTurns.length) return "Chưa chụp lượt nào"
    let chuaLen = chupTurns.filter(t => !t.url).length
    if (chuaLen) return chuaLen + " ảnh chưa tải lên — kiểm tra mạng"
    return ""
}

/* ── Vào màn (app.js applyInputModeUI gọi khi cách đo = chụp lượt) ── */
async function chupVao() {
    if (!currentSessionId) currentSessionId = Date.now()
    if (chupSid !== currentSessionId) {
        Object.values(chupAnhLocal).forEach(u => { try { URL.revokeObjectURL(u) } catch {} })
        chupAnhLocal = {}
        chupSid = currentSessionId
        chupTurns = chupNapState(chupSid)
        chupView = "chup"; chupServer = null
        chupDungBoards()
        chupDonAnhCu()
    }
    await Promise.all(chupTurns.map(async t => {
        if (chupAnhLocal[t.turn]) return
        let b = await chupAnhDoc(chupSid + "_" + t.turn)
        if (b) chupAnhLocal[t.turn] = URL.createObjectURL(b)
    }))
    chupVe()
    await chupHoiTrangThai()
    chupTaiLenNgam()
    if (chupServer && chupServer.status === "chờ duyệt") chupDocNgam()
}
async function chupHoiTrangThai() {
    try {
        let { data } = await sb.from("bundle_measurements").select("status, tra_lai_ly_do, tra_lai_by, duyet_by, deleted").eq("session_id", chupSid).maybeSingle()
        chupServer = data || null
        chupVe()
    } catch {}
}
function chupDaKhoa() { return chupServer && !chupServer.deleted && (chupServer.status === "chờ gán" || chupServer.status === "đã gán") }
function chupDaGui() { return chupServer && !chupServer.deleted && chupServer.status === "chờ duyệt" }

/* ── Vẽ ── */
function chupVe() {
    let el = document.getElementById("chupCard")
    if (!el) return
    let h = chupBang()
    h += "<div class='chTabs chTabs2'>" +
        ["chup:① Chụp", "gui:② Gửi thủ kho"].map(x => { let [k, n] = x.split(":"); return "<button type='button' class='" + (chupView === k ? "on" : "") + "' onclick='chupDoiView(\"" + k + "\")'>" + n + "</button>" }).join("") + "</div>"
    h += chupView === "gui" ? chupVeGui() : chupVeChup()
    el.innerHTML = h
}
function chupBang() {
    if (!chupServer || chupServer.deleted) return ""
    if (chupServer.status === "trả lại") return "<div class='chBang err'>↩ Thủ kho <b>" + chupEsc(chupServer.tra_lai_by || "") + "</b> trả lại: " + chupEsc(chupServer.tra_lai_ly_do || "") + "<br>Chụp lại lượt bị nhắc (bấm vào ảnh) rồi vào ② Gửi lại.</div>"
    if (chupServer.status === "chờ duyệt") return "<div class='chBang wn'>⏳ Đã gửi — thủ kho đang soát. Ảnh nào mờ vẫn chụp lại được, máy tự gửi bổ sung.</div>"
    if (chupDaKhoa()) return "<div class='chBang ok'>✓ Thủ kho " + chupEsc(chupServer.duyet_by || "") + " đã duyệt. Bấm \"Kiện mới\" để làm kiện khác.</div>"
    return ""
}
function chupEsc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])) }
function chupDoiView(v) { chupView = v; chupVe() }
function chupThumbs() {
    if (!chupTurns.length) return ""
    return "<div class='chThumbs'>" + chupTurns.map((t, i) => {
        let cls = "chTh", ic = ""
        if (t.trangThai === "loi") { cls += " err"; ic = "!" }
        else if (!t.url) ic = "↑"
        else if (t.trangThai === "dang_doc") ic = "…"
        else if (t.trangThai === "da_doc") { cls += " ok"; ic = "✓" }
        if (t.canhBao) cls += " wn"
        let src = chupAnhLocal[t.turn] || t.url || ""
        return "<div class='" + cls + "' onclick='chupMenuLuot(" + i + ")'>" + (src ? "<img src='" + src + "'>" : "") +
            "<b>L" + t.turn + (t.trangThai === "da_doc" ? "·" + t.tam.length + "t" : "") + "</b>" + (ic ? "<i>" + ic + "</i>" : "") + "</div>"
    }).join("") + "</div>"
}
function chupVeChup() {
    let khoa = chupDaKhoa()
    let soTiep = chupTurns.length ? Math.max(...chupTurns.map(t => t.turn)) + 1 : 1
    let h = "<div class='chTip'>✍️ Viết <b>xuôi</b> theo hướng chụp · <b>dài trên, rộng dưới</b><br>📷 Chụp lọt trọn số, đủ sáng, giữ chắc máy — <b>mắt nhìn rõ hết số là được</b></div>"
    if (!khoa) h += "<label class='chShutter'><input type='file' accept='image/*' capture='environment' onchange='chupNhanAnh(this, null)' style='display:none'>📷 CHỤP LƯỢT " + soTiep + "</label>"
    h += "<div class='chDem'>Đã chụp <b>" + chupTurns.length + "</b> lượt" + (chupTurns.length ? " · bấm vào ảnh để xem / chụp lại / xoá" : "") + "</div>"
    h += chupThumbs()
    if (chupTurns.length && !khoa) h += "<button type='button' class='chBig pri' onclick='chupDoiView(\"gui\")'>Xong kiện → ② Gửi thủ kho</button>"
    h += "<p class='chMut'>Mất mạng vẫn chụp được — ảnh nằm trong máy, có mạng tự tải lên.</p>"
    return h
}

/* ── Chụp: xem ảnh to + cảnh báo mờ/tối → thợ chọn Dùng ảnh / Chụp lại ── */
async function chupNhanAnh(input, turnCu) {
    let f = input.files && input.files[0]
    input.value = ""
    if (!f) return
    let blob = await chupNen(f)
    let loi = chupLoiAnh(await chupChamAnh(blob))
    chupXemTruoc(blob, turnCu, loi)
}
function chupXemTruoc(blob, turnCu, loi) {
    let url = URL.createObjectURL(blob)
    let o = document.createElement("div")
    o.className = "chMenu chXem"
    let turn = turnCu != null ? turnCu : (chupTurns.length ? Math.max(...chupTurns.map(t => t.turn)) + 1 : 1)
    o.innerHTML = "<div class='in'><div class='tt'>Lượt " + turn + " — nhìn rõ hết số trên các tấm?</div>" +
        (loi ? "<div class='chLoi chLoiTo'>⚠ " + chupEsc(loi) + "</div>" : "") +
        "<img src='" + url + "'>" +
        "<label class='chBig " + (loi ? "acc" : "sec") + "'><input type='file' accept='image/*' capture='environment' style='display:none'>📷 Chụp lại</label>" +
        "<button type='button' class='chBig " + (loi ? "sec" : "pri") + "'>" + (loi ? "Vẫn dùng ảnh này" : "✓ Rõ, dùng ảnh này") + "</button></div>"
    document.body.appendChild(o)
    if (loi && navigator.vibrate) navigator.vibrate([100, 60, 100])
    let inp = o.querySelector("input"), bt = o.querySelector("button")
    inp.onchange = () => { o.remove(); URL.revokeObjectURL(url); chupNhanAnh(inp, turnCu) }
    bt.onclick = async () => { o.remove(); URL.revokeObjectURL(url); await chupLuuAnh(blob, turn, !!loi) }
}
async function chupLuuAnh(blob, turn, canhBao) {
    await chupAnhGhi(chupSid + "_" + turn, blob)
    if (chupAnhLocal[turn]) try { URL.revokeObjectURL(chupAnhLocal[turn]) } catch {}
    chupAnhLocal[turn] = URL.createObjectURL(blob)
    let t = chupTurns.find(x => x.turn === turn)
    let moi = { trangThai: "chua_doc", loi: "", tam: [], url: "", path: "", v: Date.now(), xoay90: false, xoay180: false, canhBao }
    if (t) Object.assign(t, moi)
    else chupTurns.push({ turn, ...moi })
    chupTurns.sort((a, b) => a.turn - b.turn)
    chupDungBoards(); chupVe()
    if (navigator.vibrate) navigator.vibrate(40)
    showToast("Đã lưu lượt " + turn, "success", 1200)
    await chupTaiLenNgam()
    if (chupDaGui()) chupDocNgam() // đã gửi rồi mà chụp lại → đọc + gửi bổ sung ngay
}
function chupMenuLuot(i) {
    let t = chupTurns[i]
    let src = chupAnhLocal[t.turn] || t.url
    let khoa = chupDaKhoa()
    let o = document.createElement("div")
    o.className = "chMenu"
    o.innerHTML = "<div class='in'><div class='tt'>Lượt " + t.turn + (t.trangThai === "da_doc" ? " · máy đọc " + t.tam.length + " tấm" : "") + "</div>" +
        (src ? "<img src='" + src + "'>" : "") +
        (t.loi ? "<div class='chLoi'>" + chupEsc(t.loi) + "</div>" : "") +
        (khoa ? "" : "<label class='chBig acc'><input type='file' accept='image/*' capture='environment' style='display:none'>📷 Chụp lại lượt này</label>" +
            "<button type='button' class='chBig sec' data-k='xoay'>⟳ Xoay ảnh 90° (ảnh bị nằm ngang)</button>" +
            "<button type='button' class='chBig dg' data-k='xoa'>🗑 Xoá lượt này</button>") +
        "<button type='button' class='chBig sec' data-k='dong'>Đóng</button></div>"
    document.body.appendChild(o)
    let inp = o.querySelector("input")
    if (inp) inp.onchange = () => { o.remove(); chupNhanAnh(inp, t.turn) }
    o.querySelectorAll("button").forEach(b => b.onclick = async () => {
        o.remove()
        if (b.dataset.k === "xoay") await chupXoayLuot(t.turn)
        if (b.dataset.k === "xoa") showConfirm("Xoá lượt " + t.turn + "?", "Ảnh và số máy đọc của lượt này sẽ bị bỏ khỏi phiếu.", async () => {
            chupTurns.splice(i, 1)
            await chupAnhXoa(chupSid + "_" + t.turn)
            chupDungBoards(); chupVe()
            if (chupDaGui()) chupGuiNgam()
        }, "Xoá lượt")
    })
}
/* Xoay ảnh lượt 90° (thợ tự bấm) — xoay xong đọc lại; ghi đè cùng đường dẫn + mã ?v= mới */
async function chupXoayLuot(turn) {
    let blob = await chupAnhDoc(chupSid + "_" + turn)
    if (!blob) { showToast("Mất ảnh trong máy — chụp lại lượt này", "error"); return }
    let moi = await chupNen(new File([blob], "luot.jpg", { type: "image/jpeg" }), true)
    let t = chupTurns.find(x => x.turn === turn)
    await chupLuuAnh(moi, turn, t ? t.canhBao : false)
}

/* ── Tải ảnh lên kho ngầm: ảnh lên XONG mới ghi dòng phieu_do_anh_luot (hàm dọn chỉ thấy ảnh có dòng) ── */
let chupDangTai = false
async function chupTaiLenNgam() {
    if (chupDangTai || !navigator.onLine) return
    chupDangTai = true
    try {
        for (let t of chupTurns.filter(x => !x.url)) {
            try { await chupTaiMot(t) } catch (e) { t.loi = "Tải ảnh lên: " + (e.message || e) }
            chupLuuState(); chupVe()
        }
    } finally { chupDangTai = false }
}
async function chupTaiMot(t) {
    let blob = await chupAnhDoc(chupSid + "_" + t.turn)
    if (!blob) throw new Error("Mất ảnh trong máy — chụp lại lượt này")
    let path = chupSid + "/" + t.turn + ".jpg"
    let up = await sb.storage.from(CHUP_BUCKET).upload(path, blob, { upsert: true, contentType: "image/jpeg" })
    if (up.error) throw new Error(up.error.message)
    t.path = path
    t.url = sb.storage.from(CHUP_BUCKET).getPublicUrl(path).data.publicUrl + "?v=" + (t.v || Date.now())
    let { error } = await sb.from("phieu_do_anh_luot").upsert({ session_id: chupSid, turn: t.turn, storage_path: path, url: t.url, may_doc: null }, { onConflict: "session_id,turn" })
    if (error) { t.url = ""; throw new Error(error.message) }
    t.loi = ""
}

/* ── Đọc ngầm sau khi gửi: tự xoay 90° khi tấm nằm dọc (đọc lại), quay 180° cho dễ nhìn khi
   phần lớn chữ ngược (số giữ nguyên). Đọc xong gửi bổ sung số cho thủ kho. ── */
let chupDangDoc = false
async function chupDocNgam() {
    if (chupDangDoc || !navigator.onLine) return
    let codeHash = getDeviceCodeHash()
    if (!codeHash) return
    chupDangDoc = true
    try {
        await chupTaiLenNgam()
        let hang = chupTurns.filter(t => t.url && t.trangThai !== "da_doc")
        async function tho() {
            while (hang.length) {
                let t = hang.shift()
                t.trangThai = "dang_doc"; chupVe()
                try { await chupDocMot(t, codeHash) } catch (e) { t.trangThai = "loi"; t.loi = "Máy đọc: " + (e.message || e) }
                chupDungBoards(); chupVe()
            }
        }
        await Promise.all(Array.from({ length: CHUP_DOC_SONG_SONG }, tho))
    } finally { chupDangDoc = false }
    if (chupDaGui()) chupGuiNgam()
}
async function chupGoiDoc(t, codeHash) {
    let ctl = new AbortController(), hen = setTimeout(() => ctl.abort(), 90000)
    try {
        let res = await fetch(CHUP_FN_URL, {
            method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
            body: JSON.stringify({ codeHash, imageUrl: t.url, sessionId: chupSid, turn: t.turn, nguoi: currentUser })
        })
        let kq = await res.json()
        if (!res.ok || !kq.success) throw new Error(kq && kq.error ? kq.error : "máy chủ báo lỗi " + res.status)
        return kq
    } finally { clearTimeout(hen) }
}
async function chupDocMot(t, codeHash) {
    let kq = await chupGoiDoc(t, codeHash)
    // Tấm nằm DỌC trong ảnh (cầm máy ngang): đọc ảnh nghiêng chỉ ~75% (thử 30-11) → xoay 90° rồi đọc lại
    if (kq.huong === "doc" && !t.xoay90) {
        let blob = await chupAnhDoc(chupSid + "_" + t.turn)
        let moi = await chupNen(new File([blob], "luot.jpg", { type: "image/jpeg" }), true)
        await chupAnhGhi(chupSid + "_" + t.turn, moi)
        if (chupAnhLocal[t.turn]) try { URL.revokeObjectURL(chupAnhLocal[t.turn]) } catch {}
        chupAnhLocal[t.turn] = URL.createObjectURL(moi)
        t.xoay90 = true; t.url = ""; t.v = Date.now()
        await chupTaiMot(t)
        kq = await chupGoiDoc(t, codeHash)
    }
    let tam = (kq.tam || []).map(b => ({ l: b.l, w: b.w, y: b.y, nguoc: !!b.nguoc }))
    // ĐỌC HAI CHIỀU (v32, ca thật 30-11 phiếu "A"): đọc ẢNH NGƯỢC thì máy hay đảo dài/rộng, nhầm 1↔7, đọc thừa
    // tấm — cùng ảnh đó quay xuôi đọc đúng 4/4. Máy KHÔNG báo đủ tấm ngược (lượt 1 chỉ báo 2/4) nên đừng chờ
    // "quá nửa": có DÙ MỘT tấm bị báo ngược → quay 180°, đọc lại, giữ lần có ÍT tấm ngược hơn (ảnh xuôi
    // trong các lần thử luôn 0 tấm bị báo ngược). Lần đầu tốt hơn thì lật vị trí chấm theo ảnh đã quay.
    let soNguoc = tam.filter(b => b.nguoc).length
    if (soNguoc > 0 && !t.xoay180) {
        let blob = await chupAnhDoc(chupSid + "_" + t.turn)
        let mot = await chupNen(new File([blob], "a.jpg", { type: "image/jpeg" }), true)
        let hai = await chupNen(new File([mot], "b.jpg", { type: "image/jpeg" }), true)
        await chupAnhGhi(chupSid + "_" + t.turn, hai)
        if (chupAnhLocal[t.turn]) try { URL.revokeObjectURL(chupAnhLocal[t.turn]) } catch {}
        chupAnhLocal[t.turn] = URL.createObjectURL(hai)
        t.xoay180 = true; t.url = ""; t.v = Date.now()
        await chupTaiMot(t)
        let kq2 = await chupGoiDoc(t, codeHash)
        let tam2 = (kq2.tam || []).map(b => ({ l: b.l, w: b.w, y: b.y, nguoc: !!b.nguoc }))
        if (tam2.length && tam2.filter(b => b.nguoc).length < soNguoc) { tam = tam2; kq = kq2 }
        else tam = tam.map(b => ({ ...b, y: b.y != null ? 100 - b.y : null, nguoc: !b.nguoc })).reverse()
        await sb.from("phieu_do_anh_luot").update({ may_doc: tam, nha_ai: kq.provider, model: kq.model }).eq("session_id", chupSid).eq("turn", t.turn).eq("url", t.url)
    } else if (!kq.daGhi) {
        await sb.from("phieu_do_anh_luot").update({ may_doc: tam, nha_ai: kq.provider, model: kq.model }).eq("session_id", chupSid).eq("turn", t.turn).eq("url", t.url)
    }
    t.tam = tam
    t.trangThai = "da_doc"; t.loi = ""
}

/* ── Gửi ── */
function chupVeGui() {
    let lyDo = chupLyDoChuaGui()
    let docXong = chupTurns.filter(t => t.trangThai === "da_doc").length
    let canhBao = chupTurns.filter(t => t.canhBao).length
    let h = "<div class='chKv'><span>Số lượt / ảnh</span><b>" + chupTurns.length + "</b></div>" +
        "<div class='chKv'><span>Ảnh đã tải lên</span><b>" + chupTurns.filter(t => t.url).length + " / " + chupTurns.length + "</b></div>" +
        "<div class='chKv'><span>Máy đã đọc</span><b>" + docXong + " / " + chupTurns.length + " ảnh · " + boards.length + " tấm</b></div>" +
        (canhBao ? "<div class='chKv'><span>Ảnh bị cảnh báo mờ/tối</span><b style='color:#B45309'>" + canhBao + "</b></div>" : "")
    h += chupThumbs()
    if (chupDaKhoa()) return h
    if (lyDo) h += "<div class='chLoi'>Chưa gửi được: " + chupEsc(lyDo) + "</div>"
    let laGuiLai = chupServer && !chupServer.deleted && (chupServer.status === "chờ duyệt" || chupServer.status === "trả lại")
    h += "<button type='button' class='chBig pri' onclick='chupGui()'" + (lyDo ? " disabled" : "") + ">📤 " + (laGuiLai ? "Gửi lại cho thủ kho" : "Gửi thủ kho") + "</button>"
    h += "<p class='chMut'>Không cần chờ máy đọc xong — thủ kho soát số. Việc của người xếp: ảnh nhìn rõ hết số.</p>"
    return h
}
async function chupGui() {
    await chupTaiLenNgam()
    showToast("Đang gửi...", "warning", 30000)
    let r = await syncToSystem()
    if (r.ok) showToast("Đã gửi thủ kho ✓", "success", 3000)
    else if (r.queued) showToast("⚠ Chưa gửi được (" + r.reason + ") — máy sẽ tự gửi lại khi có mạng", "error", 6000)
    else showToast("⚠ " + r.reason, "error", 6000)
    await chupHoiTrangThai()
    if (chupDaGui()) chupDocNgam()
}
/* Gửi bổ sung lặng lẽ (sau khi đọc xong / chụp lại) — chỉ khi phiếu đang "chờ duyệt";
   phiếu bị trả lại thì để thợ tự bấm Gửi lại sau khi chụp lại xong các lượt bị nhắc. */
async function chupGuiNgam() {
    await chupHoiTrangThai()
    if (!chupDaGui()) return
    try { await syncToSystem() } catch {}
}
