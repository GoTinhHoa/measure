/* GIỌNG ĐỌC SỐ (v33, 01-12-2026)
 * Vì sao có tệp này: app đọc số bằng giọng của máy (speechSynthesis). iPhone cũ (VD iPhone 7 Plus iOS 15
 * của chị Mến) KHÔNG có giọng tiếng Việt, kể cả trong Cài đặt cũng không có để tải ⇒ Safari mượn giọng
 * nước ngoài đọc chữ Việt, nghe lạ. Bù lại: tiếng thu sẵn giọng Linh (giong-linh.m4a, sinh bằng
 * scripts/sinh-giong.py trên macOS) gồm số 0–99 · "phẩy" · vài câu ngắn — vị trí trong GIONG_BANG.
 *
 * Chế độ (Cài đặt › Giọng đọc, nhớ theo máy):
 *   'tu'  (mặc định) máy có giọng Việt → dùng giọng máy như cũ; không có → tiếng thu sẵn  (user chốt 01-12)
 *   'thu' luôn tiếng thu sẵn · 'may' luôn giọng máy
 * Tiếng thu sẵn phát qua Web Audio (một tệp, xếp lịch từng đoạn) — iOS chặn phát Audio mới ngoài thao tác
 * chạm, nên ngữ cảnh âm thanh được "mở khoá" ở lần chạm đầu tiên.
 */
const GIONG_KEY = "gth.giongDoc"
const GIONG_CAU = { phay: "phẩy", sai: "Sai, gõ lại", bo_tam: "Bỏ tấm", da_bo: "Đã bỏ" }
let giongChe = "tu"
try { giongChe = localStorage.getItem(GIONG_KEY) || "tu" } catch {}
let gCtx = null, gBuf = null, gNap = null, gDangPhat = []

function giongVietMay() {
    if (!window.speechSynthesis) return null
    return (speechSynthesis.getVoices() || []).find(v => /^vi/i.test(v.lang)) || null
}
function dungTiengThuSan() {
    if (giongChe === "thu") return true
    if (giongChe === "may") return !window.speechSynthesis
    return !giongVietMay()
}

function giongMoKhoa() {
    let AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return
    if (!gCtx) gCtx = new AC()
    if (gCtx.state === "suspended") gCtx.resume()
    // Phát 1 mẫu im lặng trong chính thao tác chạm — iOS cần thế mới cho phát về sau
    try { let b = gCtx.createBuffer(1, 1, 22050), s = gCtx.createBufferSource(); s.buffer = b; s.connect(gCtx.destination); s.start(0) } catch {}
}
document.addEventListener("touchend", giongMoKhoa, { capture: true, passive: true })
document.addEventListener("click", giongMoKhoa, { capture: true, passive: true })

function giongNap() {
    if (gBuf) return Promise.resolve(gBuf)
    if (gNap) return gNap
    giongMoKhoa()
    if (!gCtx) return Promise.reject(new Error("Máy không hỗ trợ phát âm thanh"))
    gNap = fetch("giong-linh.m4a").then(r => r.arrayBuffer()).then(ab => new Promise((ok, loi) => {
        gCtx.decodeAudioData(ab, ok, loi) // dạng callback — Safari cũ không trả Promise
    })).then(b => (gBuf = b)).catch(e => { gNap = null; throw e })
    return gNap
}

// Một số → các đoạn tiếng: 25 → ["25"] · 22.5 → ["22","phay","5"]
function giongDoanSo(n) {
    let s = String(n)
    if (s.includes(".")) {
        let [a, b] = s.split(".")
        return [...giongDoanSo(parseInt(a)), "phay", ...b.split("")]
    }
    let x = parseInt(s)
    if (x >= 0 && x < 100) return [String(x)]
    return s.replace(/\D/g, "").split("") // ngoài 0–99 (không có trong app) → đọc từng chữ số
}

function giongDung() {
    if (window.speechSynthesis) speechSynthesis.cancel()
    gDangPhat.forEach(s => { try { s.stop() } catch {} })
    gDangPhat = []
}

/* Đọc một chuỗi cụm: số (đọc như numberToVi) hoặc khoá câu trong GIONG_CAU.
 * VD noi([25, 23]) → "hai lăm" · "hai ba";  noi(["bo_tam", 25, 23]) */
function noi(cum) {
    giongDung()
    if (!dungTiengThuSan()) {
        let vg = giongVietMay()
        cum.forEach(c => {
            let u = new SpeechSynthesisUtterance(typeof c === "number" ? numberToVi(c) : (GIONG_CAU[c] || c))
            u.lang = "vi-VN"
            if (vg) u.voice = vg
            u.rate = 1.3 // cố ý nhanh — xem CLAUDE.md, đừng chỉnh chậm lại
            speechSynthesis.speak(u)
        })
        return
    }
    giongNap().then(buf => {
        giongDung()
        let t = gCtx.currentTime + 0.02
        cum.forEach((c, i) => {
            let doan = typeof c === "number" ? giongDoanSo(c) : [c]
            doan.forEach(k => {
                let v = GIONG_BANG[k]
                if (!v) return
                let s = gCtx.createBufferSource()
                s.buffer = buf
                s.connect(gCtx.destination)
                // +0,05 giây: bộ giải mã AAC có thể lùi tiếng một chút — khoảng lặng giữa các đoạn là 0,25 giây nên không lấn
                s.start(t, v[0], v[1] + 0.05)
                gDangPhat.push(s)
                t += v[1] + 0.02
            })
            if (i < cum.length - 1) t += 0.12
        })
    }).catch(() => {})
}

/* Cài đặt › Giọng đọc */
function setGiongDoc(che) {
    giongChe = che
    try { localStorage.setItem(GIONG_KEY, che) } catch {}
    renderGiongDoc()
    noi([25, 23])
}
function renderGiongDoc() {
    ;["tu", "thu", "may"].forEach(k => {
        let b = document.getElementById("giong_" + k)
        if (b) b.classList.toggle("on", giongChe === k)
    })
    let g = document.getElementById("giongGhiChu")
    if (g) g.innerText = giongVietMay()
        ? "Máy có giọng tiếng Việt" + (dungTiengThuSan() ? " — đang dùng giọng thu sẵn" : "")
        : "Máy không có giọng tiếng Việt — đọc bằng giọng thu sẵn"
}
if (window.speechSynthesis) speechSynthesis.addEventListener?.("voiceschanged", renderGiongDoc)
document.addEventListener("DOMContentLoaded", renderGiongDoc)
