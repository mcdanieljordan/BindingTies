import { useState } from 'react'
import { ArrowDown, ArrowUp, Check, Copy, Eye, EyeOff, ImagePlus, ListChecks, Plus, Printer, RotateCcw, Star, Trash2, X, Play } from 'lucide-react'
import { db, setKV, type PhotoBlob, type Routine, type Step } from '../db'
import { Ico, ICONS, ICON_CATS, getIcon } from '../lib/icons'
import { useIconPrefs, useMembers, usePhotos, useRoutines, useRuns } from '../lib/useData'
import { PageHead, Empty, Ring } from '../components/ui'
import { DOW, todayStr } from '../lib/dates'
import { award, celebrate, pointScale, revoke, uid, fmtMs } from '../lib/engine'
import { TEMPLATES } from '../lib/seed'
import { usePhoto, shrinkImage } from '../lib/usePhoto'
import { useApp } from '../ctx'
import { useEffect } from 'react'

function Pic({ s, size, print }: { s: Step; size: number; print?: boolean }) {
  const url = usePhoto(s.photoId)
  return url ? <img src={url} alt="" style={{ width: size, height: size, objectFit: 'cover', borderRadius: print ? 12 : 16, border: print ? '2px solid #000' : undefined }} /> : <Ico k={s.icon} size={size * 0.7} stroke={print ? 2.5 : 2} />
}

export default function Routines() {
  const routines = useRoutines()
  const members = useMembers()
  const today = todayStr()
  const runs = useRuns(today)
  const [selId, setSelId] = useState<number>()
  const [mode, setMode] = useState<'list' | 'focus' | 'edit' | 'print'>('list')
  const [tpl, setTpl] = useState(false)
  const r = routines.find((x) => x.id === selId) ?? routines[0]
  const mem = (id?: number) => members.find((m) => m.id === id)

  async function create(t?: (typeof TEMPLATES)[number]) {
    const id = await db.routines.add({ name: t?.name ?? 'New routine', block: t?.block ?? 'morning', memberId: members.find((m) => m.role === 'child')?.id, days: [0, 1, 2, 3, 4, 5, 6], steps: (t?.steps ?? []).map((s) => ({ ...s, id: uid() })) } as never)
    setSelId(id as number); setTpl(false); setMode(t ? 'list' : 'edit')
  }

  return (
    <>
      <PageHead title="Picture routines" sub="Pictures, order, one tap. Print it for the fridge.">
        <button className="btn" onClick={() => setTpl(true)}><Plus size={16} />Start from template</button>
        <button className="btn primary" onClick={() => create()}><Plus size={16} />Blank routine</button>
      </PageHead>

      {tpl && (
        <div className="card no-print">
          <div className="row between"><h3>Pick a starting point</h3><button className="btn ghost sm" onClick={() => setTpl(false)}><X size={16} /></button></div>
          <div className="grid g3" style={{ marginTop: 10 }}>
            {TEMPLATES.map((t) => (
              <button key={t.name} className="item" style={{ textAlign: 'left' }} onClick={() => create(t)}>
                <div className="grow"><div className="title">{t.name}</div><div className="muted">Ages {t.ages} • {t.steps.length} steps</div></div>
              </button>
            ))}
          </div>
        </div>
      )}

      {routines.length === 0 && !tpl && <div className="card"><Empty>No routines yet. Start from a template to get a running start.</Empty></div>}

      {r && (
        <>
          <div className="tabs no-print">
            {routines.map((x) => <button key={x.id} className={`tab ${x.id === r.id ? 'on' : ''}`} onClick={() => { setSelId(x.id); setMode('list') }}>{x.name}</button>)}
          </div>
          <div className="row no-print" style={{ marginBottom: 12 }}>
            <div className="seg" role="tablist">
              {([['list', 'Checklist', ListChecks], ['focus', 'Kid focus', Play], ['edit', 'Edit', Eye], ['print', 'Print', Printer]] as const).map(([k, l, I]) => (
                <button key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}><I size={14} style={{ verticalAlign: -2 }} /> {l}</button>
              ))}
            </div>
            <span className="muted">{mem(r.memberId)?.name ?? 'Everyone'} • {r.days.length === 7 ? 'daily' : r.days.map((d) => DOW[d]).join(' ')}</span>
          </div>
          {(mode === 'list' || mode === 'focus') && <Runner r={r} run={runs.find((x) => x.routineId === r.id)} focus={mode === 'focus'} />}
          {mode === 'edit' && <Editor r={r} onDeleted={() => { setSelId(undefined); setMode('list') }} onCopied={(id) => { setSelId(id); setMode('edit') }} />}
          {mode === 'print' && <PrintStudio r={r} childName={mem(r.memberId)?.name} />}
        </>
      )}
    </>
  )
}

