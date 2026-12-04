/**
 * 网络拓扑图 → draw.io
 *
 * 直接使用 ReactFlow 画布上的坐标、尺寸、handle 位置与边数据，
 * 保证导出的图与页面「所见即所得」。所有连线正交 + 小圆角。
 */

import type { Edge, Node } from '@xyflow/react'
import type { LocationTopologyData } from '../../types/topology'
import { getNodeColors } from '../constants'
import {
  DrawioBuilder, escapeHtml, edgeStyle, lighten, nodeStyle,
  type Point,
} from './core'

export interface NodeMeasure {
  width: number
  height: number
}

export interface LocationTopologyExportOptions {
  location: string
  data: LocationTopologyData
  /** 画布当前节点（含用户用方向键移动后的坐标） */
  nodes: Node[]
  /** 画布基础边（不传 finalEdges，避免带上高亮/淡出） */
  edges: Edge[]
  measure: (node: Node) => NodeMeasure
  lang?: 'zh' | 'en'
}

const OFFSET_X = 160
const OFFSET_Y = 120

const TYPE_LABEL: Record<string, { zh: string; en: string }> = {
  'core-switch': { zh: '核心交换机', en: 'Core Switch' },
  'access-switch': { zh: '接入交换机', en: 'Access Switch' },
  router: { zh: '路由器', en: 'Router' },
  firewall: { zh: '防火墙', en: 'Firewall' },
  wireless: { zh: '无线控制器', en: 'Wireless Controller' },
  sdwan: { zh: 'SD-WAN', en: 'SD-WAN' },
  server: { zh: '服务器', en: 'Server' },
  endpoint: { zh: '端点设备', en: 'Endpoint' },
}

const TIER_LABEL: Record<string, { zh: string; en: string }> = {
  wan: { zh: 'WAN 层', en: 'WAN' },
  core: { zh: '核心层', en: 'Core' },
  access: { zh: '接入层', en: 'Access' },
  unknown: { zh: '其他', en: 'Other' },
}

interface Anchor { x: number; y: number }

/** 由 handle id（st-0 / sb-0 / tt-0 / tb-0）计算节点边缘的相对锚点 */
function handleAnchor(node: Node, handleId: string | null | undefined, fallback: 'sb' | 'tt'): Anchor {
  const m = /^(st|sb|tt|tb)-(\d+)$/.exec(handleId || '')
  const side = m?.[1] ?? fallback
  const idx = m ? Number(m[2]) : 0
  const count = Number((node.data as any)?.handles?.[side] ?? 1)
  const ratio = (idx + 1) / (count + 1)
  return { x: ratio, y: side === 'sb' || side === 'tb' ? 1 : 0 }
}

function nodeLabel(n: Node): string {
  const d = n.data as any
  const label = escapeHtml(String(d.label ?? n.id))
  const platform = d.platform ? escapeHtml(String(d.platform)) : ''
  const ip = d.ip ? escapeHtml(String(d.ip)) : ''
  const lines = [`<b style="font-size:14px;color:#0F172A">${label}</b>`]
  if (platform) lines.push(`<span style="font-size:11px;color:#64748B">${platform}</span>`)
  if (ip) lines.push(`<span style="font-size:11px;color:#334155">${ip}</span>`)
  return lines.join('<br>')
}

function edgePortLabel(port: string | undefined, down: boolean | undefined): string | undefined {
  if (!port) return undefined
  const safe = escapeHtml(port)
  return down ? `<font color="#DC2626">✕</font> ${safe}` : safe
}

/** 与 LabeledSmoothstepEdge 一致：行 0=20px，行 1=40px… */
function labelOffsetY(side: string | undefined, row: number | undefined): number {
  const base = 18 + (row || 0) * 16
  return side === 'top' ? -base : base
}

