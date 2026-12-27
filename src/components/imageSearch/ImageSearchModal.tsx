import clsx from 'clsx'
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { searchImages } from '../../services/api/imageSearch.js'
import type { ImageSearchResult, ImageSearchType } from '../../services/api/imageSearch.js'
import { getVisibleMessages } from '../../services/chat/branches.js'
import { loadFile } from '../../services/chat/db.js'
import { useDrafts } from '../../services/chat/drafts.js'
import {
  blobToBase64,
  createImageSearchRecord,
  createSearchThumbnail,
  describeImageSearchError,
  EMPTY_REGION_TEXTS,
  MAX_SEARCH_IMAGE_BYTES,
  parseRegionTexts,
  REGION_FIELDS,
  regionToTexts,
  toImageSearchRequest,
  type RegionRect,
  type RegionTexts,
} from '../../services/chat/imageSearch.js'
import { saveImageSearch, useChatStore } from '../../services/chat/store.js'
import type { ImageSearchRecord } from '../../services/chat/types.js'
import { useSettings } from '../../services/settings.js'
import { formatDate } from '../../utils/format.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import styles from './ImageSearchModal.module.css'

/** Search API 接受的图片格式 */
const IMAGE_ACCEPT = 'image/jpeg,image/png,image/gif,image/webp'
/** 会话图片候选最多展示的张数 */
const MAX_CHAT_THUMBS = 12
/** 拖动选区的最小尺寸（相对图片的宽高比例），更小视为点击 */
const MIN_REGION_SIZE = 0.02

type PickedImage = { key: string; name: string; blob: Blob; url: string }

type ChatImage = { key: string; name: string; blob?: Blob; fileId?: string }

type Thumb = { key: string; name: string; blob: Blob; url: string }

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

