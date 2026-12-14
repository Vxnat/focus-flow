# Implementation Plan — FocusFlow (Stealth Workspace Media & Live Transcript Chrome Extension)

## 1. Mục tiêu & Định vị sản phẩm
- **Định vị:** Minimalist Focus PiP / Ambient Video & Live Transcript Player (Chrome Extension Manifest V3).
- **Bài toán giải quyết:** Ngụy trang trải nghiệm xem/nghe YouTube ngay trong không gian làm việc (Google Docs, Notion, Slack, Jira, GitHub) với phản xạ ẩn tức thì (`< 5ms` tại DOM), không vi phạm CSP trang đích, không cần quyền `"tabs"`, và xử lý 100% cục bộ trên trình duyệt.

---

## 2. Kiến trúc tổng thể (v2)

```text
+-----------------------------------+       +----------------------------------------+
|        YOUTUBE TAB (Source)       |       |      BACKGROUND SERVICE WORKER         |
|                                   |       |                                        |
| [MAIN World: yt-bridge.ts]        |       | - chrome.storage.session (SW-only)     |
|  - document_start hook fetch/XHR  |       | - Track activeYtTabId & lastWorkTabId  |
|  - Intercept /api/timedtext (pot) |       |   qua sender.tab.id & tabs.onActivated |
|  - autoEnabledCc flag             |       | - Global Boss Key (Alt+X)              |
|               | window.postMessage|       | - Relay state diffs & WebRTC signaling |
|               v                   |       |   (kèm streamSessionId chống stale)    |
| [ISOLATED: yt-controller.ts]      |       +-------------------+--------------------+
|  - Lazy AudioContext Compressor   |<--------------------------+
|  - Tab Mask (Title/Favicon + Obs) |                           | Messages
|  - captureStream(15) -> WebRTC    |                           v
|    (Video-Only, iceServers: [])   |       +----------------------------------------+
+-----------------------------------+       |         WORK TAB (Docs/Slack/IDE)      |
                                            |                                        |
                                            | [ISOLATED: stealth-overlay.ts]         |
                                            |  - Closed Shadow DOM (all_frames:false)|
                                            |  - WebRTC Receiver -> <video> srcObject|
                                            |  - Skins: Ticker / Comment / Terminal  |
                                            |  - Local Esc x2 (capture, !repeat)     |
                                            |  - mousedown preventDefault + blur deb |
                                            +----------------------------------------+
```

### Quy ước kỹ thuật cốt lõi đã chốt
1. **Không dùng quyền `"tabs"`:** Dùng `sender.tab.id` khi YouTube đăng ký và `chrome.tabs.onActivated` để theo dõi `lastWorkTabId`.
2. **Idempotent Panic (Hide-Only):** `Alt + X` (`chrome.commands`) và `Esc x2` (local capture phase) đều chỉ đưa về trạng thái `HIDDEN + PAUSED + MUTED`, không toggle qua lại. Khôi phục bằng phím riêng (`Alt + Shift + X`) hoặc Popup.
3. **WebRTC Loopback Video-Only:** `video.captureStream(15)` chỉ truyền `videoTrack` (không truyền `audioTrack`), `iceServers: []` (chạy 100% nội bộ), mỗi gói `OFFER / ANSWER / ICE` gắn `streamSessionId`, tối đa 1 `RTCPeerConnection` tới `activeWorkTabId`, và gọi `track.stop()` khi tắt Visual Stealth hoặc kích hoạt Panic.
4. **Phụ đề `/api/timedtext` + `pot`:** Hook `fetch` và `XMLHttpRequest` ở `world: "MAIN"` tại `document_start`. Tự bật CC nếu đang tắt (`autoEnabledCc = true`) kèm class `html.ff-hide-native-cc` trên YouTube (chỉ gắn khi Stealth bật) và trả lại trạng thái CC gốc khi tắt Stealth.
5. **Tách Pure Core vs Adapters:** Toàn bộ logic thuần nằm trong `src/core/` để unit test bằng Vitest độc lập với Chrome API/DOM.

---

## 3. Cấu trúc thư mục dự kiến

```text
Extension-chrome/
├── PLAN.md
├── manifest.json
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── scripts/
│   └── build.mjs
├── assets/
│   └── icons/                    # icon16.png, icon48.png, icon128.png
├── src/
│   ├── types/
│   │   └── dom.d.ts              # Khai báo HTMLVideoElement.captureStream & yt-* events
│   ├── core/                     # Pure TypeScript (Vitest)
│   │   ├── protocol.ts           # Message contracts, streamSessionId, SessionState
│   │   ├── panic-state.ts        # Double-Esc detector (<300ms) & idempotent panic machine
│   │   ├── timedtext-parser.ts   # Parse JSON3 & binary search cue theo currentTime
│   │   └── camouflage.ts         # Presets ngụy trang tab (Meet, Slack Huddle, Teams, Docs, Terminal)
│   └── adapters/                 # Chrome MV3 & DOM glue
│       ├── background/
│       │   └── service-worker.ts
│       ├── content/
│       │   ├── yt-bridge.ts      # world: MAIN (document_start)
│       │   ├── yt-controller.ts  # world: ISOLATED
│       │   └── stealth-overlay.ts# world: ISOLATED (all_frames: false)
│       └── popup/
│           ├── popup.html
│           └── popup.ts
└── tests/
    └── core/
        ├── panic-state.test.ts
        ├── timedtext-parser.test.ts
        ├── camouflage.test.ts
        └── protocol.test.ts
```

