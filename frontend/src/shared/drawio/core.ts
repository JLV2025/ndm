/**
 * draw.io (.drawio) XML 生成核心
 *
 * 文件结构：mxfile → diagram → mxGraphModel → root → mxCell
 * 说明：不压缩 XML，方便在 Git 中 diff；所有连线统一正交路由 + 小圆角。
 */

export interface Point {
  x: number
  y: number
}

/** draw.io 内置页面尺寸（100% scale，约 96 DPI） */
export const A4_LANDSCAPE_WIDTH = 1169
export const A4_LANDSCAPE_HEIGHT = 827
export const A4_PORTRAIT_WIDTH = 827
export const A4_PORTRAIT_HEIGHT = 1169
const DEFAULT_PAGE_MARGIN = 30

export type EdgeLabelPosition = 'source' | 'target' | 'middle'

export interface EdgeLabelSpec {
  /** 标签内容，可含已转义的 HTML（调用方负责文本转义） */
  value: string
  position: EdgeLabelPosition
  offsetX?: number
  offsetY?: number
  /** 追加到默认 edgeLabel 样式后的额外样式 */
  style?: string
}

export interface VertexOptions {
  id: string
  x: number
  y: number
  width: number
  height: number
  label: string
  style: string
  /** 写入 <object> 的自定义属性，便于在 draw.io 中检索 */
  props?: Record<string, string | number | boolean | undefined>
}

export interface EdgeOptions {
  id: string
  source: string
  target: string
  style: string
  points?: Point[]
  labels?: EdgeLabelSpec[]
  props?: Record<string, string | number | boolean | undefined>
}

export interface TextOptions {
  id?: string
  x: number
  y: number
  width: number
  height: number
  label: string
  style: string
  props?: Record<string, string | number | boolean | undefined>
}

/** XML 属性/文本转义 */
export function escapeXml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** HTML 文本转义（用于放进 draw.io 的 HTML 标签） */
export function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 数字保留 2 位小数，避免 XML 过长 */
function num(v: number): string {
  return String(Math.round(v * 100) / 100)
}

/** 按比例向白色混合，生成浅色填充 */
export function lighten(hex: string, ratio: number): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!m) return hex
  const n = parseInt(m[1], 16)
  const blend = (c: number) => Math.round(c + (255 - c) * ratio)
  const r = blend((n >> 16) & 0xff)
  const g = blend((n >> 8) & 0xff)
  const b = blend(n & 0xff)
  return `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}

/** 正交连线统一样式：横平竖直 + 小圆角 */
export function edgeStyle(opts: {
  stroke: string
  width?: number
  dashed?: boolean
  startArrow?: 'classic' | 'none'
  endArrow?: 'classic' | 'none'
  /** 固定出线/入线锚点（0..1，节点相对坐标） */
  exitX?: number
  exitY?: number
  entryX?: number
  entryY?: number
}): string {
  const start = opts.startArrow ?? 'none'
  const end = opts.endArrow ?? 'classic'
  const parts = [
    'edgeStyle=orthogonalEdgeStyle',
    'rounded=1',
    'arcSize=12',
    'orthogonalLoop=1',
    'jettySize=auto',
    'html=1',
    'exitPerimeter=0',
    'entryPerimeter=0',
    `strokeColor=${opts.stroke}`,
    `strokeWidth=${opts.width ?? 2.5}`,
    `startArrow=${start}`,
    `startFill=${start === 'none' ? 0 : 1}`,
    `endArrow=${end}`,
    `endFill=${end === 'none' ? 0 : 1}`,
  ]
  if (opts.exitX !== undefined) parts.push(`exitX=${num(opts.exitX)}`)
  if (opts.exitY !== undefined) parts.push(`exitY=${num(opts.exitY)}`)
  if (opts.entryX !== undefined) parts.push(`entryX=${num(opts.entryX)}`)
  if (opts.entryY !== undefined) parts.push(`entryY=${num(opts.entryY)}`)
  if (opts.dashed) parts.push('dashed=1', 'dashPattern=7 5')
  return parts.join(';') + ';'
}

/** 节点卡片样式：白底浅色填充 + 类型色边框 */
export function nodeStyle(opts: {
  fill: string
  stroke: string
  fontColor: string
  dashed?: boolean
}): string {
  const parts = [
    'rounded=1',
    'whiteSpace=wrap',
    'html=1',
    `fillColor=${opts.fill}`,
    `strokeColor=${opts.stroke}`,
    'strokeWidth=2',
    `fontColor=${opts.fontColor}`,
    'align=left',
    'verticalAlign=middle',
    'spacingLeft=12',
    'spacingRight=10',
    'arcSize=10',
  ]
  if (opts.dashed) parts.push('dashed=1', 'dashPattern=6 4')
  return parts.join(';') + ';'
}

function propsAttrs(props?: Record<string, string | number | boolean | undefined>): string {
  if (!props) return ''
  return Object.entries(props)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`)
    .join('')
}

