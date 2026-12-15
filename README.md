# 大學生記帳本（大學生記帳軟體專題）

給大學生使用的網頁記帳本：3 秒快速記帳、語音記帳（含整天描述自動記帳）、AI 助理問答、月預算分配、品項統計、月底報告、成就徽章、分享卡片、QR Code 手機配對、CSV 匯入與 JSON 備份、發票重複防護、每日提醒、打工時間換算、室友分帳、每餐預算警告、願望清單冷靜期，以及訂閱方案介面（模擬）。

- 純 HTML / CSS / JavaScript（不需要建置工具），一份 `index.html`、一份 `style.css`，手機與電腦共用（響應式）
- 資料：Firebase Firestore（匿名登入），離線時先存 localStorage，恢復連線後自動同步
- 第三方函式庫（CDN）：Firebase compat SDK 10.12.2、Chart.js 4.4.1、qrcodejs 1.0.0、html2canvas 1.4.1
- 瀏覽器內建 API：Web Speech API（語音辨識與播報）、Notification API（提醒通知）；**不使用任何付費 API，AI 助理為規則式、不連外部 AI 服務**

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
    ├── storage.js             資料層：localStorage + 待同步佇列 + Firestore（含 users/{uid} 使用者設定）
    ├── invoice-dedupe.js      發票號碼 / 同日同金額同店家的重複入帳檢查（所有新增入口共用）
    ├── auth.js                Firebase 初始化、匿名登入、資料 uid
    ├── nav.js                 單頁式頁面切換（#hash），可設定頁面守門（付費牆）
    ├── layout.js              介面精簡：側欄收起、拖曳排序、手機「更多」抽屜、設定卡片收合
    ├── subscription.js        訂閱方案設定、hasFeature()、付費牆、設定頁「方案」區塊
    ├── budget.js              月預算計算與設定表單（含每餐預算的計算範圍）
    ├── meal-budget.js         每餐可用金額、平均每餐價格（中位數）、每餐警告、餐別
    ├── work-equivalent.js     打工時間換算、時薪設定
    ├── expense.js             快速記帳、常用品項、餐別、店家 / 發票號碼、掃描發票入口、編輯 / 刪除
    ├── voice.js               語音記帳：語音辨識、規則解析、確認畫面、整天描述自動記帳、語音播報
    ├── assistant.js           AI 助理：規則式問答與省錢建議（不連外部 AI）
    ├── reminder.js            每日提醒：站內橫幅、瀏覽器通知
    ├── achievements.js        連續記帳天數、守住預算類別數、徽章
    ├── home.js                首頁
    ├── stats.js               統計頁（期間篩選、排行榜、圓餅圖、明細、已入帳發票）
    ├── report.js              月報（預算比較、超支分析、下月提醒、與上月比較）
    ├── share.js               分享卡片（html2canvas、Web Share API）
    ├── pairing.js             QR Code 手機配對
    ├── bank.js                銀行連結「即將推出」頁
    ├── split-settle.js        室友分帳純計算：平分、帳單驗證、餘額、最少轉帳結算
    ├── split.js               室友分帳頁面（進階版功能）
    ├── wishlist.js            願望清單與冷靜期、已省下
    ├── csv-import.js          CSV 對帳單匯入
    ├── backup.js              JSON 備份匯出 / 匯入
    ├── demo-data.js           示範資料
    ├── settings.js            設定頁組裝
    └── app.js                 程式進入點
```

### 替換類別圖示
圖標路徑由類別 id 自動對應：`icons/categories/{類別id}.svg`。
目前是 18 張彩色 SVG（48×48，圓形底色＋深色描邊，每張都畫成具體的小物件：珍珠奶茶、購物袋、公車…），顏色與 `js/categories.js` 的類別色一致。
用自己的圖片**以相同檔名覆蓋**即可，不需要改程式。若想改用 PNG，只要把 `js/categories.js` 中的 `ICON_EXT` 改成 `'.png'`。

---

## 2. 安裝與執行

1. 用 VS Code 開啟 `大學生記帳軟體專題` 資料夾
2. 安裝擴充套件 **Live Server**（Ritwick Dey）
3. 在 `index.html` 上按右鍵 →「Open with Live Server」（預設網址 `http://127.0.0.1:5500/index.html`）
4. 想先看效果：到「設定 → 載入示範資料」

