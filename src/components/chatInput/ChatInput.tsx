import clsx from 'clsx'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  IconChevronDownOutline14,
  IconGlobeLanguageOutline14,
  IconImageSearchOutline16,
  IconPaperclipOutline16,
  IconSendOutline16,
  IconStopFill16,
  IconThinkOutline14,
} from '../base/icons.js'
import { updateParams, useSettings } from '../../services/settings.js'
import { resolveParams, type ChatParams } from '../../services/params.js'
import { findModel, useModelCatalog } from '../../services/models.js'
import { useIsMobile } from '../../app/viewport.js'
import { sendMessage, setSessionParams, stopReply, useChatStore } from '../../services/chat/store.js'
import {
  addDraftFiles,
  EMPTY_DRAFT,
  getDraft,
  prepareDraftMessage,
  removeDraftAttachment,
  retryDraftAttachment,
  setDraftText,
  useDrafts,
} from '../../services/chat/drafts.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { IconButton } from '../base/IconButton.js'
import { Tooltip } from '../base/Tooltip.js'
import { ensureApiKey } from '../settings/settingsDialogState.js'
import { DragMask, useFileDrop } from './DragMask.js'
import { showToast } from '../base/toastState.js'
import { ACCEPT, useUploads } from '../../services/attachments.js'
import { DraftAttachments } from './DraftAttachments.js'
import { ParamsPanel } from './ParamsPanel.js'
import { ImageSearchModal } from '../imageSearch/ImageSearchModal.js'
import { useVoiceInput } from './useVoiceInput.js'
import { VoiceButton } from './VoiceButton.js'
import { Spectrum } from './Spectrum.js'
import { useTranslate } from '../../i18n/index.js'
import styles from './ChatInput.module.css'

/** 输入框：自适应高度的文本框 + 文件 + 深度思考与智能搜索开关 + 语音输入 + 发送 / 停止 */
export const ChatInput = memo(function ChatInput({ sessionId }: { sessionId: string | null }) {
  // 切换目标时释放录音、转写和 DOM 状态；文字与附件由草稿服务保留。
  return <Input key={sessionId === null ? 'new' : `session:${sessionId}`} sessionId={sessionId} />
})