export class DrawioBuilder {
  readonly name: string
  readonly pageWidth: number
  readonly pageHeight: number
  readonly orientation: 'landscape' | 'portrait'
  /** 内容 → A4 的等比缩放；内容小于纸张时为 1 */
  readonly scale: number
  readonly offsetX: number
  readonly offsetY: number
  private cells: string[] = []
  private counter = 0

  constructor(opts: {
    name: string
    /** 内容逻辑尺寸（画布包围盒 + 内边距）；不传则等于纸张尺寸 */
    contentWidth?: number
    contentHeight?: number
    /** 纸张尺寸；不传时按内容长宽比自动选 A4 横向或纵向 */
    pageWidth?: number
    pageHeight?: number
    margin?: number
  }) {
    this.name = opts.name
    const contentW = Math.max(1, opts.contentWidth ?? A4_LANDSCAPE_WIDTH)
    const contentH = Math.max(1, opts.contentHeight ?? A4_LANDSCAPE_HEIGHT)
    // 宽 ≥ 高 → 横向；高 > 宽 → 纵向。这正是两种 A4 方向里缩放比例更大的选择。
    const autoLandscape = contentW >= contentH
    this.pageWidth = opts.pageWidth ?? (autoLandscape ? A4_LANDSCAPE_WIDTH : A4_PORTRAIT_WIDTH)
    this.pageHeight = opts.pageHeight ?? (autoLandscape ? A4_LANDSCAPE_HEIGHT : A4_PORTRAIT_HEIGHT)
    this.orientation = this.pageWidth >= this.pageHeight ? 'landscape' : 'portrait'

    const margin = opts.margin ?? DEFAULT_PAGE_MARGIN
    const innerW = Math.max(1, this.pageWidth - margin * 2)
    const innerH = Math.max(1, this.pageHeight - margin * 2)
    this.scale = Math.min(innerW / contentW, innerH / contentH, 1)
    // 内容整体居中
    this.offsetX = (this.pageWidth - contentW * this.scale) / 2
    this.offsetY = (this.pageHeight - contentH * this.scale) / 2
  }

  /** 生成唯一、安全的单元格 ID */
  nextId(prefix = 'c'): string {
    this.counter += 1
    return `${prefix}${this.counter}`
  }

  private sx(v: number): number { return this.offsetX + v * this.scale }
  private sy(v: number): number { return this.offsetY + v * this.scale }
  private sw(v: number): number { return v * this.scale }