---

## 4. Lộ trình triển khai 4 Chặng

### Chặng 1 — Boilerplate & Build Pipeline
**Mục tiêu:** Thiết lập nền tảng TypeScript, Vitest, Manifest V3 và pipeline build xuất ra `dist/` sạch hoàn toàn (không shared chunk, không rò biến global ở `MAIN` world).

- **Công việc chi tiết:**
  1. Tạo `package.json` (`typescript`, `vite`, `vitest`, `@types/chrome`, scripts `test`, `typecheck`, `build`).
  2. Tạo `tsconfig.json` (`strict: true`, `noUncheckedIndexedAccess: true`, `ES2022`) và `vitest.config.ts`.
  3. Tạo `src/types/dom.d.ts` bổ sung `captureStream?(frameRate?: number): MediaStream` và `yt-navigate-finish`.
  4. Tạo `manifest.json` (MV3):
     - `permissions`: `["storage", "scripting", "activeTab"]` (tuyệt đối không có `"tabs"`).
     - `host_permissions`: YouTube, Google Docs, Notion, Slack, Jira (`atlassian.net`), GitHub.
     - `optional_host_permissions`: `["<all_urls>"]`.
     - `content_scripts`: `yt-bridge.js` (`MAIN`, `document_start`), `yt-controller.js` (`ISOLATED`, `document_idle`), `stealth-overlay.js` (`ISOLATED`, `document_idle`, `all_frames: false`).
     - `commands`: `boss-panic` (`Alt+X`), `restore-stealth` (`Alt+Shift+X`).
  5. Viết `scripts/build.mjs` dùng Vite JS API:
     - `fs.rmSync('dist', { recursive: true, force: true })` **đúng 1 lần** đầu script.
     - Đặt `build.emptyOutDir: false` cho toàn bộ các lượt `vite.build()`.
     - Build từng content script (`yt-bridge.ts`, `yt-controller.ts`, `stealth-overlay.ts`) bằng `rollupOptions.input` + `output: { format: 'iife', inlineDynamicImports: true, entryFileNames: 'content/[name].js' }` (không dùng `build.lib` để tránh gắn biến global ra `window`).
     - Build `service-worker.ts` ra 1 file ESM duy nhất (`inlineDynamicImports: true`).
     - Build `popup.html` + copy `manifest.json` và `assets/` vào `dist/`.
     - **Assertion kiểm tra đầu ra ngay cuối script:** Đọc cả 3 file `dist/content/*.js` để assert không còn câu lệnh `import ` / `export ` ở top-level và được bọc đúng dạng IIFE ẩn danh (không tạo biến toàn cục trên `window`); fail build ngay nếu vi phạm.
  6. Tạo bộ icon placeholder PNG (`16`, `48`, `128`) trong `assets/icons/`.

- **Tiêu chí hoàn thành (Gate 1):**
  - `npm run typecheck` pass.
  - `npm run build` sinh đủ `dist/manifest.json`, `dist/background/service-worker.js`, `dist/content/*.js` (vượt qua bước tự assert IIFE ẩn danh, 0 `import`/`export`), `dist/popup/*`.

---

### Chặng 2 — Lớp `src/core/` & Unit Tests (Vitest)
**Mục tiêu:** Hoàn thiện toàn bộ nghiệp vụ cốt lõi dưới dạng Pure TypeScript và phủ unit test 100% trước khi đụng vào Chrome API.

- **Công việc chi tiết:**
  1. `src/core/protocol.ts`:
     - Định nghĩa các union types message giữa `yt-bridge` $\leftrightarrow$ `yt-controller` $\leftrightarrow$ `service-worker` $\leftrightarrow$ `stealth-overlay` $\leftrightarrow$ `popup`.
     - Bổ sung tín hiệu vòng đời: `BRIDGE_READY` (bắt tay replay cache từ bridge), `SOURCE_DISCONNECTED` (khi tab YouTube đóng), `POPUP_OPEN` / `POPUP_CLOSED` (tạm khóa Auto-hide khi đang chỉnh UI trong Popup).
     - Bao gồm `streamSessionId: string` bắt buộc trên mọi payload `WEBRTC_OFFER`, `WEBRTC_ANSWER`, `WEBRTC_ICE`, `WEBRTC_STOP`.
     - Helper `isMatchingSession(expected, incoming)` lọc gói tin cũ.
     - Schema `StealthConfig` (skin, opacity, monochrome, stealthMode: `'transcript' | 'video' | 'off'`, autoDucking, camouflagePresetId) và `SessionState` (chỉ lưu metadata nhẹ, không lưu mảng caption dài).
  2. `src/core/panic-state.ts`:
     - `DoubleEscapeDetector`: kiểm tra 2 lần bấm `Escape` trong ngưỡng `< 300ms`, bỏ qua khi `repeat === true`, không chặn lần bấm đầu tiên.
     - `PanicStateMachine`: chuyển trạng thái idempotent (`ACTIVE` $\rightarrow$ `PANICKED` luôn giữ nguyên `PANICKED` dù nhận nhiều tín hiệu `Alt+X` / `Esc x2` liên tiếp; chỉ quay lại `ACTIVE` qua lệnh `RESTORE`).
  3. `src/core/timedtext-parser.ts`:
     - `parseJson3TimedText(raw: unknown): CaptionCue[]` xử lý payload JSON3 của YouTube (gộp `segs[].utf8`, chuẩn hóa `tStartMs`, `dDurationMs`, loại bỏ ký tự thừa/xuống dòng).
     - `findActiveCueIndex(cues, currentTimeMs): number` dùng tìm kiếm nhị phân $O(\log n)$ hỗ trợ tua nhanh/tua ngược tức thì.
     - `getCueWindow(cues, index)`: trả về `[prev, current, next]` để hiển thị mượt trên Ticker/Terminal/Comment.
  4. `src/core/camouflage.ts`:
     - Danh sách preset ngụy trang Tab (Title + SVG Data-URI Favicon offline):
       - Nhóm hợp lý hóa **icon loa**: *Google Meet — Daily Sync*, *Slack Huddle*, *Microsoft Teams Call*, *Lofi Focus Ambient*.
       - Nhóm tài liệu/dev (dùng khi mute hoặc nghe tai nghe kín): *Untitled document — Google Docs*, *My Drive — Google Drive*, *Engineering Wiki — Notion*, *Pull Requests — GitHub*.

