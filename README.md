# CAMP 题库

本地刷题 + 在线判题工具，题库全部存放在 SQLite 中，浏览器只负责展示与提交代码，编译运行交由本机 JDK 完成。

当前收录 **187 道题**（87 道应用题、100 道原理题），每题都配有六段式题解思路和 **2~3 个已在本地判题通过的 Java 参考解法**，合计 **439 个解法**。

## 特性

- **题库浏览**：按题型 / 分组 / 难度筛选，支持关键词搜索，详情页提供描述、示例、图解与来源链接
- **题解思路**：问题抽象 → 核心思路 → 算法步骤 → 正确性说明 → 复杂度分析 → 边界与易错点
- **参考解法**：题解下方折叠展示 2~3 个 Java 解法，含思路说明与时间/空间复杂度，一键复制
- **在线判题**：Java 代码逐用例运行，展示期望输出、实际输出、耗时与编译/运行报错
- **三种判题模式**：函数模式（只写 `Solution` 方法）、设计类模式（实现完整类）、标准输入输出模式（写完整 `Main`）
- **手机端适配**：窄屏自动切换抽屉式侧栏，编辑区与代码块针对触屏排版，支持深色模式
- **离线 APK**：可打包成不联网、不带判题的安卓离线题库
- **零依赖**：不执行 `npm install`，数据库使用 Node 内置 `node:sqlite`，草稿自动存进 `localStorage`

## 环境要求

| 依赖 | 要求 | 用途 |
| --- | --- | --- |
| Node.js | >= 22.5 | 启动服务、读写 SQLite |
| JDK | 17+，设置 `JAVA_HOME`，或 `java` / `javac` 在 `PATH` 中 | 编译与运行判题代码 |

