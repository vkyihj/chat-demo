import { useTranslate } from '../../i18n/index.js'
import { memo, useEffect, useMemo, useReducer, useState } from 'react'
import clsx from 'clsx'
import Prism from 'prismjs'
import {
  getHighlightLang,
  isHighlightLoaded,
  loadHighlight,
} from '../../services/markdown/highlight.js'
import { IconCheckOutline16, IconCopyOutline16, IconDownloadOutline16 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import { copyText } from '../../utils/clipboard.js'
import { MermaidDiagram } from './MermaidDiagram.js'
import styles from './CodeBlock.module.css'

/** 超过该行数的代码块默认收起 */
const COLLAPSE_LINE_THRESHOLD = 12

/** 下载文件名后缀：只接受字母、数字和 _ + -，其余回落 txt */
const getDownloadExtension = (infostring: string) => {
  const ext = infostring.trim().toLowerCase()
  if (ext === '' || ext === 'text' || ext === 'plaintext') {
    return 'txt'
  }
  return /^[a-z0-9_+-]+$/.test(ext) ? ext : 'txt'
}

/** 用 Blob 下载原始代码，文件名 code.<lang> */
const downloadCode = (code: string, infostring: string) => {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `code.${getDownloadExtension(infostring)}`
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 200)
}

/** 代码块标题栏：左侧语言名，右侧收起 / 下载 / 复制 */
const CodeInfoRow = ({
  code,
  infostring,
  showDiagram,
  onToggleDiagram,
  collapsible,
  collapsed,
  onToggleCollapse,
}: {
  code: string
  infostring: string
  showDiagram: boolean
  onToggleDiagram?: () => void
  collapsible: boolean
  collapsed: boolean
  onToggleCollapse: () => void
}) => {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  return (
    <div className={styles.container}>
      {onToggleDiagram ? (
        <div className="md-code-block-switch" aria-label={t('mermaidSwitchLabel')}>
          <button
            type="button"
            className={styles.button}
            aria-pressed={showDiagram}
            onClick={() => !showDiagram && onToggleDiagram()}
          >
            {t('mermaidDiagram')}
          </button>
          <button
            type="button"
            className={styles.button}
            aria-pressed={!showDiagram}
            onClick={() => showDiagram && onToggleDiagram()}
          >
            {t('mermaidCode')}
          </button>
        </div>
      ) : (
        <span className={styles.name}>{infostring}</span>
      )}
      <div className={styles.actions}>
        {collapsible ? (
          <button
            type="button"
            className={styles.button}
            aria-expanded={!collapsed}
            onClick={onToggleCollapse}
          >
            <span>{t(collapsed ? 'expandCode' : 'collapseCode')}</span>
          </button>
        ) : null}
        <button
          type="button"
          className={styles.button}
          onClick={() => downloadCode(code, infostring)}
        >
          <IconDownloadOutline16 />
          <span>{t('downloadCode')}</span>
        </button>
        <button
          type="button"
          className={styles.button}
          onClick={async () => {
            if (!(await copyText(code))) {
              showToast({ key: 'copyFailed' })
              return
            }
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
          <span>{t(copied ? 'copied' : 'copy')}</span>
        </button>
      </div>
    </div>
  )
}

/** 代码块：语言包按需加载，不支持或尚未加载的语言按纯文本显示 */
export const CodeBlock = memo(function CodeBlock({
  code,
  infostring,
  loading = false,
}: {
  code: string
  infostring: string
  loading?: boolean
}) {
  const isMermaid = infostring.toLowerCase() === 'mermaid'
  const [showDiagram, setShowDiagram] = useState(true)
  // null 表示用户没有手动切换过，收起与否按默认规则决定
  const [userCollapsed, setUserCollapsed] = useState<boolean | null>(null)
  // 语言包注册在全局 Prism 上，每次渲染直接判断；加载完成后触发一次重渲染
  const rerender = useReducer((n: number) => n + 1, 0)[1]
  const lang = getHighlightLang(infostring)
  const loaded = lang !== null && isHighlightLoaded(lang)
  useEffect(() => {
    if (lang === null || loaded) {
      return
    }
    let unmounted = false
    loadHighlight(lang).then(() => {
      if (!unmounted) {
        rerender()
      }
    })
    return () => {
      unmounted = true
    }
  }, [lang, loaded, rerender])
  const renderedHtml = useMemo(() => {
    const name = lang !== null && loaded ? lang : 'plaintext'
    return Prism.highlight(code, Prism.languages[name], name)
  }, [code, lang, loaded])
  const lineCount = code.split('\n').length
  const collapsible = !isMermaid && lineCount > COLLAPSE_LINE_THRESHOLD
  // 流式生成中保持展开，生成结束后长代码块默认收起；用户手动切换后以用户为准
  const collapsed = collapsible && (userCollapsed ?? !loading)
  return (
    <div className="md-code-block">
      <div className="md-code-block-banner">
        <CodeInfoRow
          code={code}
          infostring={infostring}
          showDiagram={showDiagram}
          onToggleDiagram={isMermaid ? () => setShowDiagram((show) => !show) : undefined}
          collapsible={collapsible}
          collapsed={collapsed}
          onToggleCollapse={() => setUserCollapsed(!collapsed)}
        />
      </div>
      {isMermaid && showDiagram ? (
        <MermaidDiagram code={code} loading={loading} />
      ) : (
        <div
          className={clsx('md-code-block-body', collapsed && 'is-collapsed')}
          onClick={collapsed ? () => setUserCollapsed(false) : undefined}
        >
          <pre dangerouslySetInnerHTML={{ __html: renderedHtml }}></pre>
        </div>
      )}
    </div>
  )
})
