import React from 'react'
import { Box, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material'
import type { BriefingTableSpec } from '../types'

/**
 * 简报内嵌表格 —— 数据来自**引擎装配**（audit_briefing.build_tables），不是 AI 生成的。
 *
 * AI 只决定"在哪讲、配哪张表"（正文里插 `[table:<id>]`），数字全程不过 AI 的手。
 * 数字列用等宽字体（程序性内容约定）；「方向」列按收敛/恶化着色。
 */
const cellSx = (isText: boolean, colored?: 'up' | 'down') => ({
  fontSize: '0.68rem',
  py: 0.3,
  whiteSpace: 'nowrap' as const,
  fontFamily: isText ? 'inherit' : '"Fira Code", monospace',
  ...(colored === 'up' ? { color: 'error.main' } : {}),
  ...(colored === 'down' ? { color: 'success.main' } : {}),
})

const BriefingTable: React.FC<{ spec: BriefingTableSpec }> = ({ spec }) => (
  <Box sx={{ my: 1, border: '1px solid', borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
    <Typography variant="caption"
      sx={{ display: 'block', px: 1, py: 0.5, fontSize: '0.68rem', color: 'text.secondary', bgcolor: 'action.hover' }}>
      {spec.title}
    </Typography>
    <Table size="small">
      <TableHead>
        <TableRow>
          {spec.columns.map(c => (
            <TableCell key={c} sx={{ fontSize: '0.64rem', py: 0.3, color: 'text.secondary' }}>{c}</TableCell>
          ))}
        </TableRow>
      </TableHead>
      <TableBody>
        {spec.rows.map((row, i) => (
          <TableRow key={i} hover>
            {row.map((cell, j) => {
              const col = spec.columns[j] || ''
              const colored = col === '方向'
                ? (cell === '收敛' ? 'down' as const : cell === '恶化' ? 'up' as const : undefined)
                : undefined
              // 只有「变化台数」列带正负号；建议数/例外数是计数，正数不加 "+"
              const text = col === '变化台数' && typeof cell === 'number' && cell > 0 ? `+${cell}` : cell
              return (
                <TableCell key={j} sx={cellSx(j === 0, colored)}>{text}</TableCell>
              )
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </Box>
)

export default BriefingTable
