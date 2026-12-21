import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { MapPin, Navigation, Trash2 } from 'lucide-react'
import { db, getKV, setKV, type CheckIn } from '../db'
import { useApp } from '../ctx'
import { useMembers } from '../lib/useData'
import { Empty, MemberPick, Modal, Who } from './ui'

/** check-ins older than this disappear for everyone */
const KEEP_MS = 24 * 60 * 60 * 1000

const mapsUrl = (c: CheckIn) => `https://www.google.com/maps/search/?api=1&query=${c.lat.toFixed(6)},${c.lng.toFixed(6)}`

function ago(ts: number, now: number) {
  const m = Math.round((now - ts) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  return `${h} hr${h > 1 ? 's' : ''} ago`
}

function here(): Promise<GeolocationPosition> {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('This device cannot share its location.'))
    navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 })
  })
}

/** Family check-ins: tap to share where you are right now. Nothing is tracked in the background. */
export default function CheckIns() {
  const { me, toast } = useApp()
  const members = useMembers()
  const rows = useLiveQuery(() => db.checkins.toArray(), [], [] as CheckIn[])
  const [picked, setWho] = useState<number | undefined>()
  const who = me ?? picked
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState(false)
  const [note, setNote] = useState('')
  const [now, setNow] = useState(() => Date.now())

  // keep "x min ago" fresh and clear out old check-ins
  useEffect(() => {
    const clean = () => {
      const t = Date.now()
      const old = rows.filter((r) => t - r.ts > KEEP_MS).map((r) => r.id)
      if (old.length) void db.checkins.bulkDelete(old)
      setNow(t)
    }
    const first = setTimeout(clean, 0)
    const t = setInterval(clean, 60000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [rows])

  const fresh = rows.filter((r) => now - r.ts <= KEEP_MS && members.some((m) => m.id === r.memberId)).sort((a, b) => b.ts - a.ts)
  const mem = (id: number) => members.find((m) => m.id === id)
  const mine = who != null ? fresh.find((r) => r.memberId === who) : undefined

  async function start() {
    if (who == null) return toast({ title: 'Pick who is checking in first', kind: 'warn' })
    if (!(await getKV<boolean>('locConsent', false))) return setAsk(true)
    await send()
  }

  async function send() {
    if (who == null) return
    setAsk(false)
    setBusy(true)
    try {
      const p = await here()
      const row: CheckIn = { id: who, memberId: who, lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy), ts: Date.now(), note: note.trim() || undefined }
      await db.checkins.put(row)
      setNote('')
      toast({ title: 'Checked in', body: 'Your family can see where you are for the next 24 hours.' })
    } catch (e) {
      const code = (e as GeolocationPositionError).code
      toast({ title: 'Could not get your location', body: code === 1 ? 'Location is blocked. Allow it for BindingTies in your phone or browser settings, then try again.' : 'Try again outside or with Wi-Fi on.', kind: 'warn' })
    } finally { setBusy(false) }
  }

  return (
    <div className="card" style={{ marginTop: 0 }}>
      <div className="row between"><h3><MapPin size={16} style={{ verticalAlign: -2 }} /> Family check-ins</h3></div>
      <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: 'wrap' }}>
        {me == null && <MemberPick members={members} value={who} onChange={setWho} any anyLabel="Who are you?" />}
        <input placeholder="Note (optional), like At practice" value={note} onChange={(e) => setNote(e.target.value)} maxLength={60} style={{ flex: 1, minWidth: 140 }} />
        <button className="btn sm primary" disabled={busy} onClick={() => void start()}><Navigation size={14} style={{ verticalAlign: -2 }} /> {busy ? 'Finding you...' : 'Check in'}</button>
      </div>
      <div className="stack" style={{ marginTop: 10 }}>
        {fresh.length === 0 && <Empty>No check-ins today. Tap Check in to share where you are.</Empty>}
        {fresh.map((c) => {
          const m = mem(c.memberId)
          return (
            <div className="item" key={c.id}>
              <Who m={m} />
              <div className="grow"><div className="title">{m?.name}{c.note ? ` • ${c.note}` : ''}</div><div className="muted">{ago(Math.min(c.ts, now), now)}{c.acc && c.acc > 200 ? ' • rough spot' : ''}</div></div>
              <a className="btn sm" href={mapsUrl(c)} target="_blank" rel="noopener noreferrer">Open in Google Maps</a>
              {c.memberId === who && <button className="btn ghost sm" aria-label="Remove my check-in" title="Remove my check-in" onClick={() => void db.checkins.delete(c.id)}><Trash2 size={14} /></button>}
            </div>
          )
        })}
      </div>
      {mine && <div className="muted" style={{ marginTop: 8, fontSize: 13 }}>Your spot clears on its own after 24 hours. Tap the trash can to remove it now.</div>}
      {ask && (
        <Modal title="Share your location?" onClose={() => setAsk(false)}>
          <p>When you tap <b>Check in</b>, BindingTies saves where you are at that moment and shows it to your family (parents and full-access members). Sitters do not see it.</p>
          <p>It is never tracked in the background. Only the spot from your tap is shared, and it clears after 24 hours.</p>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <button className="btn" onClick={() => setAsk(false)}>Not now</button>
            <button className="btn primary" onClick={() => { void setKV('locConsent', true).then(send) }}>Share my spot</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
