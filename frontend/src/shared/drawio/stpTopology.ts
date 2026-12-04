/**
 * STP 生成树图 → draw.io
 *
 * 每个 VLAN 一个伪端口 chip（节点子单元格），边按 VLAN 着色；
 * 阻塞边虚线，所有连线正交 + 小圆角。
 */

import type { Edge, Node } from '@xyflow/react'
import type { StpNode, StpTopologyData } from '../../types/topology'
import { getNodeColors, vlanColor } from '../constants'
import {
  DrawioBuilder, escapeHtml, edgeStyle, lighten, nodeStyle,
  type Point,
} from './core'

export interface ChipMetrics {
  pad: number
  pitch: number
  chipW: number
  chipH: number
  headerH: number
  nodeH: number
}

export interface StpTopologyExportOptions {
  location: string
  data: StpTopologyData
  nodes: Node[]
  /** 画布基础边（不传 finalEdges，避免带上 VLAN 高亮/淡出） */
  edges: Edge[]
  allVlans: number[]
  chipMetrics: ChipMetrics
  lang?: 'zh' | 'en'
}

const OFFSET_X = 140
const OFFSET_Y = 140

function findChip(node: Node, vlan: number): { idx: number; total: number } | null {
  const n = (node.data as any)?.node as StpNode | undefined
  if (!n || !Array.isArray(n.vlans)) return null
  const idx = n.vlans.findIndex(v => v.vlan === vlan)
  if (idx < 0) return null
  return { idx, total: n.vlans.length }
}

function nodeLabel(node: Node, lang: 'zh' | 'en'): string {
  const n = (node.data as any)?.node as StpNode
  if (!n) return escapeHtml(node.id)
  const isRoot = n.is_root_bridge
  const nameColor = isRoot ? '#B45309' : '#0F172A'
  const lines = [
    `<b style="font-size:13px;color:${nameColor}">${escapeHtml(n.label)}</b>` +
      (isRoot ? ' <span style="font-size:9px;font-weight:700;color:#B45309;border:1px solid #FACC15;background:#FEF9C3;border-radius:3px;padding:1px 4px;">ROOT</span>' : ''),
  ]
  if (n.has_stp_data) {
    lines.push(`<span style="font-size:10px;color:#64748B">${escapeHtml(n.mode)}${n.ip ? ' · ' + escapeHtml(n.ip) : ''}</span>`)
  } else {
    lines.push(`<span style="font-size:10px;color:#94A3B8">${lang === 'zh' ? '无 STP 数据' : 'No STP data'}</span>`)
  }
  return lines.join('<br>')
}