- **Tiêu chí hoàn thành (Gate 2):**
  - `npm test` chạy toàn bộ `tests/core/*.test.ts` pass 100% (bao gồm edge cases: JSON3 rỗng/malformed, tua ngược thời gian, `e.repeat === true`, double-Esc quá 300ms, stale `streamSessionId`).

---

### Chặng 3 — PoC Xác thực Rủi ro Thực tế trên Chrome
**Mục tiêu:** Ghép luồng YouTube $\leftrightarrow$ Service Worker $\leftrightarrow$ Work Tab tối giản để kiểm chứng thực tế trên Chrome (đặc biệt hành vi `captureStream(15)` khi tab YouTube nằm ở nền và hook `/api/timedtext` có `pot`).

- **Công việc chi tiết:**
  1. `src/adapters/content/yt-bridge.ts` (`MAIN` world, `document_start`):
     - Bọc `window.fetch` và `XMLHttpRequest.prototype.open/send` để bắt response chứa `/api/timedtext`.
     - **Chống race condition lúc khởi động:** Cache `{ videoId, payload }` gần nhất trong bộ nhớ của `yt-bridge.ts`; khi `yt-controller.ts` khởi tạo xong và gửi `BRIDGE_READY`, phát lại ngay payload đã cache.
     - Lắng nghe `yt-navigate-finish`, nếu sau ~1.5s video đang chạy mà chưa bắt được `/api/timedtext`, kiểm tra nút `.ytp-subtitles-button`: nếu `aria-pressed === 'false'` thì click bật CC và đánh dấu `autoEnabledCc = true`.
     - Khi tắt Stealth: nếu `autoEnabledCc === true` thì tắt lại CC gốc và reset cờ.
     - Giao tiếp với `yt-controller.ts` qua `window.postMessage` có namespace tag riêng.
  2. `src/adapters/content/yt-controller.ts` (`ISOLATED` world):
     - Gửi `BRIDGE_READY` khi mount listener xong để nhận lại cache phụ đề (nếu video mở thẳng link đã có CC).
     - Đăng ký tab với Service Worker (SW lấy ID qua `sender.tab.id`).
     - Tab Camouflage: đổi `document.title` và `<link rel="icon">` kèm `MutationObserver` chống YouTube SPA ghi đè lại. **Lưu lại `lastRealYtTitle` (và favicon gốc)** mỗi khi YouTube SPA cập nhật tiêu đề mới khác preset ngụy trang, để khi tắt Stealth trả về đúng tiêu đề của video hiện tại (không bị trả về video cũ).
     - Quản lý class `html.ff-hide-native-cc` (inject CSS nội bộ ẩn `.ytp-caption-window-container` bằng `opacity: 0 !important; pointer-events: none !important;`) **chỉ bật khi Stealth đang hoạt động**.
     - Lazy `AudioContext` (`DynamicsCompressorNode` + `GainNode`), dùng `WeakSet<HTMLVideoElement>` chống `InvalidStateError` và gọi `resume()` trong sự kiện `play`.
     - Fallback DOM observer cho `.ytp-caption-segment` nếu `/api/timedtext` chưa có dữ liệu.
     - WebRTC Sender (`iceServers: []`): khởi tạo `video.captureStream(15)` khi vào chế độ Visual Stealth (tái sử dụng track nếu `readyState === 'live'`), chỉ add `videoTrack`, gắn `streamSessionId`, và gọi `track.stop()` + `pc.close()` ngay khi tắt Visual Stealth hoặc nhận `PANIC`.
  3. `src/adapters/background/service-worker.ts`:
     - Lưu state phiên trong `chrome.storage.session` (mặc định SW-only context), cấu hình người dùng trong `chrome.storage.sync`.
     - Theo dõi `chrome.tabs.onActivated` để cập nhật `lastWorkTabId` (khi `activeInfo.tabId !== activeYtTabId`) và đóng WebRTC session cũ nếu chuyển sang Work Tab mới.
     - Theo dõi `chrome.tabs.onRemoved`: nếu đóng tab YouTube thì reset session state và gửi `SOURCE_DISCONNECTED` tới overlay (tránh kẹt phụ đề cũ); nếu đóng `lastWorkTabId` thì xóa tham chiếu. Bọc toàn bộ `chrome.tabs.sendMessage` / `chrome.tabs.update` trong helper an toàn bắt lỗi tab đã đóng.
     - Quản lý port `'popup'` từ Popup UI: broadcast `POPUP_OPEN` / `POPUP_CLOSED` (qua `port.onDisconnect`) để Work Tab tạm khóa Auto-hide trong lúc chỉnh giao diện.
     - Xử lý `chrome.commands`:
       - `boss-panic` (`Alt+X`): lập tức `chrome.tabs.update(activeYtTabId, { muted: true })`, gửi `PAUSE_AND_STOP_STREAM` tới YouTube, broadcast `PANIC_HIDE` tới Work Tab, và nếu user đang đứng ở YouTube Tab thì nhảy sang `lastWorkTabId`.
       - `restore-stealth` (`Alt+Shift+X`): mở khóa lại trạng thái hiển thị trên `activeWorkTabId`.
     - Relay `WEBRTC_OFFER / ANSWER / ICE` kèm kiểm tra `streamSessionId`.

