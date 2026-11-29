# 大學生記帳本（大學生記帳軟體專題）

給大學生使用的網頁記帳本：3 秒快速記帳、月預算分配、品項統計、月底報告、成就徽章、分享卡片、QR Code 手機配對、CSV 匯入與 JSON 備份。

- 純 HTML / CSS / JavaScript（不需要建置工具），一份 `index.html`、一份 `style.css`，手機與電腦共用（響應式）
- 資料：Firebase Firestore（匿名登入），離線時先存 localStorage，恢復連線後自動同步
- 第三方函式庫（CDN）：Firebase compat SDK 10.12.2、Chart.js 4.4.1、qrcodejs 1.0.0、html2canvas 1.4.1

> **尚未填入 Firebase 設定時**，程式會自動以「本機模式」執行（資料只存在這台裝置的瀏覽器），除了手機配對以外的功能都能直接測試。

---

## 1. 檔案結構

```
大學生記帳軟體專題/
├── index.html                 唯一的頁面（含 viewport meta，所有區塊以 JS 切換）
├── style.css                  唯一的樣式表（mobile-first，@media 768px 切換電腦版）
├── README.md
├── icons/
│   └── categories/            18 個類別的 SVG 佔位圖示（48x48、單色線條）
│       ├── food_drink.svg … other.svg
├── samples/
│   └── sample-statement.csv   CSV 匯入測試檔（含 3 筆故意錯誤的資料）
└── js/                        依下列順序以 <script> 引入
    ├── firebase-config.js     Firebase 設定（佔位符，需自行填入）
    ├── utils.js               日期 / 金額 / 字串工具
    ├── categories.js          18 個類別定義、圖標路徑、預設比例
    ├── validation.js          輸入驗證規則（中文錯誤訊息）
    ├── ui.js                  toast、loading、對話框、欄位錯誤、同步狀態
    ├── charts.js              Chart.js 圓餅圖封裝
    ├── storage.js             資料層：localStorage + 待同步佇列 + Firestore
    ├── auth.js                Firebase 初始化、匿名登入、資料 uid
    ├── nav.js                 單頁式頁面切換（#hash）
    ├── budget.js              月預算計算與設定表單
    ├── expense.js             快速記帳、常用品項、編輯 / 刪除
    ├── achievements.js        連續記帳天數、守住預算類別數、徽章
    ├── home.js                首頁
    ├── stats.js               統計頁（期間篩選、排行榜、圓餅圖、明細）
    ├── report.js              月報（預算比較、超支分析、下月提醒、與上月比較）
    ├── share.js               分享卡片（html2canvas、Web Share API）
    ├── pairing.js             QR Code 手機配對
    ├── bank.js                銀行連結「即將推出」頁
    ├── csv-import.js          CSV 對帳單匯入
    ├── backup.js              JSON 備份匯出 / 匯入
    ├── demo-data.js           示範資料
    ├── settings.js            設定頁組裝
    └── app.js                 程式進入點
```

### 替換類別圖示
圖標路徑由類別 id 自動對應：`icons/categories/{類別id}.svg`。
用自己的圖片**以相同檔名覆蓋**即可，不需要改程式。若想改用 PNG，只要把 `js/categories.js` 中的 `ICON_EXT` 改成 `'.png'`。

---

## 2. 安裝與執行

1. 用 VS Code 開啟 `大學生記帳軟體專題` 資料夾
2. 安裝擴充套件 **Live Server**（Ritwick Dey）
3. 在 `index.html` 上按右鍵 →「Open with Live Server」（預設網址 `http://127.0.0.1:5500/index.html`）
4. 想先看效果：到「設定 → 載入示範資料」

> 也可用 Python 啟動：在專案資料夾執行 `python -m http.server 5500`，再開 `http://localhost:5500`。
> 請不要直接雙擊 `index.html`（`file://` 開啟時 Firebase 匿名登入無法使用）。

---

## 3. Firebase 設定步驟（⚠️ 需要你手動完成）

### 3-1 建立專案並取得設定
1. 到 <https://console.firebase.google.com/> →「新增專案」（Google Analytics 可關閉）
2. 專案首頁點 **「</>」(網頁)** 新增網頁應用程式，暱稱隨意，**不需要**勾選 Hosting
3. 畫面會出現 `const firebaseConfig = { ... }`，把六個值複製到 `js/firebase-config.js` 取代佔位符：
   ```js
   const firebaseConfig = { apiKey: "…", authDomain: "…", projectId: "…", storageBucket: "…", messagingSenderId: "…", appId: "…" };
   ```
   （之後也可在「專案設定 → 一般 → 您的應用程式」找到）

