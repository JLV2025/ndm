import { describe, expect, it } from 'vitest'
import {
  DrawioBuilder,
  edgeStyle,
  escapeXml,
  lighten,
} from '../shared/drawio/core'
import { locationTopologyToDrawio } from '../shared/drawio/locationTopology'
import { portTopologyToDrawio } from '../shared/drawio/portTopology'
import { stpTopologyToDrawio } from '../shared/drawio/stpTopology'
import type { LocationTopologyData, StpTopologyData } from '../types/topology'

/** 解析生成的 XML，并返回全部 mxCell */
function parseCells(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const parserError = doc.querySelector('parsererror')
  expect(parserError).toBeNull()
  // 带自定义属性的单元格是 <object> 包裹，label 在 object 上
  return { doc, cells: Array.from(doc.querySelectorAll('mxCell, object')) }
}

/** 取出一个 mxCell 的几何点（waypoint） */
function edgePoints(cell: Element): { x: number; y: number }[] {
  return Array.from(cell.querySelectorAll('mxPoint'))
    .filter(p => p.getAttribute('as') !== 'offset')
    .map(p => ({ x: Number(p.getAttribute('x')), y: Number(p.getAttribute('y')) }))
}

/** 页面必须是 A4（横或纵），且所有顶层图形/waypoint 不越界 */
function expectWithinA4(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  expect(doc.querySelector('parsererror')).toBeNull()
  const model = doc.querySelector('mxGraphModel')!
  const pageW = Number(model.getAttribute('pageWidth'))
  const pageH = Number(model.getAttribute('pageHeight'))
  expect([[1169, 827], [827, 1169]]).toContainEqual([pageW, pageH])

  for (const cell of Array.from(doc.querySelectorAll('mxCell[vertex="1"][parent="1"]'))) {
    const g = cell.querySelector('mxGeometry')!
    const x = Number(g.getAttribute('x'))
    const y = Number(g.getAttribute('y'))
    const w = Number(g.getAttribute('width'))
    const h = Number(g.getAttribute('height'))
    expect(x).toBeGreaterThanOrEqual(-0.01)
    expect(y).toBeGreaterThanOrEqual(-0.01)
    expect(x + w).toBeLessThanOrEqual(pageW + 0.01)
    expect(y + h).toBeLessThanOrEqual(pageH + 0.01)
  }

  for (const pt of Array.from(doc.querySelectorAll('mxCell[edge="1"] mxPoint'))) {
    if (pt.getAttribute('as') === 'offset') continue
    const x = Number(pt.getAttribute('x'))
    const y = Number(pt.getAttribute('y'))
    expect(x).toBeGreaterThanOrEqual(-0.01)
    expect(y).toBeGreaterThanOrEqual(-0.01)
    expect(x).toBeLessThanOrEqual(pageW + 0.01)
    expect(y).toBeLessThanOrEqual(pageH + 0.01)
  }
}