- **Tiêu chí hoàn thành (Gate 3 — Test thực tế trên Chrome):**
  - Load unpacked `dist/` vào `chrome://extensions` (không lỗi Manifest/CSP/import).
  - Mở thẳng link video YouTube có sẵn CC → chuyển sang tab khác → xác nhận:
    1. Không bị mất phụ đề video đầu tiên nhờ bắt tay `BRIDGE_READY` + cache; bật/tắt Stealth trả lại đúng trạng thái CC gốc và đúng tiêu đề thật của video hiện tại (kể cả sau khi chuyển bài SPA).
    2. Đo thực tế hành vi `captureStream(15)` khi tab YouTube ở nền (FPS nhận được, có cần khởi tạo sớm lúc `play` trước khi rời tab không).
    3. Đóng tab YouTube hoặc Work Tab rồi bấm `Alt+X` không sinh lỗi unhandled rejection; bấm `Alt+X` từ bất kỳ đâu mute ngay lập tức và nhảy về Work Tab nếu đang ở YouTube.

---

### Chặng 4 — Stealth Overlay & Popup UI
**Mục tiêu:** Hoàn thiện giao diện ngụy trang trên Work Tab (không đụng CSP, không cướp focus Google Docs) và Popup điều khiển nhanh.

- **Công việc chi tiết:**
  1. `src/adapters/content/stealth-overlay.ts` (`ISOLATED`, `all_frames: false`):
     - **Chống mount đúp:** Kiểm tra cờ idempotent (VD: `window.__ffOverlayMounted`) ở đầu file để tránh nhân bản widget nếu được tiêm động qua `scripting.executeScript` lẫn `registerContentScripts`.
     - Mount host element tối giản (`all: initial; z-index: 2147483647`) với `attachShadow({ mode: 'closed' })`.
     - Chặn mất focus trên Docs `<canvas>` / Notion: gắn `mousedown` `e.preventDefault()` trên các nút điều khiển trong Shadow DOM.
     - Bắt `Esc x2` ở `{ capture: true }`, lọc `if (e.repeat) return;`, ẩn/xóa nội dung DOM đồng bộ `< 5ms` và báo `PANIC` về Service Worker.
     - Auto-hide thông minh: `window.blur` debounce `120ms` + kiểm tra `!document.hasFocus()` (tránh blur giả từ iframe con) và `mouseleave` tự thu gọn thành chấm `4px` hoặc giảm opacity; **tạm bỏ qua Auto-hide khi nhận tín hiệu `POPUP_OPEN` cho tới khi có `POPUP_CLOSED`**.
     - Lắng nghe `SOURCE_DISCONNECTED` để dọn text phụ đề cũ / đưa widget về trạng thái chờ sạch sẽ khi tab YouTube bị đóng.
     - WebRTC Receiver (`iceServers: []`, kiểm tra `streamSessionId`): gắn `stream` vào `<video>` trong Shadow DOM với CSS `opacity` (15–100%) + `filter: grayscale(...)`.
     - Xây dựng 3 Skin MVP:
       - **Ticker:** Thanh trạng thái/phụ đề chạy chữ siêu gọn ở góc dưới màn hình.
       - **Docs Comment / Notion Callout:** Thẻ ghi chú mờ nền xám/trắng nhạt.
       - **Terminal / Dev Log:** Khung console tối giản nền tối/monospace.
  2. `src/adapters/popup/popup.html` & `popup.ts`:
     - Khi mở Popup, gọi `chrome.runtime.connect({ name: 'popup' })` để tạm khóa Auto-hide trên Work Tab (cho phép xem live preview khi kéo thanh `Opacity` hoặc đổi Skin); đóng Popup tự động trigger `port.onDisconnect` để mở lại Auto-hide.
     - Chọn chế độ (`Transcript Only` / `Visual Stealth + Transcript` / `Off`).
     - Chọn Skin (Ticker, Docs Comment, Terminal) và Tab Camouflage Preset (Meet, Slack Huddle, Teams, Docs, Drive, GitHub).
     - Thanh trượt `Opacity` & toggle `Monochrome (Đen trắng)`, `Audio Ducking`.
     - Nút **"Bật trên trang hiện tại"**: gọi `chrome.permissions.request({ origins: [originPattern] })` → khi được cấp quyền, tiêm ngay `stealth-overlay.js` vào tab hiện tại bằng `chrome.scripting.executeScript` và đăng ký cố định bằng `chrome.scripting.registerContentScripts` (`persistAcrossSessions: true`, `allFrames: false`) cho các lần reload sau.

