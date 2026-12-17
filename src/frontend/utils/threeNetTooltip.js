// Keeps the hover tooltip of a card latency/loss bucket inside its server card.
// Cards use content-visibility: auto, which clips anything painted outside them,
// so a tooltip centred on an edge bucket would be cut in half.

const TOOLTIP_MAX_WIDTH = 180
const EDGE_PADDING = 4

// Horizontal shift (px) that moves a tooltip of `width`, centred on `center`,
// inside [left + padding, right - padding]. Centred in the range if it cannot fit.
export function tooltipShift(center, width, left, right, padding = EDGE_PADDING) {
  const minCenter = left + padding + width / 2
  const maxCenter = right - padding - width / 2
  const target = minCenter > maxCenter
    ? (left + right) / 2
    : Math.min(Math.max(center, minCenter), maxCenter)
  return Math.round(target - center)
}

export function updateThreeNetTooltipPosition(event) {
  const target = event.currentTarget
  if (!(target instanceof HTMLElement)) return

  const card = target.closest('.server-card')
  const bounds = card
    ? card.getBoundingClientRect()
    : { left: 0, right: document.documentElement.clientWidth || window.innerWidth }
  const measured = parseFloat(getComputedStyle(target, '::before').width)
  const width = Number.isFinite(measured) && measured > 0 ? measured : TOOLTIP_MAX_WIDTH
  const rect = target.getBoundingClientRect()

  target.style.setProperty(
    '--three-net-tooltip-shift',
    `${tooltipShift(rect.left + rect.width / 2, width, bounds.left, bounds.right)}px`
  )
}
