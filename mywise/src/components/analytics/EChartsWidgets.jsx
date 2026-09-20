// echarts, assembled by hand.
//
// `import ReactECharts from 'echarts-for-react'` pulls the whole library: every
// chart type, every coordinate system, both renderers. That is 1,062kB — the
// single largest thing this app downloads — to draw two charts, and it lands on
// the Analytics page as one blocking parse before anything appears.
//
// The modular entry point ships nothing by default and registers only what is
// named below. Adding a chart here means adding its import: if a new option
// references something unregistered echarts warns in the console and draws
// nothing, rather than failing loudly, so check new charts in the browser.
import * as echarts from 'echarts/core'
import { HeatmapChart, SankeyChart } from 'echarts/charts'
import {
  CalendarComponent, TooltipComponent, VisualMapComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import ReactECharts from 'echarts-for-react/lib/core'
import { Box, Typography } from '@mui/material'
import { tokens } from '@/theme'
import { format, subDays, eachDayOfInterval } from 'date-fns'

echarts.use([
  HeatmapChart,       // the habit calendar's squares
  SankeyChart,        // the time-flow diagram
  CalendarComponent,  // the calendar coordinate system under the heatmap
  TooltipComponent,   // both charts have hover tooltips
  VisualMapComponent, // the heatmap's intensity → colour mapping
  CanvasRenderer,     // both charts pass opts={{ renderer: 'canvas' }}
])

// Generate empty calendar data as fallback (no fake random data)
function generateEmptyCalendarData() {
  const end   = new Date()
  const start = subDays(end, 364)
  return eachDayOfInterval({ start, end }).map((date) => [
    format(date, 'yyyy-MM-dd'),
    0,
  ])
}

export function HabitHeatmap({ data: propData, title = 'Habit Activity' }) {
  const data = propData?.length ? propData : generateEmptyCalendarData()

  // The last 365 days, which is what the query actually fetches and what the
  // caption says. This used to be `new Date().getFullYear()` — the calendar
  // year — so in March you saw January to December with nine empty months
  // ahead of you, and last autumn's logs were fetched and then not drawn.
  const today = new Date()
  const start = new Date(today)
  start.setDate(start.getDate() - 364)
  const iso = (d) => d.toISOString().slice(0, 10)
  const range = [iso(start), iso(today)]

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
      range,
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
        echarts={echarts}
        option={option}
        style={{ height: 140, width: '100%' }}
        opts={{ renderer: 'canvas' }}
      />
    </Box>
  )
}

// ─── Sankey diagram — time flow across life areas ─────────────────────────────
/**
 * Where the week's hours went.
 *
 * There is no fallback dataset here any more. There used to be: a hardcoded
 * Work 38 / Health 14 / Deep Work 20, rendered silently whenever the real
 * query returned nothing — which included every case where it ERRORED. The
 * loading skeleton covered the loading state and nothing covered the failure,
 * so a broken query produced a complete, plausible, entirely fictional chart
 * of somebody else's week. A chart with no data must look like a chart with
 * no data.
 */
export function LifeSankeyChart({ data, error }) {
  const hasData = Boolean(data?.links?.length)

  const option = hasData && {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      triggerOn: 'mousemove',
      // Hours, genuinely — from event durations and task estimates. The old
      // formatter printed "h/week" over a number that was mostly a count of
      // tasks.
      formatter: (p) => {
        const hours = Number(p.value)
        if (!Number.isFinite(hours)) return p.name
        const label = hours === 1 ? '1 hour' : `${hours} hours`
        return `${p.name}: <b>${label}</b>`
      },
      backgroundColor: tokens.bg.raised,
      borderColor: tokens.border.default,
      textStyle: { color: tokens.text.primary, fontFamily: 'Geist', fontSize: 12 },
    },
    series: [
      {
        type: 'sankey',
        layout: 'none',
        emphasis: { focus: 'adjacency' },
        data: data.nodes,
        links: data.links,
        lineStyle: { color: 'gradient', curveness: 0.5, opacity: 0.25 },
        itemStyle: { borderRadius: 4, color: tokens.gold[400] },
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
      <Typography variant="h4" sx={{ mb: 0.5 }}>Where your week goes</Typography>
      <Typography variant="caption" sx={{ display: 'block', mb: 1.5, color: tokens.text.muted }}>
        Hours from your calendar and the estimates on your tasks, this week.
      </Typography>

      {error ? (
        <EmptyChart
          title="Could not load this"
          body="Something went wrong fetching your week. Reloading the page usually sorts it."
        />
      ) : !hasData ? (
        <EmptyChart
          title="Nothing to measure yet"
          body="This fills in once your calendar has events on it, or once your tasks carry an estimate in minutes. Tasks without one are not counted."
        />
      ) : (
        <>
          <ReactECharts
            echarts={echarts}
            option={option}
            style={{ height: 300, width: '100%' }}
            opts={{ renderer: 'canvas' }}
          />
          {data.unestimatedTasks > 0 && (
            <Typography variant="caption" sx={{ display: 'block', mt: 1, color: tokens.text.muted }}>
              {data.unestimatedTasks} {data.unestimatedTasks === 1 ? 'task is' : 'tasks are'} not
              shown — no estimate set, so there are no hours to place.
            </Typography>
          )}
        </>
      )}
    </Box>
  )
}

/** A chart with nothing in it says so, rather than drawing something. */
function EmptyChart({ title, body }) {
  return (
    <Box sx={{
      height: 300,
      display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      textAlign: 'center', px: 3,
      border: `1px dashed ${tokens.border.default}`,
      borderRadius: '10px',
    }}>
      <Typography sx={{ fontSize: '0.9rem', fontWeight: 600, color: tokens.text.secondary, mb: 0.5 }}>
        {title}
      </Typography>
      <Typography variant="caption" sx={{ color: tokens.text.muted, maxWidth: 360 }}>
        {body}
      </Typography>
    </Box>
  )
}
