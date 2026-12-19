# CAMP 题库（Node.js + SQLite）

本地刷题与在线判题工具，题库共 187 道：87 道应用题、100 道 LeetCode 原理题。题目、示例、图解和判题用例全部存入 SQLite，浏览器端只负责展示与提交代码。

## 功能

- 题库浏览：按题型 / 分组 / 难度筛选，支持关键词搜索
- 题目详情：描述、示例、图解、题解思路、来源链接
- 在线判题（Java）：浏览器内编辑代码，运行示例或提交，逐用例展示期望输出、实际输出、耗时与报错
- 两种判题模式：
  - 函数模式：只需实现 `Solution` 中的方法，由服务端生成调用壳
  - 标准输入/输出：编写完整 `Main` 类，按 ACM 方式读写
- 草稿自动保存：代码按题存放在浏览器 `localStorage`
- 零 npm 依赖：数据库使用 Node 内置 `node:sqlite`

## 技术栈

- Node.js 22.5+（`node:sqlite`、ESM）
- SQLite（WAL 模式）
- 原生 HTTP 服务，无 Web 框架
- 浏览器端单文件 HTML/CSS/JS
- JDK（`javac` / `java`）用于判题

## 目录结构

```
.
├── public/
│   └── index.html          前端页面（通过 API 加载题库）
├── server.mjs              HTTP 服务、题库接口、Java 判题
├── db/
│   ├── schema.sql          表结构
│   ├── seed.sql            全量数据（题目 / 示例 / 用例），由爬虫数据生成
│   └── init.mjs            建库、导入种子数据
├── lib/
│   ├── harness.mjs         函数模式 Java 调用壳生成与返回值序列化
│   └── signature.mjs       方法签名解析（DSL 与 starterCode）
├── scripts/
│   ├── init-db.mjs         从 seed.sql 重建数据库
│   ├── json-to-sql.mjs     爬虫 JSON → db/seed.sql
│   ├── build-cases.mjs     由示例生成判题用例（需要爬虫 JSON）
│   └── verify-harness.mjs  用空实现校验全部函数模式题的可执行性
├── data/
│   └── app.db              SQLite 数据库（运行时生成，已 gitignore）
├── start.bat               Windows 一键启动
└── package.json
```

## 环境要求

- Node.js >= 22.5
- JDK 17+，并确保 `javac`、`java` 在 `PATH` 中

检查环境：

```bash
node --version
javac -version
java -version
```

## 快速开始

双击 `start.bat`，或：

```bash
npm start
```

启动后访问 <http://127.0.0.1:8787/>。

首次启动时如果 `data/app.db` 不存在，会自动执行 `db/schema.sql` 并导入 `db/seed.sql`，无需手动建库。

## 配置

通过环境变量覆盖默认值：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址，默认仅本机可访问 |
| `PORT` | `8787` | 监听端口 |
| `DB_FILE` | `data/app.db` | SQLite 文件路径 |
| `JAVA` | `java` | Java 运行命令 |
| `JAVAC` | `javac` | Java 编译命令 |

示例：

```bash
PORT=9000 JAVA="C:/Program Files/Java/jdk-21/bin/java" npm start
```

## 数据说明

- `db/seed.sql` 是当前的数据源，包含全部题目与判题用例
- `db/schema.sql` 定义以下表：
  - `collections` / `groups` / `questions` / `examples`：题库内容
  - `problems`：每题的判题模式、函数签名、参数与返回类型
  - `testcases`：判题用例（函数参数或标准输入、期望输出）
  - `solutions`：多语言题解（预留）
- 原理题目前按标准输入/输出判题；题目数据补齐 `method` 或 `starterCode` 后，会由 `build-cases.mjs` 自动转为函数模式

### 重新爬取后的更新流程

爬虫产物 `moyiluo-187.json`、`testcases.json` 属于中间数据，已被 `.gitignore` 忽略。更新步骤：

```bash
# 1. 把新的 moyiluo-187.json 放到项目根目录
npm run db:rebuild   # 生成用例 → 导出 SQL → 重建数据库
rm moyiluo-187.json testcases.json
```

单独执行的命令：

```bash
npm run cases      # 只重新生成 testcases.json
npm run db:sql     # JSON → db/seed.sql
npm run db:init    # 从 seed.sql 重建数据库
npm run verify     # 校验 85 道函数模式题的调用壳
```

## HTTP 接口

### `GET /api/library`

返回完整题库、判题模式与函数签名，前端启动时调用一次：

```json
{
  "data": { "source": "sqlite", "total": 187, "collections": [] },
  "modes": { "csdn:163238577": "func" },
  "signatures": { "csdn:163238577": "digitConvert(num: string, sourceDigits: string, targetDigits: string) -> string" }
}
```

### `POST /api/judge`

请求：

```json
{
  "problemId": "csdn:163238577",
  "code": "public class Solution { ... }"
}
```

返回：

```json
{
  "mode": "func",
  "status": "accepted",
  "passed": 2,
  "total": 2,
  "skipped": 0,
  "timeMs": 620,
  "compileError": null,
  "cases": [
    { "index": 1, "status": "passed", "expected": "[0,1]", "stdout": "[0,1]", "timeMs": 210 }
  ]
}
```

`status` 取值：`accepted`、`wrong_answer`、`runtime_error`、`timeout`、`output_limit`、`compile_error`。

### `GET /api/solutions?questionId=...`

返回该题的多语言题解对象 `{ questionId, solutions }`（当前题库尚未填充，`solutions` 为空数组）。

### `GET /api/health`

返回数据库路径、题目 / 用例 / 题解数量以及编译运行命令，用于自检。

## 判题机制与限制

- 每次判题在系统临时目录生成 `Main.java` 与 `Solution.java`，结束后删除
- 编译使用 `javac -encoding UTF-8 -proc:none`，超时 20 秒
- 运行使用 `java -Xmx256m`，逐用例超时时间为题目限制 + 1.5 秒 JVM 启动宽限
- 单用例输出上限 64 KB，超出即终止
- 所有编译 / 运行任务串行排队，避免并发抢占 CPU
- 输出比较会忽略行尾空白、首尾空行与多余空格
- 服务默认只监听 `127.0.0.1`

注意：当前为本地自用场景，没有容器或系统级沙箱。不要把服务暴露到公网，也不要提交不可信代码。

## 相关命令

| 命令 | 说明 |
| --- | --- |
| `npm start` | 启动服务（缺少数据库时自动建库） |
| `npm run db:init` | 从 `db/seed.sql` 重建数据库 |
| `npm run db:sql` | 爬虫 JSON → `db/seed.sql` |
| `npm run db:rebuild` | 用例 → SQL → 重建数据库 |
| `npm run cases` | 重新生成判题用例 |
| `npm run verify` | 校验函数模式调用壳 |

## 后续计划

- 为每题补充 2~3 个解题思路，并提供 Java / Python / Go / Rust / JavaScript 五种语言代码
- 题解代码需通过对应题目示例验证后入库，通过 `solutions` 表与 `/api/solutions` 展示
- 补齐原理题的方法签名，使其从标准输入/输出模式切换为函数模式

## 许可证

见 [LICENSE](LICENSE)。
