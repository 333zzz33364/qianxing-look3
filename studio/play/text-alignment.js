export function textAnchor(item) {
  const x = item.horizontalAlignment === 'Right' ? 1 : item.horizontalAlignment === 'Middle' ? 0.5 : 0
  // 文本视窗从顶部向下排字。即使设置了垂直居中，首行也贴顶；滚动只改变内容偏移。
  if (item.kind === 'textwindow') return { x, y: 0 }
  const y = item.verticalAlignment === 'Bottom' ? 1 : item.verticalAlignment === 'Middle' ? 0.5 : 0
  return { x, y }
}
