/**
 * Search API（POST /v1/tools/search）的图片搜索客户端。
 * 文档：https://api-docs.deepseek.com/zh-cn/guides/search/
 * 与 Messages API 的服务端工具不同，这里是浏览器直连的原始 JSON 接口，按成功请求次数计费。
 */
import { ApiError, API_ORIGIN, request } from './client.js'

/** 图片搜索类型：以文搜图或是以图搜图 */
export type ImageSearchType = 'text_to_image' | 'image_to_image'

/** 以图搜图时只搜索图片中的一块区域，使用相对坐标 [0, 1]；缺省字段按 0 或 1 处理 */
export type ImageSearchRegion = {
  x_min?: number
  y_min?: number
  x_max?: number
  y_max?: number
}

export type ImageSearchRequest =
  | { type: 'text_to_image'; query: string; count?: number; need_content?: boolean }
  | {
      type: 'image_to_image'
      /** 查询图片：纯 Base64（不带 data: 前缀），可附带要搜索的区域 */
      image: { base64: string; region?: ImageSearchRegion }
      /** 可选的辅助检索文本 */
      query?: string
      count?: number
      need_content?: boolean
    }

export type ImageSearchHitImage = {
  /** 网页中最匹配图片的原图地址，可能缺省 */
  originurl?: string
  image_alt?: string
  /** 原图的临时链接（有效期 7 天），不可用时为 null */
  url: string | null
  /** 缩略图的临时链接，不可用时为 null */
  thumbnail_url: string | null
}

export type ImageSearchContentItem =
  | { type: 'text'; text: string }
  | { type: 'image'; img_url: string; img_alt?: string }

/** 一条图片搜索结果：命中图片与所在来源页的文字信息 */
export type ImageSearchResult = {
  image?: ImageSearchHitImage
  title: string
  /** 图片所在来源页的链接 */
  url: string
  snippet: string
  /** 图文正文；need_content 为 true 时返回，文字与图片按原顺序排列 */
  content: ImageSearchContentItem[]
  site_name: string | null
  site_icon: string | null
  date: string | null
}

export type ImageSearchResponse = {
  type: ImageSearchType
  results: ImageSearchResult[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const optionalString = (value: unknown) => (typeof value === 'string' ? value : undefined)
const stringOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

const parseImage = (value: unknown): ImageSearchHitImage | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const originurl = optionalString(value.originurl)
  const imageAlt = optionalString(value.image_alt)
  return {
    ...(originurl === undefined ? {} : { originurl }),
    ...(imageAlt === undefined ? {} : { image_alt: imageAlt }),
    url: stringOrNull(value.url),
    thumbnail_url: stringOrNull(value.thumbnail_url),
  }
}

const parseContent = (value: unknown): ImageSearchContentItem[] => {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((item): ImageSearchContentItem[] => {
    if (!isRecord(item)) {
      return []
    }
    if (item.type === 'text' && typeof item.text === 'string') {
      return [{ type: 'text', text: item.text }]
    }
    if (item.type === 'image' && typeof item.img_url === 'string') {
      const alt = optionalString(item.img_alt)
      return [
        { type: 'image', img_url: item.img_url, ...(alt === undefined ? {} : { img_alt: alt }) },
      ]
    }
    return []
  })
}

const parseResult = (value: unknown): ImageSearchResult | null => {
  if (!isRecord(value) || typeof value.url !== 'string' || typeof value.title !== 'string') {
    return null
  }
  return {
    image: parseImage(value.image),
    title: value.title,
    url: value.url,
    snippet: typeof value.snippet === 'string' ? value.snippet : '',
    content: parseContent(value.content),
    site_name: stringOrNull(value.site_name),
    site_icon: stringOrNull(value.site_icon),
    date: stringOrNull(value.date),
  }
}

/** 校验并提取本应用展示所需字段；无法识别的内容直接丢弃 */
export const parseImageSearchResponse = (value: unknown): ImageSearchResponse => {
  if (
    !isRecord(value) ||
    !Array.isArray(value.results) ||
    (value.type !== 'text_to_image' && value.type !== 'image_to_image')
  ) {
    throw new ApiError('protocol', 'Invalid image search response')
  }
  return {
    type: value.type,
    results: value.results.flatMap((item) => {
      const result = parseResult(item)
      return result ? [result] : []
    }),
  }
}

/**
 * 调用 Search API 的图片搜索。请求失败（含 402、429、5xx）时抛出 ApiError，
 * 文案取服务端返回的 message；请求成功但没有结果时返回空数组。
 */
export const searchImages = async (
  apiKey: string,
  body: ImageSearchRequest,
  signal?: AbortSignal
): Promise<ImageSearchResult[]> => {
  const response = await request(`${API_ORIGIN}/v1/tools/search`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  const payload: unknown = await response.json().catch(() => null)
  return parseImageSearchResponse(payload).results
}
