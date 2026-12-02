# CLAUDE.md

Hướng dẫn cho Claude Code khi làm việc với repo này. Ngôn ngữ trao đổi: **tiếng Việt**.

## Tổng quan

PWA "Đo Quy Cách Gỗ" — công nhân đo kích thước từng tấm gỗ trên điện thoại tại xưởng, sync lên Supabase (chung project `tscddgjkelnmlitzcxyg` với hệ GTH Pricing). Nghiệp vụ chi tiết: xem `gth-pricing/BUSINESS.md` mục 8.8 (app đo) + mục 18 (thiết bị).

## Không có build

App tĩnh thuần HTML/CSS/vanilla JS — không package.json, không bundler, không test runner. Chạy local: `python -m http.server` trong thư mục repo. Kiểm tra cú pháp: `node --check app.js`.

**Deploy**: push lên `main` → GitHub Pages (`gotinhhoa.github.io/measure`). Branch local tên `master` track `origin/main` → push bằng `git push origin HEAD:main`.

**Bắt buộc khi sửa code**: bump `APP_VERSION` trong `version.js` (service worker đổi cache name → thiết bị nhận bản mới; pill version hiện trên header app).

## Cấu trúc file

- `index.html` — markup 4 màn hình (access / setup / measure / matrix). ⚠️ Phải giữ `<meta charset="utf-8">` — app.js có tên biến tiếng Việt có dấu (`gốcBoards`, `đã`), thiếu charset là chết parse toàn bộ.
- `app.js` — toàn bộ logic (~1500 dòng)
- `style.css`, `version.js`, `service-worker.js` (network-first, cache theo version), `manifest.json`

## Luồng app

```
Access (mã thiết bị) → Setup (cấu hình kiện) → Measure (bấm đo từng tấm) → Matrix (heatmap/excel, share PNG Zalo)
```

### Access — mã thiết bị qua Supabase
Xác thực bằng bảng `measure_devices` (`code`, `user_name`, `default_type`, `active`) — bảng này do Edge Function `device-manage` (repo gth-pricing) sync ngầm từ `device_codes`, admin quản lý ở màn Quản lý thiết bị của GTH Pricing. Công tắc kiểm soát: `device_settings.restriction_wood_measure`. KHÔNG sửa tay `measure_devices`.

### Setup — 2 chế độ (`currentMeasurementType`, mặc định theo mã thiết bị)
- **`order_split` (Soạn lẻ)**: đo tấm lẻ cho đơn hàng từ kiện có sẵn. Lookup mã kiện → auto-fill loại gỗ/dày/chất lượng; đối chiếu tấm đo với list gốc `wood_bundles.raw_measurements.boards` (bag còn lại = gốc − đã bán).
- **`whole_bundle` (Kiện nguyên)**: xếp kiện MÃ MỚI nhập kho. **Chặn cứng theo cấu hình hệ thống**: loại gỗ chỉ gồm `product_form='processed'` + gỗ có attr `edging` trong `wood_config` (hàm `allowedWoodsForWhole()`); chất lượng phải thuộc `wood_config` attr `quality` của loại gỗ đó (`qualityMap`), giữ đúng case cấu hình ("Đẹp" không uppercase — lệch SKU).
- Cấu hình tải 1 lần lúc mở (`loadWoodTypes()`) + **tự phục hồi** khi fail (`cfgLoaded` / `ensureCfgLoaded()` — gọi lại khi mở suggest / bấm Bắt đầu). Đổi chế độ phải gõ từ khóa xác nhận ("nguyên"/"lẻ").

### Sync
`syncToSystem()` upsert `bundle_measurements` theo `session_id` (unique per kiện, reset khi "Kiện mới"): order_split → PgSales "DS kiện lẻ vừa soạn"; whole_bundle → PgKiln "mẻ xếp". Ghi lịch sử đăng nhập `device_login_history`.

