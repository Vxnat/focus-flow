# FocusFlow — Minimalist Workspace Player

Extension Chrome (Manifest V3) giúp hiển thị phụ đề trực tiếp (Live Transcript) hoặc khung phát thu nhỏ ngụy trang (Stealth Overlay) của tab YouTube ngay trên không gian làm việc (Google Docs, Notion, Slack, Jira, GitHub...), đi kèm cơ chế phản xạ ẩn tức thì (Boss Key) và chuẩn hóa âm lượng chống giật mình.

---

## Tính năng chính

1. **Ngụy trang giao diện (Stealth Overlay — Closed Shadow DOM)**
   * **Transcript Mode (`Transcript`):** Ẩn hình ảnh video, chỉ hiển thị câu phụ đề trước / hiện tại / sắp tới theo thời gian thực ngay trên trang làm việc.
   * **Visual Stealth Mode (`Video + Text`):** Truyền luồng video nội bộ không âm thanh qua WebRTC Loopback (`iceServers: []`, `15fps`) vào thẻ `<video>` trong Shadow DOM — vượt qua CSP của Docs/Notion/Slack, hỗ trợ điều chỉnh **Opacity (10%–100%)** và **Monochrome (Đen trắng)**.
   * **3 Skin ngụy trang:**
     * `Ticker`: Thanh trạng thái mờ tối giản ở góc màn hình.
     * `Docs Note`: Thẻ ghi chú / bình luận nền sáng giống comment tài liệu.
     * `Terminal`: Khung console log chữ monospace nền tối dành cho lập trình viên.
   * **Kéo thả tự do & không cướp con trỏ:** Chặn mất focus (`mousedown preventDefault`) để bấm Play/Pause/Tua trên Google Docs hoặc Notion không bị văng con trỏ soạn thảo.
   * **Tìm kiếm & chọn video ngay trên Work Tab (`🔍`):**
     * Tìm từ khóa (dùng `credentials: 'omit'` để không lưu vào YouTube Search History cá nhân) hoặc dán trực tiếp URL / Video ID (`watch?v=`, `youtu.be/`, `shorts/`, `live/`, ID 11 ký tự).
     * Hiển thị kết quả dạng **Text-only** (chỉ Tiêu đề · Kênh · Thời lượng, không thumbnail) theo đúng Skin đang chọn.
     * Nếu đã có tab YouTube, tự động chuyển bài SPA mượt mà (không reload trang); nếu chưa có, tự mở tab YouTube chạy ngầm (`active: false`) cùng cửa sổ và áp ngụy trang từ `document_start`.
     * Chặn lan truyền sự kiện phím gõ (`/`, `s`, `c`) và clipboard (`paste`/`copy`/`cut`) trên Shadow Root để không kích hoạt nhầm phím tắt hoặc dán nhầm link vào Notion, GitHub, Slack.

   * **Chế độ Always-on-Top ngoài Chrome (`↗` Desktop Document PiP):**
     * Bấm nút **`↗`** trên widget của Work Tab để tách cửa sổ nổi **Always-on-Top** (nổi đè lên VS Code Desktop, Excel Desktop, Word, Terminal...).
     * Thanh tiêu đề của cửa sổ PiP chỉ hiện tên miền Work Tab (`docs.google.com`, `github.com`, `notion.so`...), tuyệt đối không lộ `youtube.com`.
     * Giữ nguyên toàn bộ Skin (tự đồng bộ màu nền khung PiP), Live Transcript, Video WebRTC mờ đen trắng, Search `🔍`, và `Mở tiếng nhanh`. Khi chuyển tab khác trong Chrome, luồng WebRTC và phụ đề vẫn được khóa an toàn vào tab giữ PiP (`pipOwnerTabId`).
     * Bấm **`↙`** hoặc nút `×` trên thanh tiêu đề OS để đưa widget quay lại Work Tab mà không ngắt video.

