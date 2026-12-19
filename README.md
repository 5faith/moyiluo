# CAMP 题库（Node.js + SQLite）

本地刷题与在线判题工具，共 187 道题：87 道应用题、100 道 LeetCode 原理题。题库、示例、图解与判题用例全部存放在 SQLite 中，浏览器只负责展示和提交代码，判题由本机 JDK 完成。

## 功能

- 题库浏览：按题型 / 分组 / 难度筛选，支持关键词搜索
- 题目详情：描述、示例、图解、题解思路、来源链接
- 在线判题（Java）：运行示例或提交，逐用例展示期望输出、实际输出、耗时与报错
- 三种模式：函数模式（只写 `Solution` 方法）、设计类模式（实现完整类）、标准输入/输出模式（写完整 `Main`）
- 草稿按题自动保存到浏览器 `localStorage`
- 零 npm 依赖，数据库使用 Node 内置 `node:sqlite`

## 环境要求

| 依赖 | 要求 | 用途 |
| --- | --- | --- |
| Node.js | >= 22.5 | 启动服务、SQLite |
| JDK | 17+，`javac` / `java` 在 `PATH` 中 | 编译与运行判题代码 |

不需要执行 `npm install`，项目没有第三方依赖。

## 第一次运行

### 1. 检查环境

打开终端（Windows 可用 Git Bash 或 PowerShell）：

```bash
node --version    # 需要 >= 22.5
javac -version
java -version
```

任一命令找不到时，先安装 Node.js 或 JDK，并确认已加入系统 `PATH`。

### 2. 启动服务

Windows 可直接双击项目根目录的 `start.bat`，会自动打开浏览器。

也可以在项目根目录执行：

```bash
npm start
```

看到以下输出即启动成功：

```
服务已启动：http://127.0.0.1:8787/
数据库 ...\data\app.db · 题目 187 道 · 编译 javac · 运行 java
```

首次启动会自动创建 `data/app.db`，并从 `db/seed.sql` 导入全部题目，无需手动建库。

启动时出现 `ExperimentalWarning: SQLite is an experimental feature` 属于 Node 内置 SQLite 的提示，可以忽略。

### 3. 打开页面

浏览器访问 <http://127.0.0.1:8787/>。

### 4. 开始刷题

1. 左侧选择「应用题」或「原理题」，再选择题组与题目
2. 阅读题目描述、示例与图解，右侧「在线判题」卡片会显示当前判题模式
3. 在编辑器中编写 Java 代码：
   - 函数模式：保留 `public class Solution`，只实现题目方法
   - 设计类模式：按题目给出的类骨架实现构造函数与方法
   - 标准输入/输出模式：在 `public class Main` 的 `main` 中读写标准输入输出
4. 点击「运行示例」快速自测，或点击「提交」跑完全部用例
5. 结果区会逐个用例展示状态、期望输出、实际输出、耗时与报错

代码会按题目自动保存，刷新页面不会丢失。

### 5. 停止服务

在启动窗口按 `Ctrl+C`；双击 `start.bat` 启动的，直接关闭窗口即可。

### 常见问题

**页面打不开**

确认启动服务的窗口仍在运行，并访问 `http://127.0.0.1:8787/`，不要用 `file://` 直接打开 HTML。

**端口被占用**

换一个端口启动，然后访问新端口：

```bash
PORT=9000 npm start
```

Windows CMD 使用 `set PORT=9000 && npm start`。

**判题提示找不到 javac**

说明 JDK 未安装或未加入 `PATH`。也可以显式指定：

```bash
JAVA="C:/Program Files/Java/jdk-21/bin/java" JAVAC="C:/Program Files/Java/jdk-21/bin/javac" npm start
```

**想重置题库数据**

```bash
npm run db:init
```

会删除并重建 `data/app.db`，再导入 `db/seed.sql`。

## 项目结构

```
.
├── public/index.html       前端页面（通过 API 加载题库）
├── server.mjs              HTTP 服务、题库接口、Java 判题
├── db/
│   ├── schema.sql          表结构
│   ├── seed.sql            全量题目与用例数据
│   └── init.mjs            建库、导入种子数据
├── lib/
│   ├── harness.mjs         函数模式 Java 调用壳与返回值序列化
│   └── signature.mjs       方法签名解析
├── scripts/
│   ├── init-db.mjs         从 seed.sql 重建数据库
│   ├── json-to-sql.mjs     爬虫 JSON → db/seed.sql
│   ├── build-cases.mjs     由示例生成判题用例
│   └── verify-harness.mjs  校验函数模式调用壳
├── data/app.db             SQLite 数据库（运行时生成，已 gitignore）
├── start.bat               Windows 一键启动
└── package.json
```

## 判题说明

- 每次判题在系统临时目录编译运行，结束后清理
- 编译使用 `javac -encoding UTF-8 -proc:none`，超时 20 秒
- 运行使用 `java -Xmx256m`，单用例超时为题目限制加 1.5 秒启动宽限
- 单用例输出上限 64 KB，判题任务串行执行
- 输出比较忽略行尾空白、首尾空行与多余空格

服务默认只监听 `127.0.0.1`，没有容器级隔离，请勿暴露到公网或提交不可信代码。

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
| `npm run signatures` | 从 LeetCode 中文站抓取原理题 Java 方法签名 |
| `npm run cases` | 由题库示例重新生成判题用例，并导出 `db/seed.sql` |
| `npm run db:rebuild` | 同 `npm run cases` |
| `npm run verify` | 校验函数模式调用壳 |

原理题的方法签名来自 LeetCode 中文站：目前 182 道为函数模式、4 道为设计类模式；仅「相交链表」因示例包含相交位置编码，暂按标准输入/输出判题。

## HTTP 接口

| 接口 | 说明 |
| --- | --- |
| `GET /api/library` | 题库、判题模式与函数签名 |
| `POST /api/judge` | 提交代码判题，请求体 `{ problemId, code }` |
| `GET /api/solutions?questionId=...` | 查询该题多语言题解 |
| `GET /api/health` | 数据库与判题环境自检 |

## 许可证

见 [LICENSE](LICENSE)。