> 也可用 Python 啟動：在專案資料夾執行 `python -m http.server 5500`，再開 `http://localhost:5500`。
> 請不要直接雙擊 `index.html`（`file://` 開啟時 Firebase 匿名登入無法使用）。
> **語音記帳與瀏覽器通知只能在 HTTPS 或 localhost / 127.0.0.1 下使用**，詳見第 6-1 節。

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
      allow read, delete: if canAccess(uid);
      // 使用者設定欄位（方案、提醒、語音播報）只接受合法的值
      allow create, update: if canAccess(uid)
        && (!('plan' in request.resource.data) || request.resource.data.plan in ['free', 'student', 'premium'])
        && (!('reminderTime' in request.resource.data)
            || (request.resource.data.reminderTime is string && request.resource.data.reminderTime.matches('^([01][0-9]|2[0-3]):[0-5][0-9]$')))
        && (!('reminderEnabled' in request.resource.data) || request.resource.data.reminderEnabled is bool)
        && (!('voiceAnnounce' in request.resource.data) || request.resource.data.voiceAnnounce is bool)
        && (!('hourlyWage' in request.resource.data) || request.resource.data.hourlyWage == null
            || (request.resource.data.hourlyWage is number && request.resource.data.hourlyWage > 0))
        && (!('mealSettings' in request.resource.data)
            || (request.resource.data.mealSettings.mealsPerDay is int
                && request.resource.data.mealSettings.mealsPerDay >= 1 && request.resource.data.mealSettings.mealsPerDay <= 5
                && request.resource.data.mealSettings.scope in ['food', 'all']))
        && (!('savedTotal' in request.resource.data)
            || (request.resource.data.savedTotal is int && request.resource.data.savedTotal >= 0));

      match /budgets/{month}            { allow read, write: if canAccess(uid); }
      match /achievements/{id}          { allow read, write: if canAccess(uid); }
      match /itemFrequency/{categoryId} { allow read, write: if canAccess(uid); }

      // 願望清單
      match /wishlist/{wishId} {
        allow read, delete: if canAccess(uid);
        allow create, update: if canAccess(uid)
          && request.resource.data.name is string
          && request.resource.data.name.size() > 0 && request.resource.data.name.size() <= 30
          && request.resource.data.price is int && request.resource.data.price > 0
          && request.resource.data.cooldownHours in [24, 72]
          && request.resource.data.status in ['cooling', 'due', 'bought', 'dropped'];
      }

      match /expenses/{expenseId} {
        allow read, delete: if canAccess(uid);
        allow create, update: if canAccess(uid)
          && request.resource.data.amount is number
          && request.resource.data.amount > 0
          && request.resource.data.itemName is string
          && request.resource.data.itemName.size() > 0
          && request.resource.data.itemName.size() <= 30
          && (!('source' in request.resource.data)
              || request.resource.data.source in ['scan', 'manual', 'voice', 'import', 'split', 'wish'])
          && (!('mealType' in request.resource.data)
              || request.resource.data.mealType in ['', 'breakfast', 'lunch', 'dinner', 'snack'])
          && (!('invoiceNumber' in request.resource.data)
              || (request.resource.data.invoiceNumber is string
                  && (request.resource.data.invoiceNumber == ''
                      || request.resource.data.invoiceNumber.matches('^[A-Z]{2}[0-9]{8}$'))));
      }

      // 配對紀錄：只有持有有效配對碼的裝置能為自己建立
      match /devices/{deviceUid} {
        allow read, delete: if isOwner(uid) || (signedIn() && request.auth.uid == deviceUid);
        allow create: if signedIn() && request.auth.uid == deviceUid
          && validPairing(request.resource.data.code, uid);
        allow update: if false;
      }
    }

    // ===== 室友分帳：只有群組建立者（管理員，含其已配對裝置）可以讀寫 =====
    match /splitGroups/{groupId} {
      function group() { return get(/databases/$(database)/documents/splitGroups/$(groupId)).data; }

      allow read, delete: if signedIn() && canAccess(resource.data.createdBy);
      allow create: if signedIn() && canAccess(request.resource.data.createdBy)
        && request.resource.data.name is string && request.resource.data.name.size() > 0
        && request.resource.data.memberIds is list && request.resource.data.memberIds.size() >= 2
        && request.resource.data.members is map;
      allow update: if signedIn() && canAccess(resource.data.createdBy)
        && request.resource.data.createdBy == resource.data.createdBy
        && request.resource.data.memberIds is list && request.resource.data.memberIds.size() >= 2;

      match /bills/{billId} {
        allow read, delete: if signedIn() && canAccess(group().createdBy);
        allow create, update: if signedIn() && canAccess(group().createdBy)
          && request.resource.data.amount is int && request.resource.data.amount > 0
          && request.resource.data.payerId in group().memberIds
          && request.resource.data.splitType in ['equal', 'custom']
          && request.resource.data.shares is map
          && request.resource.data.shares.keys().hasOnly(group().memberIds);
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

> ⚠️ 第二、三階段更新了 `users/{uid}`、`expenses` 的規則，並新增 `wishlist` 與 `splitGroups`（含 `bills`）的規則，**已經貼過舊規則的話請重新貼上並發布**。
> 分帳群組的權限：目前只有建立者（`createdBy`，以及透過 QR Code 配對到同一個帳號的裝置）可以讀寫；其他成員只是名字，還不能登入查看。分攤加總是否等於總額由前端驗證，安全規則只檢查金額為正整數、付款人與分攤對象是群組成員。
> 目前方案（`plan`）由前端寫入，只適合展示；正式收費時應改由後端（例如 Cloud Functions 收到付款通知後）寫入，並在規則中禁止前端修改 `plan`。

**為什麼多了 `users/{uid}/devices`？** 規格要求「使用者只能讀寫自己 uid 底下的資料」，但手機匿名登入會拿到另一個 auth uid。
配對時手機會在電腦端 uid 底下建立 `devices/{手機 uid}`（規則會檢查配對碼有效），之後規則就把這支手機視為同一個使用者。

---

## 4. 資料結構（Firestore）

| 路徑 | 欄位 |
|---|---|
| `users/{uid}` | `createdAt`、`lastActiveAt`（時間戳記）、`plan`（`free` / `student` / `premium`，預設 `free`）、`reminderTime`（`HH:MM`，預設 `21:00`）、`reminderEnabled`、`voiceAnnounce`、`hourlyWage`（時薪，未設定為 `null`）、`mealSettings`（`{ mealsPerDay: 1～5, scope: 'food' / 'all' }`）、`savedTotal`（願望清單已省下，整數元） |
| `users/{uid}/budgets/{yyyy-mm}` | `totalIncome`、`savingsGoal`、`allocations`（類別 id → 0～1，合計 1） |
| `users/{uid}/expenses/{expenseId}` | `date`（yyyy-mm-dd）、`amount`（>0）、`categoryId`、`itemName`、`note`、`paymentMethod`（預留，null）、`createdAt`、`invoiceNumber`（字串，可為空）、`source`（`scan` / `manual` / `voice` / `import` / `split` / `wish`）、`storeName`（店家，可為空）、`mealType`（`breakfast` / `lunch` / `dinner` / `snack` / 空字串）、`splitBillId`（分帳參照，選填）、`wishId`（願望參照，選填） |
| `users/{uid}/achievements/{achievementId}` | `unlockedAt` |
| `users/{uid}/itemFrequency/{categoryId}` | `items`（品項名稱 → 使用次數） |
| `users/{uid}/wishlist/{wishId}` | `name`、`price`、`categoryId`、`cooldownHours`、`addedAt`、`dueAt`、`status`（見第 7-4 節） |
| `splitGroups/{groupId}`、`…/bills/{billId}` | 室友分帳（見第 7-2 節） |
| `users/{uid}/devices/{deviceUid}` | `code`、`pairedAt`（**額外新增**，供配對裝置通過安全規則） |
| `pairings/{code}` | `uid`、`createdAt`、`expiresAt`（+5 分鐘）、`used` |

舊資料沒有 `invoiceNumber` / `source` / `storeName` / `mealType` 欄位時，程式視為空白 / `manual`，不需要搬移資料。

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

## 6. 第二階段功能說明（語音記帳、方案、載具防重複、提醒）

> 這一節的功能**都不使用任何付費 API**：語音辨識 / 播報使用瀏覽器內建的 Web Speech API，文字解析使用規則（正規表示式 + 關鍵字），不呼叫 AI 模型；訂閱只有介面與方案切換，沒有金流；沒有銀行 API，也沒有任何帳密欄位。

### 6-1 語音記帳（`js/voice.js`，導覽列「🎙️ 語音」）

**流程**：按麥克風 → 說一句話（例如「午餐一百二」）→ **確認畫面**顯示日期、金額、類別、品項 → 可修改 → 按「確認入帳」才寫入資料。按「取消」不會保留任何資料。

- 每次按下只辨識一句話（`continuous = false`，語言 `zh-TW`）；按鈕有「待命 / 聆聽中 / 處理中」三種狀態，聆聽中會變成實心並有脈動外框。
- 解析規則：
  - 金額：阿拉伯數字（`120`、`1,200`）與中文數字（`一百二`=120、`兩百三十`=230、`兩百三`=230、`五十元`、`一千五`=1500、`一萬二`=12000、`一百零五`=105）。後面接量詞的數字（「兩**杯**」「一**個**」）視為數量，不當成金額。
  - 類別：關鍵字對應 18 個類別（例如「午餐、早餐、咖啡、飲料」→ 食品與飲料；「捷運、公車、計程車」→ 交通；「電影、遊戲」→ 娛樂），取最長的關鍵字；也可以直接說類別名稱（「娛樂」「交通」）。
  - 日期：「今天 / 昨天 / 前天」，沒提到就是今天。
  - 品項：去掉日期、金額、類別名稱與句首句尾贅字（我、花了、買了、搭、元…）後剩下的詞；沒剩下時用比對到的關鍵字。
  - **判斷不出來的欄位一律留空**（確認畫面會標出「無法判斷：類別、品項」），由使用者補填，不猜測。
- 入帳後以語音播報，例如「已記錄午餐 120 元，本月食品與飲料剩餘預算約 4,980 元。這筆約佔記帳前剩餘預算的 2%。」
  - 消費力判斷 = 這筆金額 ÷ 記帳前該類別的本月剩餘預算；比例 ≥ 30% 時加一句「比例較高，可以留意接下來的支出」。語氣只陳述數字，不使用責備或恐嚇用語。
  - 可在「設定 → 語音播報」關閉。
- 不支援語音的瀏覽器：顯示「此瀏覽器不支援語音輸入，請使用 Chrome 或 Edge，或改用手動輸入」，並保留「直接輸入一句話」與「改用一般記帳表單」。
- 麥克風權限被拒、沒聽到聲音、找不到麥克風、網路錯誤，都有對應的中文提示。
- 頁面固定顯示隱私說明：「語音辨識由瀏覽器提供，部分瀏覽器（如 Chrome）會將語音送至其伺服器處理。」

**瀏覽器支援**（依瀏覽器版本可能不同，請以實測為準）：

| 瀏覽器 | 語音辨識 | 語音播報 | 說明 |
|---|---|---|---|
| Chrome（Windows / macOS / Android） | ✅ | ✅ | 語音會送到 Google 的伺服器辨識，需要網路 |
| Edge（Windows / macOS） | ✅ | ✅ | 使用 Microsoft 的線上語音服務，需要網路 |
| Safari（macOS 14.1 以上、iOS 14.5 以上） | ⚠️ 部分支援 | ✅ | 透過 `webkitSpeechRecognition`；iPhone 上的 Chrome / Edge 也使用 Safari 引擎 |
| Firefox | ❌ | ✅ | 顯示不支援提示，改用文字輸入 |

**HTTPS 需求**：瀏覽器只允許在 **HTTPS** 或 **localhost / 127.0.0.1** 下使用麥克風。
- 電腦用 Live Server 開 `http://127.0.0.1:5500` 可以測試。
- 手機用區網 IP（`http://192.168.x.x:5500`）開啟時**不是**安全來源，語音按鈕會被隱藏並顯示提示；要在手機上用語音，請部署到 HTTPS（例如 Firebase Hosting、GitHub Pages）。

**隱私說明**：本程式不會自己錄音或上傳音檔，辨識完全交給瀏覽器。但 Chrome 與 Edge 的語音辨識是**雲端服務**，說話內容會送到 Google / Microsoft 的伺服器轉成文字，本專案無法控制其處理方式；不想上傳語音的使用者可改用文字輸入。程式只保存辨識後的文字解析結果（金額、類別、品項），且必須經過確認才會入帳。

### 6-2 訂閱方案（`js/subscription.js`，設定頁「⭐ 方案」）

| 方案 id | 名稱 | 價格（顯示用，價格待確認） | voiceUnlimited | reportAdvanced | roommateSplit | adFree |
|---|---|---|---|---|---|---|
| `free` | 免費版 | NT$ 0 | ❌（每天 5 筆） | ❌ | ❌ | ❌ |
| `student` | 學生方案 | NT$ 39 / 月 | ✅ | ✅ | ❌ | ✅ |
| `premium` | 進階版 | NT$ 79 / 月 | ✅ | ✅ | ✅ | ✅ |

- 方案設定集中在 `subscription.js` 的 `PLANS`（`{ id, name, price, features: {...} }`），新增功能開關時只改這裡。
- 目前方案存在 Firestore `users/{uid}.plan`（預設 `free`）；本機模式存在 localStorage。
- 判斷功能：`Subscription.hasFeature('roommateSplit')`；沒有權限時 `Subscription.requireFeature(...)` 會開啟付費牆頁面（方案比較表 + 「升級」按鈕）。
- **「升級」只顯示「付款功能即將推出」，不會變更方案。**
- 目前實際有閘門的功能：
  - `roommateSplit`：「室友分帳」頁（第三階段已實作完整功能，見第 7-2 節）。
  - `voiceUnlimited`：免費版每天最多 5 筆語音記帳，超過時顯示付費牆（以當天 `source = "voice"` 的紀錄數計算）。
  - `reportAdvanced`、`adFree`：目前只有設定與比較表，尚未對應實際功能（本專案沒有廣告）。

**切換測試方案（開發用）**：設定頁「方案」區塊下方有標示「開發用」的下拉選單，可直接切換免費版 / 學生方案 / 進階版來展示差異。
**正式版需移除**：把 `subscription.js` 的 `DEV_PLAN_SWITCHER` 改為 `false`，並刪除 `renderSettingsCard()` 中的 `dev-box` 區塊與 `init()` 中處理 `dev-plan-select` 的程式。

### 6-3 載具重複防護（`js/invoice-dedupe.js`）

- 每筆支出新增欄位：`invoiceNumber`（字串，可為空，格式為 2 個英文字母 + 8 位數字，自動轉大寫、去掉空白與「-」）、`source`（`scan` / `manual` / `voice` / `import`）、`storeName`（店家，選填）。
- 帶有發票號碼的紀錄在儲存前會先檢查：先查本機資料（已與雲端同步），有連上 Firestore 時再以 `where('invoiceNumber', '==', …)` 查詢雲端。已存在就**阻止儲存**並顯示「此發票已於 YYYY-MM-DD 記錄」。
- 手動記帳且沒有發票號碼時，若已有「同日、同金額、同店家」的紀錄，會跳出確認視窗（「先不要 / 仍要新增」）。店家欄位空白時改用品項名稱比對。
- 所有提示都是頁面內的對話框，不使用 `alert()`。手動、語音、掃描、CSV 匯入都呼叫同一個模組（CSV 會在預覽時標出重複列並略過）。
- 統計頁新增「已入帳發票」區塊，列出所有含發票號碼的紀錄與來源標籤。
- **掃描發票（待實作）**：記帳頁保留「📷 掃描發票」按鈕，本週以手動輸入發票號碼替代（來源標記為「掃描」）。未來預計以 jsQR（CDN）解析電子發票 QR Code。

### 6-4 每日提醒（`js/reminder.js`，設定頁「⏰ 每日提醒」）

- 提醒時間存在 `users/{uid}.reminderTime`（預設 `21:00`），開關存在 `users/{uid}.reminderEnabled`。
- 開啟網頁時，若今天還沒有任何紀錄，頁面上方顯示「今天還沒記帳喔」橫幅（可按 × 關閉，本次開啟期間不再顯示）；記完一筆後橫幅自動消失。
- **瀏覽器通知權限**：只有在使用者按下「允許瀏覽器通知」時才會請求，頁面載入時不會跳出權限視窗。允許後，到了提醒時間且網頁開著、今天仍沒有紀錄時，會發出一次通知（每天最多一次）。
  - 權限被封鎖後，網頁無法再次詢問，需到瀏覽器的網站設定中手動改回「允許」。
  - 通知同樣只能在 HTTPS 或 localhost 下使用。
  - Android 版 Chrome 不允許網頁直接 `new Notification()`（需要 Service Worker），此時會改用頁面內提示。
- 不實作 Web Push：**網頁關閉時不會提醒**，留待下一階段。

---

## 7. 第三階段功能說明（打工時間、室友分帳、每餐預算、願望清單）

> 一樣**不使用任何付費 API 或服務**，所有解析與計算都是本機 JavaScript 規則與數學運算；沒有金流、沒有銀行 API、沒有帳密欄位；所有提示都是頁面內元件，不使用 `alert()`。

### 7-1 打工時間換算（`js/work-equivalent.js`，設定頁「💼 打工時間換算」）
- 時薪存在 `users/{uid}.hourlyWage`（數字、必須大於 0）；未設定（`null`）時整個功能隱藏，可按「清除時薪」關閉。
- 每筆支出的明細（首頁今日摘要 / 最近紀錄、統計頁類別明細）多一行：`分鐘數 = 金額 ÷ 時薪 × 60`，四捨五入到整數分鐘。
  - 60 分鐘以內：「約等於打工 22 分鐘」（時薪 180、金額 65）
  - 超過 60 分鐘：「約 1 小時 40 分鐘打工時間」；不到 1 分鐘：「約等於打工不到 1 分鐘」
- 只顯示換算結果，不做任何評價。

### 7-2 室友分帳（`js/split.js` 畫面、`js/split-settle.js` 計算；進階版功能）

**進入方式**：設定 →「⭐ 方案」→「🏠 室友分帳」。免費版 / 學生方案會看到付費牆；用「切換測試方案（開發用）」切到進階版即可使用完整功能（閘門 `roommateSplit`）。

**資料結構**（最上層集合，不在 `users/{uid}` 底下）：

| 路徑 | 欄位 |
|---|---|
| `splitGroups/{groupId}` | `name`、`memberIds`（目前成員 id 陣列）、`members`（成員 id → `{ name, linkedUid }`，`linkedUid` 可為 `null`，代表只有名字的虛擬成員）、`createdBy`（建立者 uid，即管理員）、`createdAt` |
| `splitGroups/{groupId}/bills/{billId}` | `title`、`amount`（整數元 > 0）、`payerId`、`date`（不可為未來）、`splitType`（`equal` / `custom`）、`shares`（成員 id → 整數元，加總 = `amount`）、`createdAt`；結算紀錄另有 `settlement: true` |

- 建立群組：至少 2 位成員、名字不可重複（不分大小寫）。勾選「這是我」的成員會記上你的 uid（`linkedUid`），才能把你的分攤金額計入個人支出。
- 成員管理（本週只實作管理員 = 建立者的操作）：可新增、移除。移除前若該成員餘額不為 0，會顯示「還有未結算金額，結清後才能移除」並阻止；群組至少保留 2 人。移除後過去的帳單保留，顯示為「已移除的成員」。
- 記錄共同支出：項目名稱、金額（整數）、付款人、日期、分攤方式。
  - **平分**：`金額 ÷ 成員數` 取整數，餘數依成員順序每人加 1 元，畫面會說明（例：100 元 3 人 → 34、33、33）。
  - **自訂**：每位成員輸入金額，即時顯示「尚未分配 / 超出」多少；合計不等於總額時無法儲存並顯示提示。
  - 儲存前驗證：金額 > 0、付款人與分攤對象都是群組成員、分攤加總 = 總額、日期不可為未來。
- **個人記帳整合**：勾選「把我的分攤金額計入個人支出」（或之後在帳單上按「把我的 X 元計入個人支出」），會新增一筆個人支出：`amount` = 你的分攤金額、`source = "split"`、`splitBillId` = 帳單 id。**不會把整筆共同支出記入個人支出**；同一筆帳單只會計入一次；刪除帳單時一併刪除對應的個人支出。

**餘額**：每位成員 `已付金額合計 − 應分攤金額合計`；正數應收、負數應付、0 已結清。餘額總和必須為 0，否則顯示錯誤並**不輸出結算建議**。

**最少轉帳結算算法**（`SplitSettle.settle`）：
1. 依餘額分成應收組、應付組，各組由大到小排序（金額相同時依成員順序）。
2. 取應收最多與應付最多的兩人，轉帳金額 = 兩者絕對值較小者。
3. 更新兩人餘額，歸零的人移出該組。
4. 重複 2～3 直到全部為 0，輸出「成員 A 轉 X 元給成員 B」。

例：A 付 900、B 付 300，三人平分 → 餘額 A +500、B −100、C −400 → 「C 轉 400 元給 A」「B 轉 100 元給 A」。

限制與說明：
- 全程使用整數運算，不會出現小數金額。
- 這是常見的貪婪法，轉帳筆數**最多為（有餘額的人數 − 1）**，大多數情況就是最少筆數，但在少數特殊組合下不保證是數學上的絕對最少（真正的最佳解是 NP-hard 問題）。
- 結算結果只是建議，系統不處理實際付款。實際轉帳後可按「標記已轉帳」，系統會記一筆 `settlement: true` 的結算帳單（付款人 = 轉出的人，分攤 = 收款的人），讓餘額歸零；結算帳單不能計入個人支出。

### 7-3 剩餘可花金額與每餐警告（`js/meal-budget.js`）

**設定**（設定頁「🍱 每餐預算」，存在 `users/{uid}.mealSettings`）：每日餐數（整數 1～5，預設 3）、計算範圍（食品與飲料剩餘預算 / 全部剩餘生活費，預設食品與飲料）。

**餐別**：記帳時選「食品與飲料」才會出現餐別（早餐 / 午餐 / 晚餐 / 點心，再點一次可取消），存在支出的 `mealType`（未選為空字串）。語音記帳說到「早餐、午餐、晚餐」時自動帶入，並在確認畫面可修改。

**計算規則**（顯示時一律四捨五入到整數元）：
1. 剩餘餐費 = 計算範圍內的本月預算 − 本月該範圍已花費（可為負數）
2. 剩餘天數 = 本月最後一天 − 今天 + 1（含今天）
3. 今日已記錄餐數 = 今天「食品與飲料」且 `mealType` 不為空的紀錄筆數
4. 剩餘餐數 = max(0, 剩餘天數 × 每日餐數 − 今日已記錄餐數)
5. 每餐可用金額 = 剩餘餐費 ÷ 剩餘餐數（剩餘餐數為 0 時不計算）

例：剩餘餐費 1,200、剩 10 天、每日 3 餐、今天已記 1 餐 → 29 餐 → 每餐約 41 元。

**平均每餐價格**：最近 30 天（含今天）`mealType` 不為空的紀錄金額取**中位數**（偶數筆取中間兩值平均，四捨五入）。**有效樣本少於 5 筆時**為空，顯示「資料不足，尚無法判斷」，也不顯示「低於平均」的警告。

**警告**（依序判斷）：

| 狀況 | 顯示 |
|---|---|
| 剩餘餐費 ≤ 0 | 紅色警告「本月餐費已用完」 |
| 剩餘餐數為 0 且剩餘餐費 > 0 | 一般提示「今日餐數已完成，剩餘金額可於明日使用」（不是紅色） |
| 平均每餐價格資料不足 | 「資料不足，尚無法判斷」（不警告） |
| 每餐可用 < 平均每餐 | 紅色警告「目前每餐可用約 X 元，低於你的平均每餐 Y 元，建議留意」 |
| 每餐可用 ≥ 平均每餐 | 一般資訊 |

- 首頁「每餐可用金額」卡片顯示剩餘餐費、剩餘餐數、每餐可用金額；紅色警告會放在首頁最上方。
- 本月沒有預算時不計算，提示先到設定頁設定月預算。

### 7-4 願望清單與冷靜期（`js/wishlist.js`，首頁「願望清單」卡片進入）

資料：`users/{uid}/wishlist/{wishId}`：`name`（必填、最多 30 字）、`price`（整數元 > 0）、`categoryId`、`cooldownHours`（24 或 72）、`addedAt`、`dueAt`（= `addedAt` + 冷靜期）、`status`。累計「已省下」存在 `users/{uid}.savedTotal`（整數元）。

**狀態流程**：

```
新增 → cooling（冷靜中：不計入支出，只顯示倒數；可刪除，刪除不影響任何統計）
         │ 時間到 dueAt（網頁開著時每 30 秒檢查一次，開啟網頁時也會檢查）
         ▼
        due（「還要買嗎？」）
         ├─ 買了   → bought：新增一筆支出（source = "wish"、amount = price、wishId 參照）
         │                    同一個願望只會建立一筆支出，重複操作不會重複計算
         └─ 不買了 → dropped：savedTotal += price
```

- 冷靜期結束時，若網頁開著，會跳出提示，並在頁面上方顯示「『X』的冷靜期結束了，還要買嗎？」橫幅（沿用每日提醒的橫幅機制，不使用網頁推播）。
- 首頁顯示「已省下 NT$ X」（來自 `savedTotal`），文字只陳述數字。

### 7-5 月底總結（不變更）
- 月報的圓餅圖、預算比較、超支分析、下月提醒的計算（`Report.compute`）**完全沒有修改**。
- 已用同一份示範資料比對修改前後 3 個月份的 `Report.compute` 結果，內容逐字相同（見第 10-3 節第 14 項）。
- 「已省下」只在月報最下方以獨立區塊顯示（不納入任何計算）；「剩餘餐費」不出現在月報。
- 分帳計入的個人分攤（`source = "split"`）與願望清單「買了」的支出（`source = "wish"`）是真的個人支出，會和其他支出一樣列入月報。

---

## 8. 第四階段：介面精簡、AI 助理、整天語音記帳

功能都保留，只改「怎麼找到、怎麼操作」，並新增兩項功能。一樣**不使用任何付費 API 或外部 AI 服務**。

### 8-1 介面精簡（`js/layout.js`）
- **電腦版側欄可收起**：側欄右上角的「«」把側欄收成只有圖示的窄欄（76px），再按「»」展開；會記住你的選擇。滑鼠移到圖示上會顯示頁面名稱。
- **手機版底部只留主要頁面**：側欄排在最前面的 4 個頁面（預設為首頁、記帳、語音、統計，第五階段起可拖曳調整，見第 9-2 節）＋ ☰ 更多。其餘頁面收在「更多」抽屜，點背景或按 Esc 可以關閉。
- **導覽列直接列出所有頁面**：願望清單、室友分帳也有自己的入口（原本只能從首頁卡片或設定頁進入，那些入口仍保留）。
- **記帳表單精簡**：日期、備註、店家、發票號碼收在「更多選項」；編輯有這些資料的紀錄、欄位有錯誤或用「掃描發票」帶入號碼時會自動展開。
- **設定頁卡片可收合**：點卡片標題就能收起 / 展開，預設只展開「月預算設定」，會記住每張卡片的狀態。

### 8-2 AI 助理（`js/assistant.js`，導覽列「🤖 AI 助理」）
- 對話式介面：輸入問題或點下方的建議問題；支援語音辨識的瀏覽器可以按 🎙️ 用說的問。
- **規則式、不連網**：在瀏覽器裡用關鍵字判斷問題，再計算你的記帳資料回答，資料不會傳到外部 AI 服務，也不需要 API 金鑰。
- 能理解的內容：
  - 期間：今天、昨天、本週、上週、本月（預設）、上個月、最近 N 天、今年
  - 類別或品項：「交通」「飲料」「手搖飲」「午餐」……（品項會比對你記過的名稱）
  - 問題類型：花了多少、哪一類花最多、還能花多少、跟上一期比較（「跟上個月比」會用本月與上個月同期比較）、平均、幾筆、每餐還能花多少、願望清單省了多少、省錢建議
- **省錢建議**依實際資料產生（最多 4 點）：本月花費速度與預估、進度比月份快的類別、最近 30 天常買的小額品項（不含三餐與交通、帳單等必要支出）、訂閱、每餐預算警告、到期的願望。語氣只陳述數字與做法，不責備。
- 聽不懂的問題會列出可以怎麼問。

### 8-3 整天語音記帳（`js/voice.js`，語音頁「描述一整天」模式）
- 語音頁上方可切換兩種模式（會記住選擇）：
  - **一筆一筆記**：原本的流程，說一句話 → 確認畫面 → 確認後入帳。
  - **描述一整天**：按下麥克風後連續聆聽，邊說邊顯示文字，再按一次結束。例如「早上吃蛋餅三十五，中午跟朋友吃拉麵一百八，然後搭捷運回家花了二十五，晚上買飲料五十」。
- 拆分規則：依標點、「然後 / 接著 / 之後 / 還有…」、時段詞（早上 / 中午 / 晚上…），以及同一段裡有多個金額時的金額位置，把一段話拆成多筆；沒有標點的語音辨識結果也能拆。
- 每一段沿用原本的規則解析（金額、類別、品項、日期），另外：
  - 時段推測餐別：早上 → 早餐、中午 → 午餐、晚上 → 晚餐（只用在食品與飲料）
  - 「跟朋友 / 和室友一起」等同行者、「回家」等不算品項
  - 開頭說「昨天」時整段都記在昨天
- **判斷得出金額與類別的花費會自動入帳**，畫面列出每一筆，可以逐筆「復原」或「全部復原」。
- **判斷不出來的不猜測**：例如沒說金額的「下午買了衛生紙」，列在「需要補記」，按「補記」會打開原本的確認畫面，補好後才入帳。單純描述活動、沒有花費的句子（「去圖書館讀書」）不會列出。
- 文字輸入也可以用整天模式（貼上一段話後按「分析並記帳」）。
- 免費版每日 5 筆的語音記帳額度仍然有效，超過的部分列在「需要補記」。

---

## 9. 第五階段：首頁精簡、側欄拖曳排序、AI 小頭像、有趣風格

### 9-1 首頁只留三張卡片
首頁只顯示 **本月剩餘預算 / 今日摘要 / 快速記帳**；最上方的提醒橫幅（每日提醒、願望清單冷靜期、每餐預算紅色警告）全部保留。其他卡片搬到側欄裡最直覺的位置：

| 原本在首頁的卡片 | 現在的位置 |
|---|---|
| 最近紀錄 | 「✏️ 記帳」頁，記帳表單下方（記完馬上看得到） |
| 本月類別預算、每餐可用金額 | 新的「💰 預算」頁（還有「調整月預算 →」直接到設定） |
| 我的成就（連續記帳、徽章） | 「🏆 月報與成就」頁最上方 |
| 願望清單 | 側欄「🎁 願望清單」頁（已省下金額顯示在該頁） |

### 9-2 側欄可以拖曳排序（`js/layout.js`）
- 電腦版：用滑鼠按住側欄任一個頁面拖到想要的位置放開即可；拖曳時會出現橘色插入線。只是點一下不會觸發拖曳。
- 鍵盤：選到頁面按鈕後按 **Alt + ↑ / ↓** 移動。
- 順序存在這台裝置（`localStorage` 的 `sbk:navOrder`），側欄下方會出現「恢復預設順序」。
- 手機底部導覽列固定顯示**排在最前面的 4 個頁面**＋「☰ 更多」，所以在電腦上調整順序也會改變手機底部顯示哪些頁面；「更多」抽屜裡也可以拖曳。
- 用 pointer 事件實作（不是 HTML5 原生拖放），滑鼠與觸控都能用。

### 9-3 首頁右下角的 AI 小頭像
- 首頁右下角有一顆會眨眼、輕輕浮動的機器人頭像，點一下打開迷你對話框，可以直接問「這個月花了多少？」等問題。
- 迷你對話框與「AI 助理」頁共用同一段對話；按「展開」到完整頁面，按 × 或 Esc 關閉。
- 只在首頁出現，其他頁面不顯示；手機版位於底部導覽列上方，不會擋住按鈕。
- 仍然是規則式回答，不呼叫任何 AI 模型。

### 9-4 有趣風格
- 標題、按鈕、數字改用圓潤的「粉圓體」（Google Fonts 的 jf open 粉圓 Huninn，開源字型、免費）；離線時自動退回系統字體。
- 背景加上淡淡的點點、卡片圓角加大、按鈕按下去有回彈感、目前頁面的圖示會跳一下。
- 剩餘預算卡片：進度條上有一隻會上下浮動的小豬 🐷，下面一句心情小語（🌱 進度剛剛好 / 🐢 放慢腳步 / 🙈 下半場慢慢來），語氣中性、不責備。
- 類別圖示：18 張彩色插圖，選到類別時圖示會晃一下。
- 圓餅圖改成甜甜圈圖，中間顯示總支出（統計頁）或月份與記帳天數（月報）。

### 9-5 月報與分享卡片
- 月報上方新增「本月稱號」（只用正向說法）：
  - 🛡️ 預算守門員：有設定預算的類別中 80% 以上守住
  - 🚀 進步之星：有任何類別比上月進步
  - 🔥 記帳達人：本月記帳 25 天以上
  - 🌱 認真記帳的你：其他情況
- 分享卡片改為「記帳戰報」：彩色漸層背景＋彩帶、本月稱號標籤、甜甜圈圖、貼紙式重點與徽章；**仍然不含任何金額**（只有比例、類別數與天數）。
- 月報的計算（`Report.compute`）完全沒有改動，只改顯示。

---

## 10. 測試清單與自我檢查結果

### 10-1 第一階段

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

### 10-2 第二階段（語音 / 方案 / 載具 / 提醒）

自我檢查環境同上，2026-12-01。內建瀏覽器無法對麥克風說話，語音部分以「模擬的 SpeechRecognition 物件」回傳辨識文字來測試整個流程；**請你再用真的麥克風在 Chrome 實測一次第 1 項**。

| # | 驗收標準 | 結果 |
|---|---|---|
| 1 | Chrome 說「午餐一百二」，確認畫面顯示金額 120、類別食品與飲料 | ✅ 流程通過（模擬辨識結果「午餐一百二」→ 金額 120、食品與飲料、品項午餐）。⚠️ 真實麥克風待你實測 |
| 2 | 確認前不寫入；取消後無新增紀錄 | ✅ 通過（確認畫面出現時紀錄數為 0；取消後仍為 0；缺欄位時無法入帳） |
| 3 | 不支援語音的瀏覽器顯示提示並保留手動輸入 | ✅ 通過（移除 SpeechRecognition 後顯示提示、隱藏麥克風，文字輸入與一般記帳表單仍可用） |
| 4 | 入帳後語音播報，可於設定關閉 | ✅ 通過（播報文字含剩餘預算與比例；關閉後不再呼叫 speechSynthesis） |
| 5 | 免費版點「室友分帳」顯示付費牆；切到進階版可進入佔位頁 | ✅ 通過（切回免費版後再次被擋） |
| 6 | 付費牆「升級」只顯示提示，不改變方案 | ✅ 通過（顯示「付款功能即將推出」，plan 仍為 free） |
| 7 | 同一發票號碼無法重複入帳且有明確提示 | ✅ 通過（對話框顯示「此發票已於 2026-12-01 記錄」，欄位同時標示；CSV 匯入也會略過重複列） |
| 8 | 手動記帳未填發票號碼時，同日同店家同金額跳出確認 | ✅ 通過（「先不要」不新增；「仍要新增」才新增） |
| 9 | 已入帳發票清單正確列出 | ✅ 通過（顯示發票號碼、日期、品項、店家、金額與來源標籤） |
| 10 | 當天無紀錄顯示提醒橫幅，有紀錄時不顯示 | ✅ 通過（另測：關閉提醒後不顯示；模擬已授權通知時，到點只通知一次） |
| 11 | 不存在付費 API 程式碼或金鑰欄位 | ✅ 通過（全專案搜尋 openai / azure / speech API / api key，只剩 Firebase 佔位設定） |
| 12 | 不存在銀行帳密輸入欄位 | ✅ 通過（沒有 password 欄位；銀行頁 input 數量為 0） |
| — | 375px 手機版所有頁面無水平捲動、按鈕高度 ≥ 44px | ✅ 通過（含語音、方案、室友分帳、統計發票清單） |
| — | Firestore 同步新欄位（plan、reminderTime、invoiceNumber 查詢） | ⚠️ **未實測**：需要你的 Firebase 專案 |

### 10-3 第三階段（打工時間 / 室友分帳 / 每餐預算 / 願望清單）

自我檢查環境同上，2026-12-01，本機模式。

| # | 驗收標準 | 結果 |
|---|---|---|
| 1 | 時薪 180、支出 65 元 → 約 22 分鐘 | ✅ 通過（明細顯示「約等於打工 22 分鐘」；時薪 0 時顯示「時薪必須大於 0」） |
| 2 | A 付 900、B 付 300 平分 → 「C 轉 400 元給 A」「B 轉 100 元給 A」 | ✅ 通過（透過畫面建立群組與帳單） |
| 3 | 自訂分攤合計不等於總額時無法儲存並提示 | ✅ 通過（顯示「尚未分配 10 元」與「分攤金額合計 90 元，與總額 100 元不符」，帳單數不變） |
| 4 | 平分 100 元給三人 → 34、33、33，並說明餘數 | ✅ 通過 |
| 5 | 餘額總和不為 0 時顯示錯誤 | ✅ 通過（加入一筆分攤不等於金額的壞資料後顯示錯誤，且不輸出任何結算建議） |
| 6 | 剩餘 1,200、10 天、每日 3 餐、今天 1 餐 → 每餐約 41 元 | ✅ 通過 |
| 7 | 平均 65 元時，每餐 41 元顯示紅色警告 | ✅ 通過（「目前每餐可用約 41 元，低於你的平均每餐 65 元，建議留意」，顯示在首頁最上方） |
| 8 | 樣本少於 5 筆時不警告並顯示「資料不足」 | ✅ 通過 |
| 9 | 剩餘餐費為負數時顯示「本月餐費已用完」紅色提示 | ✅ 通過 |
| 10 | 冷靜期結束後顯示「還要買嗎？」 | ✅ 通過（願望清單頁、頁面上方橫幅與提示訊息） |
| 11 | 「不買了」後已省下增加 | ✅ 通過（不買 2,000 元的外套 → 首頁「已省下 NT$ 2,000」） |
| 12 | 「買了」後新增一筆支出且不重複計算 | ✅ 通過（新增 1 筆 source = wish；再次呼叫購買仍只有 1 筆） |
| 13 | 刪除冷靜期內的願望不影響統計 | ✅ 通過（支出筆數與已省下金額不變） |
| 14 | 月底總結的圓餅圖與超支分析與變更前一致 | ✅ 通過（同一份資料在修改前後的 `Report.compute` 結果逐字相同；新版示範資料也相同） |
| 15 | 不存在付費 API、金流或銀行帳密欄位 | ✅ 通過（全專案搜尋，只剩 Firebase 佔位設定；沒有 password 欄位） |
| — | 其他：分帳成員名字重複、移除仍有餘額的成員、計入個人支出只記自己的分攤 | ✅ 通過 |
| — | 餐別：記帳頁只在食品與飲料顯示；語音「昨天晚餐一百二」自動帶入晚餐 | ✅ 通過 |
| — | 375px 手機版所有頁面無水平捲動、按鈕高度 ≥ 44px | ✅ 通過（含室友分帳、願望清單、設定新卡片） |
| — | Firestore 同步（分帳群組查詢、願望清單、新設定欄位）與新的安全規則 | ⚠️ **未實測**：需要你的 Firebase 專案 |

### 10-4 第四階段（介面精簡 / AI 助理 / 整天語音記帳）

自我檢查環境同上，2026-12-15，本機模式 + 示範資料。

| # | 項目 | 結果 |
|---|---|---|
| 1 | 電腦版側欄收起 / 展開，主內容跟著移動，重新整理後保持 | ✅ 通過（收起後側欄 76px、只剩圖示） |
| 2 | 手機版底部只有 5 個按鈕，「更多」抽屜列出全部頁面，點頁面或背景會關閉 | ✅ 通過 |
| 3 | 記帳表單「更多選項」預設收起，編輯含備註 / 發票的紀錄或欄位錯誤時自動展開 | ✅ 通過 |
| 4 | 設定頁預設只展開月預算，其他卡片點標題可展開，狀態會記住 | ✅ 通過 |
| 5 | AI 助理回答 15 種問法（花了多少、哪類最多、還能花、類別剩餘、跟上月比、品項花費、平均、上週、最近 7 天、每餐、建議、願望、筆數、無關問題） | ✅ 通過（逐題核對數字與統計頁一致） |
| 6 | 「跟上個月比呢？」以本月與上個月同期比較 | ✅ 通過 |
| 7 | 省錢建議不會建議少吃三餐或減少交通、帳單 | ✅ 通過 |
| 8 | 整天描述：「早上吃蛋餅三十五，中午跟朋友吃拉麵一百八，然後搭捷運回家花了二十五，下午買了衛生紙，晚上買飲料五十」 | ✅ 自動記錄 4 筆（蛋餅 / 早餐、拉麵 / 午餐、捷運、飲料 / 晚餐），衛生紙列在「需要補記」 |
| 9 | 復原單筆、補記後回到結果卡片並標示「已補記」 | ✅ 通過 |
| 10 | 規則解析單元測試（原 18 句 + 5 段整天描述，含沒有標點的語音結果、「昨天」套用整段） | ✅ 23 / 23 通過 |
| 11 | 一筆模式（「午餐一百二」→ 確認畫面）與原有功能不受影響 | ✅ 通過 |
| 12 | 375px 手機版所有頁面無水平捲動、按鈕高度 ≥ 44px；AI 助理輸入框不被底部導覽列擋住 | ✅ 通過 |
| — | 真實麥克風的連續辨識（整天模式） | ⚠️ **未實測**：內建瀏覽器無法對麥克風說話，請用 Chrome / Edge 實測 |

### 10-5 第五階段（首頁精簡 / 拖曳排序 / AI 小頭像 / 有趣風格）

自我檢查環境同上，2026-12-15，本機模式 + 示範資料。

| # | 項目 | 結果 |
|---|---|---|
| 1 | 首頁只有本月剩餘預算 / 今日摘要 / 快速記帳，上方提醒橫幅與每餐紅色警告仍顯示 | ✅ 通過 |
| 2 | 最近紀錄在記帳頁、類別預算與每餐金額在預算頁、成就在月報頁，內容與原本一致 | ✅ 通過 |
| 3 | 用滑鼠拖曳「月報與成就」到側欄第 2 位，順序立即改變且沒有誤切換頁面；重新整理後保持 | ✅ 通過 |
| 4 | Alt + ↑ 移動頁面、「恢復預設順序」回到預設並隱藏按鈕 | ✅ 通過 |
| 5 | 拖曳後手機底部顯示前 4 個頁面，其餘移到「更多」 | ✅ 通過 |
| 6 | 首頁右下角 AI 頭像打開迷你對話框，點建議問題得到正確回答；換頁後頭像隱藏 | ✅ 通過 |
| 7 | 分享卡片以 html2canvas 產生圖片（360×1006），emoji、甜甜圈圖、徽章都正確呈現，不含金額 | ✅ 通過 |
| 8 | 375px 手機版首頁 / 記帳 / 預算 / 月報 / 統計 / AI 助理無水平捲動、按鈕 ≥ 44px；AI 頭像在底部導覽列上方 | ✅ 通過 |
| 9 | Console 無錯誤 | ✅ 通過 |
| — | 手機實機觸控拖曳排序 | ⚠️ **未實測**：功能已用 pointer 事件實作，請用手機在「更多」抽屜裡實測 |

---

## 11. 功能清單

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
- [x] 語音記帳：Web Speech API 辨識（zh-TW、一次一句）、三種按鈕狀態、規則解析金額 / 類別 / 日期 / 品項、確認畫面、取消不留資料
- [x] 語音播報入帳結果與剩餘預算比例（中性語氣，可在設定關閉）、隱私說明、不支援時的提示
- [x] 訂閱方案介面：三種方案設定物件、`hasFeature()`、付費牆（比較表 + 升級提示）、開發用測試方案切換
- [x] 室友分帳（進階版，有閘門）：建立群組（至少 2 人、名字不重複）、新增 / 移除成員（有餘額時阻止）、平分（餘數依序加 1 元並說明）/ 自訂分攤（即時顯示未分配金額）、餘額、最少轉帳結算建議、標記已轉帳、只把自己的分攤計入個人支出
- [x] 載具重複防護：`invoiceNumber` / `source` / `storeName` 欄位、發票號碼重複阻止、同日同金額同店家確認、CSV 匯入略過重複、已入帳發票清單
- [x] 每日提醒：站內橫幅（可關閉）、使用者按鈕觸發的通知權限、到點通知（網頁開著時）、可在設定關閉
- [x] 打工時間換算：時薪設定（> 0）、明細顯示「約等於打工 X 分鐘」/「約 X 小時 Y 分鐘」、未設定時隱藏
- [x] 每餐預算：每日餐數 / 計算範圍設定、餐別標記（手動與語音）、剩餘餐費 / 剩餘餐數 / 每餐可用、30 天中位數平均每餐、資料不足判斷、紅色警告置於首頁上方
- [x] 願望清單：24 / 72 小時冷靜期倒數、到期提醒「還要買嗎？」、買了（建立一筆支出，不重複）/ 不買了（累計已省下）、冷靜期內可刪除、首頁顯示已省下
- [x] 月報計算不變，「已省下」以獨立區塊顯示
- [x] 介面精簡：電腦版側欄可收起、手機版「更多」抽屜、記帳「更多選項」、設定卡片收合
- [x] AI 助理：規則式問答（期間 / 類別 / 品項 / 比較 / 平均 / 剩餘預算 / 每餐）與依資料產生的省錢建議，可用語音提問
- [x] 整天語音記帳：一段話自動拆成多筆並入帳、時段推測餐別、逐筆復原、判斷不出來的列出補記
- [x] 首頁精簡為三張卡片，其他卡片移到記帳 / 預算 / 月報與成就頁；側欄可拖曳排序（滑鼠、觸控、鍵盤）
- [x] 首頁右下角 AI 小頭像與迷你對話框（與 AI 助理頁共用對話）
- [x] 有趣風格：粉圓字體、小豬進度條、彩色類別圖示、甜甜圈圖、本月稱號、彩色「記帳戰報」分享卡片

### 未完成 / 依規格不實作
- [ ] Google 登入、自動分類、群體比較、AI API、真實銀行 API、App Store 設定（規格第九節要求本週不做）
- [ ] PWA `manifest.json` 與 Service Worker（程式已採相對路徑、無 inline 事件，之後可直接加入）
- [ ] 手機配對的端對端實測（需要你的 Firebase 專案）
- [ ] 掃描發票 QR Code（預計用 jsQR，本週以手動輸入發票號碼替代）
- [ ] 真實金流與方案升級（本週僅介面；`reportAdvanced`、`adFree` 只有設定，尚未對應功能）
- [ ] 室友分帳的非管理員成員權限（成員登入、加入群組、各自決定是否計入個人支出）：本週只實作管理員操作
- [ ] 室友分帳的帳單編輯（目前可刪除後重新新增）、刪除整個群組
- [ ] 串接真正的大型語言模型（LLM）：需要 API 金鑰與後端代理，且可能產生費用，依規格本專案不做；目前的 AI 助理是規則式
- [ ] 情境模板（開學季、考試週）、家長共享月總覽：依規格本次不做
- [ ] Web Push（網頁關閉時的提醒），需要 Service Worker 與推播伺服器
- [ ] 正式版移除「切換測試方案」（見第 6-2 節）

---

## 12. 需要你手動處理的部分

1. **填入 Firebase 設定**：`js/firebase-config.js`（第 3-1 節）
2. **啟用匿名登入**、**建立 Firestore**、**貼上安全規則**（第 3-2～3-4 節）
3. 要用手機配對時：把電腦的區網 IP 加到 Firebase「已授權網域」（第 5 節）
4. 替換 `icons/categories/` 內的圖示（選擇性）
5. **重新貼上第 3-4 節的安全規則**（第二階段新增了方案、提醒、發票欄位的檢查）
6. 要在手機上用語音記帳或通知：部署到 **HTTPS** 網址，並把該網域加到 Firebase「已授權網域」
7. 用真的麥克風在 Chrome / Edge 實測語音記帳（第 10-2 節第 1 項）
8. 確定價格後，修改 `js/subscription.js` 中 `PLANS` 的 `price` 字串，並拿掉「價格待確認」
9. **第三階段：再次重新貼上並發布第 3-4 節的安全規則**（新增 `splitGroups`、`bills`、`wishlist` 與時薪 / 每餐 / 已省下欄位的規則）。分帳群組以 `createdBy` 查詢，Firestore 會自動建立單一欄位索引，不需要手動建索引。
10. 設好 Firebase 後，實際測一次分帳、願望清單的雲端同步（第 10-3 節最後一項）
11. 用手機實測側欄觸控拖曳排序（第 10-5 節最後一項）

---

## 13. 已知限制

- **AI 助理是規則式**：只認得記帳相關的常見問法（見第 8-2 節），不會閒聊，也無法理解太複雜或拐彎的問題；聽不懂時會列出可以怎麼問。品項比對只認得你記過的名稱。
- **整天語音記帳**：拆分依賴標點、連接詞、時段詞與金額位置，一句話裡「先說金額、後說品項」又沒有停頓時（例如「花了三十五吃蛋餅花了一百八吃拉麵」）可能拆錯；判斷錯的可以在結果畫面復原。自動入帳後才顯示結果，不像一筆模式先確認，所以請看一下結果清單。
- Chrome 的連續辨識在一段時間沒說話後會自動停止，停止時會直接分析已經聽到的內容。
- 側欄收合、側欄順序、抽屜與設定卡片的開關狀態存在這台裝置的瀏覽器裡，不會同步到其他裝置。
- 標題字體從 Google Fonts 載入，離線或被擋時會改用系統字體（外觀較不圓潤，但功能不受影響）。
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
- **語音解析為規則方式**：只認得常見說法與內建關鍵字，例如「便利商店八十五」判斷不出類別、「兩杯咖啡一百元」的品項會是「兩杯咖啡」；判斷不出來的欄位會留空讓使用者補，不會猜測。「三塊五」這類小數口語、一句話多筆消費目前不支援。
- 語音辨識的準確度取決於瀏覽器與網路；Chrome / Edge 的辨識在雲端進行，離線時無法使用（會顯示網路錯誤提示）。
- **付費功能僅為模擬**：沒有金流，「升級」不會變更方案；目前方案由前端寫入，使用者可自行修改，正式收費前需改由後端控管。
- 免費版每日 5 筆語音記帳是以當天 `source = "voice"` 的紀錄數計算，刪除語音紀錄會釋出額度；在語音頁「直接輸入一句話」記的帳算手動輸入，不佔額度。
- 「同日、同金額、同店家」檢查只在**手動新增**時進行；店家空白時以品項名稱比對。編輯既有紀錄時只檢查發票號碼。
- 發票重複檢查以本機資料為主、雲端查詢為輔；兩台裝置在同一時間、離線狀態下輸入同一張發票，仍可能各自存入。
- 提醒橫幅按 × 後只在這次開啟期間隱藏；通知每天最多一次，且只在網頁開著時才會發出。
- **室友分帳**：
  - 本週只有管理員（建立者）能操作，其他成員只是名字；「每位成員可選擇是否計入個人支出」目前只對代表你自己的成員（`linkedUid` = 你的 uid）有效。
  - 結算採貪婪法，在少數特殊組合下轉帳筆數不保證是絕對最少（見第 7-2 節）。
  - 配對的手機以 `createdBy` 查詢群組時，可能因安全規則對查詢的限制而讀不到群組（同步會略過分帳資料、不影響其他資料），建議在建立群組的電腦上操作分帳。
  - 匯入 JSON 備份或載入示範資料時，分帳群組會保留目前的資料，不會被覆蓋或刪除。
- **每餐預算**：「今日已記錄餐數」只看今天、有標記餐別的食品與飲料紀錄；沒有標記餐別的紀錄不算一餐，也不列入平均每餐價格。計算範圍為「全部剩餘生活費」時，剩餘餐費包含所有類別的支出。
- **願望清單**：冷靜期到期是在網頁開著時檢查（每 30 秒）或下次開啟網頁時才更新狀態；「買了」的支出日期為按下按鈕的當天。「已省下」為累計金額，不分月份。
- **打工時間換算**只顯示在有列出明細的地方（首頁今日摘要 / 最近紀錄、統計頁類別明細）。
