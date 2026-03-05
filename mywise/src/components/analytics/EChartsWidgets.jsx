import ReactECharts from 'echarts-for-react'
import { Box, Typography } from '@mui/material'
import { tokens } from '@/theme'
import { format, subDays, eachDayOfInterval } from 'date-fns'

// Generate mock habit completion data for past year
function generateCalendarData(completionRate = 0.65) {
  const end   = new Date()
  const start = subDays(end, 364)
  return eachDayOfInterval({ start, end }).map((date) => [
    format(date, 'yyyy-MM-dd'),
    Math.random() < completionRate ? Math.floor(Math.random() * 4) + 1 : 0,
  ])
}

export function HabitHeatmap({ data: propData, title = 'Habit Activity' }) {
  const data = propData ?? generateCalendarData()
  const year = new Date().getFullYear()

  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      formatter(params) {
        const val = params.value[1]
        return `<div style="font-family:Geist,sans-serif;font-size:12px;color:${tokens.text.primary};background:${tokens.bg.raised};padding:6px 10px;border-radius:6px;border:1px solid ${tokens.border.default}">
          <b>${params.value[0]}</b><br/>
          ${val ? `${val} habit${val > 1 ? 's' : ''} completed` : 'No activity'}
        </div>`
      },
      backgroundColor: 'transparent',
      borderWidth: 0,
      extraCssText: 'box-shadow:none;padding:0',
    },
    visualMap: {
      show: false,
      min: 0,
      max: 4,
      inRange: {
        color: [
          tokens.bg.overlay,
          `${tokens.gold[400]}44`,
          `${tokens.gold[400]}88`,
          `${tokens.gold[400]}CC`,
          tokens.gold[400],
        ],
      },
    },
    calendar: {
      top: 24,
      left: 32,
      right: 8,
      bottom: 0,
      cellSize: ['auto', 12],
      range: year,
      itemStyle: {
        borderWidth: 2,
        borderColor: tokens.bg.surface,
        borderRadius: 2,
      },
      yearLabel: { show: false },
      monthLabel: {
        color: tokens.text.muted,
        fontSize: 10,
        fontFamily: 'Geist, sans-serif',
      },
      dayLabel: {
        firstDay: 1,
        color: tokens.text.muted,
        fontSize: 9,
        fontFamily: 'Geist, sans-serif',
        nameMap: ['S', 'M', 'T', 'W', 'T', 'F', 'S'],
      },
      splitLine: { show: false },
    },
    series: [
      {
        type: 'heatmap',
        coordinateSystem: 'calendar',
        data,
        emphasis: {
          itemStyle: {
            borderColor: tokens.gold[400],
            borderWidth: 1,
          },
        },
      },
    ],
  }

  return (
    <Box>
      <Typography variant="h4" sx={{ mb: 1.5 }}>{title}</Typography>
      <ReactECharts
        option={option}
        style={{ height: 140, width: '100%' }}
        opts={{ renderer: 'canvas' }}
      />
    </Box>
  )
}

// ─── Sankey diagram — time flow across life areas ─────────────────────────────
export function LifeSankeyChart({ data: propData }) {
  const defaultData = {
    nodes: [
      { name: 'Your Time' },
      { name: 'Work' },
      { name: 'Health' },
      { name: 'Learning' },
      { name: 'Family' },
      { name: 'Deep Work' },
      { name: 'Meetings' },
      { name: 'Exercise' },
      { name: 'Reading' },
    ],
    links: [
      { source: 'Your Time', target: 'Work',     value: 38 },
      { source: 'Your Time', target: 'Health',   value: 14 },
      { source: 'Your Time', target: 'Learning', value: 10 },
      { source: 'Your Time', target: 'Family',   value: 12 },
      { source: 'Work',      target: 'Deep Work', value: 20 },
      { source: 'Work',      target: 'Meetings',  value: 18 },
      { source: 'Health',    target: 'Exercise',  value: 14 },
      { source: 'Learning',  target: 'Reading',   value: 10 },
    ],
  }

  const { nodes, links } = propData ?? defaultData

  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      triggerOn: 'mousemove',
      formatter: (p) => `${p.name}: <b>${p.value}h/week</b>`,
      backgroundColor: tokens.bg.raised,
      borderColor: tokens.border.default,
      textStyle: { color: tokens.text.primary, fontFamily: 'Geist', fontSize: 12 },
    },
    series: [
      {
        type: 'sankey',
        layout: 'none',
        emphasis: { focus: 'adjacency' },
        data: nodes,
        links,
        lineStyle: {
          color: 'gradient',
          curveness: 0.5,
          opacity: 0.25,
        },
        itemStyle: {
          borderRadius: 4,
          color: tokens.gold[400],
        },
        label: {
          color: tokens.text.secondary,
          fontFamily: 'Geist, sans-serif',
          fontSize: 11,
        },
        nodeGap: 12,
        nodeWidth: 14,
        levels: [
          { depth: 0, itemStyle: { color: tokens.gold[400] } },
          { depth: 1, itemStyle: { color: tokens.sage[400] } },
          { depth: 2, itemStyle: { color: tokens.ice[400] } },
        ],
      },
    ],
  }

  return (
    <Box>
      <Typography variant="h4" sx={{ mb: 1.5 }}>Time Flow</Typography>
      <ReactECharts
        option={option}
        style={{ height: 300, width: '100%' }}
        opts={{ renderer: 'canvas' }}
      />
    </Box>
  )
}
