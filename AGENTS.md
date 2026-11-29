# AGENTS.md

本仓库的开发、验证与发版流程，供人与自动化代理共用。

## 项目

静态聊天前端（React + rspack），无后端。仓库是 `deepseek-ai/chat-demo` 的 fork，
上游基线见 README；fork 版本号格式为 `0.1.x-fork.N`。

## 本地开发

```bash
pnpm install
pnpm dev      # 开发服务器
pnpm type     # tsc（TypeScript 7）
pnpm lint     # oxlint
pnpm build    # 产物在 dist/
```

- 本地构建依赖 rspack 原生绑定，Android/Termux 上可能缺失；构建以 CI 为准。
- 改动提交前至少跑 `pnpm lint`；`pnpm type` 跑不了时说明环境原因，交给 CI 的
  `Check types`。

## 分支与提交

- 开发分支 `main`，上游 remote 为 `upstream`。
- 不擅自 commit / push；只在用户明确要求时执行。
- 提交信息：标题不超过 50 字符，正文分条写「原因 / 改动 / 影响 / 验证」。

## CI

| 工作流 | 触发 | 内容 |
|---|---|---|
| `pages.yml`（Deploy GitHub Pages） | push `main` | Check types → Lint → Build → 部署 Pages |
| `release.yml`（Release fork build） | push `v*-fork.*` tag | 校验版本与 tag → 下载该提交的 Pages 产物 → 打包 → 创建 pre-release |

手动试跑：

```bash
gh workflow run release.yml -R vkyihj/chat-demo \
  -f tag=v0.1.4-fork.2 -f dry_run=true
```

`dry_run=true` 只下载、打包并上传 `release-package` artifact，不创建 release。

## 静态产物

- 统一放在仓库根目录的 `artifacts/`（已加入 `.gitignore`）。
- 下载已部署的 Pages 产物：

```bash
scripts/download-pages-artifact.sh --commit <sha> --zip --sha256
```

常用参数：

| 参数 | 说明 |
|---|---|
| `--commit <sha>` | 取该提交最近一次 Pages 运行（优先于分支） |
| `--run-id <id>` | 直接指定运行 |
| `--out-dir <dir>` | 默认 `<仓库>/artifacts` |
| `--zip` | 解压后额外生成同名 ZIP |
| `--sha256` | 计算 ZIP 摘要并写 `.sha256`（隐含 `--zip`） |
| `--no-wait` | 运行未完成时不等待 |

脚本末尾输出 `DEST=` / `ZIP=` / `SHA256=` / `FILES=` / `RUN=` / `COMMIT=`，便于
工作流或人工解析。旧的 `~/scripts/download-pages-artifact.sh` 保留，但以仓库内
脚本为准。

产物结构为 `index.html` + `static/`；默认目录名 `chat-demo-<short-sha>-<时间戳>`。

## 发版流程

1. 改 `package.json` 的 `version` 为 `0.1.x-fork.N`。
2. 提交并 push `main`，等 `Deploy GitHub Pages` 成功（类型、lint、构建都在这个
   run 里）。
3. 打附注 tag `v<version>` 并 push；`release.yml` 自动发布 pre-release。
4. Release 资产复用该提交已部署的 Pages 产物，**不重新构建**，保证 release 与
   线上完全一致。
5. Pages artifact 只保留 1 天；tag 必须在构建完成后 1 天内推送，否则需要重跑
   Pages 或改用 `workflow_dispatch` 指向新的构建。
6. 校验：资产名为 `chat-demo-<tag>.zip`，SHA-256 与同一次 run 日志一致；解压后
   `index.html` 可用。
7. ZIP 内含文件时间戳，SHA-256 每次打包都会变（本地重跑与 CI 不同），不要跨 run
   比对摘要；要比内容请比对文件清单与单文件哈希。

## 约定

- `package.json` 的版本去掉 `v` 后必须与 tag 完全一致；tag 必须在 `main` 上。
- 发布只使用 Pages 产物；不要在 release 流程里重新构建。
- 历史归档格式与官方保持一致，不写入 fork 私有字段。
- `artifacts/`、`tmp/`、`dist/` 不入库。
- 不做未经要求的推送、清空、重写历史等对外或不可逆操作。