- **Tiêu chí hoàn thành (Gate 4):**
  - Chạy trọn bộ `npm run typecheck && npm test && npm run build`.
  - Test thực tế trên **Google Docs**, **Notion**, **Slack**, **GitHub**, và **1 trang ngoài danh sách mặc định**:
    - Click nút Play/Pause trong widget không làm mất con trỏ soạn thảo trên Google Docs.
    - Mở Popup kéo thanh Opacity / đổi Skin thấy widget cập nhật trực tiếp (không bị `window.blur` thu gọn thành 4px).
    - Cấp quyền cho trang nội bộ mới thấy overlay xuất hiện ngay và vẫn tự chạy sau khi F5 reload (không bị mount đúp).
    - Bấm `Esc x2` trong ô nhập liệu Docs/Notion vẫn ẩn widget ngay `< 5ms` và mute/pause YouTube.
    - Mở/tắt Stealth trên YouTube không làm biến mất vĩnh viễn phụ đề gốc và trả lại đúng tiêu đề video hiện tại.
    - Chuyển tab nhanh không bị lỗi stale ICE candidate.

---

### Chặng 5 — Tìm kiếm & Chọn Video trực tiếp trên Stealth Overlay
**Mục tiêu:** Cho phép tìm kiếm từ khóa (hoặc dán thẳng URL/Video ID) và chọn/chuyển video YouTube ngay từ Work Tab mà không cần chuyển tab hay lộ lịch sử tìm kiếm cá nhân.

- **Công việc chi tiết:**
  1. `src/core/youtube-search-parser.ts` (Pure TS + Vitest):
     - `parseDirectVideoInput(input: string): string | null`: nhận diện đủ các dạng phổ biến (`watch?v=`, `youtu.be/`, `shorts/`, `live/`, và chuỗi Video ID 11 ký tự) trước khi đẩy sang tìm kiếm từ khóa.
     - `parseYouTubeSearchHtml(html: string, limit?: number): SearchResultItem[]`: trích xuất `ytInitialData` từ HTML trang kết quả tìm kiếm, phát hiện dấu hiệu trang `consent.youtube.com`, lọc chặt chỉ giữ `videoRenderer` (bỏ `adSlotRenderer`, `reelShelfRenderer`, `channelRenderer`, `radioRenderer`), và xử lý livestream thiếu `lengthText` (nhãn `LIVE`).
  2. `src/core/panic-state.ts` & `src/core/protocol.ts`:
     - Tách rõ trạng thái hiển thị widget (`OverlayVisibilityMode`: `'PANIC_HIDDEN' | 'IDLE_ANCHOR' | 'ACTIVE_WIDGET'`) để khi Panic (`Esc x2` / `Alt + X`) xóa sạch từ khóa/kết quả tìm kiếm và **ẩn tuyệt đối cả chấm neo `10px`**.
     - Bổ sung message `SEARCH_VIDEOS`, `SEARCH_RESULTS` (kèm `searchRequestId` chống stale response), `SELECT_VIDEO`, `YT_LOAD_VIDEO`, `YT_PLAYBACK_BLOCKED`, `OPEN_OVERLAY_SEARCH`.
  3. `manifest.json`, `yt-bridge.ts`, `yt-controller.ts`, `service-worker.ts`:
     - Đưa `yt-controller.js` lên `run_at: "document_start"` để áp Tab Camouflage sớm nhất có thể, tránh chớp favicon đỏ YouTube khi mở tab nền mới; kiểm tra `document.head` trước khi chèn `<link rel="icon">` (nếu chưa có thì dùng `MutationObserver` trên `document.documentElement`).
     - `service-worker.ts` thực hiện `fetch('https://www.youtube.com/results?search_query=...', { credentials: 'omit', signal })` với `AbortController` + `searchRequestId` để không lưu từ khóa vào YouTube Search History và hủy/bỏ qua kết quả cũ.
     - Khi user chọn video:
       - Nếu đã có `activeYtTabId`: gửi lệnh xuống `yt-controller` $\rightarrow$ `yt-bridge` (`MAIN` world) điều hướng SPA nội bộ qua `yt-navigate` / anchor `ytd-app` (giữ nguyên `AudioContext` và WebRTC track), xóa ngay phụ đề cũ trên Overlay và kiểm tra lại `autoEnabledCc`.
       - Nếu chưa có `activeYtTabId`: gọi `chrome.tabs.create({ url: 'https://www.youtube.com/watch?v=' + videoId, active: false })` mở tab chạy ngầm và tự áp Tab Camouflage ngay khi tải.
       - Bắt lỗi `NotAllowedError` từ `video.play()` trên tab nền mới mở để đẩy thông báo `YT_PLAYBACK_BLOCKED` về widget.
  4. `src/adapters/content/stealth-overlay.ts` & `src/adapters/popup/popup.ts`:
     - Khi chưa có tab YouTube (`IDLE_ANCHOR`): hiển thị chấm neo `10px` kín đáo ở góc (hover để mở nhanh Search) + nút mở Search từ Popup.
     - Khi mở Search: hiện ô `<input>` + **Text-only Stealth List** (5–8 kết quả *Tiêu đề · Kênh · Thời lượng*, 0 thumbnail, ăn theo Skin `Ticker` / `Docs Note` / `Terminal`).
     - Miễn trừ `e.preventDefault()` trên `mousedown` riêng cho `<input>`; gọi `input.blur()` khi đóng Search.
     - Chặn lan truyền (`e.stopPropagation()`) cho cả `keydown`, `keypress`, `keyup` (trừ `Escape`) **và** sự kiện clipboard `paste` / `copy` / `cut` ở bubble phase trên Shadow Root (ngăn lọt phím tắt `/`, `s`, `c` trên GitHub/Jira/Notion và ngăn dán nhầm link vào Notion/Slack khi `Ctrl+V`).
     - Tạm khóa Auto-hide khi ô Search mở; `Esc` 1 lần đóng Search (vẫn giữ mốc `DoubleEscapeDetector`), `Esc x2` (`< 300ms`) kích hoạt Panic Hide và xóa sạch input + kết quả.