### 3-2 啟用匿名登入
1. 左側「建構 → Authentication」→「開始使用」
2. 「Sign-in method」分頁 →「匿名」→ 啟用 → 儲存
3. 「Settings → 已授權網域」：`localhost` 預設已在清單中。
   **若要用手機配對**，請加入電腦的區網 IP（例如 `192.168.1.23`），或使用你部署的網域。

### 3-3 建立 Firestore 資料庫
1. 左側「建構 → Firestore Database」→「建立資料庫」
2. 地區建議選 `asia-east1`（台灣）
3. 選「以正式版模式啟動」，接著到「規則」分頁貼上下方安全規則 → 發布

### 3-4 Firestore 安全規則

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function signedIn() { return request.auth != null; }
    function isOwner(uid) { return signedIn() && request.auth.uid == uid; }

    // 透過 QR Code 配對的裝置：users/{uid}/devices/{該裝置的 auth uid} 存在
    function isLinkedDevice(uid) {
      return signedIn()
        && exists(/databases/$(database)/documents/users/$(uid)/devices/$(request.auth.uid));
    }
    function canAccess(uid) { return isOwner(uid) || isLinkedDevice(uid); }

    // 配對碼有效：屬於該 uid、未使用、未過期
    function validPairing(code, uid) {
      let p = get(/databases/$(database)/documents/pairings/$(code)).data;
      return p.uid == uid && p.used == false && p.expiresAt > request.time;
    }

    // ===== 使用者資料：只能讀寫自己 uid（或已配對裝置）底下的資料 =====
    match /users/{uid} {
      allow read, write: if canAccess(uid);

      match /budgets/{month}            { allow read, write: if canAccess(uid); }
      match /achievements/{id}          { allow read, write: if canAccess(uid); }
      match /itemFrequency/{categoryId} { allow read, write: if canAccess(uid); }

      match /expenses/{expenseId} {
        allow read, delete: if canAccess(uid);
        allow create, update: if canAccess(uid)
          && request.resource.data.amount is number
          && request.resource.data.amount > 0
          && request.resource.data.itemName is string
          && request.resource.data.itemName.size() > 0
          && request.resource.data.itemName.size() <= 30;
      }

      // 配對紀錄：只有持有有效配對碼的裝置能為自己建立
      match /devices/{deviceUid} {
        allow read, delete: if isOwner(uid) || (signedIn() && request.auth.uid == deviceUid);
        allow create: if signedIn() && request.auth.uid == deviceUid
          && validPairing(request.resource.data.code, uid);
        allow update: if false;
      }
    }

    // ===== 配對碼：未過期且未使用時才可讀取，且只允許標記為已使用 =====
    match /pairings/{code} {
      allow get: if signedIn()
        && resource.data.used == false
        && resource.data.expiresAt > request.time;
      allow list: if false;
      allow create: if signedIn()
        && canAccess(request.resource.data.uid)
        && request.resource.data.keys().hasOnly(['uid', 'createdAt', 'expiresAt', 'used'])
        && request.resource.data.used == false
        && request.resource.data.expiresAt <= request.time + duration.value(6, 'm');
      allow update: if signedIn()
        && resource.data.used == false
        && resource.data.expiresAt > request.time
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['used'])
        && request.resource.data.used == true;
      allow delete: if false;
    }
  }
}
```

**為什麼多了 `users/{uid}/devices`？** 規格要求「使用者只能讀寫自己 uid 底下的資料」，但手機匿名登入會拿到另一個 auth uid。
配對時手機會在電腦端 uid 底下建立 `devices/{手機 uid}`（規則會檢查配對碼有效），之後規則就把這支手機視為同一個使用者。

---

## 4. 資料結構（Firestore）

| 路徑 | 欄位 |
|---|---|
| `users/{uid}` | `createdAt`、`lastActiveAt`（時間戳記） |
| `users/{uid}/budgets/{yyyy-mm}` | `totalIncome`、`savingsGoal`、`allocations`（類別 id → 0～1，合計 1） |
| `users/{uid}/expenses/{expenseId}` | `date`（yyyy-mm-dd）、`amount`（>0）、`categoryId`、`itemName`、`note`、`paymentMethod`（預留，null）、`createdAt` |
| `users/{uid}/achievements/{achievementId}` | `unlockedAt` |
| `users/{uid}/itemFrequency/{categoryId}` | `items`（品項名稱 → 使用次數） |
| `users/{uid}/devices/{deviceUid}` | `code`、`pairedAt`（**額外新增**，供配對裝置通過安全規則） |
| `pairings/{code}` | `uid`、`createdAt`、`expiresAt`（+5 分鐘）、`used` |

預算規則：某月份沒有預算文件時，沿用「之前最近一個月份」的設定；在設定頁儲存只會寫入**本月**文件，因此不會改動過去月份。

---

## 5. 手機配對怎麼測

1. 完成第 3 節 Firebase 設定
2. 電腦與手機連同一個 Wi-Fi；電腦用**區網 IP** 開啟網站（例如 `http://192.168.1.23:5500/index.html`，Live Server 啟動訊息會顯示），並把該 IP 加到 Firebase「已授權網域」
   - 用 `127.0.0.1` / `localhost` 開啟時，QR Code 的網址手機連不到