/* ---------- running a routine ---------- */
function Runner({ r, run, focus }: { r: Routine; run?: { id: number; doneStepIds: string[]; completed: boolean }; focus: boolean }) {
  const { toast } = useApp()
  const done = run?.doneStepIds ?? []
  const who = r.memberId ?? 0
  const pct = r.steps.length ? done.length / r.steps.length : 0

  async function toggle(s: Step) {
    let runId = run?.id
    if (!runId) runId = (await db.runs.add({ routineId: r.id, date: todayStr(), doneStepIds: [], completed: false } as never)) as number
    const cur = run?.doneStepIds ?? []
    if (cur.includes(s.id)) {
      const next = cur.filter((x) => x !== s.id)
      await db.runs.update(runId, { doneStepIds: next, completed: false })
      await revoke(`step:${runId}:${s.id}`); await revoke(`bonus:${runId}`)
      return
    }
    const next = [...cur, s.id]
    const complete = next.length === r.steps.length
    await db.runs.update(runId, { doneStepIds: next, completed: complete })
    const k = pointScale()
    if (who) await award(who, Math.max(1, Math.round(3 * k)), `${r.name}: ${s.title}`, `step:${runId}:${s.id}`)
    if (complete) {
      if (who) await award(who, Math.round(10 * k), `${r.name} complete!`, `bonus:${runId}`)
      toast({ title: `${r.name} done! 🎉`, body: 'Nice teamwork. Points added to the Family Quest.' })
      void celebrate(true)
    } else void celebrate(false)
  }
  async function reset() {
    if (!run) return
    await db.ledger.filter((e) => !!e.ref && (e.ref.startsWith(`step:${run.id}:`) || e.ref === `bonus:${run.id}`)).delete()
    await db.runs.delete(run.id)
  }

  if (r.steps.length === 0) return <div className="card"><Empty>No steps yet. Open Edit to add some pictures.</Empty></div>
  if (focus) return <Focus r={r} done={done} onDone={toggle} pct={pct} />
  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 12 }}>
        <div className="row"><Ring pct={pct} size={64} stroke={8}>{done.length}/{r.steps.length}</Ring><div><h2>{r.name}</h2><div className="muted">{run?.completed ? 'All done today. Great job!' : 'Tap each step when finished.'}</div></div></div>
        <button className="btn sm" onClick={reset}><RotateCcw size={14} />Reset today</button>
      </div>
      <div className="stack">
        {r.steps.map((s, i) => {
          const d = done.includes(s.id)
          return (
            <button key={s.id} className={`step-card ${d ? 'done' : ''}`} onClick={() => toggle(s)} aria-pressed={d} style={{ textAlign: 'left' }}>
              <span className="step-num">{i + 1}</span>
              <span className="step-pic"><Pic s={s} size={40} /></span>
              <span style={{ flex: 1 }}><b style={{ fontSize: 19 }}>{s.title}</b>{s.mins ? <div className="muted">{s.mins} min</div> : null}</span>
              <span style={{ width: 34, height: 34, borderRadius: 10, border: '3px solid var(--border)', display: 'grid', placeItems: 'center', background: d ? 'var(--mint)' : 'none', borderColor: d ? 'var(--mint)' : undefined }}>{d && <Check size={22} color="#052" strokeWidth={3.5} />}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function Focus({ r, done, onDone, pct }: { r: Routine; done: string[]; onDone: (s: Step) => void; pct: number }) {
  const idx = r.steps.findIndex((s) => !done.includes(s.id))
  const s = r.steps[idx]
  const [left, setLeft] = useState<number | null>(null)
  const [endAt, setEndAt] = useState(0)
  const url = usePhoto(s?.photoId)
  useEffect(() => { setLeft(null) }, [s?.id])
  useEffect(() => {
    if (!endAt) return
    const t = setInterval(() => { const l = endAt - Date.now(); setLeft(Math.max(0, l)); if (l <= 0) clearInterval(t) }, 250)
    return () => clearInterval(t)
  }, [endAt])
  if (!s) return (
    <div className="card focus"><h2>All done! 🌟</h2><div className="muted">Every step is finished. Fantastic work.</div><Ring pct={1} size={140}>100%</Ring></div>
  )
  const total = (s.mins ?? 0) * 60000
  return (
    <div className="card focus">
      <div className="dots-row">{r.steps.map((x, i) => <i key={x.id} className={done.includes(x.id) ? 'on' : i === idx ? 'cur' : ''} />)}</div>
      <div className="muted">Step {idx + 1} of {r.steps.length}</div>
      <div className="pic">{url ? <img src={url} alt="" /> : <Ico k={s.icon} size={150} stroke={1.8} />}</div>
      <h2>{s.title}</h2>
      {total > 0 && (left === null
        ? <button className="btn" onClick={() => setEndAt(Date.now() + total)}>Start {s.mins}-minute timer</button>
        : <Ring pct={left / total} size={110} stroke={10} color="var(--primary)">{fmtMs(left)}</Ring>)}
      <button className="btn mint big" onClick={() => onDone(s)}><Check size={26} strokeWidth={3.5} />All done!</button>
      <div className="muted small">{pct > 0 ? `${Math.round(pct * 100)}% complete` : ''}</div>
    </div>
  )
}

/* ---------- editing ---------- */
function LibraryTile({ p, selected, onPick, onRemove }: { p: PhotoBlob; selected: boolean; onPick: () => void; onRemove: () => void }) {
  const url = usePhoto(p.id)
  return (
    <div className={`icon-tile ${selected ? 'on' : ''}`} style={{ position: 'relative' }}>
      <button onClick={onPick} aria-pressed={selected} style={{ background: 'none', border: 0, color: 'inherit', font: 'inherit', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: 0, width: '100%' }}>
        {url ? <img src={url} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 10 }} /> : <Star size={30} />}
        <span>{p.name ?? 'Picture'}</span>
      </button>
      <button className="btn ghost sm danger" onClick={onRemove} aria-label="Delete picture" style={{ position: 'absolute', top: 2, right: 2, padding: 2 }}><Trash2 size={13} /></button>
    </div>
  )
}

function Editor({ r, onDeleted, onCopied }: { r: Routine; onDeleted: () => void; onCopied: (id: number) => void }) {
  const members = useMembers()
  const library = usePhotos()
  const prefs = useIconPrefs()
  const [cat, setCat] = useState('morning')
  const [q, setQ] = useState('')
  const [icon, setIcon] = useState('teeth')
  const [title, setTitle] = useState('')
  const [mins, setMins] = useState('')
  const [photoId, setPhotoId] = useState<number>()
  const hidden = new Set(prefs.hidden)
  const shown = ICONS.filter((i) => !hidden.has(i.key))
  const list = q
    ? shown.filter((i) => (i.label + i.key).toLowerCase().includes(q.toLowerCase()))
    : shown.filter((i) => i.cat === cat)
  const save = (p: Partial<Routine>) => db.routines.update(r.id, p)
  const move = (i: number, d: number) => { const s = [...r.steps]; const j = i + d; if (j < 0 || j >= s.length) return; [s[i], s[j]] = [s[j], s[i]]; void save({ steps: s }) }
  const setHidden = (next: string[]) => setKV('iconPrefs', { hidden: next })

  async function add() {
    const label = title.trim() || getIcon(icon).label
    await save({ steps: [...r.steps, { id: uid(), title: label, icon, mins: mins ? Number(mins) : undefined, photoId }] })
    setTitle(''); setMins(''); setPhotoId(undefined)
  }
  async function addPicture(f?: File) {
    if (!f) return
    const blob = await shrinkImage(f)
    const name = title.trim() || f.name.replace(/\.[^.]+$/, '')
    setPhotoId((await db.photos.add({ blob, name, createdAt: Date.now() } as never)) as number)
  }
  async function removePicture(p: PhotoBlob) {
    if (!confirm(`Delete "${p.name ?? 'this picture'}" from your library? Steps that use it will fall back to the default picture.`)) return
    if (photoId === p.id) setPhotoId(undefined)
    await db.photos.delete(p.id)
  }
  async function duplicate() {
    const { id: _id, ...rest } = r
    const copy = await db.routines.add({ ...rest, name: `${r.name} (copy)`, steps: r.steps.map((s) => ({ ...s, id: uid() })) } as never)
    onCopied(copy as number)
  }

  return (
    <div className="grid g2 no-print">
      <div className="card" style={{ marginTop: 0 }}>
        <h3>Routine settings</h3>
        <div className="stack" style={{ marginTop: 10 }}>
          <label className="f">Name<input value={r.name} onChange={(e) => save({ name: e.target.value })} /></label>
          <div className="row">
            <label className="f">For<select value={r.memberId ?? ''} onChange={(e) => save({ memberId: e.target.value ? Number(e.target.value) : undefined })}><option value="">Everyone</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
            <label className="f">Part of day<select value={r.block} onChange={(e) => save({ block: e.target.value as Routine['block'] })}><option value="morning">Morning</option><option value="after_school">After school</option><option value="bedtime">Bedtime</option><option value="custom">Custom</option></select></label>
          </div>
          <div className="row">{DOW.map((d, i) => <button key={d} className={`tab ${r.days.includes(i) ? 'on' : ''}`} onClick={() => save({ days: r.days.includes(i) ? r.days.filter((x) => x !== i) : [...r.days, i].sort() })}>{d}</button>)}</div>
        </div>
        <h3 style={{ marginTop: 18 }}>Steps in order</h3>
        <div className="stack" style={{ marginTop: 10 }}>
          {r.steps.length === 0 && <Empty>Add your first step on the right.</Empty>}
          {r.steps.map((s, i) => (
            <div className="item" key={s.id}>
              <span className="step-num">{i + 1}</span><span className="step-pic" style={{ width: 44, height: 44 }}><Pic s={s} size={30} /></span>
              <div className="grow"><input value={s.title} style={{ width: '100%' }} onChange={(e) => save({ steps: r.steps.map((x) => x.id === s.id ? { ...x, title: e.target.value } : x) })} aria-label="Step name" /></div>
              <input type="number" min={0} max={90} placeholder="min" style={{ width: 62 }} value={s.mins ?? ''} onChange={(e) => save({ steps: r.steps.map((x) => x.id === s.id ? { ...x, mins: e.target.value ? Number(e.target.value) : undefined } : x) })} aria-label="Minutes" />
              <button className="btn ghost sm" onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp size={15} /></button>
              <button className="btn ghost sm" onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown size={15} /></button>
              <button className="btn ghost sm danger" onClick={() => save({ steps: r.steps.filter((x) => x.id !== s.id) })} aria-label="Remove step"><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 16 }}>
          <button className="btn sm" onClick={duplicate}><Copy size={14} />Duplicate routine</button>
          <button className="btn danger sm" onClick={async () => { if (confirm(`Delete routine "${r.name}"?`)) { await db.routines.delete(r.id); onDeleted() } }}><Trash2 size={14} />Delete routine</button>
        </div>
      </div>

      <div className="card" style={{ marginTop: 0 }}>
        <h3>My pictures</h3>
        <div className="muted small">Every picture you upload is saved here. Tap one to use it in the step you are adding, in any routine.</div>
        <div className="icon-grid" style={{ marginTop: 10 }}>
          {library.length === 0 && <Empty>No pictures yet. Upload one below.</Empty>}
          {[...library].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')).map((p) => (
            <LibraryTile key={p.id} p={p} selected={photoId === p.id} onPick={() => setPhotoId(photoId === p.id ? undefined : p.id)} onRemove={() => removePicture(p)} />
          ))}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <label className="btn sm"><ImagePlus size={15} />Upload new picture<input type="file" accept="image/*" hidden onChange={(e) => addPicture(e.target.files?.[0])} /></label>
          {photoId && <span className="muted small">Picture chosen for this step ✓</span>}
        </div>

        <h3 style={{ marginTop: 18 }}>Add a step</h3>
        <div className="row" style={{ margin: '10px 0' }}>
          <input style={{ flex: 1 }} placeholder="Search built-in pictures (tooth, dog, bed…)" value={q} onChange={(e) => setQ(e.target.value)} />
          {prefs.hidden.length > 0 && <button className="btn sm" onClick={() => setHidden([])}><Eye size={14} />Restore {prefs.hidden.length} hidden</button>}
          <button className="btn sm danger" onClick={() => { if (confirm('Hide all built-in pictures? Only your own pictures will show in this picker. You can restore them any time.')) setHidden(ICONS.map((i) => i.key)) }}><EyeOff size={14} />Hide all</button>
        </div>
        {!q && <div className="row" style={{ marginBottom: 8 }}>{Object.entries(ICON_CATS).map(([k, l]) => <button key={k} className={`tab ${cat === k ? 'on' : ''}`} onClick={() => setCat(k)}>{l}</button>)}</div>}
        <div className="icon-grid">
          {list.length === 0 && <Empty>All of these are hidden. Use Restore above.</Empty>}
          {list.map((i) => (
            <div key={i.key} style={{ position: 'relative' }}>
              <button className={`icon-tile ${icon === i.key ? 'on' : ''}`} style={{ width: '100%' }} onClick={() => { setIcon(i.key); if (!title) setTitle(i.label) }}><i.I size={30} />{i.label}</button>
              <button className="btn ghost sm" onClick={() => setHidden([...prefs.hidden, i.key])} aria-label={`Hide ${i.label}`} style={{ position: 'absolute', top: 2, right: 2, padding: 2 }}><EyeOff size={12} /></button>
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <label className="f">Words<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={getIcon(icon).label} /></label>
          <label className="f" style={{ flex: '0 0 90px' }}>Minutes<input type="number" min={0} max={90} value={mins} onChange={(e) => setMins(e.target.value)} /></label>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <span className="sp" /><button className="btn primary" onClick={add}><Plus size={16} />Add step</button>
        </div>
      </div>
    </div>
  )
}

/* ---------- print studio ---------- */
const DAY_LETTER = ['Su', 'M', 'T', 'W', 'TH', 'F', 'Sa']

function PrintStudio({ r, childName }: { r: Routine; childName?: string }) {
  const [layout, setLayout] = useState<'list' | 'grid'>('list')
  const [colSetting, setColSetting] = useState<'auto' | '1' | '2' | '3'>('auto')
  const [size, setSize] = useState(72)
  const [boxes, setBoxes] = useState(true)
  const [nums, setNums] = useState(true)
  const days = [...r.days].sort((a, b) => a - b)
  const n = r.steps.length
  // long lists split into 2 or 3 columns so they still fit one page
  const autoCols = n > 18 ? 3 : n > 9 ? 2 : 1
  const cols = colSetting === 'auto' ? autoCols : Number(colSetting)
  const pic = cols > 1 ? Math.min(size, 60) : size
  return (
    <>
      <div className="card no-print">
        <div className="row">
          <div className="seg"><button className={layout === 'list' ? 'on' : ''} onClick={() => setLayout('list')}>Rows</button><button className={layout === 'grid' ? 'on' : ''} onClick={() => setLayout('grid')}>Cards</button></div>
          <label className="row muted">Columns<select value={colSetting} onChange={(e) => setColSetting(e.target.value as 'auto' | '1' | '2' | '3')}><option value="auto">Auto</option><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label>
          <label className="row muted">Picture size<input type="range" min={44} max={140} value={size} onChange={(e) => setSize(Number(e.target.value))} /></label>
          <label className="row muted"><input type="checkbox" checked={nums} onChange={(e) => setNums(e.target.checked)} />Numbers</label>
          <label className="row muted"><input type="checkbox" checked={boxes} onChange={(e) => setBoxes(e.target.checked)} />Check boxes</label>
          <span className="sp" />
          <button className="btn primary" onClick={() => window.print()}><Printer size={16} />Print</button>
        </div>
        <div className="muted small" style={{ marginTop: 8 }}>Prints black and white on Letter or A4, filling the page. Auto uses 2 columns for longer lists and 3 for very long ones. Check boxes show one box per day this routine runs. In the print dialog, turn off "headers and footers" for the cleanest page.</div>
      </div>
      <div className="print-root">
        <div className="pr-sheet pr-fill">
          <div className="pr-head"><h1>{r.name}</h1><div style={{ fontSize: 22, fontWeight: 700 }}>{childName ?? ''}</div></div>
          <div className={layout === 'grid' ? 'pr-grid' : 'pr-list'} style={{ ['--cols' as string]: cols }}>
            {r.steps.map((s, i) => (
              <div className="pr-step" key={s.id}>
                {nums && <div className="pr-num">{i + 1}</div>}
                <div className="pr-pic" style={{ width: pic, height: pic }}><Pic s={s} size={pic} print /></div>
                <div className="pr-label">{s.title}{s.mins ? <span style={{ fontSize: 16, fontWeight: 500 }}> ({s.mins} min)</span> : null}</div>
                {boxes && days.length > 0 && (
                  <div className="pr-days">
                    {days.map((d) => <div className="pr-dcol" key={d}><span>{DAY_LETTER[d]}</span><i className="pr-box" /></div>)}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="pr-foot">BindingTies • {r.steps.length} steps • I did it! ⭐</div>
        </div>
      </div>
    </>
  )
}
