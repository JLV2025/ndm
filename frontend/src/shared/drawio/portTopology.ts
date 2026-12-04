/**
 * 端口连接图 → draw.io
 *
 * 使用画布上的交换机/邻居节点坐标与端口位置，连线复用页面上的
 * 水平管道 + 垂直管道走线，全部正交 + 小圆角。
 */

import type { Edge, Node } from '@xyflow/react'
import { getNodeColors } from '../constants'
import {
  DrawioBuilder, escapeHtml, edgeStyle, lighten, nodeStyle,
  type Point,
} from './core'

export interface PortNodeMeasure {
  width: number
  height: number
}

export interface PortTopologyExportOptions {
  deviceName: string
  /** 已应用方向键偏移的节点 */
  nodes: Node[]
  /** 画布基础边（不传 finalEdges） */
  edges: Edge[]
  measure: (node: Node) => PortNodeMeasure
  /** 与画布 getHandleX 一致：返回端口在节点内的 x 像素 */
  portX: (index: number, total: number, nodeW: number) => number
  stackMembers?: string[]
  lang?: 'zh' | 'en'
}

const OFFSET_X = 140
const OFFSET_Y = 140
const PORT_LABEL_W = 32
const PORT_LABEL_H = 16

const TYPE_LABEL: Record<string, { zh: string; en: string }> = {
  'core-switch': { zh: '核心交换机', en: 'Core Switch' },
  'access-switch': { zh: '接入交换机', en: 'Access Switch' },
  router: { zh: '路由器', en: 'Router' },
  firewall: { zh: '防火墙', en: 'Firewall' },
  sdwan: { zh: 'SD-WAN', en: 'SD-WAN' },
  wireless: { zh: '无线控制器', en: 'Wireless Controller' },
  server: { zh: '服务器', en: 'Server' },
  endpoint: { zh: '端点设备', en: 'Endpoint' },
  printer: { zh: '打印机', en: 'Printer' },
}

interface PortHit {
  side: 'top' | 'bottom'
  index: number
  total: number
  id: string
  label: string
}

function findPort(node: Node, handleId: string | null | undefined): PortHit | null {
  const d = node.data as any
  const lists: [('top' | 'bottom'), any[] | undefined][] = [
    ['top', d.topPorts], ['bottom', d.bottomPorts],
  ]
  for (const [side, list] of lists) {
    if (!Array.isArray(list)) continue
    const index = list.findIndex(p => String(p?.id) === String(handleId))
    if (index >= 0) {
      return { side, index, total: list.length, id: String(list[index].id), label: String(list[index].label ?? '') }
    }
  }
  return null
}

function displayTypeOf(node: Node): string {
  const d = node.data as any
  if (node.type === 'switchNode') return String(d.displayType ?? 'access-switch')
  switch (String(d.deviceType ?? 'endpoint')) {
    case 'switch': return 'access-switch'
    case 'core-switch': return 'core-switch'
    case 'router': return 'router'
    case 'firewall': return 'firewall'
    case 'sdwan': return 'sdwan'
    case 'wireless': return 'wireless'
    case 'server':
    case 'esxi': return 'server'
    case 'printer': return 'printer'
    default: return 'endpoint'
  }
}

function nodeLabel(node: Node): string {
  const d = node.data as any
  const name = escapeHtml(String(d.label ?? node.id))
  const count = Number(d.count ?? 0)
  const suffix = count > 1 ? ` <span style="color:#64748B;font-size:11px">×${count}</span>` : ''
  if (node.type === 'switchNode') {
    const lines = [`<b style="font-size:13px;color:#0F172A">${name}</b>`]
    if (d.model) lines.push(`<span style="font-size:11px;color:#64748B">${escapeHtml(String(d.model))}</span>`)
    if (d.ip) lines.push(`<span style="font-size:11px;color:#334155">${escapeHtml(String(d.ip))}</span>`)
    return lines.join('<br>')
  }
  const lines = [`<b style="font-size:13px;color:#0F172A">${name}${suffix}</b>`]
  if (d.compact) return lines[0]
  if (d.model) lines.push(`<span style="font-size:11px;color:#64748B">${escapeHtml(String(d.model))}</span>`)
  if (d.ip) lines.push(`<span style="font-size:11px;color:#334155">${escapeHtml(String(d.ip))}</span>`)
  return lines.join('<br>')
}