3. 電腦「設定 → 用手機記帳」→ 出現 QR Code 與 5 分鐘倒數
4. 手機相機掃描 → 開啟後自動配對並進入記帳頁；電腦端會顯示「手機已完成配對」
5. 過期測試：等倒數結束，電腦顯示「配對碼已過期」與「重新產生」；用手機掃舊的 QR 會看到「已過期或已被使用」提示

> 另一個做法是部署到 Firebase Hosting（`npm i -g firebase-tools` → `firebase init hosting` → `firebase deploy`），手機直接開 `https://你的專案.web.app`。

---

## 6. 測試清單與自我檢查結果

自我檢查環境：Chromium（Claude 內建瀏覽器）+ `python -m http.server`，**本機模式（未設定 Firebase）**，2026-11-29。

| # | 項目 | 結果 |
|---|---|---|
| 1 | 用 Live Server 開啟後，首頁正常顯示 | ✅ 通過（Chart.js / qrcode / html2canvas / Firebase CDN 皆載入，無 console 錯誤） |
| 2 | 電腦版（≥1024px）左側導覽列與雙欄排版 | ✅ 通過（768～1099px 雙欄；≥1100px 首頁三欄） |
| 3 | 手機版（375px）底部導覽列、單欄，按鈕易點 | ✅ 通過（無水平捲動；所有按鈕高度 ≥ 44px） |
| 4 | 分配比例合計不是 100% 時提示 | ✅ 通過（顯示「分配比例合計為 98%…還差 2%」且不儲存） |
| 5 | 新增一筆記帳，出現在統計頁與首頁 | ✅ 通過（首頁「今日摘要 / 最近紀錄」與統計頁皆出現） |
| 6 | 圓餅圖正確顯示各類別比例 | ✅ 通過（圖例可點擊隱藏類別） |
| 7 | 品項排行榜正確排序 | ✅ 通過（依金額由高到低） |
| 8 | 金額為 0 或負數時顯示錯誤 | ✅ 通過（新增與編輯皆會提示；未來日期、3 位小數也會提示） |
| 9 | 連續記帳天數計算正確 | ✅ 通過（今天未記帳時從昨天往回算；跨月連續也正確） |
| 10 | 產生 QR Code，掃描後另一裝置可配對 | ⚠️ **未實測**：需要你的 Firebase 專案。已確認本機模式下會正確提示「需先設定 Firebase」 |
| 11 | 配對碼過期後顯示提示 | ⚠️ **未實測**（同上，需 Firebase） |
| 12 | 匯出 JSON 後匯入可還原 | ✅ 通過（以匯出內容還原後，紀錄、預算、徽章完全一致；實際下載檔案的按鈕未在測試中點擊） |
| 13 | 匯入 CSV 可正確解析 | ✅ 通過（`samples/sample-statement.csv`：4 筆有效，含民國年與千分位；3 筆錯誤列被標示並略過） |
| 14 | 載入示範資料可展示所有功能 | ✅ 通過（約 390 筆、3 個月份，可看到超支分析、上月比較、7 個徽章） |
| 15 | 銀行連結頁顯示「即將推出」且無帳密欄位 | ✅ 通過（頁面內 input 數量為 0） |

---

## 7. 功能清單