describe('draw.io 核心 XML', () => {
  it('转义 XML 特殊字符', () => {
    expect(escapeXml('a&b<c>"d\'')).toBe('a&amp;b&lt;c&gt;&quot;d&apos;')
  })

  it('把黑色按比例提亮为灰色', () => {
    expect(lighten('#000000', 0.5)).toBe('#808080')
    expect(lighten('#3B82F6', 0)).toBe('#3B82F6')
  })

  it('生成正交连线样式，虚线/箭头按参数生效', () => {
    const style = edgeStyle({
      stroke: '#3B82F6', width: 2.5, dashed: true,
      startArrow: 'classic', endArrow: 'classic',
    })
    expect(style).toContain('edgeStyle=orthogonalEdgeStyle')
    expect(style).toContain('rounded=1')
    expect(style).toContain('dashed=1')
    expect(style).toContain('startArrow=classic')
    expect(style).toContain('endArrow=classic')
    expect(style).toContain('strokeColor=#3B82F6')
  })

  it('默认按 A4 横向适配：等比缩放并居中', () => {
    const b = new DrawioBuilder({ name: 'A4', contentWidth: 2000, contentHeight: 1000 })
    b.vertex({
      id: 'n1', x: 0, y: 0, width: 100, height: 50,
      label: '<b style="font-size:20px">X</b>',
      style: 'rounded=1;fontSize=20;strokeWidth=2;',
    })
    const xml = b.xml()
    expect(xml).toContain('pageWidth="1169"')
    expect(xml).toContain('pageHeight="827"')
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    const g = doc.querySelector('mxGeometry')!
    const x = Number(g.getAttribute('x'))
    const y = Number(g.getAttribute('y'))
    const w = Number(g.getAttribute('width'))
    const h = Number(g.getAttribute('height'))
    // 内容 2000×1000、边距 30 → scale=1109/2000=0.5545，整体居中
    expect(w).toBeCloseTo(55.45, 1)
    expect(h).toBeCloseTo(27.73, 1)
    expect(x).toBeCloseTo(30, 1)
    expect(y).toBeCloseTo(136.25, 1)
    expect(x + w).toBeLessThanOrEqual(1169)
    expect(y + h).toBeLessThanOrEqual(827)
    expect(xml).toContain('font-size:11.1px')
  })

  it('内容偏高时自动选 A4 纵向并居中', () => {
    const b = new DrawioBuilder({ name: 'A4P', contentWidth: 600, contentHeight: 1200 })
    b.vertex({ id: 'n1', x: 0, y: 0, width: 100, height: 50, label: 'X', style: 'rounded=1;' })
    const xml = b.xml()
    expect(xml).toContain('pageWidth="827"')
    expect(xml).toContain('pageHeight="1169"')
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    const g = doc.querySelector('mxGeometry')!
    const x = Number(g.getAttribute('x'))
    const y = Number(g.getAttribute('y'))
    const w = Number(g.getAttribute('width'))
    const h = Number(g.getAttribute('height'))
    // 内容 600×1200、边距 30 → scale=1109/1200=0.9242，整体居中
    expect(w).toBeCloseTo(92.42, 1)
    expect(h).toBeCloseTo(46.21, 1)
    expect(x).toBeCloseTo(136.25, 1)
    expect(y).toBeCloseTo(30, 1)
    expect(x + w).toBeLessThanOrEqual(827)
    expect(y + h).toBeLessThanOrEqual(1169)
  })

  it('生成完整的 mxfile 结构、自定义属性和边标签', () => {
    const b = new DrawioBuilder({ name: '测试图', contentWidth: 800, contentHeight: 600 })
    const n1 = b.vertex({
      id: 'n1', x: 10, y: 20, width: 160, height: 80,
      label: '<b>SW&lt;01&gt;</b>', style: 'rounded=1;html=1;',
      props: { device: 'SW<01>', ip: '10.0.0.1' },
    })
    const n2 = b.vertex({
      id: 'n2', x: 300, y: 20, width: 160, height: 80,
      label: 'SW02', style: 'rounded=1;html=1;',
    })
    b.edge({
      id: 'e1', source: n1, target: n2,
      style: edgeStyle({ stroke: '#3B82F6' }),
      points: [{ x: 90, y: 160 }, { x: 380, y: 160 }],
      labels: [{ value: 'Gi1/0/1', position: 'source', offsetY: 16 }],
      props: { source_port: 'Gi1/0/1' },
    })
    const xml = b.xml()
    expect(xml).toContain('<mxfile')
    expect(xml).toContain('<diagram')
    expect(xml).toContain('<mxGraphModel')
    expect(xml).toContain('<mxCell id="0"')
    expect(xml).toContain('<mxCell id="1" parent="0"')
    expect(xml).toContain('<object')
    expect(xml).toContain('device="SW&lt;01&gt;"')
    expect(xml).toContain('parent="e1"')
    expect(xml).toContain('Gi1/0/1')
  })
})