2. **Phản xạ ẩn tức thì (Idempotent Boss Key & Auto-Hide)**
   * **`Esc` × 2** (bấm 2 lần trong `< 300ms`, không kích hoạt khi giữ lì phím): Ẩn tuyệt đối toàn bộ widget (bao gồm cả đóng cửa sổ PiP và chấm neo `10px`) đồng bộ tại DOM (`< 5ms`), xóa sạch ô tìm kiếm, đồng thời pause + mute **tất cả** tab YouTube đang mở và dừng luồng video ngay lập tức. *(Khi đang mở ô Search, bấm `Esc` 1 lần để đóng Search; bấm `Esc` 2 lần liên tiếp `< 300ms` vẫn kích hoạt Panic ngay).*
   * **`Alt + X`** (macOS: `Command + Shift + X`): Phím tắt trong Chrome — hoạt động cả khi con trỏ đang ở thanh địa chỉ hoặc bên trong iframe. Nếu đang ở tab YouTube, extension tự động nhảy thẳng về tab làm việc gần nhất.
   * **`Alt + Shift + 9`** (macOS: `Command + Shift + 9`, `global: true`): Boss Key toàn cục — đóng PiP và mute/pause mọi tab YouTube ngay cả khi bạn đang gõ code bên VS Code Desktop hay Excel. *(Có thể kiểm tra/đổi phím qua nút **`Configure Global Shortcuts`** trong Popup).*
   * **`Alt + Shift + X`** (macOS: `Command + Shift + Z`): Khôi phục hiển thị (Restore Stealth), chỉ bỏ mute tab YouTube nguồn chính và **giữ nguyên trạng thái tạm dừng (`paused`)** để tránh phát tiếng bất ngờ.
   * **Auto-Hide & Chấm neo `10px`:** Tự thu gọn widget thành chấm mờ `10px` ở góc khi chưa mở YouTube (`IDLE_ANCHOR`), khi chuyển sang ứng dụng khác hoặc khi rời chuột. *(Tự động tạm khóa thu gọn khi đang mở Popup hoặc đang nhập Search).*

3. **Quản lý nhiều tab YouTube, Ngụy trang Tab & Kiểm soát âm thanh**
   * **Hỗ trợ 2+ tab YouTube cùng lúc:** Duy trì đúng 1 tab nguồn chính (`primaryYtTabId`); tab mở mới đang pause hoặc video hover preview ở trang chủ YouTube không cướp quyền; tự tạm dừng tab phụ khi chuyển nguồn để tránh 2 tiếng chồng nhau; tự chuyển nguồn dự phòng khi đóng/rời tab chính.
   * **Mở tiếng nhanh ở tab nền (`Mở tiếng nhanh`):** Khi tab YouTube mở ngầm từ Search bị Chrome trì hoãn phát tiếng cho tới lần hiển thị đầu tiên, nút **`Mở tiếng nhanh`** trên widget sẽ dựng màn che đồng màu nền Work Tab, nháy kích hoạt ngắn rồi tự nhảy về Work Tab trước khi tháo màn che (hỗ trợ cả thao tác nhấn `Space`/`Enter`/click 1 lần trên màn che nếu profile chưa có Media Engagement).
   * **Tab Camouflage (từ `document_start`):** Đổi Title & Favicon tab YouTube sớm trước khi chớp icon đỏ, giữ nguyên qua các lần chuyển bài SPA và trả lại tiêu đề thật của video khi tắt Stealth. Gồm 2 nhóm preset:
     * *Audio-safe (hợp lý hóa biểu tượng loa trên tab):* `Google Meet`, `Slack Huddle`, `Microsoft Teams`, `Focus Ambient`.
     * *Workspace documents:* `Google Docs`, `Notion Wiki`, `GitHub PRs`.
   * **Auto-Ducking Audio:** Nén dải âm lượng bằng `DynamicsCompressorNode` (Web Audio API) khi `AudioContext` ở trạng thái `running` (nếu tab nền còn `suspended` sẽ tự fallback giảm nhẹ `video.volume` mà không làm mất tiếng hoặc tăng vượt mức âm lượng hiện tại).

