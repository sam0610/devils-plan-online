# 魔鬼的計謀 · 線上對戰

《魔鬼的計謀：Dead Again》（第三季）決賽兩隻遊戲嘅一對一線上版：

- **算式紅綠燈**：設定秘密算式，靠紅黃綠燈提示估中對手條式
- **顏色連線**：輪流放標記，要保證同色可以連線；覺得對手放到連唔通就宣告「無法連線」

顏色連線係按節目字幕嘅規則做；算式紅綠燈嘅細節係按節目描述自訂。

技術：Node.js 18+、Express、Socket.IO。所有判定都喺伺服器做，對手嘅秘密算式未完局之前唔會送去你部機。

---

## 玩法

1. 開網頁，輸入名，揀對手（真人／電腦簡單／電腦困難），再揀遊戲開房。
2. 同真人玩：將 4 位房間碼（或者「複製邀請連結」）傳畀對手；同電腦玩會即刻開始。
3. 對手加入後自動開始。完局後雙方撳「再嚟一局」，每局會輪流先手，上面會記低總比分。
4. 斷線或者重新載入頁面會自動返入同一個房間。

### 算式紅綠燈

- 雙方各自設定一條 **8 格**、成立嘅算式，例如 `12+35=47`、`2^3×5=40`、`19^0+3=4`。
- 可用：0–9、`+ − × ÷ ^`、一個 `=`。
- `=` 右邊只可以係一個數字；數字唔可以用 0 開頭；冇負數符號；唔可以除以 0；`0^0` 唔接受；指數最大 10。
- 運算次序：`^` 先（右結合），然後 `× ÷`，最後 `+ −`。除法可以有分數過程，只要最後兩邊相等。
- 輪流估對手條算式。**估嘅唔使成立**，任意 8 格都得（例如 `1234567=`、`++++====`），可以用嚟試探有冇某啲符號：
  - 🟢 綠：啱字啱位
  - 🟡 黃：有呢個字，但位置唔啱
  - 🔴 紅：冇呢個字（重複字元按 Wordle 規則計）
- 雙方次數相同（即一個回合完）先判勝負：較少次數估中嘅贏；同一回合都估中就打和。
- 每人最多 8 次。都估唔中就比邊個試過最多綠燈，再比黃燈，再一樣就打和。
- 每次限時 120 秒，超時當用咗一次。
- 電腦鍵盤可以直接打：數字、`+ - * / ^ =`（`x` 都當 ×），Enter 確定、Backspace 刪除、Esc 清除。

### 顏色連線（按節目規則）

- 14 種顏色（A–N），每種 2 個標記，總共 28 個。
- 第 1 回合擲硬幣決定先攻；之後由上回合輸咗嘅人揀先攻定後攻（限時 60 秒，超時就由佢先攻）。
- 先攻先放 1 個標記；之後雙方輪流，每次放 **2 個唔同顏色** 嘅標記，限時 3 分鐘，超時輸咗嗰回合。
- 同色兩個標記之間嘅路線唔可以重疊、交叉，亦唔可以穿過其他標記；路線連埋兩端標記最少 **6 格**。
- 落單嘅標記，之後補返另一半時都要接得到（整體佈局要保證有解）。
- 輪到你嗰陣，可以「宣告無法連線」：最後放標記嗰位有 **5 分鐘** 補齊所有落單標記，再畫線證明全部連得通。
  - 證明成功 → 證明者得 1 分；失敗、放棄或者超時 → 宣告者得 1 分。
  - 提交錯咗唔會即刻輸，會話你邊度唔啱，可以喺時限內再改。
- 28 個標記放晒之後，下一位只可以宣告無法連線或者認輸該回合。
- 最多 5 回合，先得 3 分贏。

節目冇交代嘅部分（自訂）：棋盤 10×10；每回合隨機有 0–8 格點對稱障礙格。

畫線方法：由標記開始拖（或者逐格撳），拖返轉頭可以收線；撳線中間某格可以由嗰度重畫。

### 電腦對手

- **算式紅綠燈**：電腦知道所有 89,886 條合法算式（`shared/equations.txt`，用 `node scripts/build-equations.js` 重新產生），每次按紅綠燈提示篩走唔可能嘅答案。
  - 困難：記得所有提示，揀最能收窄範圍嘅估法（通常 3–5 次估中）。
  - 簡單：只記得最近兩次提示，隨機估。
- **顏色連線**：電腦用求解器（`games/colorlink-solver.js`）試畫晒所有線。
  - 放標記前先確認放完仲連得通；輪到佢時，如果搵唔到解就宣告無法連線；被宣告時用自己預先搵到嘅解證明。
  - 棋盤去到後期真係搵唔到安全步，佢會照放搏你睇唔出。
  - 簡單：有時唔檢查就亂放，亦有時睇漏唔宣告。

---

## 本機運行

```bash
npm install
npm start          # http://localhost:3000
npm test           # 模擬兩個玩家跑完兩隻遊戲
```

`PORT` 環境變數可以改 port。

---

## 部署去 Azure App Service（Linux）

房間資料放喺記憶體，所以**只可以開一個 instance**（唔好 scale out）。

### 用 Azure CLI

```bash
az login
cd devils-plan-online

# 第一次：建立 App Service（B1 或以上；F1 都行但會休眠）
az webapp up \
  --name <你嘅app名> \
  --resource-group <resource group> \
  --runtime "NODE:20-lts" \
  --sku B1

# 開 WebSocket（必須）同 Always On
az webapp config set --name <你嘅app名> --resource-group <resource group> \
  --web-sockets-enabled true --always-on true

# 之後更新程式碼，再跑一次：
az webapp up --name <你嘅app名>
```

部署完開 `https://<你嘅app名>.azurewebsites.net` 就玩得。

### 用 Azure Portal

1. 建立 **Web App**：Publish = Code，Runtime = Node 20 LTS，OS = Linux。
2. **Configuration → General settings**：Web sockets = On，Always on = On。
3. 用 VS Code 嘅 Azure App Service 擴充、GitHub Actions 或者 Zip Deploy 上載成個資料夾（唔使上載 `node_modules`，Azure 會自動 `npm install`）。
4. Startup command 留空（會用 `npm start`）。

健康檢查路徑：`/healthz`。

---

## 檔案結構

```
server.js                 房間管理、Socket.IO、計時
games/equation.js         算式紅綠燈伺服器邏輯
games/colorlink.js        顏色連線伺服器邏輯
shared/equation-core.js   算式驗證同判燈（伺服器同瀏覽器共用）
public/                   前端（index.html、styles.css、app.js）
test/simulate.js          兩人對局模擬測試
```

### 改設計

所有顏色、圓角、字型都集中喺 `public/styles.css` 頂部嘅 `:root` 變數，可以換成你自己嘅統一設計規範。

### 改規則

- 算式長度／次數／指數上限：`shared/equation-core.js` 頂部常數
- 算式每步時限：`games/equation.js` 嘅 `TURN_MS`
- 顏色連線棋盤大小／障礙／最短路線／時限：`games/colorlink.js` 頂部常數同 `makeBlocked()`