只有打包安卓安装包时才额外需要 Gradle 与 Android SDK，见[打包 APK](#打包-apk)。

## 快速开始

```bash
node --version    # 需要 >= 22.5
javac -version
java -version
```

确认环境后，在项目根目录启动服务：

```bash
npm start
```

Windows 也可以直接双击 `start.bat`，会自动打开浏览器。

```
服务已启动：http://127.0.0.1:8787/
数据库 ...\data\app.db · 题目 187 道 · 编译 javac · 运行 java
```

首次启动会根据 `db/seed.sql` 自动创建 `data/app.db`，无需手动建库。控制台出现 `ExperimentalWarning: SQLite is an experimental feature` 是 Node 内置 SQLite 的提示，可以忽略。

浏览器访问 <http://127.0.0.1:8787/> 即可。停止服务在启动窗口按 `Ctrl+C`，`start.bat` 启动的直接关闭窗口。

## 使用

1. 左侧选择题型与题组，右侧列表点开题目
2. 阅读描述、示例与图解；需要思路时展开「题解思路」，需要代码时展开「参考解法 · Java」
3. 在「在线判题」卡片中编写 Java：
   - 函数模式：保留 `public class Solution`，只实现题目要求的方法
   - 设计类模式：按题目给出的类骨架实现构造函数与方法
   - 标准输入输出模式：在 `public class Main` 的 `main` 中读写标准输入输出
4. 点「运行示例」快速自测，或点「提交」跑完全部用例
5. 结果区逐个用例展示状态、期望输出、实际输出、耗时与报错

代码按题自动保存，刷新页面不会丢失。手机上左上角按钮打开题型抽屉，选完自动收起。

## 打包 APK

安装包是纯离线的 WebView 外壳：题库、题解与解法在构建时导出到 `assets`，运行时既不联网也没有判题卡片。

### 1. 准备工具链（Windows，使用 mise）

```bash
mise use -g java@21 gradle@8.14.9 android-sdk@24.0
sdkmanager --sdk_root="$(mise where android-sdk)" "platform-tools" "platforms;android-35" "build-tools;35.0.0"
```

Gradle 8.14 不支持 JDK 25，构建前需把 `JAVA_HOME` 指向 JDK 21；`android/local.properties` 里写入本机 SDK 路径：

```properties
sdk.dir=C\:\\Users\\<用户名>\\AppData\\Local\\mise\\installs\\android-sdk\\24.0
```

### 2. 导出离线数据并构建

```bash
node scripts/build-offline.mjs      # 生成 android/app/src/main/assets/www/{index.html,data.js}
cd android
gradle assembleDebug
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`（debug 签名，可直接安装，需在手机上允许「未知来源」）。

`assets/www` 与 `android/build` 都是生成物，已加入 `.gitignore`。改完题库或前端后重新执行上面两步即可。

## 项目结构

```
.
├── public/index.html        前端单页（题库、题解、解法与判题界面）
├── server.mjs               HTTP 服务、题库接口、Java 判题
├── db/
│   ├── schema.sql           表结构
│   ├── seed.sql             全量题目、用例与解法数据
│   ├── init.mjs             建库与导入种子数据
│   └── dump.mjs             数据库导出为 seed.sql
├── lib/
│   ├── harness.mjs          函数模式 / 设计模式的 Java 调用壳与返回值序列化
│   └── signature.mjs        方法签名解析与展示
├── scripts/
│   ├── init-db.mjs          从 seed.sql 重建数据库
│   ├── db-to-sql.mjs        当前数据库导出为 seed.sql
│   ├── build-cases.mjs      由示例生成判题用例并导出
│   ├── fetch-signatures.mjs 抓取原理题 Java 方法签名
│   ├── verify-harness.mjs   校验函数模式调用壳
│   ├── solution-tool.mjs    校验 / 导入 Java 参考解法与题解
│   └── build-offline.mjs    导出离线题库数据供 APK 打包
├── android/                 Gradle 工程（WebView 外壳）
├── data/app.db              SQLite 数据库（运行时生成，已 gitignore）
├── start.bat                Windows 一键启动
└── package.json
```

## 判题说明

- 每次判题在系统临时目录编译运行，结束后清理
- 编译使用 `javac -encoding UTF-8 -proc:none`，超时 20 秒
- 运行使用 `java -Xmx256m`，单用例超时为题目限制加 1.5 秒 JVM 启动宽限
- 单用例输出上限 64 KB，判题任务串行执行
- 输出比较忽略行尾空白、首尾空行与多余空格

服务默认只监听 `127.0.0.1`，没有容器级隔离，请勿暴露到公网或提交不可信代码。

## 数据模型

| 表 | 说明 |
| --- | --- |
| `collections` / `groups` | 题型与题组 |
| `questions` | 题目正文、标签、难度、`review` 题解思路 |
| `examples` | 示例输入、输出与说明 |
| `problems` | 判题模式、方法签名、设计类定义 |
| `testcases` | 判题用例与期望输出 |
| `solutions` | 参考解法：`question_id` + `approach_key` + `lang` 唯一，`verified` 标记已通过判题 |

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址 |
| `PORT` | `8787` | 监听端口 |
| `DB_FILE` | `data/app.db` | SQLite 文件路径 |
| `JAVA` | `java` | Java 运行命令 |
| `JAVAC` | `javac` | Java 编译命令 |

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm start` | 启动服务，缺少数据库时自动建库 |
| `npm run db:init` | 从 `db/seed.sql` 重建数据库 |
| `npm run db:sql` | 把当前数据库导出为 `db/seed.sql` |
| `npm run cases` / `npm run db:rebuild` | 由示例重新生成判题用例并导出 |
| `npm run signatures` | 抓取原理题 Java 方法签名 |
| `npm run verify` | 校验函数模式调用壳 |
| `node scripts/solution-tool.mjs verify <json>` | 逐题校验解法与题解结构 |
| `node scripts/solution-tool.mjs import <json>` | 导入通过校验的解法与题解，并导出 `seed.sql` |
| `node scripts/build-offline.mjs` | 导出离线题库数据到 `android` 工程 |

## HTTP 接口

| 接口 | 说明 |
| --- | --- |
| `GET /api/library` | 题库、判题模式与函数签名 |
| `POST /api/judge` | 提交代码判题，请求体 `{ problemId, code }` |
| `GET /api/solutions?questionId=...` | 查询该题参考解法 |
| `GET /api/draft?questionId=...&mode=...` | 读取该题暂存的代码 |
| `POST /api/draft` | 暂存代码到数据库，请求体 `{ questionId, mode, code }` |
| `GET /api/health` | 数据库与判题环境自检 |

## 常见问题

**页面打不开**
确认启动窗口仍在运行，并访问 `http://127.0.0.1:8787/`，不要用 `file://` 直接打开 HTML。

**端口被占用**
`PORT=9000 npm start`（Windows CMD 用 `set PORT=9000 && npm start`），再访问新端口。

**判题提示找不到 javac**
JDK 未安装，或 `JAVA_HOME` 未指向 JDK 且 `javac` 不在 `PATH` 中。优先指向 `JAVA_HOME`：

```bash
JAVA_HOME="C:/Program Files/Java/jdk-21" npm start
```

Windows CMD 用 `set JAVA_HOME=C:\Program Files\Java\jdk-21 && npm start`；也可用 `JAVA` / `JAVAC` 单独覆盖可执行文件路径。

**想重置题库数据**
`npm run db:init` 会删除并重建 `data/app.db`，再导入 `db/seed.sql`。

**Gradle 报 “cannot compile Kotlin DSL scripts on Java 25”**
把 `JAVA_HOME` 指向 JDK 17/21 后再构建。

**APK 里没有题目**
先执行 `node scripts/build-offline.mjs` 再 `gradle assembleDebug`，`assets/www` 是构建产物。

## 许可证

见 [LICENSE](LICENSE)。