describe('网络拓扑图 draw.io 适配', () => {
  const data: LocationTopologyData = {
    location: 'PVG',
    device_count: 2,
    node_count: 2,
    skipped_count: 1,
    skipped_devices: ['PVGD1SWI09'],
    nodes: [
      {
        id: 'PVGD1RTW01', label: 'PVGD1RTW01', type: 'router', platform: 'ISR4331',
        model: 'ISR4331', ip: '10.0.0.1', tier: 'wan', is_location_device: true,
        location: 'PVG', stack_group: '', physical_index: 1, physical_count: 1,
      },
      {
        id: 'PVGD1SWI01', label: 'PVGD1SWI01', type: 'switch', platform: 'C9300',
        model: 'C9300', ip: '10.0.0.2', tier: 'access', is_location_device: true,
        location: 'PVG', stack_group: '', physical_index: 1, physical_count: 1,
      },
    ],
    edges: [
      {
        id: 'e1', source: 'PVGD1RTW01', target: 'PVGD1SWI01',
        source_interface: 'Gi1/0/1', target_interface: 'Te1/1/49',
        source_port_down: true, target_port_down: false, is_cross_location: false,
      },
    ],
  }

  const nodes: any[] = [
    {
      id: 'PVGD1RTW01', position: { x: 0, y: 0 },
      data: {
        label: 'PVGD1RTW01', displayType: 'router', tier: 'wan',
        platform: 'ISR4331', ip: '10.0.0.1', isLocationDevice: true,
        handles: { st: 1, tt: 1, sb: 1, tb: 1 }, nodeW: 260,
      },
    },
    {
      id: 'PVGD1SWI01', position: { x: 0, y: 344 },
      data: {
        label: 'PVGD1SWI01', displayType: 'access-switch', tier: 'access',
        platform: 'C9300', ip: '10.0.0.2', isLocationDevice: true,
        handles: { st: 1, tt: 1, sb: 1, tb: 1 }, nodeW: 260,
      },
    },
  ]

  const edges: any[] = [
    {
      id: 'e1', source: 'PVGD1RTW01', target: 'PVGD1SWI01',
      sourceHandle: 'sb-0', targetHandle: 'tt-0',
      style: { stroke: '#F59E0B', strokeWidth: 2.5 },
      data: {
        srcPort: 'Gi1/0/1', tgtPort: 'Te1/1/49',
        srcSide: 'bottom', tgtSide: 'top',
        srcLabelRow: 0, tgtLabelRow: 0,
        srcPortDown: true, tgtPortDown: false,
        gap1Y: 200, gap2Y: 260, detourX: 500,
      },
    },
  ]

  it('保留设备名、型号、IP、端口与端口 DOWN', () => {
    const xml = locationTopologyToDrawio({
      location: 'PVG', data, nodes, edges,
      measure: n => ({ width: n.data.nodeW as number, height: 104 }),
      lang: 'zh',
    })
    expectWithinA4(xml)
    const { cells } = parseCells(xml)
    const text = xml
    expect(text).toContain('PVGD1RTW01')
    expect(text).toContain('ISR4331')
    expect(text).toContain('10.0.0.1')
    expect(text).toContain('Gi1/0/1')
    expect(text).toContain('Te1/1/49')
    expect(text).toContain('✕')
    expect(text).toContain('PVGD1SWI09') // skipped 警告
    expect(cells.length).toBeGreaterThan(2)
  })

  it('所有连线正交、waypoint 轴对齐', () => {
    const xml = locationTopologyToDrawio({
      location: 'PVG', data, nodes, edges,
      measure: n => ({ width: n.data.nodeW as number, height: 104 }),
      lang: 'zh',
    })
    const { cells } = parseCells(xml)
    const edgeCells = cells.filter(c => c.getAttribute('edge') === '1')
    expect(edgeCells).toHaveLength(1)
    for (const e of edgeCells) {
      const style = e.getAttribute('style') || ''
      expect(style).toContain('edgeStyle=orthogonalEdgeStyle')
      expect(style).toContain('rounded=1')
      const pts = edgePoints(e)
      for (let i = 1; i < pts.length; i++) {
        const sameX = Math.abs(pts[i].x - pts[i - 1].x) < 0.01
        const sameY = Math.abs(pts[i].y - pts[i - 1].y) < 0.01
        expect(sameX || sameY).toBe(true)
      }
    }
  })
})

