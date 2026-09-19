// src/components/dashboard/ActivityChart.jsx
//
// The weekly activity area chart, in its own file so it can be loaded late.
//
// WHY THIS IS NOT IN Dashboard/index.jsx. recharts and its d3 and lodash
// dependencies are 375kB — 104kB over the wire — and the dashboard is the
// route people land on. Importing it at the top of the page meant that every
// cold start waited for a chart that sits below the fold, on a screen whose
// point is the four numbers above it.
//
// Split out and lazily imported, the numbers paint immediately and the chart
// fades in a beat later, into a reserved 200px box so nothing jumps.
//
// Keep this file's imports narrow. Anything added here is added to the chunk
// that loads after first paint, which is fine — but importing this module from
// anywhere eager puts recharts straight back on the critical path.

import {
  AreaChart, Area, XAxis, YAxis,
  ResponsiveContainer, Tooltip as RechartsTooltip,
} from 'recharts'
import { tokens } from '@/theme'

export default function ActivityChart({ data = [] }) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <AreaChart data={data} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
        <defs>
          <linearGradient id="tg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor={tokens.gold[400]} stopOpacity={0.3} />
            <stop offset="95%" stopColor={tokens.gold[400]} stopOpacity={0} />
          </linearGradient>
          <linearGradient id="fg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%"  stopColor={tokens.sage[400]} stopOpacity={0.25} />
            <stop offset="95%" stopColor={tokens.sage[400]} stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis dataKey="day" tick={{ fontSize: 11, fill: tokens.text.muted }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 11, fill: tokens.text.muted }} axisLine={false} tickLine={false} />
        <RechartsTooltip
          contentStyle={{ background: tokens.bg.raised, border: `1px solid ${tokens.border.default}`, borderRadius: 8, fontSize: 12 }}
          labelStyle={{ color: tokens.text.primary }}
        />
        <Area type="monotone" dataKey="tasks"   stroke={tokens.gold[400]} strokeWidth={2} fill="url(#tg)" dot={false} name="Completed" />
        <Area type="monotone" dataKey="created" stroke={tokens.sage[400]} strokeWidth={2} fill="url(#fg)" dot={false} name="Created" />
      </AreaChart>
    </ResponsiveContainer>
  )
}