**Guard chống ghi đè phiếu đã gán (26/07/2026)**: trước khi upsert, `syncToSystem` SELECT phiếu theo `session_id` — nếu phiếu đã `status='đã gán'` hoặc `deleted=true` thì TỪ CHỐI sync (toast báo lý do), không ghi đè. Bug cũ (ca kiện A2037 25/07): chia sẻ lại phiên cũ upsert ép status về "chờ gán" → phiếu đã bán quay lại pool chờ gán của PgSales, không hoàn kho, gây nguy cơ bán trùng. KHÔNG bỏ guard này khi sửa syncToSystem.

**Sửa phiên đã gán đơn → tách phiếu mới (v26, 31/10/2026)**: ca A1088 — phiếu 45 tấm đã gán đơn, thợ KHÔNG bấm "Kiện mới" mà xoá tấm trên chính phiên đó còn 17 tấm rồi chia sẻ → guard chặn đúng, nhưng ảnh chỉ ghi "chưa đồng bộ" chung chung nên không ai biết, bán hàng không thấy phiếu 17 tấm. Nay: thêm/xoá tấm trên phiên đã từng gửi thành công (`woodSyncedSessions`) → `checkEditOnLockedSession` hỏi hệ thống (≤1 lần/phút/phiên), đã gán thì đề nghị tách; chia sẻ bị guard chặn (`splittable`) → hỏi tách. Tách = `splitToNewSession()` cấp `session_id` mới → phiếu "chờ gán" mới, phiếu cũ trên đơn KHÔNG đụng tới. ⚠️ Chỉ đề nghị tách khi danh sách **khác** phiếu trên hệ thống (`sameBoards`, v27) — chia sẻ lại đúng phiếu đã gán (gửi lại ảnh) là bình thường: báo nhẹ, không cảnh báo trong ảnh, KHÔNG tách (tách sẽ sinh phiếu trùng → bán 2 lần).

**Thử lại + hàng đợi (v25)**: lỗi mạng thì app cũ gửi 1 lần là mất, lý do chỉ hiện toast 4s (Zalo vẫn gửi ảnh được vì tự giữ tin gửi sau). Nay `pushMeasurementRow` giới hạn 10s/lần, lỗi mạng thử lại 3 lần; vẫn lỗi → `woodSyncQueue` (localStorage, 1 phiếu/session) tự gửi lại khi `online` / mở app / mỗi 60s, thanh đỏ `.syncQueueBar` dưới header để bấm gửi lại. Guard từ chối (`kind:"blocked"`) thì KHÔNG xếp hàng. Ảnh chia sẻ ghi rõ lý do (mất mạng / phiếu đã gán / lỗi hệ thống). Service worker KHÔNG chặn request Supabase và request không phải GET.

## Cách đo "Bàn phím số" (v28, 30-11-2026)

