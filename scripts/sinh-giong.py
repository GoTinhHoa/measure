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

tmp = tempfile.mkdtemp()
PAD = int(SR * 0.25)
out = array.array('h'); bang = {}
for key, text in MUC:
    f = os.path.join(tmp, key + ".wav")
    subprocess.run(["say", "-v", "Linh", "-r", "320", f"--data-format=LEI16@{SR}", "--file-format=WAVE", "-o", f, text], check=True)
    w = wave.open(f); a = array.array('h', w.readframes(w.getnframes())); w.close()
    nguong = 300
    dau = next((i for i, v in enumerate(a) if abs(v) > nguong), 0)
    cuoi = next((i for i in range(len(a) - 1, -1, -1) if abs(a[i]) > nguong), len(a) - 1)
    dau = max(0, dau - int(SR * 0.01)); cuoi = min(len(a), cuoi + int(SR * 0.03))
    clip = a[dau:cuoi]
    bang[key] = [round(len(out) / SR, 4), round(len(clip) / SR, 4)]
    out.extend(clip); out.extend(array.array('h', [0] * PAD))

# Hạ đỉnh về 0,88 (ngưỡng chống rè ≤ 0,93 — CLAUDE.md mục Đọc số); chỉ nhân tỷ lệ, không nén/cắt
dinh = max(abs(v) for v in out) or 1
he = min(1.0, 0.88 * 32767 / dinh)
out = array.array('h', (int(v * he) for v in out))
wav = os.path.join(tmp, "gop.wav")
w = wave.open(wav, 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(out.tobytes()); w.close()
dich = os.path.join(APP, "giong-linh.m4a")
subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", "-b", "32000", wav, dich], check=True)
with open(os.path.join(APP, "giongBang.js"), "w", encoding="utf-8") as g:
    g.write("// SINH TỰ ĐỘNG bằng scripts/sinh-giong.py (giọng Linh của macOS) — đừng sửa tay.\n")
    g.write("// key → [giây bắt đầu, độ dài] trong giong-linh.m4a\n")
    g.write("const GIONG_BANG = " + json.dumps(bang, ensure_ascii=False) + "\n")
print("tổng", round(len(out) / SR, 1), "giây ·", os.path.getsize(dich) // 1024, "KB")