  /** 样式中的像素尺寸（字体、间距、线宽、圆角、虚线）随整体缩放 */
  private scaleStyle(style: string): string {
    if (this.scale === 1) return style
    return style
      .replace(/\b(fontSize|spacingLeft|spacingRight|spacingTop|spacingBottom|strokeWidth|arcSize|startSize|endSize)=(-?\d+(?:\.\d+)?)/g, (_m, key, value) => {
        const n = Number(value)
        const scaled = key === 'fontSize' ? Math.max(6, n * this.scale) : Math.max(0.5, n * this.scale)
        return `${key}=${Math.round(scaled * 10) / 10}`
      })
      .replace(/\bdashPattern=([\d.]+)\s+([\d.]+)/g, (_m, a, b) => {
        const sa = Math.max(0.5, Number(a) * this.scale)
        const sb = Math.max(0.5, Number(b) * this.scale)
        return `dashPattern=${Math.round(sa * 10) / 10} ${Math.round(sb * 10) / 10}`
      })
  }

  /** HTML 标签里的 font-size 同步缩放 */
  private scaleLabel(label: string): string {
    if (this.scale === 1) return label
    return label.replace(/font-size:\s*(\d+(?:\.\d+)?)px/g, (_m, value) => {
      const scaled = Math.max(6, Number(value) * this.scale)
      return `font-size:${Math.round(scaled * 10) / 10}px`
    })
  }

  vertex(opts: VertexOptions): string {
    const geometry = `<mxGeometry x="${num(this.sx(opts.x))}" y="${num(this.sy(opts.y))}" width="${num(this.sw(opts.width))}" height="${num(this.sw(opts.height))}" as="geometry"/>`
    const style = this.scaleStyle(opts.style)
    const label = this.scaleLabel(opts.label)
    if (opts.props && Object.keys(opts.props).length > 0) {
      const inner = `<mxCell style="${escapeXml(style)}" vertex="1" parent="1">${geometry}</mxCell>`
      this.cells.push(`<object id="${escapeXml(opts.id)}" label="${escapeXml(label)}"${propsAttrs(opts.props)}>${inner}</object>`)
    } else {
      this.cells.push(`<mxCell id="${escapeXml(opts.id)}" value="${escapeXml(label)}" style="${escapeXml(style)}" vertex="1" parent="1">${geometry}</mxCell>`)
    }
    return opts.id
  }

  /** 子单元格（坐标相对父节点，可随父节点移动） */
  childVertex(opts: VertexOptions & { parent: string }): string {
    const geometry = `<mxGeometry x="${num(this.sw(opts.x))}" y="${num(this.sw(opts.y))}" width="${num(this.sw(opts.width))}" height="${num(this.sw(opts.height))}" as="geometry"/>`
    const style = this.scaleStyle(opts.style)
    const label = this.scaleLabel(opts.label)
    if (opts.props && Object.keys(opts.props).length > 0) {
      const inner = `<mxCell style="${escapeXml(style)}" vertex="1" parent="${escapeXml(opts.parent)}">${geometry}</mxCell>`
      this.cells.push(`<object id="${escapeXml(opts.id)}" label="${escapeXml(label)}"${propsAttrs(opts.props)}>${inner}</object>`)
    } else {
      this.cells.push(`<mxCell id="${escapeXml(opts.id)}" value="${escapeXml(label)}" style="${escapeXml(style)}" vertex="1" parent="${escapeXml(opts.parent)}">${geometry}</mxCell>`)
    }
    return opts.id
  }