Màn Cấu hình có ô **Cách đo**: ⌨️ Bàn phím số (mặc định) | ▦ Lưới nút (cách cũ, giữ tạm cho thợ đang quen). Lựa chọn + kiểu xem nhớ theo máy (`woodInputMode`, `woodPadView` trong localStorage), không vào phiếu.
- Gỗ thường gõ **4 số** `DDRR` (3021 = dài 30 dm, rộng 21 cm); gỗ Mỹ (`woodUS`) gõ **6 số** `DDdRRr` (225185 = 22,5 × 18,5). Đủ số là tấm **tự vào list**, không có nút Lưu. **Cập nhật bản mới (v38)**: SW đăng ký `updateViaCache:"none"` + `reg.update()` mỗi lần quay lại app + tự tải lại 1 lần khi bản mới nhận quyền (gõ dở thì chờ); SW lấy tệp cùng nhà bằng `cache:"no-cache"` — bỏ khoảng giữ 10 phút của GitHub Pages (trước đây ~10 phút + mở lại 2 lần mới thấy bản mới). **Màn khít một màn hình (v37, user chốt 01-12-2026)**: lớp `#measure.padMode` — 2 thẻ trên gộp 1 hàng (`.mTop`, `display: contents`), ô Dài/Rộng + bàn phím dính đáy, danh sách tấm (`#padView`) co giãn + tự cuộn; chiều cao = khung nhìn thật đo bằng JS (`padDoCao` → `--hm`, không tin `100vh` của Safari); phím `clamp(46px, 8,4% chiều cao, 60px)`. Đo: 7/8 Plus Safari 414×622 phím 52 · iPhone 8 375×553 phím 46 · Android 360×640 phím 54 — không vuốt. Bỏ dòng nhắc "Gõ 4 số…"; câu báo đúng/sai nổi đè mép dưới danh sách (không đẩy bàn phím). v38 (user 01-12): chừa ~24px dưới bàn phím (sát mép khó bấm) · nút thanh trên cao 42px chữ 16px cách 8px (32px/14px sát nhau bấm nhầm) · dòng tổng ngắt giữa "N tấm" và "m³", không bẻ giữa số. v39 (user 02-12): `viewport-fit=cover` + thanh tiêu đề `.header` cộng `env(safe-area-inset-top)` — iOS 26 Safari làm mờ dải sát thanh trạng thái, trước đây dải đó nền sáng nên mờ đè nửa trên tiêu đề; giờ nền tối kéo lên che vùng tai thỏ. Thêm phần tử dính mép trên mới thì nhớ cộng `env(safe-area-inset-top)`. Lưới nút / Chụp lượt giữ bố cục cũ. Đọc tiếng **chỉ 2 số**, ngắt nhịp giữa: 2523 → "hai lăm, hai ba" (`noi([dài, rộng])` ở `giongDoc.js`, cùng giọng/tốc độ `speakNumber`; hàng đơn vị 5 đọc "lăm" — áp cả lưới nút, user chốt 30-11).
- Số sai **không vào list**: dài 10–60, rộng 7–70 (v40, user 02-12: có kiện 5,4 m · rộng nhỏ nhất 7 cm); gỗ Mỹ dài chỉ lẻ ,0 ,3 ,5 ,7 · rộng chỉ lẻ ,0 ,5 (đúng các nút lưới gỗ Mỹ).
- Khung xem 2 kiểu, có nút đổi: **Theo cột dài** (giống tờ "Lý lịch gỗ" thợ đang ghi giấy — mỗi cột một chiều dài) · **Theo lượt** (bấm tấm nào → hỏi bỏ tấm đó). Bỏ tấm **luôn qua hộp xác nhận**.
- Soạn lẻ gõ ra tấm không có trong kiện gốc / đã bán hết (v30, user chốt 30-11): ô số nền đỏ + tấm đỏ đậm trong khung xem + dải đỏ phủ ĐÚNG thanh tiêu đề 2 giây (`padCanhBao`, không che nội dung) — lưới nút giữ toast cũ.
- Thêm tấm đi chung hàm `addBoard()` với lưới nút ⇒ đối chiếu kiện gốc, lưu, đồng bộ y như cũ — sửa luồng thêm tấm thì sửa `addBoard`, đừng tách lại 2 đường.
- **v31 phương án C (30-11, user chốt)**: người xếp CHỈ chụp + bảo đảm ảnh nhìn rõ (máy chấm mờ/tối/chói ngay khi chụp — `chupChamAnh`, ngưỡng TẠM `CHUP_NGUONG`), rồi Gửi; KHÔNG soát, KHÔNG sửa số. Gửi được khi máy chưa đọc (syncToSystem cho boards rỗng ở chế độ này); điện thoại đọc ngầm (`chupDocNgam`), tự xoay 90° khi máy báo tấm nằm dọc rồi đọc lại, **đọc hai chiều (v32)**: có dù một tấm bị báo chữ ngược → quay 180° rồi đọc lại, giữ lần ít tấm ngược hơn (đọc ảnh ngược hay đảo dài/rộng, nhầm 1↔7 — ca thật 30-11); đọc xong gửi bổ sung lặng lẽ khi phiếu còn "chờ duyệt" (trả lại thì thợ tự bấm Gửi lại). Thủ kho soát + sửa + duyệt trên GTH.
- **Cách đo thứ 3 "📸 Chụp lượt" (v29, 30-11-2026) — CHỈ KIỆN NGUYÊN** (`chupLuot.js`, nút chỉ hiện khi Kiện nguyên; DB có ràng buộc `bm_cho_duyet_chi_kien_nguyen`). Thợ ghi phấn (dài trên, rộng dưới, viết xuôi), chụp mỗi lượt → "Đọc tất cả" gọi hàm máy chủ `doc-so-tren-tam` (Gemini bản nhẹ trước, hỏng mới Claude; xác thực bằng mã băm thiết bị app đo đang hoạt động) → soát từng ảnh → gửi phiếu `status='chờ duyệt'`, `cach_do='chup'` → thủ kho duyệt ở GTH (Lò sấy › mẻ xếp › Đầu ra; RPC `rpc_duyet_phieu_do` / `rpc_tra_lai_phieu_do`). ⚠️ (1) Tải ảnh lên kho `do-go-anh-luot` XONG mới ghi dòng `phieu_do_anh_luot` — hàm dọn ảnh (2 tháng sau duyệt) chỉ thấy ảnh có dòng. (2) Chụp lại = ghi đè cùng đường dẫn + `?v=` (app không có quyền xoá ảnh). (3) Máy báo "chắc chắn" cả khi sai ⇒ soát MỌI tấm. (4) `boards` dựng lại từ các lượt (`chupDungBoards`) — đừng sửa `boards` trực tiếp ở chế độ này. (5) Không đổi sang/khỏi Chụp lượt khi kiện đang có tấm. (6) Nén ảnh PHẢI vẽ qua thẻ `<img>` (`chupNen`) — `createImageBitmap` trên Safari iPhone bỏ qua cờ xoay EXIF ⇒ ảnh chụp dọc lưu thành ngang, chấm số lệch (user báo 30-11, v30); máy nào vẫn lệch thì menu lượt có "⟳ Xoay ảnh 90°" (phải đọc lại). Guard `pushMeasurementRow`: phiếu chụp lượt gửi lại được khi "chờ duyệt"/"trả lại", bị chặn khi thủ kho đã duyệt.
- Lý do + số liệu: thợ xếp ít dùng công nghệ, ~90% list kiện mã mới đang đi qua sổ giấy rồi người khác gõ lại (soi DB 30-11-2026). Thử thật 30-11: Gemini bản nhẹ đúng 12/12 tấm ảnh 1600 px, ~3–5 s/ảnh, 0đ; ảnh nhỏ 700 px thì có tấm bị đảo dài/rộng.

