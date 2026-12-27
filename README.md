# chat-demo

> **Fork notice:** This repository is a fork of the official DeepSeek
> [`deepseek-ai/chat-demo`](https://github.com/deepseek-ai/chat-demo). It is not
> maintained or endorsed by DeepSeek; the online demo and upstream release links
> below refer to the upstream project. Builds of this fork are published in this
> repository's Releases. Local changes are listed in
> [Local modifications](#local-modifications).
>
> Fork maintained by [@vkyihj](https://github.com/vkyihj).
>
> upstream: `v0.1.4` (`cdf9617`)

English | [简体中文](README.zh-CN.md)

A static chat demo powered by the DeepSeek API. No application backend is required: the browser connects directly to the configured API service.

You can [try the upstream app online](https://deepseek-ai.github.io/chat-demo/) or download the archive from the upstream [Releases](https://github.com/deepseek-ai/deepseek-chat-demo/releases), extract it, and double-click `index.html` to use it locally without installation or a build. Enter your API key in Settings before your first chat.

## Getting started

Install Node.js 22.12+ and pnpm, then run:

```sh
git clone https://github.com/vkyihj/chat-demo.git
cd chat-demo
pnpm install
pnpm dev
```

Open http://localhost:8090.

To build the static site:

```sh
pnpm build
```

The output is written to `dist/`. Deploy it to a static web server or open `dist/index.html` directly. Opening the file directly requires browser support for storage on `file://` pages and an API service that permits their cross-origin requests.

## Features

- Multiple conversations with automatic titles, renaming, and deletion; edit prompts, regenerate replies, and switch between message branches.
- Streaming replies, deep thinking, smart search, link reading, and source citations; stop generation or continue eligible replies.
- Upload, paste, or drag and drop attachments; use voice input and read replies aloud. A live audio spectrum appears in the first row of the input area while recording on mobile.
- Markdown, syntax highlighting, KaTeX math, and Mermaid diagrams.
- Simplified Chinese and English, light and dark themes, mobile layouts, location settings, and chat history import and export.

## Data and storage

Your API key and settings are stored in the browser's localStorage. Conversations and original attachments are stored in IndexedDB. Local data is isolated by browser profile and site origin. Sending messages, uploading attachments, and using speech features sends the relevant content to the configured API service.

History import and export in Settings use ZIP archives. After confirmation and successful validation, importing replaces all local conversations and attachments. Exports include conversations and locally available original images, but exclude API keys, settings, models and request parameters, and original non-image attachments. See the [history import/export documentation (Chinese)](src/services/chat/history/README.md) for the archive format and preservation details.

Settings → Data → Delete all chats clears all local conversations, original attachments, and unsent drafts after confirmation. It stops ongoing replies and returns to a new chat. Your API key and settings are preserved; files already uploaded to the API service are not deleted.

## Development

| Command       | Description                  |
| ------------- | ---------------------------- |
| `pnpm dev`    | Start the development server |
| `pnpm build`  | Build into `dist/`           |
| `pnpm type`   | Run TypeScript type checks   |
| `pnpm lint`   | Lint with oxlint             |
| `pnpm format` | Format with oxfmt            |

[rspack.config.ts](rspack.config.ts) uses `https://api.deepseek.com` by default. Use `createConfig({ apiOrigin, devServer })` to customize the API origin and development server proxy.

Chat uses `deepseek-flash` by default through Anthropic-compatible Messages / Files APIs. Speech features use ASR / TTS endpoints. Requests include extensions for search, link reading, titles, and `latest_reminder`, so the configured service must support the corresponding capabilities. Supported attachment formats are determined by server-side validation.

```text
src/
  app/                 Application layout, themes, and global styles
  components/          Chat, settings, Markdown, and other UI components
  i18n/                English and Chinese translations
  services/
    api/               API requests, SSE, and protocol types
    chat/              Conversations, message branches, storage, and history import/export
    markdown/          Markdown parsing, syntax highlighting, and diagrams
    speech/            Audio recording and read-aloud playback
  utils/               Shared utilities
```

## Local modifications

This fork changes how messages are sent compared with upstream:

- Enter inserts a newline, with or without Shift.
- Messages and message edits are sent only by clicking the Send button.
- Model capabilities are trimmed per model: `deepseek-v4-pro` does not support
  server-side tools or automatic titles, so requests omit `deepseek_web_search`,
  `deepseek_read_url`, and `title`, and the related toggles are disabled. If the
  server still reports those features as unavailable, the client narrows the
  model's capabilities and retries once.

The fork also adds an image search entry (the image search button next to the input box):

- Text to image: describe what you are looking for and call the Search API directly (`POST /v1/tools/search`, `text_to_image`), billed per successful request.
- Image to image: upload an image or pick one from the chat (`image_to_image`), optionally drag to select a region or enter relative coordinates (`x_min` / `y_min` / `x_max` / `y_max`, 0–1) to search only part of the image, and add a text description. Leave it empty to search the whole image.
- Results are shown as image cards (including the text and images returned by `need_content`). Each search is stored locally with the current chat and can be reopened from the dialog; it is not written to history ZIP exports.
- Search result cards for image searches triggered by the model in chat now show the recalled original image (`image_url`).

## License

[MIT](LICENSE). The build copies the license to `dist/LICENSE`; include it when distributing the app. Third-party dependencies are subject to their own licenses.