export function portTopologyToDrawio(opts: PortTopologyExportOptions): string {
  const { deviceName, nodes, edges, measure, portX } = opts
  const lang = opts.lang ?? 'zh'

  const sizes = new Map<string, PortNodeMeasure>()
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const n of nodes) {
    const s = measure(n)
    sizes.set(n.id, s)
    minX = Math.min(minX, n.position.x)
    minY = Math.min(minY, n.position.y - 30) // 顶部端口标签
    maxX = Math.max(maxX, n.position.x + s.width)
    maxY = Math.max(maxY, n.position.y + s.height + 30)
  }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 600; maxY = 400 }
  // 管道 waypoint 计入内容包围盒
  for (const e of edges) {
    const d = (e.data || {}) as any
    if (Array.isArray(d.horizPipes)) {
      for (const y of d.horizPipes) if (typeof y === 'number') maxY = Math.max(maxY, y)
    }
    if (typeof d.vertPipeX === 'number') maxX = Math.max(maxX, d.vertPipeX)
  }

  const shiftX = OFFSET_X - minX
  const shiftY = OFFSET_Y - minY
  const pageW = Math.max(1100, maxX + shiftX + 80)
  const pageH = Math.max(700, maxY + shiftY + 100)

  const b = new DrawioBuilder({
    name: lang === 'zh' ? `端口连接图 - ${deviceName}` : `Port Topology - ${deviceName}`,
    contentWidth: pageW,
    contentHeight: pageH,
  })

  const pos = new Map<string, { x: number; y: number; w: number; h: number }>()
  for (const n of nodes) {
    const s = sizes.get(n.id)!
    pos.set(n.id, { x: n.position.x + shiftX, y: n.position.y + shiftY, w: s.width, h: s.height })
  }

  // ── 标题 ──
  const stackHint = opts.stackMembers && opts.stackMembers.length > 1
    ? (lang === 'zh' ? ` · 堆叠成员 ${opts.stackMembers.length} 台` : ` · ${opts.stackMembers.length} stack members`)
    : ''
  const title = lang === 'zh'
    ? `<b style="font-size:18px">端口连接图 · ${escapeHtml(deviceName)}</b><br><span style="font-size:12px;color:#64748B">${nodes.length} 个节点 / ${edges.length} 条链路${stackHint} · 导出时间 ${new Date().toLocaleString()}</span>`
    : `<b style="font-size:18px">Port Topology · ${escapeHtml(deviceName)}</b><br><span style="font-size:12px;color:#64748B">${nodes.length} nodes / ${edges.length} links${stackHint} · Exported ${new Date().toLocaleString()}</span>`
  b.text({
    x: 40, y: 24, width: pageW - 80, height: 56, label: title,
    style: 'text;html=1;align=left;verticalAlign=top;whiteSpace=wrap;fontColor=#0F172A;',
  })

  // ── 边（先画，位于节点下方）──
  for (const e of edges) {
    const sNode = nodes.find(n => n.id === e.source)
    const tNode = nodes.find(n => n.id === e.target)
    if (!sNode || !tNode) continue
    const sp = pos.get(e.source)!
    const tp = pos.get(e.target)!
    const d = (e.data || {}) as any

    const sPort = sNode.type === 'switchNode' ? findPort(sNode, e.sourceHandle) : null
    const tPort = tNode.type === 'switchNode' ? findPort(tNode, e.targetHandle) : null

    const sSide: 'top' | 'bottom' = sPort?.side ?? 'bottom'
    const tSide: 'top' | 'bottom' = tPort
      ? tPort.side
      : (e.targetHandle === 'b' ? 'bottom' : 'top')

    const sRatio = sPort
      ? portX(sPort.index, sPort.total, sp.w) / sp.w
      : 0.5
    const tRatio = tPort
      ? portX(tPort.index, tPort.total, tp.w) / tp.w
      : 0.5

    const sx = sp.x + sp.w * sRatio
    const tx = tp.x + tp.w * tRatio

    const points: Point[] = []
    const pipes: number[] | undefined = d.horizPipes
    const vertX = typeof d.vertPipeX === 'number' ? d.vertPipeX + shiftX : undefined
    const si = typeof d.sourcePipeIdx === 'number' ? d.sourcePipeIdx : -1
    const ti = typeof d.targetPipeIdx === 'number' ? d.targetPipeIdx : -1
    // swap=true 时，画布是从高层（target）往低层（source）画的；导出方向固定 source→target，
    // 因此要把两个管道索引对调回来（sourcePipeIdx 是高层管道，targetPipeIdx 是低层管道）。
    const sPipe = d.swap ? ti : si
    const tPipe = d.swap ? si : ti
    if (Array.isArray(pipes) && sPipe >= 0 && tPipe >= 0 && sPipe < pipes.length && tPipe < pipes.length) {
      const spY = pipes[sPipe] + shiftY
      const tpY = pipes[tPipe] + shiftY
      if (sPipe === tPipe) {
        points.push({ x: sx, y: spY }, { x: tx, y: spY })
      } else if (vertX !== undefined) {
        points.push(
          { x: sx, y: spY },
          { x: vertX, y: spY },
          { x: vertX, y: tpY },
          { x: tx, y: tpY },
        )
      }
    }

    const stroke = String((e.style?.stroke as string) || '#94A3B8')
    const width = Number(e.style?.strokeWidth ?? 2.5)
    const labels = d.srcPortDown
      ? [{
        value: '<font color="#DC2626">✕</font>',
        position: 'source' as const,
        offsetY: sSide === 'top' ? -18 : 18,
      }]
      : []

    b.edge({
      id: b.nextId('e'),
      source: e.source, target: e.target,
      style: edgeStyle({
        stroke, width, startArrow: 'none', endArrow: 'classic',
        exitX: sRatio, exitY: sSide === 'top' ? 0 : 1,
        entryX: tRatio, entryY: tSide === 'top' ? 0 : 1,
      }),
      points: points.length ? points : undefined,
      labels,
      props: {
        source_port: sPort?.id ?? (e.sourceHandle || ''),
        target_port: tPort?.id ?? (e.targetHandle || ''),
      },
    })
  }

  // ── 节点 ──
  const usedTypes = new Set<string>()
  for (const n of nodes) {
    const p = pos.get(n.id)!
    const dc = displayTypeOf(n)
    usedTypes.add(dc)
    const colors = getNodeColors(dc)
    const d = n.data as any
    b.vertex({
      id: n.id,
      x: p.x, y: p.y, width: p.w, height: p.h,
      label: nodeLabel(n),
      style: nodeStyle({
        fill: lighten(colors.glow, 0.86),
        stroke: colors.border,
        fontColor: '#0F172A',
      }),
      props: {
        device: String(d.label ?? n.id),
        model: d.model, ip: d.ip,
        type: dc,
        endpoint_count: d.count,
      },
    })

    // 端口号作为子单元格，贴在节点上/下边缘
    if (n.type === 'switchNode') {
      const addPorts = (list: any[] | undefined, side: 'top' | 'bottom') => {
        if (!Array.isArray(list)) return
        list.forEach((p2, index) => {
          const x = portX(index, list.length, p.w) - PORT_LABEL_W / 2
          const y = side === 'top' ? -18 : p.h + 2
          b.childVertex({
            id: b.nextId('pt'), parent: n.id,
            x, y, width: PORT_LABEL_W, height: PORT_LABEL_H,
            label: escapeHtml(String(p2?.label ?? '')),
            style: 'text;html=1;align=center;verticalAlign=middle;fontSize=9;fontFamily=Consolas;fontColor=#475569;',
            props: { port: String(p2?.id ?? ''), side },
          })
        })
      }
      addPorts(d.topPorts, 'top')
      addPorts(d.bottomPorts, 'bottom')
    }
  }

  // ── 图例 ──
  let legendX = 40
  const legendY = pageH - 42
  for (const type of usedTypes) {
    const colors = getNodeColors(type)
    const label = TYPE_LABEL[type]?.[lang] ?? type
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