## Đọc số khi chọn Dài/Rộng

**v33 (01-12-2026) — tiếng thu sẵn cho máy KHÔNG có giọng tiếng Việt** (`giongDoc.js`): iPhone 7 Plus iOS 15
của chị Mến không có giọng Việt, Cài đặt cũng không có để tải ⇒ Safari mượn giọng nước ngoài, nghe lạ.
Mọi chỗ đọc đi qua `noi(cụm)`: mặc định **Thu sẵn** (v35 — bỏ chế độ Tự động: iPhone 7 Plus iOS 15 vẫn báo có giọng `vi` trong `getVoices()`
mà đọc ra giọng tiếng Anh, không dò được) phát `giong-linh.m4a` (số 0–99 · "phẩy" · 3 câu
ngắn, giọng Linh macOS, sinh bằng `scripts/sinh-giong.py` → `giongBang.js`, tốc độ `say -r 320` — v33 để 210 bị chê chậm, "hai lăm, hai ba" 1,36 s → v34 0,9 s; sửa cách đọc số ở
`numberToVi` thì sửa cả `read_int` trong script rồi sinh lại). Cài đặt › **Giọng đọc**: Thu sẵn · Của máy, nhớ theo máy. v36 — **to hơn**: nâng RMS từng đoạn về −12 dBFS + **hạn mức mềm** (đường bao nhìn trước 4 ms, nhả 60 ms,
trần 0,84) — chỉ giảm âm lượng quanh đỉnh, KHÔNG bóp sóng (bài học v23 bên dưới). Đo: RMS tb −17,7 → −13,9 dBFS,
đỉnh 0,91, crest ≥ 2,97. `GIONG_CACHE=<thư mục>` giữ WAV của `say` để chỉnh lại khỏi chờ 10 phút.
v36 — **công tắc IM LẶNG**: iPhone gạt im lặng thì Web Audio câm (giọng máy thì không) ⇒ phát vòng lặp tiếng câm
bằng thẻ `<audio>` (mẹo unmute-ios-audio) để iOS chuyển sang phiên "phát media". Nạp/giải mã hỏng → đọc tạm giọng máy
+ báo ở Cài đặt. Phát qua Web Audio, mở khoá ở lần chạm đầu (iOS chặn phát ngoài thao tác chạm).