export function locationTopologyToDrawio(opts: LocationTopologyExportOptions): string {
  const { location, data, nodes, edges, measure } = opts
  const lang = opts.lang ?? 'zh'

  // ── 画布包围盒 ──
  const sizes = new Map<string, NodeMeasure>()
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const n of nodes) {
    const s = measure(n)
    sizes.set(n.id, s)
    minX = Math.min(minX, n.position.x)
    minY = Math.min(minY, n.position.y)
    maxX = Math.max(maxX, n.position.x + s.width)
    maxY = Math.max(maxY, n.position.y + s.height)
  }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 400; maxY = 300 }
  // 跨层绕行 waypoint 也要计入内容包围盒，避免缩放后越出页面
  for (const e of edges) {
    const d = (e.data || {}) as any
    if (typeof d.detourX === 'number') maxX = Math.max(maxX, d.detourX)
    if (typeof d.gap1Y === 'number') maxY = Math.max(maxY, d.gap1Y)
    if (typeof d.gap2Y === 'number') maxY = Math.max(maxY, d.gap2Y)
  }

  // 保证左侧有放层级标签的空间
  const shiftX = OFFSET_X - minX
  const shiftY = OFFSET_Y - minY
  const pageW = Math.max(1000, maxX + shiftX + 80)
  const pageH = Math.max(600, maxY + shiftY + 100)

  const b = new DrawioBuilder({
    name: lang === 'zh' ? `网络拓扑图 - ${location}` : `Network Topology - ${location}`,
    contentWidth: pageW,
    contentHeight: pageH,
  })

  const nodePos = new Map<string, { x: number; y: number; w: number; h: number }>()
  for (const n of nodes) {
    const s = sizes.get(n.id)!
    nodePos.set(n.id, { x: n.position.x + shiftX, y: n.position.y + shiftY, w: s.width, h: s.height })
  }

  // ── 标题 ──
  const title = lang === 'zh'
    ? `<b style="font-size:18px">网络拓扑图 · ${escapeHtml(location)}</b><br><span style="font-size:12px;color:#64748B">${data.node_count} 台设备 / ${data.edges.length} 条链路 · 导出时间 ${new Date().toLocaleString()}</span>`
    : `<b style="font-size:18px">Network Topology · ${escapeHtml(location)}</b><br><span style="font-size:12px;color:#64748B">${data.node_count} devices / ${data.edges.length} links · Exported ${new Date().toLocaleString()}</span>`
  b.text({
    x: 40, y: 24, width: pageW - 80, height: 56, label: title,
    style: 'text;html=1;align=left;verticalAlign=top;whiteSpace=wrap;fontColor=#0F172A;',
  })

  if (data.skipped_count > 0) {
    b.text({
      x: 40, y: 82, width: pageW - 80, height: 24,
      label: `⚠ ${data.skipped_count} 台设备无邻居数据：${escapeHtml(data.skipped_devices.join(', '))}`,
      style: 'text;html=1;align=left;verticalAlign=middle;fontColor=#B45309;fontSize=12;',
    })
  }

  // ── 层级背景带 ──
  const tiers = new Map<string, { minX: number; minY: number; maxX: number; maxY: number }>()
  for (const n of nodes) {
    const p = nodePos.get(n.id)!
    const tier = String((n.data as any)?.tier ?? 'unknown')
    const cur = tiers.get(tier) ?? { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    cur.minX = Math.min(cur.minX, p.x)
    cur.minY = Math.min(cur.minY, p.y)
    cur.maxX = Math.max(cur.maxX, p.x + p.w)
    cur.maxY = Math.max(cur.maxY, p.y + p.h)
    tiers.set(tier, cur)
  }
  for (const [tier, band] of tiers) {
    const label = TIER_LABEL[tier]?.[lang] ?? tier
    b.vertex({
      id: b.nextId('band'), x: band.minX - 130, y: band.minY - 18,
      width: band.maxX - band.minX + 160, height: band.maxY - band.minY + 36,
      label: '', style: 'rounded=1;fillColor=#F8FAFC;strokeColor=none;opacity=70;',
    })
    b.text({
      x: band.minX - 122, y: band.minY - 4, width: 110, height: 24,
      label: label, style: 'text;html=1;align=right;verticalAlign=middle;fontSize=12;fontStyle=1;fontColor=#64748B;',
    })
  }

  // ── 边（先画，位于节点下方）──
  for (const e of edges) {
    const sNode = nodes.find(n => n.id === e.source)
    const tNode = nodes.find(n => n.id === e.target)
    if (!sNode || !tNode) continue
    const sp = nodePos.get(e.source)!
    const tp = nodePos.get(e.target)!
    const sa = handleAnchor(sNode, e.sourceHandle, 'sb')
    const ta = handleAnchor(tNode, e.targetHandle, 'tt')

    const stroke = String((e.style?.stroke as string) || '#94A3B8')
    const width = Number(e.style?.strokeWidth ?? 2.5)
    const d = (e.data || {}) as any

    const points: Point[] = []
    if (typeof d.gap1Y === 'number' && typeof d.gap2Y === 'number' && typeof d.detourX === 'number') {
      const g1 = d.gap1Y + shiftY
      const g2 = d.gap2Y + shiftY
      const dx = d.detourX + shiftX
      const sx = sp.x + sp.w * sa.x
      const sy = sp.y + sp.h * sa.y
      const tx = tp.x + tp.w * ta.x
      const ty = tp.y + tp.h * ta.y
      if (sy <= ty) {
        points.push({ x: sx, y: g1 }, { x: dx, y: g1 }, { x: dx, y: g2 }, { x: tx, y: g2 })
      } else {
        points.push({ x: sx, y: g2 }, { x: dx, y: g2 }, { x: dx, y: g1 }, { x: tx, y: g1 })
      }
    }

    const labels = []
    const srcLabel = edgePortLabel(d.srcPort, d.srcPortDown)
    const tgtLabel = edgePortLabel(d.tgtPort, d.tgtPortDown)
    if (srcLabel) labels.push({
      value: srcLabel, position: 'source' as const,
      offsetY: labelOffsetY(d.srcSide, d.srcLabelRow),
    })
    if (tgtLabel) labels.push({
      value: tgtLabel, position: 'target' as const,
      offsetY: labelOffsetY(d.tgtSide, d.tgtLabelRow),
    })

    b.edge({
      id: b.nextId('e'),
      source: e.source, target: e.target,
      style: edgeStyle({
        stroke, width, startArrow: 'classic', endArrow: 'classic',
        exitX: sa.x, exitY: sa.y, entryX: ta.x, entryY: ta.y,
      }),
      points: points.length ? points : undefined,
      labels,
      props: {
        source_port: d.srcPort, target_port: d.tgtPort,
        cross_location: d.crossLocation,
      },
    })
  }

  // ── 节点 ──
  const usedTypes = new Set<string>()
  for (const n of nodes) {
    const p = nodePos.get(n.id)!
    const d = n.data as any
    const displayType = String(d.displayType ?? 'unknown')
    usedTypes.add(displayType)
    const colors = getNodeColors(displayType)
    b.vertex({
      id: n.id,
      x: p.x, y: p.y, width: p.w, height: p.h,
      label: nodeLabel(n),
      style: nodeStyle({
        fill: lighten(colors.glow, 0.86),
        stroke: colors.border,
        fontColor: '#0F172A',
        dashed: d.isLocationDevice === false,
      }),
      props: {
        device: String(d.label ?? n.id),
        model: d.platform, ip: d.ip,
        tier: d.tier, type: displayType,
        external: d.isLocationDevice === false ? 'yes' : 'no',
      },
    })
  }

  // ── 图例 ──
  let legendX = 40
  const legendY = pageH - 42
  for (const type of usedTypes) {
    const colors = getNodeColors(type)
    const meta = TYPE_LABEL[type]
    const label = meta ? meta[lang] : type
    b.vertex({
      id: b.nextId('lg'), x: legendX, y: legendY + 4, width: 14, height: 14,
      label: '', style: `rounded=0;fillColor=${lighten(colors.glow, 0.7)};strokeColor=${colors.border};strokeWidth=2;`,
    })
    b.text({
      x: legendX + 20, y: legendY, width: 120, height: 22,
      label: escapeHtml(label), style: 'text;html=1;align=left;verticalAlign=middle;fontSize=11;fontColor=#475569;',
    })
    legendX += 150
  }
  b.text({
    x: legendX, y: legendY, width: 130, height: 22,
    label: '<font color="#DC2626">✕</font> 端口 DOWN',
    style: 'text;html=1;align=left;verticalAlign=middle;fontSize=11;fontColor=#475569;',
  })

  return b.xml()
}