4. **Riêng tư & Quyền tối thiểu**
   * Xử lý **100% cục bộ** trên trình duyệt, không gọi máy chủ ngoài.
   * Không xin quyền `"tabs"` (tránh cảnh báo đọc lịch sử duyệt web). Trang nội bộ ngoài danh sách mặc định (như Jira self-hosted, ERP...) có thể bật riêng qua nút **Enable on Current Site**.

---

## Cài đặt & Build từ mã nguồn

Yêu cầu: **Node.js** (khuyến nghị v20+) và **Google Chrome**.

```bash
# 1. Cài đặt dependencies
npm install

# 2. Kiểm tra TypeScript & chạy unit tests (Vitest)
npm run typecheck
npm test

# 3. Build extension ra thư mục dist/
npm run build
```

### Load vào Chrome (Developer Mode)
1. Mở Chrome, truy cập `chrome://extensions`.
2. Bật công tắc **Developer mode** ở góc trên bên phải.
3. Chọn **Load unpacked** và trỏ tới thư mục `dist/` vừa build.
4. Ghim icon **FocusFlow** lên thanh công cụ Chrome để truy cập nhanh Popup.

---

## Hướng dẫn sử dụng

### Bước 1: Mở nội dung trên YouTube (hoặc tìm trực tiếp từ Work Tab)
* **Cách 1:** Mở sẵn một video/podcast trên `youtube.com`. Nếu video có phụ đề (CC), extension tự động đồng bộ timeline phụ đề (khi tắt Stealth sẽ trả lại đúng trạng thái CC gốc ban đầu).
* **Cách 2 (Không cần mở tab YouTube trước):** Ở trên Work Tab, rê chuột vào chấm neo `10px` ở góc dưới bên phải (hoặc mở Popup $\rightarrow$ bấm **`Search Video in Overlay`**), nhập từ khóa hoặc dán link/ID YouTube rồi chọn video để phát ngầm. Nếu thấy nút **`Mở tiếng nhanh`** xuất hiện ở góc widget, bấm 1 lần để extension nháy mở tiếng và tự quay lại Work Tab.

### Bước 2: Chuyển sang tab làm việc
* Mặc định extension hoạt động sẵn trên: **Google Docs**, **Notion**, **Slack (`app.slack.com`)**, **Atlassian/Jira (`*.atlassian.net`)**, **GitHub**.
* Nếu đang ở một trang web khác (ví dụ ERP nội bộ hoặc trang đọc tài liệu), click icon **FocusFlow** trên thanh công cụ và bấm **`Enable on <tên-miền>`** để cấp quyền và kích hoạt ngay lập tức (tự ghi nhớ cho các lần tải lại trang sau), hoặc bấm **`Search Video in Overlay`** để mở nhanh bằng quyền `activeTab`.

### Bước 3: Tùy chỉnh qua Popup
Click icon **FocusFlow** để mở bảng điều khiển (widget trên trang làm việc sẽ giữ nguyên hiển thị trong lúc bạn chỉnh):
* **Active YouTube Tab:** Tự động xuất hiện khi bạn đang mở từ 2 tab YouTube trở lên để chọn nhanh tab nguồn muốn hiển thị/điều khiển.
* **Stealth Mode:** Chọn `Transcript` (chỉ chữ, nhẹ nhất), `Video + Text` (kèm khung video mờ), hoặc `Off`.
* **Overlay Skin:** Chọn `Ticker`, `Docs Note`, hoặc `Terminal`.
* **Tab Camouflage Preset:** Chọn danh tính cho tab YouTube (nên chọn nhóm *Audio-safe* nếu đang phát tiếng ra loa/tai nghe hở).
* **Overlay Opacity:** Kéo từ `10%` đến `100%` (mặc định `72%`).
* **Tùy chọn thêm:** Bật/tắt `Monochrome Video`, `Auto-Ducking Audio`, `Auto-Hide on Blur`.
* **Hành động nhanh:** `Search Video in Overlay`, `Panic Hide` / `Restore Stealth`, và `Enable on <tên-miền>`.