### Lịch sử: đã thử giọng thu sẵn + khuếch đại rồi BỎ (13-08-2026)

`speakNumber()` dùng giọng của hệ điều hành (Web Speech), `rate 1.3`. **Tốc độ 1.3 là cố ý** —
giọng mặc định đọc quá chậm, thợ chờ lâu. Đừng "sửa" cho chậm lại.

Thợ báo tiếng nhỏ so với xưởng ồn. Đã thử nâng ở v23/v24 rồi **quay lại v22 theo yêu cầu**:

- Giọng hệ điều hành **không khuếch đại được**: Web Speech không cho lấy luồng tiếng ra xử lý,
  `utterance.volume` tối đa 1 và mặc định đã là 1 → bản hiện tại đang chạy hết cỡ rồi.
- v23 thay bằng **bộ giọng thu sẵn** (14 mẩu MP3 do `edge-tts` giọng vi-VN-NamMinhNeural tạo,
  ghép theo cách đọc tắt "27 = hai bảy") rồi khuếch đại bằng WaveShaper tanh. Đo +12,2 dB nhưng
  thợ báo **rè, vỡ tiếng**: tanh bóp giọng thành gần sóng vuông, tỷ lệ đỉnh/trung bình rơi từ
  5,2 xuống 1,79. ⚠️ **Cắt mềm (tanh) hợp tiếng bíp, KHÔNG hợp giọng người.**
- v24 sửa sạch tiếng (cân mức từng mẩu → cắt bass → nhấn 2,6kHz → nén nhẹ → chặn đỉnh) nhưng
  trần chỉ còn **~+6 dB**, và user chọn quay về v22.

**Kết luận cho lần sau**: muốn to hơn nữa thì giới hạn nằm ở loa điện thoại, không phải phần mềm
— dùng loa Bluetooth mini đeo người. Nếu vẫn muốn làm lại đường giọng thu sẵn, xem commit
`886f681` (v23) và `21ba0fa` (v24) để lấy code + tham số đã đo, và bắt buộc kiểm chứng bằng
OfflineAudioContext: **đỉnh ≤ 0,93 và tỷ lệ đỉnh/trung bình ≥ 3** thì mới không rè.

## Tính thể tích

`calcVolumeFromBoards`: group theo dài, ROUNDDOWN từng nhóm, cộng, /10000 — khớp Excel "Lý lịch gỗ" cũ. Gỗ Mỹ (toggle `woodUS`): dải dài 22–25 dm, rộng 15–25 cm.