### 已完成
- [x] 響應式單頁：手機底部導覽列 / 電腦左側 sidebar，最大寬度 1100px 置中
- [x] 18 個類別（含說明、易混淆類別提示、SVG 佔位圖示，可直接替換檔案）
- [x] 月預算：生活費、儲蓄目標、可花費金額、18 類比例分配（預設合計 100%）、合計驗證、依月份儲存
- [x] 快速記帳：大型金額區 + 數字鍵盤、類別 → 自動帶入最常用品項、常用品項依次數排序、備註、日期、送出後顯示該類別剩餘預算
- [x] 紀錄編輯與刪除（刪除前確認）
- [x] 統計：本週 / 本月 / 自訂區間、類別金額與佔比、Top 5 品項、點擊展開明細、圓餅圖
- [x] 月報：選擇已結束月份（預設上月）、圓餅圖、預算 / 實際 / 差額 / 達成率、超支分析、下月提醒（規則產生）
- [x] 比較層：與上月比較每類別變化、進步最多的類別、保證至少一項「做得好的地方」
- [x] 累積層：連續記帳天數（3 / 7 / 30 天里程碑）、本月守住預算類別數、7 種徽章（存 Firestore，不重複解鎖）
- [x] 分享層：不含金額的月報卡片、下載 PNG、支援的裝置可用 Web Share API
- [x] QR Code 手機配對（5 分鐘有效、一次性、過期提示與重新產生）
- [x] 銀行連結「即將推出」頁（無任何帳密欄位、無 API 呼叫）
- [x] CSV 匯入（UTF-8 / Big5、標題列自動辨識、錯誤列提示、逐筆或批次選類別）
- [x] JSON 備份匯出 / 匯入（還原前確認）
- [x] 示範資料
- [x] 離線：先寫 localStorage + 待同步佇列，恢復連線自動同步；顯示「目前無法連線，資料已暫存於本機」
- [x] 所有錯誤以中文顯示在畫面上，未使用 `alert()`

### 未完成 / 依規格不實作
- [ ] Google 登入、自動分類、群體比較、AI API、真實銀行 API、App Store 設定（規格第九節要求本週不做）
- [ ] PWA `manifest.json` 與 Service Worker（程式已採相對路徑、無 inline 事件，之後可直接加入）
- [ ] 手機配對的端對端實測（需要你的 Firebase 專案）

---

## 8. 需要你手動處理的部分

1. **填入 Firebase 設定**：`js/firebase-config.js`（第 3-1 節）
2. **啟用匿名登入**、**建立 Firestore**、**貼上安全規則**（第 3-2～3-4 節）
3. 要用手機配對時：把電腦的區網 IP 加到 Firebase「已授權網域」（第 5 節）
4. 替換 `icons/categories/` 內的圖示（選擇性）

---

## 9. 已知限制

- **原始需求的第一、二節未包含在提供的訊息中**（訊息從「請確保每個 JS 檔案職責單一」開始），因此技術選擇採最簡單方案：原生 JavaScript + Firebase compat SDK（CDN），JS 檔案放在 `js/` 資料夾。
- 規格中「備份 / CSV / 示範資料」都寫在 `backup.js`；為了符合「每個 JS 檔案職責單一」，拆成 `backup.js`、`csv-import.js`、`demo-data.js`。另外新增 `charts.js`、`settings.js` 等共用 / 組裝檔。
- 為了讓配對後的手機能通過「只能讀寫自己 uid」的安全規則，額外新增 `users/{uid}/devices` 子集合。
- 電腦端判斷「手機已完成配對」是靠監聽配對碼：配對碼被標記已使用後安全規則不再允許讀取，監聽會收到權限錯誤，程式以此判定配對完成。
- 預算修改一律從「本月」生效；目前介面不提供修改過去或未來特定月份的預算。
- 編輯或刪除紀錄時，「常用品項」的使用次數不會跟著扣回。
- 多台裝置同時修改同一筆資料時採「最後寫入者為準」；常用品項次數在兩台裝置同時離線記帳時可能少算。
- 第一次開啟需要網路（CDN 函式庫與匿名登入）；之後離線開啟若瀏覽器快取了函式庫即可使用，但尚未加入 Service Worker，離線時圖表可能無法顯示。
- 本機模式（未設定 Firebase）累積的資料，在之後填入 Firebase 設定時**不會自動搬移**到雲端帳號；可先用「匯出備份」再「匯入備份」搬移。
- 過期 / 已使用的 `pairings` 文件不會自動刪除；可在 Firestore 對 `expiresAt` 設定 TTL 政策自動清除。
- 「下月提醒」針對**超出金額最多**的類別給建議；建議文字為固定規則組合，不使用 AI。
- 示範資料使用固定亂數種子，月份依「今天」往前推兩個月產生，數字會隨執行月份不同而略有差異。
- html2canvas 對 emoji 的繪製效果依作業系統字型而定。
