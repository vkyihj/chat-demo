import { translate } from '../../i18n/index.js'
import { createId } from '../../utils/id.js'
import { ApiError } from '../api/client.js'
import { classifyApiError } from '../api/errors.js'
import type {
  ImageSearchRegion,
  ImageSearchRequest,
  ImageSearchResult,
  ImageSearchType,
} from '../api/imageSearch.js'
import type { ImageSearchRecord } from './types.js'

/** Search API 对单张查询图片的解码后上限：32 MiB */
export const MAX_SEARCH_IMAGE_BYTES = 32 * 1024 * 1024
/** 每次请求的返回条数：官方默认 10，范围 1–50 */
export const IMAGE_SEARCH_COUNT = 10
/** 记录里保存的查询图片缩略图长边（像素） */
const THUMBNAIL_EDGE = 160

/** 读取图片为纯 Base64：Search API 的 image.base64 不接受 data: 前缀 */
export const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image'))
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result : ''
      const comma = value.indexOf(',')
      resolve(comma >= 0 ? value.slice(comma + 1) : '')
    }
    reader.readAsDataURL(blob)
  })

/** 生成查询图片的小缩略图（data URL），用于历史记录展示；失败时返回 undefined，不影响搜索 */
export const createSearchThumbnail = async (blob: Blob): Promise<string | undefined> => {
  const url = URL.createObjectURL(blob)
  const image = new Image()
  try {
    image.src = url
    await image.decode()
    const scale = Math.min(1, THUMBNAIL_EDGE / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    try {
      const context = canvas.getContext('2d')
      if (!context) {
        return undefined
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/jpeg', 0.8)
    } finally {
      canvas.width = canvas.height = 0
    }
  } catch {
    return undefined
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 区域框选的四个相对坐标字段与文本形态；界面用文本保存输入中的原始内容 */
export const REGION_FIELDS = ['x_min', 'y_min', 'x_max', 'y_max'] as const
export type RegionField = (typeof REGION_FIELDS)[number]
export type RegionRect = Record<RegionField, number>
export type RegionTexts = Record<RegionField, string>

export const EMPTY_REGION_TEXTS: RegionTexts = { x_min: '', y_min: '', x_max: '', y_max: '' }

/** 改写坐标输入时去掉多余的尾零，最多保留三位小数 */
const formatCoordinate = (value: number) => value.toFixed(3).replace(/\.?0+$/, '') || '0'

/** 把框选得到的区域转成输入框文本 */
export const regionToTexts = (region: RegionRect): RegionTexts => ({
  x_min: formatCoordinate(region.x_min),
  y_min: formatCoordinate(region.y_min),
  x_max: formatCoordinate(region.x_max),
  y_max: formatCoordinate(region.y_max),
})

/**
 * 校验输入的相对坐标：全部留空表示不限定区域（整图搜索）；
 * 非空时四项都必须是 0–1 之间的数字，且 x_min < x_max、y_min < y_max。
 */
export const parseRegionTexts = (
  texts: RegionTexts
): { region: RegionRect | null; invalid: boolean } => {
  const values = REGION_FIELDS.map((field) => texts[field].trim())
  if (values.every((value) => value === '')) {
    return { region: null, invalid: false }
  }
  const numbers = values.map((value) => (value === '' ? Number.NaN : Number(value)))
  if (numbers.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    return { region: null, invalid: true }
  }
  const [x_min, y_min, x_max, y_max] = numbers as [number, number, number, number]
  if (x_max <= x_min || y_max <= y_min) {
    return { region: null, invalid: true }
  }
  return { region: { x_min, y_min, x_max, y_max }, invalid: false }
}

/** 为一次成功的图片搜索生成可展示、可持久化的记录 */
export const createImageSearchRecord = (input: {
  type: ImageSearchType
  query: string
  queryImage?: string
  region?: ImageSearchRegion
  results: ImageSearchResult[]
}): ImageSearchRecord => ({
  id: createId(),
  createdAt: Date.now(),
  type: input.type,
  query: input.query,
  ...(input.queryImage ? { queryImage: input.queryImage } : {}),
  ...(input.region ? { region: input.region } : {}),
  results: input.results,
})

/** 组装 Search API 请求体：固定条数并要求返回图文正文 */
export const toImageSearchRequest = (input: {
  type: ImageSearchType
  query: string
  base64?: string
  region?: ImageSearchRegion | null
}): ImageSearchRequest => {
  const query = input.query.trim()
  if (input.type === 'text_to_image' || !input.base64) {
    return { type: 'text_to_image', query, count: IMAGE_SEARCH_COUNT, need_content: true }
  }
  return {
    type: 'image_to_image',
    image: { base64: input.base64, ...(input.region ? { region: input.region } : {}) },
    ...(query ? { query } : {}),
    count: IMAGE_SEARCH_COUNT,
    need_content: true,
  }
}

/** 搜索失败的提示：鉴权、余额、限流、繁忙、网络给出固定文案，其余展示服务端原文 */
export const describeImageSearchError = (error: unknown): string => {
  switch (classifyApiError(error)) {
    case 'unauthorized':
      return translate('replyInvalidApiKey')
    case 'insufficientBalance':
      return translate('replyInsufficientBalance')
    case 'rateLimited':
      return translate('replyRateLimited')
    case 'serverBusy':
      return translate('imageSearchServerBusy')
    case 'network':
      return translate('commonNetworkErrorToast')
    default:
      break
  }
  if (error instanceof ApiError && error.kind === 'protocol') {
    return translate('imageSearchBadResponse')
  }
  const message =
    error instanceof ApiError
      ? error.message
      : error instanceof Error
        ? error.message
        : String(error)
  return translate('imageSearchFailed', { error: message })
}