export function stpTopologyToDrawio(opts: StpTopologyExportOptions): string {
  const { location, data, nodes, edges, allVlans, chipMetrics } = opts
  const lang = opts.lang ?? 'zh'
  const { pad, pitch, chipW, chipH, headerH, nodeH } = chipMetrics

  // ── 包围盒 ──
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const n of nodes) {
    const w = Number((n.data as any)?.width ?? 340)
    minX = Math.min(minX, n.position.x)
    minY = Math.min(minY, n.position.y)
    maxX = Math.max(maxX, n.position.x + w)
    maxY = Math.max(maxY, n.position.y + nodeH)
  }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 600; maxY = 400 }
  // 管道/同层绕行 waypoint 计入内容包围盒
  for (const e of edges) {
    const d = (e.data || {}) as any
    if (typeof d.pipeY === 'number') maxY = Math.max(maxY, d.pipeY)
    if (typeof d.corridorY === 'number') maxY = Math.max(maxY, d.corridorY)
  }

  const shiftX = OFFSET_X - minX
  const shiftY = OFFSET_Y - minY
  const legendCols = 6
  const legendRows = Math.max(1, Math.ceil(allVlans.length / legendCols))
  const pageW = Math.max(1100, maxX + shiftX + 100)
  const pageH = Math.max(750, maxY + shiftY + 120 + legendRows * 18)

  const b = new DrawioBuilder({
    name: lang === 'zh' ? `STP 生成树 - ${location}` : `STP Topology - ${location}`,
    contentWidth: pageW,
    contentHeight: pageH,
  })

  const pos = new Map<string, { x: number; y: number; w: number }>()
  for (const n of nodes) {
    pos.set(n.id, {
      x: n.position.x + shiftX,
      y: n.position.y + shiftY,
      w: Number((n.data as any)?.width ?? 340),
    })
  }

  // ── 标题 ──
  const title = lang === 'zh'
    ? `<b style="font-size:18px">STP 生成树 · ${escapeHtml(location)}</b><br><span style="font-size:12px;color:#64748B">${data.summary.node_count} 台交换机 / ${data.summary.edge_count} 条链路 / ${data.summary.vlan_count} 个 VLAN · 导出时间 ${new Date().toLocaleString()}</span>`
    : `<b style="font-size:18px">STP Topology · ${escapeHtml(location)}</b><br><span style="font-size:12px;color:#64748B">${data.summary.node_count} switches / ${data.summary.edge_count} links / ${data.summary.vlan_count} VLANs · Exported ${new Date().toLocaleString()}</span>`
  b.text({
    x: 40, y: 24, width: pageW - 80, height: 56, label: title,
    style: 'text;html=1;align=left;verticalAlign=top;whiteSpace=wrap;fontColor=#0F172A;',
  })

  let noteY = 84
  if (!data.mode_check.consistent) {
    const modes = Object.entries(data.mode_check.modes).map(([k, v]) => `${k}=${v}`).join('，')
    b.text({
      x: 40, y: noteY, width: pageW - 80, height: 22,
      label: `⚠ ${lang === 'zh' ? 'STP 模式不一致' : 'STP mode mismatch'}：${escapeHtml(modes)}`,
      style: 'text;html=1;align=left;verticalAlign=middle;fontSize=12;fontColor=#B45309;',
    })
    noteY += 24
  }
  if (data.root_outside_site) {
    b.text({
      x: 40, y: noteY, width: pageW - 80, height: 22,
      label: `ℹ ${lang === 'zh' ? '根桥在站点外' : 'Root outside site'}：${escapeHtml(data.outside_root_macs.join(', '))}`,
      style: 'text;html=1;align=left;verticalAlign=middle;fontSize=12;fontColor=#0369A1;',
    })
  }

  // ── 边（先画，位于节点下方）──
  for (const e of edges) {
    const sNode = nodes.find(n => n.id === e.source)
    const tNode = nodes.find(n => n.id === e.target)
    if (!sNode || !tNode) continue
    const sp = pos.get(e.source)!
    const tp = pos.get(e.target)!
    const d = (e.data || {}) as any
    const se = d.edge
    if (!se) continue

    const sc = findChip(sNode, Number(se.vlan))
    const tc = findChip(tNode, Number(se.vlan))
    if (!sc || !tc) continue // 节点没有该 VLAN 的 chip，跳过避免悬空边

    const sx = sp.x + pad + sc.idx * pitch + chipW / 2
    const tx = tp.x + pad + tc.idx * pitch + chipW / 2
    const sRatio = (sx - sp.x) / sp.w
    const tRatio = (tx - tp.x) / tp.w
    const sameRow = !!d.sameRow

    const color = vlanColor(Number(se.vlan), allVlans)
    const points: Point[] = []
    if (typeof d.pipeY === 'number') {
      const py = d.pipeY + shiftY
      points.push({ x: sx, y: py }, { x: tx, y: py })
    } else if (typeof d.corridorY === 'number') {
      const cy = d.corridorY + shiftY
      points.push({ x: sx, y: cy }, { x: tx, y: cy })
    }

    b.edge({
      id: b.nextId('e'),
      source: e.source, target: e.target,
      style: edgeStyle({
        stroke: color, width: 2.4,
        dashed: se.forwarding === false,
        startArrow: 'none', endArrow: 'classic',
        exitX: sRatio, exitY: 1,
        entryX: tRatio, entryY: sameRow ? 1 : 0,
      }),
      points: points.length ? points : undefined,
      labels: [{
        value: `V${se.vlan}`,
        position: 'middle',
        offsetY: -10,
        style: `fontColor=${color};fontSize=9;fontFamily=Consolas;`,
      }],
      props: {
        vlan: se.vlan,
        source_port: se.source_port,
        target_port: se.target_port,
        source_role: se.source_role,
        source_state: se.source_state,
        target_role: se.target_role,
        target_state: se.target_state,
        forwarding: se.forwarding,
      },
    })
  }

  // ── 节点 + VLAN chip ──
  for (const n of nodes) {
    const p = pos.get(n.id)!
    const sn = (n.data as any)?.node as StpNode
    if (!sn) continue
    const colors = getNodeColors(sn.tier === 'core' ? 'core-switch' : 'access-switch')
    const isRoot = sn.is_root_bridge
    b.vertex({
      id: n.id,
      x: p.x, y: p.y, width: p.w, height: nodeH,
      label: nodeLabel(n, lang),
      // 顶部对齐：下方要留给 VLAN chip，避免文字压到 chip 行
      style: nodeStyle({
        fill: lighten(isRoot ? '#F59E0B' : colors.glow, 0.88),
        stroke: isRoot ? '#FACC15' : colors.border,
        fontColor: '#0F172A',
      }) + 'verticalAlign=top;spacingTop=6;',
      props: {
        device: sn.label, ip: sn.ip, model: sn.model,
        mode: sn.mode, root: isRoot ? 'yes' : 'no',
        stp_data: sn.has_stp_data ? 'yes' : 'no',
      },
    })

    sn.vlans.forEach((c, idx) => {
      const color = vlanColor(c.vlan, allVlans)
      b.childVertex({
        id: b.nextId('v'), parent: n.id,
        x: pad + idx * pitch, y: headerH - 4,
        width: chipW, height: chipH,
        label: String(c.vlan),
        style: [
          'rounded=1', 'html=1',
          `fillColor=${lighten(color, 0.78)}`,
          `strokeColor=${c.is_root ? '#FACC15' : color}`,
          'strokeWidth=1.5',
          `fontColor=${color}`,
          'fontSize=9', 'align=center', 'verticalAlign=middle',
          c.blocked ? 'dashed=1;dashPattern=3 2' : '',
        ].filter(Boolean).join(';') + ';',
        props: {
          vlan: c.vlan, root: c.is_root ? 'yes' : 'no',
          blocked: c.blocked ? 'yes' : 'no',
          role: c.role, state: c.state, port: c.port ?? '',
        },
      })
    })
  }

  // ── VLAN 图例 ──
  const legendY = pageH - 30 - legendRows * 18
  b.text({
    x: 40, y: legendY - 22, width: 200, height: 20,
    label: lang === 'zh' ? 'VLAN 图例' : 'VLAN Legend',
    style: 'text;html=1;align=left;verticalAlign=middle;fontSize=11;fontStyle=1;fontColor=#475569;',
  })
  allVlans.forEach((v, i) => {
    const col = i % legendCols
    const row = Math.floor(i / legendCols)
    const x = 40 + col * 120
    const y = legendY + row * 18
    const color = vlanColor(v, allVlans)
    b.vertex({
      id: b.nextId('lg'), x, y: y + 3, width: 12, height: 12,
      label: '', style: `rounded=0;fillColor=${lighten(color, 0.78)};strokeColor=${color};strokeWidth=1.5;`,
    })
    b.text({
      x: x + 18, y, width: 100, height: 18,
      label: `VLAN ${v}`, style: 'text;html=1;align=left;verticalAlign=middle;fontSize=10;fontFamily=Consolas;fontColor=#475569;',
    })
  })
  b.text({
    x: 40, y: pageH - 30, width: pageW - 80, height: 20,
    label: `${lang === 'zh' ? '★ 根桥   —— 转发   - - 阻塞' : '★ Root   —— Forwarding   - - Blocking'}`,
    style: 'text;html=1;align=left;verticalAlign=middle;fontSize=10;fontColor=#64748B;',
  })

  return b.xml()
}