describe('端口连接图 draw.io 适配', () => {
  const nodes: any[] = [
    {
      id: 'switch', type: 'switchNode', position: { x: 100, y: 0 },
      data: {
        label: 'PVGD1SWI01', model: 'C9300-48P', ip: '10.0.0.2',
        displayType: 'access-switch', nodeWidth: 368,
        topPorts: [{ id: 'Gi1/0/1', label: '1', color: '#14B8A6', neighborName: 'PVGD1SWI02' }],
        bottomPorts: [],
      },
    },
    {
      id: 'PVGD1SWI02', type: 'neighborNode', position: { x: 100, y: 265 },
      data: {
        label: 'PVGD1SWI02', deviceType: 'switch', color: '#14B8A6',
        compact: false, model: 'C9300-48P', ip: '10.0.0.3', handleMode: 'top',
      },
    },
  ]
  const edges: any[] = [
    {
      id: 'pe1', source: 'switch', sourceHandle: 'Gi1/0/1',
      target: 'PVGD1SWI02', targetHandle: 't',
      style: { stroke: '#14B8A6', strokeWidth: 2.5 },
      data: {
        horizPipes: [200], vertPipeX: 600,
        sourcePipeIdx: 0, targetPipeIdx: 0, swap: false, srcPortDown: true,
      },
    },
  ]

  it('保留设备信息、端口号与端口 DOWN，连线正交', () => {
    const xml = portTopologyToDrawio({
      deviceName: 'PVGD1SWI01', nodes, edges,
      measure: n => n.type === 'switchNode'
        ? { width: 368, height: 125 }
        : { width: 288, height: 83 },
      portX: (index, total, nodeW) => total <= 1 ? nodeW / 2 : 32 + index * (nodeW - 64) / (total - 1),
      lang: 'zh',
    })
    expectWithinA4(xml)
    const { cells } = parseCells(xml)
    expect(xml).toContain('PVGD1SWI01')
    expect(xml).toContain('C9300-48P')
    expect(xml).toContain('10.0.0.2')
    expect(xml).toContain('10.0.0.3')
    expect(xml).toContain('✕')
    const portCell = cells.find(c => c.getAttribute('value') === '1' || c.getAttribute('label') === '1')
    expect(portCell).toBeTruthy()
    const edgeCells = cells.filter(c => c.getAttribute('edge') === '1')
    expect(edgeCells).toHaveLength(1)
    for (const e of edgeCells) {
      const style = e.getAttribute('style') || ''
      expect(style).toContain('edgeStyle=orthogonalEdgeStyle')
      expect(style).toContain('rounded=1')
      const pts = edgePoints(e)
      for (let i = 1; i < pts.length; i++) {
        const sameX = Math.abs(pts[i].x - pts[i - 1].x) < 0.01
        const sameY = Math.abs(pts[i].y - pts[i - 1].y) < 0.01
        expect(sameX || sameY).toBe(true)
      }
    }
  })
})

