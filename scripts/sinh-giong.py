# Sinh bộ tiếng thu sẵn giọng Linh (macOS `say`) cho app đo: một tệp gộp + bảng vị trí.
# Chạy: python3 sinh_giong.py <thư mục app đo>
import subprocess, wave, array, json, os, sys, tempfile

APP = sys.argv[1]
SR = 22050
DIGITS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"]

def read_int(n):  # y hệt numberToVi.readInt trong app.js
    if n < 10: return DIGITS[n]
    if n == 10: return "mười"
    if n < 20: return "mười " + ("lăm" if n % 10 == 5 else DIGITS[n % 10])
    t, u = n // 10, n % 10
    if u == 0: return DIGITS[t] + " mươi"
    if u == 1: return DIGITS[t] + " mốt"
    return DIGITS[t] + " " + ("lăm" if u == 5 else DIGITS[u])

MUC = [(str(n), read_int(n)) for n in range(100)] + [
    ("phay", "phẩy"), ("sai", "Sai, gõ lại"), ("bo_tam", "Bỏ tấm"), ("da_bo", "Đã bỏ")]

# GIONG_CACHE=<thư mục>: giữ WAV của `say` để lần sau chỉ xử lý lại âm lượng (say chạy ~10 phút)
tmp = os.environ.get("GIONG_CACHE") or tempfile.mkdtemp()
os.makedirs(tmp, exist_ok=True)
TOC_DO = "320"

def lam_to(c):
    """v36 — tiếng thu sẵn quá nhỏ: nâng RMS từng đoạn về -12 dBFS rồi HẠN MỨC MỀM (đường bao có nhìn trước,
    nhả chậm) — chỉ giảm âm lượng quanh đỉnh, KHÔNG bóp sóng (bóp tanh làm v23 rè, CLAUDE.md)."""
    x = [v / 32768 for v in c]
    rms = (sum(v * v for v in x) / len(x)) ** 0.5 or 1e-9
    g0 = 10 ** (-12 / 20) / rms
    x = [v * g0 for v in x]
    TRAN, NHIN = 0.84, int(SR * 0.004)
    # gain cần tại từng mẫu, lấy nhỏ nhất trong cửa sổ nhìn trước (để giảm TRƯỚC khi đỉnh tới)
    can = [min(1.0, TRAN / abs(v)) if v else 1.0 for v in x]
    from collections import deque
    dq, mn = deque(), [1.0] * len(x)
    for i in range(len(x) + NHIN):
        if i < len(x):
            while dq and can[dq[-1]] >= can[i]: dq.pop()
            dq.append(i)
        j = i - NHIN
        if j >= 0:
            while dq[0] < j - NHIN: dq.popleft()
            mn[j] = can[dq[0]]
    # làm mượt: xuống nhanh (đã nhìn trước), lên chậm 60 ms
    nha = 1 - 1 / (SR * 0.06)
    g, out = 1.0, []
    for i, v in enumerate(x):
        g = mn[i] if mn[i] < g else g * nha + mn[i] * (1 - nha)
        out.append(max(-32767, min(32767, int(v * min(g, mn[i]) * 32767))))
    return array.array('h', out)

PAD = int(SR * 0.25)
out = array.array('h'); bang = {}
for key, text in MUC:
    f = os.path.join(tmp, key + "_" + TOC_DO + ".wav")
    if not os.path.exists(f): subprocess.run(["say", "-v", "Linh", "-r", TOC_DO, f"--data-format=LEI16@{SR}", "--file-format=WAVE", "-o", f, text], check=True)
    w = wave.open(f); a = array.array('h', w.readframes(w.getnframes())); w.close()
    nguong = 300
    dau = next((i for i, v in enumerate(a) if abs(v) > nguong), 0)
    cuoi = next((i for i in range(len(a) - 1, -1, -1) if abs(a[i]) > nguong), len(a) - 1)
    dau = max(0, dau - int(SR * 0.01)); cuoi = min(len(a), cuoi + int(SR * 0.03))
    clip = lam_to(a[dau:cuoi])
    bang[key] = [round(len(out) / SR, 4), round(len(clip) / SR, 4)]
    out.extend(clip); out.extend(array.array('h', [0] * PAD))

wav = os.path.join(tmp, "gop.wav")
w = wave.open(wav, 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(out.tobytes()); w.close()
dich = os.path.join(APP, "giong-linh.m4a")
subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", "32000", wav, dich], check=True)
with open(os.path.join(APP, "giongBang.js"), "w", encoding="utf-8") as g:
    g.write("// SINH TỰ ĐỘNG bằng scripts/sinh-giong.py (giọng Linh của macOS) — đừng sửa tay.\n")
    g.write("// key → [giây bắt đầu, độ dài] trong giong-linh.m4a\n")
    g.write("const GIONG_BANG = " + json.dumps(bang, ensure_ascii=False) + "\n")
print("tổng", round(len(out) / SR, 1), "giây ·", os.path.getsize(dich) // 1024, "KB")
