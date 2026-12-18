// Chart palette (validated with the dataviz palette checker on the white card surface:
// lightness band, chroma floor, CVD separation, normal-vision floor and 3:1 contrast all pass).
export const COLORS = {
  revenue: '#1f7a4f', // deep green: primary measure
  units: '#e07a2f', // muted orange: secondary measure, never on the same axis as revenue
  grid: '#ece6da',
  axis: '#6b746e',
}
// Fixed categorical order — each order type keeps its color regardless of filters/rank.
export const ORDER_TYPE_COLORS = { 'Dine-In': '#1f7a4f', Delivery: '#e07a2f', Takeaway: '#3b6fc4' }
export const FALLBACK_COLOR = '#8a948e'

export const axisProps = {
  stroke: COLORS.axis,
  tick: { fill: COLORS.axis, fontSize: 12 },
  tickLine: false,
  axisLine: { stroke: COLORS.grid },
}
