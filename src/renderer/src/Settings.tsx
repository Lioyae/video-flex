import { ThemePicker } from '../../shared/ThemePicker'
import { useState } from 'react'
import { ArrowDown, ArrowUp, Download, PenLine, FileUp, Plus, Trash2 } from 'lucide-react'
import { usePlayer, update, report } from './state'
import type { Line } from '../../shared/types'
import type { Operation } from '../../shared/api'

function download(lines: Line[]) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(lines, null, 2)], { type: 'application/json' })
  )
  link.download = 'VideoFlex-线路.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
const blank = { name: '', note: '', prefix: '', enabled: true }
type Draft = typeof blank & { id?: string }

export function Settings({ initial }: { initial: '线路管理' | '播放设置' }) {
  const { lines, policy } = usePlayer((s) => s.config)
  const [page, setPage] = useState<string>(initial)
  const [draft, edit] = useState<Draft>(blank)
  const [text, setText] = useState('')
  const [domains, setDomains] = useState(policy.blocked.join('\n'))
  const [noReferer, setNoReferer] = useState(policy.noReferer)
  const [notice, notify] = useState('')
  const [confirm, ask] = useState('')
  function apply(op: Operation) {
    notify('')
    update(op)
      .then((next) => {
        if (op.type === 'import') {
          notify('新增 ' + (next.lines.length - lines.length) + ' 条线路，重复地址已跳过')
          setText('')
          setPage('线路管理')
        }
        if (op.type === 'save') setPage('线路管理')
        if (op.type === 'policy') notify('已保存，重新检测时使用新规则')
      })
      .catch(report)
  }
  return (
    <>
      <div className="tabs">
        {['线路管理', '批量导入', '播放设置'].map((p) => (
          <button
            key={p}
            className={page === p ? 'on' : ''}
            onClick={() => {
              setPage(p)
              notify('')
            }}
          >
            {p}
          </button>
        ))}
      </div>
      {notice && <p className="notice">{notice}</p>}
      {page === '线路管理' && (
        <>
          <div className="flex items-center gap-3 mb-3">
            <span className="grow hint">
              {lines.filter((l) => l.enabled).length} / {lines.length} 条已启用
            </span>
            <button className="soft" onClick={() => download(lines)}>
              <Download />
              导出 JSON
            </button>
            <button
              className="primary"
              onClick={() => {
                edit(blank)
                setPage('编辑')
              }}
            >
              <Plus />
              添加线路
            </button>
          </div>
          {!lines.length && (
            <p className="hint">本应用不提供解析源。请自行添加有权使用的服务，启用后会向该服务发送视频链接。</p>
          )}
          {lines.map((l, i) => (
            <div key={l.id} className="manage row">
              <button
                className="switch"
                role="switch"
                aria-label={'启用' + l.name}
                aria-checked={l.enabled}
                onClick={() =>
                  apply({ type: 'save', id: l.id, line: { ...l, enabled: !l.enabled } })
                }
              />
              <div className="grow min-w-0">
                <strong>{l.name}</strong>
                <div className="hint truncate" title={l.prefix}>
                  {l.prefix}
                </div>
              </div>
              <span className="hint">
                {l.attempts ? Math.round((100 * l.successes) / l.attempts) + '% 成功' : '未检测'}
                {l.successes ? ' · ' + Math.round(l.totalMs / l.successes) + ' ms' : ''}
              </span>
              <button
                title="上移"
                disabled={!i}
                onClick={() => apply({ type: 'move', id: l.id, offset: -1 })}
              >
                <ArrowUp />
              </button>
              <button
                title="下移"
                disabled={i === lines.length - 1}
                onClick={() => apply({ type: 'move', id: l.id, offset: 1 })}
              >
                <ArrowDown />
              </button>
              <button
                title="编辑"
                onClick={() => {
                  edit(l)
                  setPage('编辑')
                }}
              >
                <PenLine />
              </button>
              <button
                title="删除"
                onBlur={() => ask('')}
                onClick={() => {
                  if (confirm === l.id) apply({ type: 'remove', id: l.id })
                  else ask(l.id)
                }}
              >
                {confirm === l.id ? '确认删除' : <Trash2 />}
              </button>
            </div>
          ))}
        </>
      )}
      {page === '编辑' && (
        <form
          className="editor"
          onSubmit={(e) => {
            e.preventDefault()
            apply({ type: 'save', id: draft.id, line: draft })
          }}
        >
          <label>
            线路名称
            <input
              required
              maxLength={256}
              value={draft.name}
              onChange={(e) => edit({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            URL 前缀或模板
            <input
              required
              value={draft.prefix}
              placeholder="https://example.test/?url="
              onChange={(e) => edit({ ...draft, prefix: e.target.value })}
            />
          </label>
          <p className="hint">
            默认直接拼接视频链接。用 {'{url}'} 插入编码后的链接，用 {'{raw}'} 插入原链接。
          </p>
          <label>
            备注
            <input
              maxLength={500}
              value={draft.note}
              onChange={(e) => edit({ ...draft, note: e.target.value })}
            />
          </label>
          <button className="primary">保存线路</button>
        </form>
      )}
      {page === '批量导入' && (
        <div className="editor">
          <label className="soft cursor-pointer">
            <FileUp />
            选择 TXT 或 JSON 文件
            <input
              type="file"
              className="hidden"
              accept=".txt,.json"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void f.text().then(setText).catch(report)
                e.target.value = ''
              }}
            />
          </label>
          <textarea
            rows={8}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="粘贴多行地址或 JSON。每行一个地址，可在上一行填写名称（备注）。"
          />
          <p className="hint">
            导入将追加新线路并跳过已有地址。仅添加可信线路，检测时会向其发送视频链接。
          </p>
          <button
            className="primary"
            disabled={!text.trim()}
            onClick={() => apply({ type: 'import', text })}
          >
            确认导入
          </button>
        </div>
      )}
      {page === '播放设置' && (
        <div className="editor">
          <section>
            <strong>界面主题</strong>
            <ThemePicker />
          </section>
          <div className="row">
            <span className="grow">移除 Referer 请求头</span>
            <button
              className="switch"
              role="switch"
              aria-label="移除 Referer"
              aria-checked={noReferer}
              onClick={() => setNoReferer(!noReferer)}
            />
          </div>
          <label>
            广告域名黑名单
            <textarea rows={6} value={domains} onChange={(e) => setDomains(e.target.value)} />
          </label>
          <p className="hint">每行一个域名，同时拦截子域。部分网站需要 Referer 才能播放。</p>
          <button
            className="primary"
            onClick={() =>
              apply({
                type: 'policy',
                policy: { noReferer, blocked: domains.split(/\s+/).filter(Boolean) }
              })
            }
          >
            保存设置
          </button>
        </div>
      )}
    </>
  )
}