  edge(opts: EdgeOptions): string {
    const points = opts.points && opts.points.length > 0
      ? `<Array as="points">${opts.points.map(p => `<mxPoint x="${num(this.sx(p.x))}" y="${num(this.sy(p.y))}"/>`).join('')}</Array>`
      : ''
    const style = this.scaleStyle(opts.style)
    const inner = `<mxCell style="${escapeXml(style)}" edge="1" parent="1" source="${escapeXml(opts.source)}" target="${escapeXml(opts.target)}"><mxGeometry relative="1" as="geometry">${points}</mxGeometry></mxCell>`
    if (opts.props && Object.keys(opts.props).length > 0) {
      this.cells.push(`<object id="${escapeXml(opts.id)}" label=""${propsAttrs(opts.props)}>${inner}</object>`)
    } else {
      this.cells.push(`<mxCell id="${escapeXml(opts.id)}" style="${escapeXml(style)}" edge="1" parent="1" source="${escapeXml(opts.source)}" target="${escapeXml(opts.target)}"><mxGeometry relative="1" as="geometry">${points}</mxGeometry></mxCell>`)
    }
    // 边标签：作为边的子单元格，x=0 靠源端、x=1 靠目标端
    ;(opts.labels ?? []).forEach((label, i) => {
      const x = label.position === 'source' ? 0 : label.position === 'target' ? 1 : 0.5
      const labelStyle = [
        'edgeLabel',
        'html=1',
        'align=center',
        'verticalAlign=middle',
        'resizable=0',
        'points=[]',
        'labelBackgroundColor=#FFFFFF',
        'fontFamily=Consolas',
        'fontSize=11',
        'fontColor=#1E293B',
        label.style ?? '',
      ].filter(Boolean).join(';') + ';'
      const geometry = `<mxGeometry x="${x}" relative="1" as="geometry"><mxPoint x="${num(this.sw(label.offsetX ?? 0))}" y="${num(this.sw(label.offsetY ?? 0))}" as="offset"/></mxGeometry>`
      this.cells.push(`<mxCell id="${escapeXml(opts.id)}-l${i}" value="${escapeXml(this.scaleLabel(label.value))}" style="${escapeXml(this.scaleStyle(labelStyle))}" vertex="1" connectable="0" parent="${escapeXml(opts.id)}">${geometry}</mxCell>`)
    })
    return opts.id
  }

  text(opts: TextOptions): string {
    const id = opts.id ?? this.nextId('t')
    const geometry = `<mxGeometry x="${num(this.sx(opts.x))}" y="${num(this.sy(opts.y))}" width="${num(this.sw(opts.width))}" height="${num(this.sw(opts.height))}" as="geometry"/>`
    const style = this.scaleStyle(opts.style)
    const label = this.scaleLabel(opts.label)
    if (opts.props && Object.keys(opts.props).length > 0) {
      const inner = `<mxCell style="${escapeXml(style)}" vertex="1" parent="1">${geometry}</mxCell>`
      this.cells.push(`<object id="${escapeXml(id)}" label="${escapeXml(label)}"${propsAttrs(opts.props)}>${inner}</object>`)
    } else {
      this.cells.push(`<mxCell id="${escapeXml(id)}" value="${escapeXml(label)}" style="${escapeXml(style)}" vertex="1" parent="1">${geometry}</mxCell>`)
    }
    return id
  }

  /** 追加一段原始 XML（用于子单元格，例如 STP 的 VLAN chip） */
  raw(xml: string): void {
    this.cells.push(xml)
  }

  xml(): string {
    const modified = new Date().toISOString()
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<mxfile host="NDM" modified="${modified}" agent="NDM Topology Exporter" version="24.7.17" type="device">`,
      `  <diagram id="ndm-drawio" name="${escapeXml(this.name)}">`,
      `    <mxGraphModel dx="${num(this.pageWidth)}" dy="${num(this.pageHeight)}" grid="0" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${num(this.pageWidth)}" pageHeight="${num(this.pageHeight)}" math="0" shadow="0">`,
      '      <root>',
      '        <mxCell id="0"/>',
      '        <mxCell id="1" parent="0"/>',
      ...this.cells.map(c => `        ${c}`),
      '      </root>',
      '    </mxGraphModel>',
      '  </diagram>',
      '</mxfile>',
    ].join('\n')
  }
}

/** 触发浏览器下载 .drawio 文件 */
export function downloadDrawio(xml: string, filename: string): void {
  const blob = new Blob([xml], { type: 'application/vnd.jgraph.mxfile' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.download = filename
  a.href = url
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }, 1000)
}

/** 导出文件名用的日期戳 YYYYMMDD */
export function dateStamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}