const formatTime = (value: number) => {
  const date = new Date(value)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** 关闭即卸载，重开时回到初始状态；请求在中止后再关闭，不会写回已关闭的弹窗 */
export const ImageSearchModal = ({
  open,
  sessionId,
  onClose,
}: {
  open: boolean
  sessionId: string | null
  onClose: () => void
}) => (open ? <ImageSearchDialog sessionId={sessionId} onClose={onClose} /> : null)

const ImageSearchDialog = ({
  sessionId,
  onClose,
}: {
  sessionId: string | null
  onClose: () => void
}) => {
  const t = useTranslate()
  const session = useChatStore((state) =>
    sessionId !== null && Object.hasOwn(state.sessionCache, sessionId)
      ? state.sessionCache[sessionId]
      : undefined
  )
  const draftAttachments = useDrafts((state) => state.drafts.get(sessionId)?.attachments)
  const [mode, setMode] = useState<ImageSearchType>('text_to_image')
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<PickedImage | null>(null)
  // 区域框选：拖动图片写入坐标文本，也可以直接在输入框里填写相对坐标
  const [regionTexts, setRegionTexts] = useState<RegionTexts>(EMPTY_REGION_TEXTS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImageSearchRecord | null>(null)
  const [thumbs, setThumbs] = useState<Thumb[]>([])
  const controllerRef = useRef<AbortController | null>(null)
  const pickedRef = useRef<PickedImage | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { region, invalid: regionInvalid } = useMemo(
    () => parseRegionTexts(regionTexts),
    [regionTexts]
  )
  const hasRegionText = REGION_FIELDS.some((field) => regionTexts[field].trim() !== '')

  // 卸载时中止进行中的请求，并释放查询图片的预览 URL
  useEffect(
    () => () => {
      controllerRef.current?.abort()
      if (pickedRef.current) {
        URL.revokeObjectURL(pickedRef.current.url)
      }
    },
    []
  )

  const replacePicked = (next: PickedImage | null) => {
    if (pickedRef.current) {
      URL.revokeObjectURL(pickedRef.current.url)
    }
    pickedRef.current = next
    setPicked(next)
    setRegionTexts(EMPTY_REGION_TEXTS)
  }

  // 可选的查询图片：当前会话消息里的图片 + 输入框中尚未发送的图片
  const candidates = useMemo(() => {
    const list: ChatImage[] = []
    const seen = new Set<string>()
    if (session) {
      for (const message of getVisibleMessages(session)) {
        if (message.role !== 'user') {
          continue
        }
        for (const file of message.files) {
          if (!file.isImage || seen.has(file.id)) {
            continue
          }
          seen.add(file.id)
          list.push({ key: file.id, name: file.name, fileId: file.id })
        }
      }
    }
    for (const attachment of draftAttachments ?? []) {
      if (!attachment.isImage || seen.has(attachment.id)) {
        continue
      }
      seen.add(attachment.id)
      list.push({ key: attachment.id, name: attachment.file.name, blob: attachment.file })
    }
    return list
  }, [session, draftAttachments])

  const candidatesRef = useRef(candidates)
  candidatesRef.current = candidates
  const candidateSignature = candidates.map((item) => item.key).join('|')

  // 按需读取本地原件生成缩略图；会话更新但图片清单不变时不重新加载
  useEffect(() => {
    let cancelled = false
    const urls: string[] = []
    const load = async () => {
      const next: Thumb[] = []
      for (const item of candidatesRef.current.slice(0, MAX_CHAT_THUMBS)) {
        const blob =
          item.blob ??
          (await loadFile(item.fileId ?? '').catch(() => undefined as Blob | undefined))
        if (!blob) {
          continue
        }
        const url = URL.createObjectURL(blob)
        urls.push(url)
        next.push({ key: item.key, name: item.name, blob, url })
      }
      if (cancelled) {
        urls.forEach((url) => URL.revokeObjectURL(url))
        return
      }
      setThumbs(next)
    }
    void load()
    return () => {
      cancelled = true
      urls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [candidateSignature])

  const pickImage = (key: string, name: string, blob: Blob) => {
    if (blob.size > MAX_SEARCH_IMAGE_BYTES) {
      setError(t('imageSearchImageTooLarge'))
      return
    }
    replacePicked({ key, name, blob, url: URL.createObjectURL(blob) })
    setError(null)
  }

  const submit = async () => {
    if (busy) {
      return
    }
    const text = query.trim()
    if (mode === 'text_to_image' && !text) {
      setError(t('imageSearchNeedQuery'))
      return
    }
    if (mode === 'image_to_image' && !picked) {
      setError(t('imageSearchNeedImage'))
      return
    }
    if (mode === 'image_to_image' && regionInvalid) {
      setError(t('imageSearchRegionInvalid'))
      return
    }
    const apiKey = useSettings.getState().apiKey ?? ''
    if (!apiKey) {
      setError(t('replyInvalidApiKey'))
      return
    }
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setBusy(true)
    setError(null)
    try {
      let base64: string | undefined
      let queryImage: string | undefined
      if (mode === 'image_to_image' && picked) {
        base64 = await blobToBase64(picked.blob)
        queryImage = await createSearchThumbnail(picked.blob)
        if (controller.signal.aborted) {
          return
        }
      }
      const request = toImageSearchRequest({
        type: mode,
        query: text,
        base64,
        region: mode === 'image_to_image' ? region : null,
      })
      const results = await searchImages(apiKey, request, controller.signal)
      if (controller.signal.aborted) {
        return
      }
      const record = createImageSearchRecord({
        type: request.type,
        query: text,
        queryImage,
        region: request.type === 'image_to_image' ? (region ?? undefined) : undefined,
        results,
      })
      setResult(record)
      // 只有已存在的会话才保存记录；欢迎页（sessionId 为 null）仅本次展示
      if (sessionId !== null) {
        saveImageSearch(sessionId, record)
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(describeImageSearchError(err))
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        setBusy(false)
      }
    }
  }

  const history = session?.imageSearches ?? []
  const results = result?.results ?? []

  return (
    <Modal
      title={t('imageSearch')}
      closable
      className={styles.dialog}
      mainClassName={styles.main}
      onClose={onClose}
      footer={
        <Button variant="primary" size="m" disabled={busy} onClick={() => void submit()}>
          {busy ? t('imageSearchBusy') : t('imageSearchSubmit')}
        </Button>
      }
    >
      <div className={styles.tabs} role="tablist">
        {(['text_to_image', 'image_to_image'] as const).map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={mode === item}
            className={clsx(styles.tab, mode === item && styles.tabActive)}
            onClick={() => {
              setMode(item)
              setError(null)
            }}
          >
            {t(item === 'text_to_image' ? 'imageSearchTextToImage' : 'imageSearchImageToImage')}
          </button>
        ))}
      </div>
      {mode === 'text_to_image' ? (
        <input
          className={styles.input}
          value={query}
          placeholder={t('imageSearchQueryPlaceholder')}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : (
        <div className={styles.imagePane}>
          <div className={styles.pickRow}>
            <Button variant="outlined" size="s" onClick={() => fileInputRef.current?.click()}>
              {t('imageSearchUploadImage')}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept={IMAGE_ACCEPT}
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) {
                  pickImage(`upload:${file.name}:${file.size}`, file.name, file)
                }
                event.target.value = ''
              }}
            />
            {picked ? <span className={styles.hint}>{picked.name}</span> : null}
          </div>
          {picked ? (
            <div className={styles.previewArea}>
              <RegionPicker
                url={picked.url}
                region={region}
                onChange={(next) => setRegionTexts(regionToTexts(next))}
              />
              <div className={styles.previewMeta}>
                <span className={styles.hint}>{t('imageSearchRegionHint')}</span>
                {hasRegionText ? (
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => setRegionTexts(EMPTY_REGION_TEXTS)}
                  >
                    {t('imageSearchClearRegion')}
                  </button>
                ) : null}
              </div>
              <div className={styles.regionFields}>
                {REGION_FIELDS.map((field) => (
                  <label key={field} className={styles.regionField}>
                    <span className={styles.regionLabel}>{field}</span>
                    <input
                      className={clsx(
                        styles.input,
                        styles.regionInput,
                        regionInvalid && styles.inputInvalid
                      )}
                      value={regionTexts[field]}
                      inputMode="decimal"
                      placeholder="0–1"
                      aria-label={field}
                      aria-invalid={regionInvalid}
                      onChange={(event) =>
                        setRegionTexts((prev) => ({ ...prev, [field]: event.target.value }))
                      }
                    />
                  </label>
                ))}
              </div>
              <div className={styles.hint}>{t('imageSearchRegionCoords')}</div>
              {regionInvalid ? (
                <div className={styles.regionError} role="alert">
                  {t('imageSearchRegionInvalid')}
                </div>
              ) : null}
            </div>
          ) : null}
          <div className={styles.chatImages}>
            <div className={styles.hint}>{t('imageSearchChatImages')}</div>
            {thumbs.length > 0 ? (
              <div className={styles.thumbRow}>
                {thumbs.map((thumb) => (
                  <button
                    key={thumb.key}
                    type="button"
                    className={clsx(
                      styles.thumbButton,
                      picked?.key === thumb.key && styles.thumbButtonActive
                    )}
                    onClick={() => pickImage(thumb.key, thumb.name, thumb.blob)}
                  >
                    <img src={thumb.url} alt={thumb.name} />
                  </button>
                ))}
              </div>
            ) : (
              <div className={styles.hint}>{t('imageSearchNoChatImages')}</div>
            )}
          </div>
          <input
            className={styles.input}
            value={query}
            placeholder={t('imageSearchQueryOptional')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      )}
      {error ? (
        <div className={styles.error} role="alert">
          {error}
        </div>
      ) : null}
      {result ? (
        <section className={styles.section}>
          <div className={styles.resultInfo}>
            {result.queryImage ? (
              <img className={styles.queryThumb} src={result.queryImage} alt="" />
            ) : null}
            <span>
              {t(
                result.type === 'text_to_image'
                  ? 'imageSearchTextToImage'
                  : 'imageSearchImageToImage'
              )}
            </span>
            {result.query ? <span className={styles.resultQuery}>{result.query}</span> : null}
            <span className={styles.resultCount}>
              {t('imageSearchResultsCount', { count: results.length })}
            </span>
          </div>
          {results.length > 0 ? (
            <div className={styles.grid}>
              {results.map((item, index) => (
                <ResultCard key={`${result.id}-${index}-${item.url}`} item={item} />
              ))}
            </div>
          ) : (
            <div className={styles.empty}>{t('imageSearchNoResult')}</div>
          )}
        </section>
      ) : null}
      {history.length > 0 ? (
        <section className={styles.history}>
          <div className={styles.sectionTitle}>{t('imageSearchHistory')}</div>
          <ul className={styles.historyList}>
            {history.map((record) => (
              <li key={record.id}>
                <button
                  type="button"
                  className={clsx(
                    styles.historyItem,
                    result?.id === record.id && styles.historyItemActive
                  )}
                  onClick={() => {
                    setResult(record)
                    setError(null)
                  }}
                >
                  {record.queryImage ? (
                    <img className={styles.historyThumb} src={record.queryImage} alt="" />
                  ) : null}
                  <span className={styles.historyType}>
                    {t(
                      record.type === 'text_to_image'
                        ? 'imageSearchTextToImage'
                        : 'imageSearchImageToImage'
                    )}
                  </span>
                  <span className={styles.historyLabel}>
                    {record.query ||
                      t(
                        record.type === 'text_to_image'
                          ? 'imageSearchTextToImage'
                          : 'imageSearchImageToImage'
                      )}
                  </span>
                  <span className={styles.historyTime}>{formatTime(record.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Modal>
  )
}

/** 单条结果：命中图片（依次尝试缩略图、临时原图、原站图）、标题、摘要、站点信息与图文正文 */
const ResultCard = ({ item }: { item: ImageSearchResult }) => {
  const t = useTranslate()
  const sources = [item.image?.thumbnail_url, item.image?.url, item.image?.originurl].filter(
    (value): value is string => Boolean(value)
  )
  const [sourceIndex, setSourceIndex] = useState(0)
  const src = sourceIndex < sources.length ? sources[sourceIndex] : null
  const date = item.date ? (formatDate(item.date, '/') ?? '') : ''
  return (
    <article className={styles.card}>
      <a className={styles.cardLink} href={item.url} target="_blank" rel="noreferrer">
        <div className={styles.imageBox}>
          {src ? (
            <img
              src={src}
              alt={item.image?.image_alt || item.title}
              loading="lazy"
              onError={() => setSourceIndex((index) => index + 1)}
            />
          ) : (
            <span className={styles.imageFallback}>{t('imageSearchNoPreview')}</span>
          )}
        </div>
        <div className={styles.cardTitle}>{item.title}</div>
      </a>
      {item.snippet ? <div className={styles.cardSnippet}>{item.snippet}</div> : null}
      {item.site_name || date ? (
        <div className={styles.cardMeta}>
          {item.site_name ? <span>{item.site_name}</span> : null}
          {date ? <span>{date}</span> : null}
        </div>
      ) : null}
      {item.content.length > 0 ? (
        <details className={styles.content}>
          <summary className={styles.contentSummary}>{t('imageSearchContentToggle')}</summary>
          <div className={styles.contentBody}>
            {item.content.map((part, index) =>
              part.type === 'text' ? (
                <p key={index} className={styles.contentText}>
                  {part.text}
                </p>
              ) : (
                <img
                  key={index}
                  className={styles.contentImage}
                  src={part.img_url}
                  alt={part.img_alt ?? ''}
                  loading="lazy"
                />
              )
            )}
          </div>
        </details>
      ) : null}
    </article>
  )
}

/** 查询图片预览：拖动框选要搜索的区域，坐标按图片宽高换算成 0–1 的相对值 */
const RegionPicker = ({
  url,
  region,
  onChange,
}: {
  url: string
  region: RegionRect | null
  onChange: (region: RegionRect) => void
}) => {
  const boxRef = useRef<HTMLDivElement>(null)
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const [drag, setDrag] = useState<RegionRect | null>(null)

  const point = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = boxRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0) {
      return null
    }
    return {
      x: clamp01((event.clientX - rect.left) / rect.width),
      y: clamp01((event.clientY - rect.top) / rect.height),
    }
  }
  const area = (from: { x: number; y: number }, to: { x: number; y: number }): RegionRect => ({
    x_min: Math.min(from.x, to.x),
    y_min: Math.min(from.y, to.y),
    x_max: Math.max(from.x, to.x),
    y_max: Math.max(from.y, to.y),
  })
  const shown = drag ?? region
  return (
    <div
      ref={boxRef}
      className={styles.previewBox}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        startRef.current = point(event)
        setDrag(null)
      }}
      onPointerMove={(event) => {
        const start = startRef.current
        const current = start ? point(event) : null
        if (!start || !current) {
          return
        }
        setDrag(area(start, current))
      }}
      onPointerUp={(event) => {
        const start = startRef.current
        startRef.current = null
        const current = start ? point(event) : null
        setDrag(null)
        if (!start || !current) {
          return
        }
        const next = area(start, current)
        // 拖动距离太小视为点击，不改变已选区域
        if (
          next.x_max - next.x_min < MIN_REGION_SIZE ||
          next.y_max - next.y_min < MIN_REGION_SIZE
        ) {
          return
        }
        onChange(next)
      }}
      onPointerCancel={() => {
        startRef.current = null
        setDrag(null)
      }}
    >
      <img src={url} alt="" draggable={false} />
      {shown ? (
        <div
          className={styles.selection}
          style={{
            left: `${shown.x_min * 100}%`,
            top: `${shown.y_min * 100}%`,
            width: `${(shown.x_max - shown.x_min) * 100}%`,
            height: `${(shown.y_max - shown.y_min) * 100}%`,
          }}
        />
      ) : null}
    </div>
  )
}
