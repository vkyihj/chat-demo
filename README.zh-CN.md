# chat-demo

> **分支说明：** 本仓库是 DeepSeek 官方项目
> [`deepseek-ai/chat-demo`](https://github.com/deepseek-ai/chat-demo) 的分支，
> 并非官方仓库，也不代表 DeepSeek 维护或认可；文中的在线体验与 Releases 链接均指向上游项目，
> 本分支自己的构建产物发布在本仓库的 Releases。
> 本地改动见下文「本地改动」。
>
> 本分支由 [@vkyihj](https://github.com/vkyihj) 维护。
>
> upstream: `v0.1.4`（对应上游 commit cdf9617）

[English](README.md) | 简体中文

基于 DeepSeek API 的静态聊天示例。无需应用后端，浏览器直接请求配置的 API 服务。

点击上游项目的 [在线体验](https://deepseek-ai.github.io/chat-demo/) 即可使用，也可以前往上游的 [Releases](https://github.com/deepseek-ai/deepseek-chat-demo/releases) 下载压缩包，解压后双击 `index.html` 在本地使用，无需安装或构建。首次使用时，请在设置中填写 API Key。

## 运行

准备 Node.js 22.12+ 和 pnpm：

```sh
git clone https://github.com/vkyihj/chat-demo.git
cd chat-demo
pnpm install
pnpm dev
```

打开 http://localhost:8090 。

生成静态产物：

```sh
pnpm build
```

产物位于 `dist/`，可部署到静态服务器，也可直接打开 `dist/index.html`。直接打开时，浏览器和 API 服务需允许 `file://` 页面的存储与跨域请求。

## 功能

- 多会话、自动标题、重命名与删除；编辑提问、重新生成和切换消息分支。
- 流式回答、深度思考、智能搜索、链接阅读与来源引用；支持停止和符合条件的继续生成。
- 附件上传、粘贴与拖拽，语音输入和回复朗读；移动端录音时输入框首行显示实时频谱。
- Markdown、代码高亮、KaTeX 公式和 Mermaid 图表。
- 简体中文与英文、浅色与深色主题、移动端布局、位置设置、历史导入导出。

## 数据

API Key 和设置保存在浏览器 localStorage，会话及附件原件保存在 IndexedDB，本地数据按浏览器用户配置和站点源（origin）隔离。发送对话、上传附件和使用语音功能时，相应内容会提交给配置的 API 服务。

设置中的历史导入导出使用 ZIP 格式。导入会在确认并校验成功后替换全部本地会话和附件；导出包含会话与本地可用的图片原件，不包含 API Key、设置、模型与请求参数，以及非图片附件原件。格式与保留范围见[历史导入导出](src/services/chat/history/README.md)。

设置 → 数据管理 → 删除所有对话，会在确认后清空全部本地会话、附件原件和未发送的草稿，停止正在生成的回复并回到新对话。API Key 和其他设置保留，已上传到 API 服务的文件不受影响。

## 开发

| 命令          | 用途                |
| ------------- | ------------------- |
| `pnpm dev`    | 启动开发服务器      |
| `pnpm build`  | 构建到 `dist/`      |
| `pnpm type`   | TypeScript 类型检查 |
| `pnpm lint`   | oxlint 检查         |
| `pnpm format` | oxfmt 格式化        |

[rspack.config.ts](rspack.config.ts) 默认连接 `https://api.deepseek.com`。`createConfig({ apiOrigin, devServer })` 支持自定义 API 地址和开发服务器代理。

聊天默认使用 `deepseek-flash`，通过 Anthropic 兼容的 Messages / Files API 通信；语音使用 ASR / TTS 接口。请求使用搜索、链接阅读、标题和 `latest_reminder` 等扩展，接入服务需支持相应能力。附件实际支持的格式以服务端校验为准。

```text
src/
  app/                 应用布局、主题与全局样式
  components/          聊天、设置、Markdown 等界面组件
  i18n/                中英文文案
  services/
    api/               API 请求、SSE 与协议类型
    chat/              会话、消息分支、本地存储与历史导入导出
    markdown/          Markdown 解析、代码高亮与图表
    speech/            录音与朗读
  utils/               通用工具
```

## 本地改动

本分支与上游相比，修改了消息的发送方式：

- 回车只插入换行，Shift+回车同样换行。
- 发送消息和提交消息编辑，只能点击发送按钮。

另外，模型能力按型号裁剪：`deepseek-v4-pro` 不支持联网工具与自动标题，选中它时
请求会省略 `deepseek_web_search`、`deepseek_read_url` 与 `title`，相关开关置灰；
若服务端仍返回能力不可用的报错，客户端会收窄该模型能力后重发一次。

另外，新增了「图片搜索」入口（输入框右侧的图片搜索按钮）：

- 以文搜图：输入描述后直接调用 Search API（`POST /v1/tools/search`，`text_to_image`），按成功请求计费。
- 以图搜图：上传图片或选择会话中已有的图片（`image_to_image`），可拖动框选或直接填写相对坐标（`x_min` / `y_min` / `x_max` / `y_max`，0–1）只搜索图片中的某一块区域，并可附带文字描述；留空即整图搜索。
- 结果以图文卡片展示（含 `need_content` 返回的图文正文）；每次搜索记录随当前会话保存在本地，可在弹窗内回看，不写入历史 ZIP 导出。
- 聊天中模型触发的图搜结果卡片会展示召回的原图（`image_url`）。

## 许可证

[MIT](LICENSE)。构建会将许可证复制到 `dist/LICENSE`，分发时请一并保留；第三方依赖遵循各自的许可证。
