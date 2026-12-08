// Look2 编辑器草稿输入控件：防外部轮询覆盖正在编辑的值，支持 Esc 回退与失败重试。

import { commitInputDraft, createInputDraft } from './input-draft.js'

export function createDraftInput(React) {
  const h = React.createElement
  return function DraftInput({ value, type = 'text', rows, min, max, step, disabled, ariaLabel, title, onCommit, onDiscardError, readCommitted, inputStyle, wrapperStyle }) {
    const initial = value == null ? '' : String(value)
    const [draft, setDraft] = React.useState(initial)
    const [failed, setFailed] = React.useState(false)
    const draftRef = React.useRef(null)
    const discardErrorRef = React.useRef(onDiscardError)
    discardErrorRef.current = onDiscardError
    if (!draftRef.current) draftRef.current = createInputDraft(initial, { onDiscardError: reason => discardErrorRef.current?.(reason) })
    const latestPropRef = React.useRef(initial)
    latestPropRef.current = initial
    React.useEffect(() => {
      const synced = draftRef.current.sync(initial)
      if (synced.changed) setDraft(synced.value)
    }, [initial])
    const submit = async (submitted = draftRef.current.value) => {
      const result = await commitInputDraft(draftRef.current, async rawValue => {
        const parsed = type === 'number' ? Number(rawValue) : rawValue
        const response = await onCommit(parsed)
        const committed = readCommitted ? readCommitted(response, parsed) : parsed
        return committed == null ? '' : String(committed)
      }, submitted)
      if (!result.ok) {
        if (result.current) setFailed(true)
      } else if (result.changed) {
        setDraft(result.value)
        setFailed(false)
      }
    }
    const retry = failed && draftRef.current.dirty
      ? h('button', {
        className: 'mini', type: 'button',
        onMouseDown: event => event.preventDefault(),
        onClick: event => { event.preventDefault(); event.stopPropagation(); void submit(draftRef.current.value) },
      }, '重试')
      : null
    const inputProps = {
      value: draft,
      disabled: !!disabled,
      'aria-label': ariaLabel,
      title,
      style: inputStyle,
      onChange: event => {
        setDraft(draftRef.current.edit(event.target.value))
        setFailed(false)
      },
      onBlur: () => { if (draftRef.current.dirty) void submit(draftRef.current.value) },
      onKeyDown: event => {
        if (event.key === 'Escape') {
          event.preventDefault()
          setDraft(draftRef.current.reset(latestPropRef.current))
          setFailed(false)
        }
      },
    }
    if (type === 'number') { inputProps.min = min; inputProps.max = max; inputProps.step = step }
    const input = rows
      ? h('textarea', { ...inputProps, rows })
      : h('input', { ...inputProps, type })
    return h('div', { className: 'look2-draft-input', style: { display: 'flex', alignItems: 'center', gap: 3, minWidth: 0, width: rows ? '100%' : undefined, ...wrapperStyle } }, input, retry)
  }
}
