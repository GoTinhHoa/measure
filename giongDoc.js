/* GIỌNG ĐỌC SỐ (v33, 01-12-2026)
 * Vì sao có tệp này: app đọc số bằng giọng của máy (speechSynthesis). iPhone cũ (VD iPhone 7 Plus iOS 15
 * của chị Mến) KHÔNG có giọng tiếng Việt, kể cả trong Cài đặt cũng không có để tải ⇒ Safari mượn giọng
 * nước ngoài đọc chữ Việt, nghe lạ. Bù lại: tiếng thu sẵn giọng Linh (giong-linh.m4a, sinh bằng
 * scripts/sinh-giong.py trên macOS) gồm số 0–99 · "phẩy" · vài câu ngắn — vị trí trong GIONG_BANG.
 *
 * Chế độ (Cài đặt › Giọng đọc, nhớ theo máy): 'thu' (MẶC ĐỊNH) tiếng thu sẵn · 'may' giọng máy.
 * v35: bỏ 'Tự động' — iPhone 7 Plus iOS 15 vẫn BÁO có giọng vi trong getVoices() mà đọc ra giọng tiếng Anh,
 * nên không dò được máy nào thật sự có giọng Việt. Máy cũ lưu 'tu' → coi như 'thu'.
 * Tiếng thu sẵn phát qua Web Audio (một tệp, xếp lịch từng đoạn) — iOS chặn phát Audio mới ngoài thao tác
 * chạm, nên ngữ cảnh âm thanh được "mở khoá" ở lần chạm đầu tiên.
 */
const GIONG_KEY = "gth.giongDoc"
const GIONG_CAU = { phay: "phẩy", sai: "Sai, gõ lại", bo_tam: "Bỏ tấm", da_bo: "Đã bỏ" }
let giongChe = "thu"
try { giongChe = localStorage.getItem(GIONG_KEY) === "may" ? "may" : "thu" } catch {}
let gCtx = null, gBuf = null, gNap = null, gDangPhat = []

function giongVietMay() {
    if (!window.speechSynthesis) return null
    return (speechSynthesis.getVoices() || []).find(v => /^vi/i.test(v.lang)) || null
}
function dungTiengThuSan() {
    return giongChe !== "may" || !window.speechSynthesis
}

/* v36: iPhone gạt công tắc IM LẶNG thì Web Audio bị tắt tiếng (giọng máy speechSynthesis thì không) ⇒
 * v35 "Thu sẵn" im re. Mẹo chuẩn (thư viện unmute-ios-audio): cho một thẻ <audio> phát VÒNG LẶP tiếng câm —
 * iOS chuyển phiên âm thanh sang loại "phát media", lúc đó Web Audio kêu cả khi gạt im lặng. */
let gAmCam = null, gLoi = ""
function giongTiengCam() {
    if (gAmCam) return gAmCam
    let n = 4000, buf = new ArrayBuffer(44 + n), v = new DataView(buf)
    let ghi = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)) }
    ghi(0, "RIFF"); v.setUint32(4, 36 + n, true); ghi(8, "WAVEfmt "); v.setUint32(16, 16, true)
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true)
    v.setUint16(32, 1, true); v.setUint16(34, 8, true); ghi(36, "data"); v.setUint32(40, n, true)
    for (let i = 0; i < n; i++) v.setUint8(44 + i, 128) // 8-bit: 128 = im lặng
    gAmCam = new Audio(URL.createObjectURL(new Blob([buf], { type: "audio/wav" })))
    gAmCam.loop = true
    gAmCam.setAttribute("playsinline", "")
    gAmCam.setAttribute("x-webkit-airplay", "deny")
    return gAmCam
}
document.addEventListener("visibilitychange", () => { if (document.hidden && gAmCam) gAmCam.pause() })

function giongMoKhoa() {
    if (!dungTiengThuSan()) return
    let AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return
    try { let a = giongTiengCam(); if (a.paused) a.play().catch(() => {}) } catch {}
    if (!gCtx) gCtx = new AC()
    if (gCtx.state !== "running") gCtx.resume()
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
        if (gCtx.state !== "running") gCtx.resume()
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
                t += v[1] + 0.01
            })
            if (i < cum.length - 1) t += 0.07
        })
    }).catch(e => {
        // Không nạp / giải mã được tiếng thu sẵn → đọc tạm bằng giọng máy cho thợ khỏi mất tiếng, báo ở Cài đặt
        gLoi = "Không phát được giọng thu sẵn (" + (e && e.message || e) + ") — đang đọc tạm bằng giọng máy"
        renderGiongDoc()
        if (window.speechSynthesis) cum.forEach(c => {
            let u = new SpeechSynthesisUtterance(typeof c === "number" ? numberToVi(c) : (GIONG_CAU[c] || c))
            u.lang = "vi-VN"; u.rate = 1.3; speechSynthesis.speak(u)
        })
    })
}

/* Cài đặt › Giọng đọc */
function setGiongDoc(che) {
    giongChe = che
    try { localStorage.setItem(GIONG_KEY, che) } catch {}
    renderGiongDoc()
    noi([25, 23])
}
function renderGiongDoc() {
    ;["thu", "may"].forEach(k => {
        let b = document.getElementById("giong_" + k)
        if (b) b.classList.toggle("on", giongChe === k)
    })
    let g = document.getElementById("giongGhiChu")
    if (g) g.innerText = gLoi && dungTiengThuSan() ? gLoi : dungTiengThuSan()
        ? "Giọng Linh thu sẵn — máy nào cũng giống nhau"
        : "Giọng của máy — nghe lạ / tiếng Anh thì chọn Thu sẵn"
}
if (window.speechSynthesis) speechSynthesis.addEventListener?.("voiceschanged", renderGiongDoc)
document.addEventListener("DOMContentLoaded", renderGiongDoc)