- **Tiêu chí hoàn thành (Gate 5):**
  - `npm run typecheck && npm test && npm run build` pass 100% (kèm unit tests cho `youtube-search-parser` và `OverlayVisibilityMode`).
  - Test thực tế:
    - Tìm từ khóa trên Notion/GitHub/Docs: gõ `/`, `s`, `c` và `Ctrl+V` dán link YouTube trong ô Search không làm nhảy phím tắt hay dán nhầm vào trang công việc.
    - Chọn video khi đã có tab YouTube chuyển bài mượt qua SPA không reload; khi chưa có tab YouTube mở tab nền không chớp favicon đỏ và xử lý gọn trường hợp `NotAllowedError` nếu trình duyệt chặn phát tiếng tự động.
    - Bấm `Esc x2` khi đang mở Search ẩn tuyệt đối cả widget lẫn chấm neo `10px`.

---

### Chặng 6 — Visibility-Wake, Adaptive Curtain & Quản lý Nhiều Tab YouTube
**Mục tiêu:** Giải quyết dứt điểm trường hợp Chrome trì hoãn phát tiếng ở tab nền mới tạo bằng 1 click từ Work Tab (kèm màn che đồng màu không lộ YouTube) và quản lý an toàn khi người dùng mở nhiều tab YouTube cùng lúc.

- **Công việc chi tiết:**
  1. `src/core/curtain-color.ts` & `src/core/multi-tab.ts` (Pure TS + Vitest):
     - `resolveOpaqueCurtainColor(candidates, prefersDark)`: lọc bỏ giá trị trong suốt (`transparent`, alpha `< 1` ở cả cú pháp dấu phẩy `rgba(...)` lẫn dấu gạch chéo `rgb(0 0 0 / 0)`, `oklch(... / 0.5)`, `50%`); fallback về `#191919` (Dark) hoặc `#ffffff` (Light).
     - `knownYtTabs` + `primaryYtTabId` pure reducers: giữ đúng 1 nguồn chính phát lên Overlay; tab mở mới đang `paused` không cướp quyền; đóng/rời tab tự chọn fallback; Panic tắt toàn bộ `knownYtTabs`; Restore chỉ bỏ mute `primaryYtTabId` và giữ `paused`.
  2. `src/adapters/background/service-worker.ts`:
     - Hàng đợi `mutateSessionState` không chết chuỗi (`sessionQueue = result.then(() => undefined, () => undefined)`) kèm kiểm tra `if (nextState !== state) await saveSessionState(nextState);`.
     - Khi `SELECT_VIDEO` tạo tab nền mới: truyền `windowId` của Work Tab hiện tại vào `chrome.tabs.create`, lưu `ff_bg_curtain` (`{ videoId, color, expiresAt }`) vào `chrome.storage.local` (hết hạn thì xóa sạch).
     - Xử lý `YT_UNREGISTER`, tự xóa tab khỏi `knownYtTabs` nếu `safeSendTabMessage` lỗi.
     - Luồng `REQUEST_WAKE_YT_AUDIO` / `YT_AUDIO_UNLOCKED`: bật màn che + nháy `active: true` sang `primaryYtTabId`; khi nhận `YT_AUDIO_UNLOCKED`, **nhảy về Work Tab trước**, tab YouTube tự tháo màn che sau khi `document.hidden === true`.
  3. `src/adapters/content/yt-controller.ts`:
     - Dùng `extractVideoId(location.href)` từ `src/core/` để khớp `ff_bg_curtain` ở `document_start` (phủ cả `/watch`, `/live/`, `/shorts/`) và xóa khóa ngay sau khi đọc/hết hạn.
     - Chặn hover preview trang chủ: chỉ nâng cấp `primaryYtTabId` khi `play` đến từ `video.closest('#movie_player, #shorts-player')` và `!video.closest('ytd-video-preview')` trên route xem thật.
     - Gửi `YT_UNREGISTER` ở `pagehide` và `YT_REGISTER` lại ở `pageshow` (`event.persisted === true`).
     - Màn che có `tabIndex = -1`, nút `×` nhỏ để tự đóng khi user mở tay, và khi rơi vào `NotAllowedError` hủy timer 2s, gắn listener `keydown` (`e.key === ' '` / `e.code === 'Space'` / `Enter`, `!e.repeat`, giữ `Escape` cho Panic) tại `window` `{ capture: true }` (gỡ ngay khi tháo màn che).
  4. `src/adapters/content/stealth-overlay.ts` & `src/adapters/popup/`:
     - Lấy màu nền thực (`document.body` $\rightarrow$ `document.documentElement` $\rightarrow$ `prefers-color-scheme`) gửi kèm `REQUEST_WAKE_YT_AUDIO` khi bấm nút **`Mở tiếng nhanh`**.
     - Popup hiển thị dropdown chọn nguồn `primaryYtTabId` khi `Object.keys(knownYtTabs).length >= 2`.

