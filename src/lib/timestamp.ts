export const stamp = (d: Date | null) => d ? d.toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short', hour12: false }) : '—'
