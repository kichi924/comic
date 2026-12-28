export function isWidePanel(count: number, index: number) {
  if (count === 3) return index === 0
  if (count === 4) return index === 0 || index === 3
  if (count === 5) return index === 0
  return index === 0 || index === 3
}

export function panelRows(count: number) {
  const rows: Array<{ start: number, count: number, wide: boolean }> = []
  let index = 0
  while (index < count) {
    if (isWidePanel(count, index)) {
      rows.push({ start: index, count: 1, wide: true })
      index += 1
    } else {
      rows.push({ start: index, count: Math.min(2, count - index), wide: false })
      index += 2
    }
  }
  return rows
}