- **Tiêu chí hoàn thành (Gate 6):**
  - `npm run typecheck && npm test && npm run build` pass 100% (kèm unit tests cho `curtain-color` và `multi-tab`).
  - Test thực tế:
    - Mở 2 tab YouTube (Tab #1 phát podcast, Tab #2 trang chủ rê chuột qua preview): Tab #1 không bị cướp quyền hay dừng phát; bấm `Alt+X` tắt cả 2 tab; `Alt+Shift+X` chỉ bỏ mute Tab #1 (vẫn paused).
    - Mở tab YouTube nền từ Search trên Work Tab Dark Mode: bấm `Mở tiếng nhanh` thấy màn che đồng màu tối, tự phát tiếng và quay về Work Tab trước khi gỡ màn che.

---

### Chặng 7 — Desktop Always-on-Top Mode (Document Picture-in-Picture)
**Mục tiêu:** Cho phép bật widget thành một cửa sổ nổi cấp Hệ điều hành (**Always-on-Top**) để tiếp tục xem phụ đề / video mờ / điều khiển / Search ngay cả khi làm việc trên các ứng dụng ngoài trình duyệt (VS Code Desktop, Excel Desktop, Word, Terminal...), mà thanh tiêu đề vẫn chỉ hiện tên miền Work Tab (không lộ `youtube.com`).

- **Kiến trúc & Lý do chọn Work Tab làm Opener:**
  ```text
  [YouTube Tab (ẩn)] ──(Cues / State / WebRTC)──▶ [Service Worker]
                                                           │
                                                           ▼
  [Work Tab: docs.google.com / github.com] (giữ mở ở nền, làm Opener)
     │ (User bấm nút ↗ trên widget -> có userActivation hợp lệ)
     ▼
  [Document PiP Window (Always-on-Top OS Window)]
     - Header OS ghi tên miền Work Tab (tuyệt đối không lộ youtube.com)
     - Nổi đè lên VS Code / Excel / Word / Terminal
     - Tái sử dụng cùng DOM widget (Skins, Search, WebRTC video, Esc x2, Alt+X)
  ```
  *(Không mở trực tiếp từ `popup.html` vì Action Popup bị đóng/unload ngay khi mất focus, kéo theo cửa sổ PiP tắt theo; không mở từ YouTube Tab để tránh thanh tiêu đề hiện `youtube.com`).*

- **Công việc chi tiết:**
  1. `manifest.json`, `src/types/dom.d.ts`, `src/core/protocol.ts` & `src/core/panic-state.ts`:
     - **Global Boss Key ngoài Chrome:** Giữ `boss-panic` (`Alt+X` trong Chrome) và bổ sung command `boss-panic-global` với `"global": true` (`Alt+Shift+9` / `Command+Shift+9` theo quy chuẩn Chrome) để nhận phím tắt ngay cả khi focus đang ở VS Code Desktop / Excel / Terminal.
     - Khai báo type chuẩn cho `window.documentPictureInPicture` (`requestWindow({ width, height })`, `window` property) trong `dom.d.ts`.
     - Bổ sung `pipOwnerTabId: number | null` vào `SessionState` và các message `PIP_OPENED` / `PIP_CLOSED`.
     - Cập nhật `resolveOverlayVisibility()` nhận thêm `inDesktopPip: boolean`: khi `inDesktopPip === true` và `!panicked && stealthMode !== 'off'`, luôn giữ `'ACTIVE_WIDGET'` (không thu thành chấm `10px` bên trong PiP dù Work Tab mất focus).
     - Bổ sung unit test Vitest cho trạng thái `inDesktopPip` trong `tests/core/panic-state.test.ts`.
  2. `src/adapters/background/service-worker.ts`:
     - **Khóa luồng WebRTC & sync vào `pipOwnerTabId`:** Khi `pipOwnerTabId !== null`, `chrome.tabs.onActivated` chuyển sang tab Chrome khác **không** ngắt kết nối WebRTC của `pipOwnerTabId` và vẫn đẩy `STATE_SYNC` / `YT_TIMEDTEXT_CUES` / `YT_PLAYBACK_UPDATE` tới `pipOwnerTabId`; chỉ mở khóa khi nhận `PIP_CLOSED` hoặc `tabs.onRemoved(pipOwnerTabId)`.
     - Đảm bảo `REQUEST_WAKE_YT_AUDIO` ưu tiên quay về `pipOwnerTabId` (nếu đang mở PiP) mà không làm hỏng trạng thái `inDesktopPip`.
     - Xử lý cả `boss-panic` lẫn `boss-panic-global` qua cùng hàm `executePanic('command')`.
  3. `src/adapters/content/stealth-overlay.ts` (Dual-Mount Widget: Work Tab Shadow DOM $\leftrightarrow$ PiP Shadow DOM):
     - **Kiểm tra hỗ trợ & gọi `requestWindow()` đồng bộ:** Kiểm tra `'documentPictureInPicture' in window`. Trong `click` handler của nút `↗`, gọi `window.documentPictureInPicture.requestWindow({ width: 360, height: 240 })` **ngay đầu hàm (không `await` trước)** để không mất `transient user activation`, bọc `try/catch` fallback gọn nếu bị `Permissions-Policy` chặn.
     - **Bảo toàn `:host` & Listeners khi chuyển sang PiP:**
       - Chuyển các listener bubble-phase (chặn gõ `/`, `s`, `c` và `paste`/`copy`/`cut`) từ `shadow` sang gắn trực tiếp trên **`widget`** để chạy giống nhau ở cả 2 môi trường.
       - Bên trong `pipWindow.document.body`, tạo thẻ `<div class="ff-pip-host">` và gọi `attachShadow({ mode: 'closed' })` rồi mới đưa `styleEl` và `widget` vào Shadow Root đó (giữ nguyên mọi rule `:host` và cô lập CSS).
       - Đồng bộ màu nền `pipWindow.document.body` theo Skin (`#0f172a` cho `Terminal`, `#ffffff` cho `Docs Note`, `#f8fafc` cho `Ticker`), dùng layout flex column `height: 100vh` để danh sách Search cuộn nội bộ không cần `resizeTo()`.
     - **Quan trọng với WebRTC `<video>`:** Ngay sau khi di chuyển `videoEl` sang `pipShadow` (và khi trả về Work Tab `shadow`), nếu `videoEl.srcObject !== null` thì gọi lại `void videoEl.play().catch(() => {})` (chỉ khi `!panicMachine.isPanicked()`).
     - **Phím tắt, Panic & `pagehide` an toàn:**
       - Gắn `keydown` (`{ capture: true }`) lên **`pipWindow`** dùng chung `DoubleEscapeDetector` (1 lần `Esc` đóng Search, `Esc × 2` `< 300ms` gọi `triggerInstantLocalPanic` $\rightarrow$ `pipWindow.close()`).
       - Khi nhận `PANIC_HIDE` từ `Alt + X` hoặc Global Boss Key (`Alt + Shift + 9`), lập tức gọi `pipWindow.close()`.
       - Trong `pipWindow.addEventListener('pagehide', ...)`: **luôn** thu hồi `styleEl` và `widget` về lại Closed Shadow DOM của Work Tab (để lần `Restore` sau không bị mất DOM), **nhưng kiểm tra `if (panicMachine.isPanicked())`** thì giữ trạng thái ẩn, không gọi `videoEl.play()`, và gửi `PIP_CLOSED` về Service Worker.
  4. `src/adapters/popup/popup.html` & `popup.ts`:
     - Cập nhật dòng hướng dẫn ngắn trong Popup nhắc người dùng kiểm tra/tùy biến phím tắt **Global** tại `chrome://extensions/shortcuts` nếu cần dùng từ VS Code Desktop / Excel.

- **Tiêu chí hoàn thành (Gate 7):**
  - `npm run typecheck && npm test && npm run build` pass 100% (kèm unit test cho `inDesktopPip`).
  - Test thực tế trên Chrome + VS Code Desktop:
    - Trên Work Tab (`github.com` hoặc `docs.google.com`), bấm `↗` mở cửa sổ Always-on-Top; chuyển sang VS Code Desktop vẫn thấy PiP nổi phía trên, tiêu đề chỉ hiện tên miền Work Tab; bấm tạm sang tab khác trong Chrome video/phụ đề trong PiP không bị đứt.
    - Đổi Skin, Search video (`🔍`), bật Video WebRTC mờ đen trắng, và bấm `Mở tiếng nhanh` hoạt động ổn định trong PiP.
    - Bấm phím tắt Global (`Alt+Shift+9` hoặc phím đã đặt Global tại `chrome://extensions/shortcuts`) khi đang gõ ở VS Code Desktop: PiP đóng ngay và tab YouTube bị mute/pause.
    - Bấm `Esc × 2` khi đang focus trong PiP: PiP đóng ngay, `pagehide` trả widget về trạng thái ẩn (không tự play lại), và mute/pause mọi tab YouTube.
    - Bấm `×` trên thanh header OS của PiP (hoặc `↙`): widget quay lại góc Work Tab mượt mà, giữ nguyên phụ đề đang chạy.

---

## 5. Rủi ro cần theo dõi trong quá trình PoC (Chặng 3)
- **Background video decoding throttle:** Nếu Chrome dừng giải mã frame khi tab YouTube đã ở nền trước lúc bắt đầu `captureStream(15)`, có thể cần khởi tạo stream ngay khi video `play` (lúc tab YouTube còn foreground) hoặc giữ chế độ `Transcript Only` làm mặc định an toàn.
- **Video có DRM (YouTube Movies):** WebRTC stream sẽ đen hình — overlay cần tự phát hiện/cho phép user fallback mượt về chế độ Transcript.