### Bước 4: Điều khiển nhanh trên Widget & Phím tắt
* **Kéo di chuyển:** Giữ chuột vào thanh tiêu đề nhỏ phía trên widget để kéo tới vị trí bất kỳ.
* **Điều khiển phát & tìm kiếm:** Di chuột vào widget để hiện các nút `🔍` (tìm kiếm hoặc dán link/ID), `↗ / ↙` (bật/tắt cửa sổ Always-on-Top ngoài Chrome), `«10` (tua lùi 10s), `▶ / ❚❚` (phát/tạm dừng), `10»` (tua tới 10s), `×` (ẩn khẩn cấp).

| Thao tác | Windows / Linux | macOS | Tác dụng |
| :--- | :--- | :--- | :--- |
| Đóng ô tìm kiếm | `Esc` × 1 (khi mở Search) | `Esc` × 1 (khi mở Search) | Đóng ô Search và xóa từ khóa đang nhập |
| Ẩn nhanh tại trang / PiP | `Esc` × 2 (`< 300ms`) | `Esc` × 2 (`< 300ms`) | Đóng PiP, ẩn sạch overlay + chấm `10px`, pause & mute mọi tab YT |
| Boss Key trong Chrome | `Alt + X` | `Command + Shift + X` | Đóng PiP, mute & pause mọi tab YT, nhảy về tab làm việc |
| Boss Key ngoài Chrome | `Alt + Shift + 9` | `Command + Shift + 9` | Tắt PiP & mọi tab YT ngay khi đang ở VS Code / Excel Desktop |
| Khôi phục hiển thị | `Alt + Shift + X` | `Command + Shift + Z` | Mở lại overlay và bỏ mute tab nguồn chính (vẫn giữ paused) |

*(Bấm **`Configure Global Shortcuts`** trong Popup hoặc mở `chrome://extensions/shortcuts` để tùy biến phím tắt và xác nhận phạm vi **Global** — lưu ý một số compositor Linux/Wayland có thể hạn chế phím tắt global của Chrome)*

---

## Lưu ý kỹ thuật khi sử dụng
* **Video có DRM (YouTube Movies / nội dung bản quyền chặt):** Chế độ `Video + Text` có thể hiển thị khung hình đen do cơ chế bảo vệ nội dung của trình duyệt — hãy chuyển sang chế độ `Transcript`.
* **Phụ đề không hiện:** Kiểm tra xem video YouTube đó có hỗ trợ phụ đề (CC) hay không. Nếu bạn dùng chế độ `Video + Text` mà Chrome bóp tốc độ khung hình ở tab nền trên một số thiết bị tiết kiệm pin, chuyển sang `Transcript` sẽ cho trải nghiệm mượt và ít hao pin nhất.

---

## Cấu trúc dự án

```text
├── manifest.json                 # Cấu hình Chrome Extension MV3
├── scripts/build.mjs             # Script build Vite (IIFE ẩn danh cho content scripts)
├── src/
│   ├── core/                     # Pure TypeScript (unit test bằng Vitest)
│   │   ├── camouflage.ts         # Preset ngụy trang tab & SVG favicon offline
│   │   ├── curtain-color.ts      # Lọc alpha & chọn màu nền màn che đồng bộ Dark/Light
│   │   ├── multi-tab.ts          # Bộ reducer quản lý nhiều tab YouTube & primaryYtTabId
│   │   ├── panic-state.ts        # Bộ đếm Esc x2, Panic state & OverlayVisibilityMode
│   │   ├── protocol.ts           # Kiểu message, session, fallback volume & WebRTC envelope
│   │   ├── timedtext-parser.ts   # Phân tích JSON3 & tìm kiếm nhị phân phụ đề
│   │   └── youtube-search-parser.ts # Nhận diện URL/Video ID & parse kết quả ytInitialData
│   └── adapters/                 # Tích hợp Chrome API & DOM
│       ├── background/service-worker.ts
│       ├── content/{yt-bridge,yt-controller,stealth-overlay}.ts
│       └── popup/{popup.html,popup.ts}
└── tests/core/                   # Unit tests cho lớp core
```

# focus-flow