describe('STP 生成树图 draw.io 适配', () => {
  const stpData: StpTopologyData = {
    location: 'PVG',
    nodes: [
      {
        id: 'SW1', label: 'SW1', type: 'switch', ip: '10.0.0.1', model: 'C9300',
        notes: '', tier: 'core', mode: 'rapid-pvst', has_stp_data: true,
        is_root_bridge: true, layer: 1,
        vlans: [
          { vlan: 10, is_root: true, role: 'root', state: 'forwarding', port: null, blocked: false, priority: 4096, root_priority: 4096, root_mac: 'aabbccddeeff' },
          { vlan: 20, is_root: false, role: 'designated', state: 'forwarding', port: 'Gi1/0/2', blocked: false, priority: 4096, root_priority: 4096, root_mac: 'aabbccddeeff' },
        ],
      },
      {
        id: 'SW2', label: 'SW2', type: 'switch', ip: '10.0.0.2', model: 'C9300',
        notes: '', tier: 'access', mode: 'rapid-pvst', has_stp_data: true,
        is_root_bridge: false, layer: 2,
        vlans: [
          { vlan: 10, is_root: false, role: 'root', state: 'forwarding', port: 'Gi1/0/1', blocked: false, priority: 4096, root_priority: 4096, root_mac: 'aabbccddeeff' },
          { vlan: 20, is_root: false, role: 'root', state: 'blocking', port: 'Gi1/0/2', blocked: true, priority: 4096, root_priority: 4096, root_mac: 'aabbccddeeff' },
        ],
      },
    ],
    edges: [
      {
        source: 'SW1', target: 'SW2', vlan: 10,
        source_port: 'Gi1/0/1', target_port: 'Gi1/0/1',
        source_role: 'root', source_state: 'forwarding',
        target_role: 'root', target_state: 'forwarding', forwarding: true,
      },
      {
        source: 'SW1', target: 'SW2', vlan: 20,
        source_port: 'Gi1/0/2', target_port: 'Gi1/0/2',
        source_role: 'designated', source_state: 'forwarding',
        target_role: 'root', target_state: 'blocking', forwarding: false,
      },
    ],
    summary: { node_count: 2, edge_count: 2, vlan_count: 2, vlans: [10, 20] },
    root_outside_site: false,
    outside_root_macs: [],
    mode_check: { consistent: true, families: ['rapid-pvst'], modes: {} },
  }

  const nodes: any[] = stpData.nodes.map((n, i) => ({
    id: n.id, position: { x: i * 500, y: i * 300 },
    data: { node: n, allVlans: stpData.summary.vlans, width: 340 },
  }))
  const edges: any[] = stpData.edges.map((e, i) => ({
    id: `stp-${i}`, source: e.source, target: e.target,
    style: { stroke: i === 0 ? '#38BDF8' : '#F472B6' },
    data: { edge: e, pipeY: 220, sameRow: false, straight: false, dashed: !e.forwarding },
  }))

  it('保留交换机、VLAN chip、角色/状态与阻塞虚线', () => {
    const xml = stpTopologyToDrawio({
      location: 'PVG', data: stpData, nodes, edges,
      allVlans: stpData.summary.vlans,
      chipMetrics: { pad: 14, pitch: 42, chipW: 36, chipH: 24, headerH: 58, nodeH: 104 },
      lang: 'zh',
    })
    expectWithinA4(xml)
    const { cells } = parseCells(xml)
    expect(xml).toContain('SW1')
    expect(xml).toContain('rapid-pvst')
    expect(xml).toContain('10.0.0.1')
    expect(xml).toContain('ROOT')
    expect(cells.some(c => c.getAttribute('value') === '10' || c.getAttribute('label') === '10')).toBe(true)
    expect(cells.some(c => c.getAttribute('value') === '20' || c.getAttribute('label') === '20')).toBe(true)
    expect(xml).toContain('source_port')
    expect(xml).toContain('target_state')
    const edgeCells = cells.filter(c => c.getAttribute('edge') === '1')
    expect(edgeCells).toHaveLength(2)
    const dashed = edgeCells.filter(e => (e.getAttribute('style') || '').includes('dashed=1'))
    expect(dashed).toHaveLength(1)
    for (const e of edgeCells) {
      const style = e.getAttribute('style') || ''
      expect(style).toContain('edgeStyle=orthogonalEdgeStyle')
      expect(style).toContain('rounded=1')
      const pts = edgePoints(e)
      for (let i = 1; i < pts.length; i++) {
        const sameX = Math.abs(pts[i].x - pts[i - 1].x) < 0.01
        const sameY = Math.abs(pts[i].y - pts[i - 1].y) < 0.01
        expect(sameX || sameY).toBe(true)
      }
    }
  })
})