const Input = ({ sessionId }: { sessionId: string | null }) => {
  const t = useTranslate()
  const draft = useDrafts((state) => state.drafts.get(sessionId) ?? EMPTY_DRAFT)
  const { text, attachments } = draft
  const setText = (value: string) => setDraftText(sessionId, value)
  const draftReady = useUploads((state) => prepareDraftMessage(draft, state.tasks) !== null)
  const streaming = useChatStore(
    (state) => sessionId !== null && Object.hasOwn(state.streaming, sessionId)
  )
  const defaultParams = useSettings((state) => state.params)
  const sessionParams = useChatStore((state) =>
    sessionId === null ? undefined : state.sessionCache[sessionId]?.params
  )
  const params = resolveParams(defaultParams, sessionParams)
  const models = useModelCatalog((state) => state.models)
  const model = findModel(params.model, models)
  const supportsImages =
    model.inputModalities.length === 0 || model.inputModalities.includes('image')
  // 联网工具按模型裁剪：不支持时开关只做说明，不写入参数，也不会进请求
  const serverToolsSupported = model.capabilities.serverTools
  const searchActive = serverToolsSupported && params.search
  const [paramsOpen, setParamsOpen] = useState(false)
  const [imageSearchOpen, setImageSearchOpen] = useState(false)
  const importingHistory = useChatStore((state) => state.importingHistory)
  const isMobile = useIsMobile()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const togglesRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const toggles = togglesRef.current
    if (!toggles) {
      return
    }

    const updateLabels = () => {
      toggles.classList.remove(styles.collapsedToggles)
      toggles.classList.toggle(styles.collapsedToggles, toggles.scrollWidth > toggles.clientWidth)
    }

    updateLabels()
    const observer = new ResizeObserver(updateLabels)
    observer.observe(toggles)
    return () => observer.disconnect()
  }, [t])

  const acceptFiles = (input: File[]) => {
    if (input.length === 0 || useChatStore.getState().importingHistory || !ensureApiKey()) {
      return
    }
    // 模型不支持图片时只接收其余附件，并提示原因
    const files = supportsImages
      ? input
      : input.filter((file) => !file.type.startsWith('image/'))
    if (files.length < input.length) {
      showToast(t('modelNoImageSupport'))
    }
    if (files.length === 0) {
      return
    }
    const error = addDraftFiles(sessionId, files, useSettings.getState().apiKey ?? '')
    if (error) {
      showToast(error)
    }
  }
  const retryFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory && ensureApiKey()) {
        retryDraftAttachment(sessionId, id, useSettings.getState().apiKey ?? '')
      }
    },
    [sessionId]
  )
  const removeFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory) {
        removeDraftAttachment(sessionId, id)
      }
    },
    [sessionId]
  )
  const dragging = useFileDrop(acceptFiles)

  /** 转写结果插入到光标处，并把光标移到插入内容之后 */
  const voice = useVoiceInput((transcript) => {
    const textarea = textareaRef.current
    const current = getDraft(sessionId).text
    const start = textarea?.selectionStart ?? current.length
    const end = textarea?.selectionEnd ?? current.length
    setText(current.slice(0, start) + transcript + current.slice(end))
    requestAnimationFrame(() => {
      textarea?.focus({ preventScroll: true })
      textarea?.setSelectionRange(start + transcript.length, start + transcript.length)
    })
  })

  // 欢迎页导入后会话 ID 不变，不能依赖卸载取消语音；订阅开始事件也覆盖快速完成的导入。
  const cancelVoice = voice.cancel
  useEffect(
    () =>
      useChatStore.subscribe((state, previous) => {
        if (state.importingHistory && !previous.importingHistory) {
          cancelVoice()
        }
      }),
    [cancelVoice]
  )

  /** 当前对话改会话覆盖值；欢迎页改全局默认值 */
  const updateChatParams = (patch: Partial<ChatParams>) => {
    if (sessionId === null) {
      updateParams(patch)
    } else {
      setSessionParams(sessionId, patch)
    }
  }

  // 移动端录音时用频谱替代输入框内容
  const recording = voice.status === 'recording'

  // 排队、上传中或上传失败的附件都留在输入框，全部上传成功后才能发送
  const canSend = !importingHistory && !streaming && voice.status === 'idle' && draftReady

  const send = () => {
    if (
      useChatStore.getState().importingHistory ||
      voice.status !== 'idle' ||
      !prepareDraftMessage(getDraft(sessionId), useUploads.getState().tasks)
    ) {
      return
    }
    // 已附带的图片在切换到纯文本模型后不再允许发送，避免服务端直接报错
    if (!supportsImages && attachments.some((item) => item.isImage)) {
      showToast(t('modelNoImageSupport'))
      return
    }
    // 文本与上传完成态由提交动作读取最新快照，不使用上一次渲染的草稿。
    if (!ensureApiKey() || !sendMessage(sessionId)) {
      return
    }
    stopReadAloud()
    if (isMobile) {
      textareaRef.current?.blur()
    } else {
      textareaRef.current?.focus()
    }
  }

  return (
    <div
      className={clsx(styles.wrapper, sessionId === null ? styles.home : styles.session)}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          textareaRef.current?.focus({ preventScroll: true })
        }
      }}
    >
      <DraftAttachments items={attachments} onRetry={retryFile} onRemove={removeFile} />
      <div className={styles.textareaWrapper}>
        <textarea
          ref={textareaRef}
          className={clsx(styles.textarea, recording && isMobile && styles.textareaHidden)}
          placeholder={t('chatInputPlaceholderChat')}
          rows={2}
          // 移动端不自动聚焦，避免一打开就弹出键盘
          autoFocus={!isMobile}
          disabled={importingHistory}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onMouseDown={(event) => {
            // 首次点击时手动聚焦，避免 Safari 把整个页面滚到输入框位置。
            if (isMobile && event.button === 0 && document.activeElement !== event.currentTarget) {
              event.preventDefault()
              event.currentTarget.focus({ preventScroll: true })
            }
          }}
          // 本分支改动：回车只换行，发送仅由发送按钮触发
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files)
            if (files.length > 0) {
              event.preventDefault()
              acceptFiles(files)
            }
          }}
        />
        {recording && isMobile ? <Spectrum getAnalyser={voice.getAnalyser} /> : null}
        <div className={styles.mirror} aria-hidden>
          {`${text}\n`}
        </div>
      </div>
      <div className={styles.functionRow}>
        {/* 深度思考 / 智能搜索开关，tooltip 在按钮上方 */}
        <div ref={togglesRef} className={styles.toggles}>
          <Tooltip content={t('deactivatedThinkTooltip')}>
            <button
              type="button"
              className={clsx(styles.toggle, params.thinking && styles.selected)}
              aria-label={t('thinkingSwitch')}
              aria-pressed={params.thinking}
              onClick={() => updateChatParams({ thinking: !params.thinking })}
            >
              <IconThinkOutline14 />
              <span className={styles.toggleLabel}>{t('thinkingSwitch')}</span>
            </button>
          </Tooltip>
          <Tooltip
            content={
              serverToolsSupported ? t('deactivatedSearchTooltip') : t('searchUnsupportedTooltip')
            }
          >
            <button
              type="button"
              className={clsx(
                styles.toggle,
                searchActive && styles.selected,
                !serverToolsSupported && styles.toggleDisabled
              )}
              aria-label={t('search')}
              aria-pressed={searchActive}
              aria-disabled={!serverToolsSupported}
              onClick={() => {
                if (serverToolsSupported) {
                  updateChatParams({ search: !params.search })
                } else {
                  showToast(t('searchUnsupportedTooltip'))
                }
              }}
            >
              <IconGlobeLanguageOutline14 />
              <span className={styles.toggleLabel}>{t('search')}</span>
            </button>
          </Tooltip>
        </div>
        <button
          type="button"
          className={styles.modelChip}
          aria-label={t('paramsButton')}
          title={t('paramsButton')}
          onClick={() => setParamsOpen(true)}
        >
          {/* 移动端隐藏了两颗开关按钮，这里用小图标标出当前开启的能力 */}
          {params.thinking ? (
            <span className={styles.chipFlag} aria-hidden>
              <IconThinkOutline14 />
            </span>
          ) : null}
          {searchActive ? (
            <span className={styles.chipFlag} aria-hidden>
              <IconGlobeLanguageOutline14 />
            </span>
          ) : null}
          <span className={styles.modelChipLabel}>{model.name ?? model.id}</span>
          <IconChevronDownOutline14 />
        </button>
        <div className={styles.right}>
          <VoiceButton
            status={voice.status}
            disabled={!voice.available}
            seconds={voice.seconds}
            onClick={() => {
              if (
                voice.status !== 'idle' ||
                (!useChatStore.getState().importingHistory && ensureApiKey())
              ) {
                void voice.toggle()
              }
            }}
          />
          <IconButton
            size="m"
            tone="primary"
            icon={<IconImageSearchOutline16 />}
            tooltip={t('imageSearch')}
            disabled={importingHistory}
            onClick={() => ensureApiKey() && setImageSearchOpen(true)}
          />
          <IconButton
            size="m"
            tone="primary"
            icon={<IconPaperclipOutline16 />}
            tooltip={t('uploadFile')}
            disabled={importingHistory}
            onClick={() => ensureApiKey() && fileInputRef.current?.click()}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept={ACCEPT}
            onChange={(event) => {
              acceptFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          {streaming && sessionId ? (
            <button
              type="button"
              className={styles.sendButton}
              aria-label={t('chatInputStopButtonTooltip')}
              onClick={() => {
                stopReadAloud()
                stopReply(sessionId)
              }}
            >
              <IconStopFill16 />
            </button>
          ) : (
            <button
              type="button"
              className={clsx(styles.sendButton, !canSend && styles.disabled)}
              aria-label={t('send')}
              aria-disabled={!canSend}
              onClick={send}
            >
              <IconSendOutline16 />
            </button>
          )}
        </div>
      </div>
      {dragging ? <DragMask /> : null}
      <ParamsPanel open={paramsOpen} sessionId={sessionId} onClose={() => setParamsOpen(false)} />
      <ImageSearchModal
        open={imageSearchOpen}
        sessionId={sessionId}
        onClose={() => setImageSearchOpen(false)}
      />
    </div>
  )
}
