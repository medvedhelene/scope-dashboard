import { Fragment, useMemo, useState, type ReactNode } from 'react'
import DATA from './data.json'
import { BarChart } from '@/components/charts/bar-chart'
import { Bar } from '@/components/charts/bar'
import { BarXAxis } from '@/components/charts/bar-x-axis'
import { BarYAxis } from '@/components/charts/bar-y-axis'
import { AreaChart } from '@/components/charts/area-chart'
import { Area } from '@/components/charts/area'
import { XAxis } from '@/components/charts/x-axis'
import { YAxis } from '@/components/charts/y-axis'
import { Grid } from '@/components/charts/grid'
import { ChartTooltip } from '@/components/charts/tooltip'
import { FunnelChart } from '@/components/charts/funnel-chart'
import { WorldSpendMap } from '@/components/charts/world-spend-map'

declare const __BUILT_AT__: string

type Row = Record<string, any>
type Range = [string | null, string | null]

const CalendarIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" />
    <line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
  </svg>
)
const RefreshIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12a9 9 0 1 1-2.64-6.36" /><polyline points="21 3 21 9 15 9" />
  </svg>
)
const fmtDT = (d: Date) => d.toLocaleString('ru-RU', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
})

// ---------- форматирование ----------
const fmtN = (n: number) => Math.round(n).toLocaleString('ru-RU')
const fmtM = (n: number) => '$' + Math.round(n).toLocaleString('ru-RU')
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
const MEDIUM_LABEL: Row = {
  cpc: 'платная реклама', organic: 'органика', referral: 'переход с сайта',
  social: 'соцсети', '(none)': 'прямой заход', '(not set)': 'не определено',
}
const mediumLabel = (m: string) => MEDIUM_LABEL[m] ?? m
// Короткое пояснение «что это» для источников, которые не говорят сами за себя
const utmExplain = (source: string, campaign: string): string | null => {
  if (source === '(direct)') return 'Нет referrer и UTM: прямой заход, репост в мессенджере или потерянная метка'
  if (source === 'ovva-meta') return 'Вся платная реклама Meta (Facebook+Instagram) — детали в «Платный трафик»'
  if (source === 'ig') return 'Переход по ссылке в шапке профиля (link in bio) Instagram Scope'
  if (source.startsWith('t.co')) return 'Клик по ссылке из твита/ретвита в X (Twitter) — UTM не сохранился'
  if (source === 'youtube' && campaign === 'vlog_to_scope') return 'Видео у блогера Vlog Man с упоминанием Scope360'
  if (source === 'google') return 'Обычная органическая выдача Google'
  if (source === 'bing') return 'Обычная органическая выдача Bing'
  if (source === '(not set)') return 'GA4 не смог определить источник перехода'
  if (source.includes('instagram.com')) return 'Переход из Instagram (сторис, посты, директ)'
  if (source.includes('facebook.com')) return 'Переход из Facebook (посты, группы, репосты)'
  if (source === 'yandex.ru') return 'Органическая выдача Яндекса'
  if (source === 'x') return 'Платная реклама в X (Twitter)'
  return null
}
const mLabel = (m: string) => MONTHS[+m.slice(5, 7) - 1] + ' ' + m.slice(2, 4)
const wLabel = (w: string) => +w.slice(8) + ' ' + MONTHS[+w.slice(5, 7) - 1] + ' ' + w.slice(2, 4)
const comma = (s: string | number) => String(s).replace('.', ',')
const shiftDays = (iso: string, days: number) => {
  const dt = new Date(iso + 'T00:00:00Z')
  dt.setUTCDate(dt.getUTCDate() + days)
  return dt.toISOString().slice(0, 10)
}
const TODAY = new Date().toISOString().slice(0, 10)
const MIN_DATE = '2024-03-01'

const TABS = [
  { id: 'kpi', label: 'Ключевые показатели' },
  { id: 'users', label: 'Пользователи и продукт' },
  { id: 'marketing', label: 'Маркетинг' },
  { id: 'ads', label: 'Платный трафик' },
  { id: 'conclusions', label: 'Выводы' },
  { id: 'subscriptions', label: 'Подписки' },
  { id: 'banners', label: 'Банери' },
  { id: 'ab', label: 'А/В тестування' },
] as const


// ---------- А/В тестирование: статус по ТЗ (ClickUp #86cbd53ta) ----------
// Статусы — снимок QA-проверки на stage от 07.10.2026; обновляются вручную.
const AB_EXPECTED_CENTS: Record<string, number> = {
  'tier_1|base|month': 2000, 'tier_2|base|month': 1500, 'tier_3|base|month': 1000,
  'tier_1|base|year': 15000, 'tier_2|base|year': 11300, 'tier_3|base|year': 8300,
  'tier_1|pro|month': 4500, 'tier_2|pro|month': 3500, 'tier_3|pro|month': 2500,
  'tier_1|pro|year': 45000, 'tier_2|pro|year': 34000, 'tier_3|pro|year': 25000,
}
type AbState = 'ok' | 'warn' | 'todo'
const AB_ITEMS: Array<{ key: string; title: string; what: string; state: AbState; status: string }> = [
  { key: 'trial_price_geo_v1', title: 'Trial за $1 (не Украина)', state: 'ok',
    what: 'Не-украинские IP платят $1 за активацию trial; Украина получает бесплатный.',
    status: 'Механизм работает на stage: UA исключена, остальные видят «Try Base $1.00, 7 days free».' },
  { key: 'ppp_pricing_geo_v1', title: 'Гео-цены (PPP)', state: 'warn',
    what: 'Tier 1 — текущая цена, Tier 2 (Польша/СНГ/LatAm) −25%, Tier 3 (Азия/Африка) −45%.',
    status: 'Месячные цены совпадают с ТЗ; годовые — нет (urgent-дефект). Трекинг гео и мапинг стран работают.' },
  { key: 'card_precheck', title: 'Предверификация карты ($1 с возвратом)', state: 'todo',
    what: 'Пробное списание $1 с возвратом при активации бесплатного trial.',
    status: 'Не сделано: в коде биллинга нет ни SetupIntent, ни payment_method_collection.' },
  { key: 'annual_default', title: 'Annual по умолчанию на экране тарифов', state: 'todo',
    what: 'Front + design: годовой тариф выбран по умолчанию.',
    status: 'Не сделано: на Settings → Plans по умолчанию выбран Monthly.' },
]
const AB_TITLES: Record<string, string> = {
  account_addon_v1: 'Дополнительный аккаунт (add-on)', ai_credit_pack_v1: 'Пакет AI-кредитов', dunning_v1: 'Повторные списания (dunning)',
  plan_name_rebranding_v1: 'Новые названия тарифов', solo_plan_v1: 'Тариф Solo', trial_winback_v1: 'Возврат после trial (winback)',
}
const isCtrlVariant = (v: string) => v === 'standard' || v === 'free' || v === 'control'
const AB_VARIANT_NAMES: Record<string, string> = { standard: 'standard (контроль)', ppp: 'ppp', paid_1_usd: 'trial за $1' }
const normCdf = (z: number) => {
  // аппроксимация erf (Abramowitz–Stegun 7.1.26)
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2)
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2)
  return 0.5 * (1 + (z >= 0 ? y : -y))
}
// двусторонний z-тест на разницу долей; null — считать нечего
const zTestP = (x1: number, n1: number, x2: number, n2: number) => {
  if (!n1 || !n2) return null
  const pp = (x1 + x2) / (n1 + n2), se = Math.sqrt(pp * (1 - pp) * (1 / n1 + 1 / n2))
  if (!se) return null
  return 2 * (1 - normCdf(Math.abs((x2 / n2 - x1 / n1) / se)))
}

const inRange = (d: string, [f, t]: Range) => (!f || d >= f) && (!t || d <= t)
const monthInRange = (m: string, [f, t]: Range) => (!f || m >= f.slice(0, 7)) && (!t || m <= t.slice(0, 7))
// неделя попадает, если пересекается с периодом
const weekInRange = (w: string, [f, t]: Range) => (!f || w >= shiftDays(f, -6)) && (!t || w <= t)

// цвета серий — из темы; статусы — фиксированные
const C = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)']
const GOOD = '#16a34a'
const WARN = '#f59e0b'
const CRIT = '#dc2626'

// ---------- каркас ----------
function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-3.5 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
        {right}
      </h2>
      {children}
    </section>
  )
}

function Card({ title, note, wide, right, stretch, children }: {
  title: string; note?: string; wide?: boolean; right?: ReactNode; stretch?: boolean; children: ReactNode
}) {
  return (
    <div className={'min-w-0 rounded-xl border border-border bg-card text-card-foreground p-4 pb-5 '
      + (wide ? 'md:col-span-2 ' : '') + (stretch ? 'flex flex-col' : '')}>
      <div className="mb-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div>
          <h3 className="text-[15px] font-semibold">{title}</h3>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
        {right}
      </div>
      {stretch ? <div className="min-h-0 flex-1">{children}</div> : children}
    </div>
  )
}

const SOURCE_COLORS: Record<string, string> = {
  PostHog: 'text-violet-500 bg-violet-500/10',
  Metabase: 'text-sky-500 bg-sky-500/10',
  GA4: 'text-amber-500 bg-amber-500/10',
  Clarity: 'text-rose-500 bg-rose-500/10',
}
function SourceTag({ source }: { source: keyof typeof SOURCE_COLORS }) {
  return <span className={'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ' + SOURCE_COLORS[source]}>{source}</span>
}
function DataSinceTag({ date }: { date: string }) {
  return (
    <span className="rounded-full border border-red-600 bg-red-600/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-red-500">
      Сбор данных начат с {date}
    </span>
  )
}

function Tile({ label, value, sub }: { label: ReactNode; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-card text-card-foreground px-4 py-3">
      <div className="text-[13px] text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-[26px] font-semibold leading-tight">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  )
}

function Callout({ children }: { children: ReactNode }) {
  return (
    <div className="mt-3 rounded-r-xl border-l-[3px] bg-card text-sm text-muted-foreground px-4 py-2.5"
      style={{ borderLeftColor: WARN }}>
      {children}
    </div>
  )
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
      {items.map(it => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: it.color }} />
          {it.label}
        </span>
      ))}
    </div>
  )
}

// ---------- плитка креатива с превью по наведению ----------
function CreativeTile({ r }: { r: Row }) {
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  return (
    <div className="rounded-lg border border-border bg-background/40 p-3"
      onMouseEnter={e => r.thumbnail_url && setHover({ x: e.clientX, y: e.clientY })}
      onMouseMove={e => setHover(h => (h ? { x: e.clientX, y: e.clientY } : h))}
      onMouseLeave={() => setHover(null)}>
      <div className="truncate text-[13px] font-semibold" title={r.ad_name}>{r.ad_name}</div>
      <div className="truncate text-[11px] text-muted-foreground" title={r.campaign_name}>{r.campaign_name}</div>
      <div className="mt-2 space-y-1 text-[12.5px]">
        <div className="flex justify-between"><span className="text-muted-foreground">расходы</span><b>{fmtM(r.spend)}</b></div>
        <div className="flex justify-between"><span className="text-muted-foreground">регистраций</span><b>{fmtN(r.regs)}</b></div>
        {r.leads > 0 && (
          <div className="flex justify-between"><span className="text-muted-foreground">лидов</span><b>{fmtN(r.leads)}</b></div>
        )}
        <div className="flex justify-between"><span className="text-muted-foreground">цена рег.</span>
          <b>{r.cost_per_reg != null ? '$' + comma(r.cost_per_reg) : '—'}</b></div>
      </div>
      {hover && r.thumbnail_url && (
        <div className="pointer-events-none fixed z-30 rounded-lg border border-border bg-card p-1.5 shadow-lg"
          style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <img src={r.thumbnail_url} alt={r.ad_name} className="h-40 w-40 rounded-md object-cover" />
        </div>
      )}
    </div>
  )
}

function EmptyNote() {
  return <p className="py-10 text-center text-sm text-muted-foreground">Нет данных за выбранный период.</p>
}

// ---------- глобальный фильтр периода ----------
function FilterBar({ preset, setPreset, from, setFrom, to, setTo, right }: {
  preset: string; setPreset: (v: string) => void
  from: string; setFrom: (v: string) => void
  to: string; setTo: (v: string) => void
  right?: ReactNode
}) {
  const opt = (v: string, name: ReactNode, label?: string) => (
    <button type="button" onClick={() => setPreset(v)} aria-pressed={preset === v}
      aria-label={label} title={label}
      className={'px-3 py-1.5 text-[13px] transition-colors ' +
        (preset === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
      {name}
    </button>
  )
  return (
    <div className="sticky top-0 z-20 -mx-6 mt-6 border-y border-border bg-background/95 px-6 py-2.5 backdrop-blur">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-[13px] font-medium text-muted-foreground">Период</span>
        <div className="flex overflow-hidden rounded-lg border border-border [&>button+button]:border-l [&>button+button]:border-border">
          {opt('all', 'Всё время')}{opt('365', 'Год')}{opt('90', '90 дней')}{opt('30', '30 дней')}{opt('custom', <CalendarIcon />, 'Свой период')}
        </div>
        {preset === 'custom' && (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <input type="date" value={from} min={MIN_DATE} max={TODAY} onChange={e => setFrom(e.target.value)}
              className="rounded-lg border border-border bg-card px-2 py-1 text-[13px] text-foreground" />
            —
            <input type="date" value={to} min={MIN_DATE} max={TODAY} onChange={e => setTo(e.target.value)}
              className="rounded-lg border border-border bg-card px-2 py-1 text-[13px] text-foreground" />
          </span>
        )}
        {right && <span className="ml-auto">{right}</span>}
      </div>
    </div>
  )
}

// ---------- виджет выручки ----------
type Gran = 'week' | 'month' | 'quarter'

function RevenueCard({ range, daily }: { range: Range; daily: Row[] }) {
  const [gran, setGran] = useState<Gran>('month')

  const rows = useMemo(() => {
    const key = (d: string) => {
      if (gran === 'month') return d.slice(0, 7)
      if (gran === 'quarter') return d.slice(0, 4) + '-Q' + (Math.floor((+d.slice(5, 7) - 1) / 3) + 1)
      return shiftDays(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7))
    }
    const label = (k: string) =>
      gran === 'month' ? mLabel(k)
        : gran === 'quarter' ? 'Q' + k.slice(6) + ' ' + k.slice(2, 4)
        : +k.slice(8) + ' ' + MONTHS[+k.slice(5, 7) - 1]
    const map = new Map<string, Row>()
    for (const r of daily) {
      if (!inRange(r.d as string, range)) continue
      const k = key(r.d as string)
      const o = map.get(k) ?? { k, label: label(k), sales: 0, revenue: 0 }
      o.sales += r.sales; o.revenue += r.revenue
      map.set(k, o)
    }
    return [...map.values()].sort((a, b) => (a.k < b.k ? -1 : 1))
  }, [gran, range, daily])

  const seg = (g: Gran, name: string) => (
    <button type="button" onClick={() => setGran(g)} aria-pressed={gran === g}
      className={'px-3 py-1.5 text-[13px] transition-colors ' +
        (gran === g ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
      {name}
    </button>
  )

  return (
    <Card wide title="Выручка, $" note="Успешные платежи. Крайний период может быть неполным."
      right={
        <div className="flex overflow-hidden rounded-lg border border-border [&>button+button]:border-l [&>button+button]:border-border">
          {seg('week', 'Недели')}{seg('month', 'Месяцы')}{seg('quarter', 'Кварталы')}
        </div>
      }>
      {rows.length ? (
        <BarChart key={gran + range.join()} data={rows} xDataKey="label" aspectRatio="16 / 5"
          margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
          <Grid horizontal />
          <YAxis orientation="right" numTicks={4} formatValue={v => fmtM(v)} />
          <Bar dataKey="revenue" fill={C[0]} lineCap={3} />
          <BarXAxis maxLabels={12} />
          <ChartTooltip showDatePill={false} rows={(p: Row) => [
            { color: C[0], label: 'выручка', value: fmtM(p.revenue as number) },
            { color: 'transparent', label: 'оплат', value: fmtN(p.sales as number) },
            { color: 'transparent', label: 'средний чек', value: '$' + comma(((p.revenue as number) / (p.sales as number)).toFixed(2)) },
          ]} />
        </BarChart>
      ) : <EmptyNote />}
    </Card>
  )
}

// ---------- когорты ----------
function CohortTable({ range, cohorts }: { range: Range; cohorts: Row[] }) {
  const today = new Date()
  const rows: Row[] = cohorts.filter((r: Row) => monthInRange(r.cohort, range))
  if (!rows.length) return <EmptyNote />
  const max = Math.max(...rows.flatMap(r => [r.pay7, r.pay30, r.pay90].map(v => v / r.users * 100)), 0.01)
  const windows = [{ n: 7, k: 'pay7' }, { n: 30, k: 'pay30' }, { n: 90, k: 'pay90' }] as const
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[13.5px] tabular-nums">
        <thead>
          <tr className="text-muted-foreground [&>th]:border-b [&>th]:border-border [&>th]:px-3 [&>th]:py-2 [&>th]:text-right [&>th]:font-semibold">
            <th className="!text-left">Когорта</th><th>Юзеров</th><th>≤7 дней</th><th>≤30 дней</th><th>≤90 дней</th><th>Оплатили всего</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const [y, m] = (r.cohort as string).split('-').map(Number)
            const monthEnd = new Date(Date.UTC(y, m, 0))
            return (
              <tr key={r.cohort} className="[&>td]:border-b [&>td]:border-border [&>td]:px-3 [&>td]:py-2 [&>td]:text-right">
                <td className="!text-left">{mLabel(r.cohort)}</td>
                <td>{fmtN(r.users)}</td>
                {windows.map(w => {
                  const mature = new Date(monthEnd.getTime() + w.n * 86400000) <= today
                  if (!mature) return <td key={w.k} className="text-muted-foreground">—</td>
                  const pct = (r[w.k] as number) / r.users * 100
                  return (
                    <td key={w.k} title={r[w.k] + ' чел.'}
                      style={pct > 0 ? { background: `rgba(57,135,229,${(0.06 + 0.36 * pct / max).toFixed(2)})` } : undefined}>
                      {comma(pct.toFixed(2))}%
                    </td>
                  )
                })}
                <td>{r.pay_ever} · {comma((r.pay_ever / r.users * 100).toFixed(2))}%</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// ---------- приложение ----------
function JournalDashboard({ onSwitch }: { onSwitch: (p: Product) => void }) {
  const [D, setD] = useState<Row>(DATA as Row)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshErr, setRefreshErr] = useState<string | null>(null)
  const [preset, setPreset] = useState('90')

  const refresh = async () => {
    setRefreshing(true); setRefreshErr(null)
    try {
      const res = await fetch('/api/refresh', { method: 'POST' })
      if (!res.ok) throw new Error('api')
      setD(await res.json()); setUpdatedAt(new Date())
    } catch {
      try {
        const res = await fetch('dashboard_data.json?' + Date.now())
        if (!res.ok) throw new Error('static')
        setD(await res.json()); setUpdatedAt(new Date())
        setRefreshErr('живое обновление здесь недоступно (на проде нет сервера для него) — показаны данные из последней автоматической выгрузки')
      } catch {
        setRefreshErr('обновление недоступно в этой среде — запустите serve.py локально')
      }
    } finally {
      setRefreshing(false)
    }
  }
  const [from, setFrom] = useState(MIN_DATE)
  const [to, setTo] = useState(TODAY)
  const [tab, setTab] = useState(TABS[0].id)

  const range = useMemo((): Range => {
    if (preset === 'all') return [null, null]
    if (preset === 'custom') return [from, to]
    return [shiftDays(TODAY, -(+preset) + 1), TODAY]
  }, [preset, from, to])
  const rkey = range.join()

  // Платный трафик по умолчанию смотрим за текущий месяц — отдельно от
  // глобального фильтра периода, чтобы не менять дефолт для других разделов.
  const [adsPreset, setAdsPreset] = useState('90')
  const [adsFrom, setAdsFrom] = useState(MIN_DATE)
  const [adsTo, setAdsTo] = useState(TODAY)
  const adsRange = useMemo((): Range => {
    if (adsPreset === 'month') return [TODAY.slice(0, 7) + '-01', TODAY]
    if (adsPreset === 'all') return [null, null]
    if (adsPreset === 'custom') return [adsFrom, adsTo]
    return [shiftDays(TODAY, -(+adsPreset) + 1), TODAY]
  }, [adsPreset, adsFrom, adsTo])
  const adsRkey = adsRange.join()

  const us = D.users_summary[0]
  const tv = D.time_to_value[0]
  const cl = D.clarity ?? null
  const clHist: Row[] = D.clarity_history ?? []
  // ---- А/В тестирование ----
  const abSource: string | null = D.ab_source ?? null
  const abVariants = useMemo(() => {
    const assign: Row[] = D.ab_assignments ?? []
    const checks: Row[] = D.ab_checkouts ?? []
    const sales: Row[] = D.ab_sales ?? []
    const map = new Map<string, Row>()
    const get = (exp: string, v: string) => {
      const k = exp + '|' + v
      const o = map.get(k) ?? { exp, variant: v, assigned: 0, checkouts: 0, checkoutUsers: 0, paidUsers: 0, invoices: 0, failed: 0, revenue: 0 }
      map.set(k, o); return o
    }
    for (const r of assign) get(r.experiment_key, r.variant_key).assigned += r.users
    for (const r of checks) { const o = get(r.experiment_key, r.variant_key); o.checkouts += r.checkouts; o.checkoutUsers += r.users }
    for (const r of sales) {
      const o = get(r.experiment_key, r.variant_key)
      if (r.status === 'success') { o.invoices += r.invoices; o.paidUsers += r.users; o.revenue += r.revenue }
      else if (r.status === 'failed') o.failed += r.invoices
    }
    const byExp = new Map<string, Row[]>()
    for (const o of map.values()) byExp.set(o.exp, [...(byExp.get(o.exp) ?? []), o])
    return [...byExp.entries()].map(([exp, vs]) => {
      vs.sort((a, b) => (isCtrlVariant(a.variant) ? -1 : isCtrlVariant(b.variant) ? 1 : b.assigned - a.assigned))
      const ctrl = vs.find(v => isCtrlVariant(v.variant))
      const rows = vs.map(v => {
        const p = ctrl && v !== ctrl ? zTestP(ctrl.paidUsers, ctrl.assigned, v.paidUsers, v.assigned) : null
        const small = !ctrl || v === ctrl ? null : Math.min(ctrl.assigned, v.assigned) < 30
        return { ...v, checkoutRate: v.assigned ? v.checkoutUsers / v.assigned * 100 : null, paidRate: v.assigned ? v.paidUsers / v.assigned * 100 : null,
          arpu: v.assigned ? v.revenue / v.assigned : null, p, small }
      })
      return { exp, rows, hasControl: !!ctrl, total: rows.reduce((a, r) => a + r.assigned, 0) }
    }).sort((a, b) => b.total - a.total)
  }, [D])
  // Сравнение контроль vs тест: в тест входят все юзеры варианта, включая назначенных до появления контроля.
  const abCompare = useMemo(() => {
    const cohortRows: Row[] = D.ab_cohorts ?? abVariants.flatMap(e => e.rows.map((r: Row) => ({
      experiment_key: e.exp, variant_key: r.variant, cohort: e.hasControl ? 'test' : 'rollout', cutoff: null,
      assigned: r.assigned, checkout_users: r.checkoutUsers, paid_users: r.paidUsers, revenue: r.revenue,
    })))
    const zero = { assigned: 0, checkoutUsers: 0, paidUsers: 0, revenue: 0 }
    const side = (rs: Row[]) => {
      const o = rs.reduce((a, r) => ({ assigned: a.assigned + r.assigned, checkoutUsers: a.checkoutUsers + r.checkout_users,
        paidUsers: a.paidUsers + r.paid_users, revenue: a.revenue + r.revenue }), zero)
      return { ...o, checkoutRate: o.assigned ? o.checkoutUsers / o.assigned * 100 : null, paidRate: o.assigned ? o.paidUsers / o.assigned * 100 : null,
        arpu: o.assigned ? o.revenue / o.assigned : null }
    }
    return [...new Set(cohortRows.map(r => r.experiment_key))].map(exp => {
      const mine = cohortRows.filter(r => r.experiment_key === exp)
      const test = mine.filter(r => r.cohort === 'test')
      const testVar: string = mine.find(r => !isCtrlVariant(r.variant_key))?.variant_key ?? ''
      const c = side(mine.filter(r => isCtrlVariant(r.variant_key)))
      const t = side(mine.filter(r => r.variant_key === testVar))
      const pair = c.assigned > 0 && t.assigned > 0
      return {
        exp, testVar, c, t, hasControl: c.assigned > 0, cutoff: String(test[0]?.cutoff ?? ''),
        small: !pair,
        pPaid: pair ? zTestP(c.paidUsers, c.assigned, t.paidUsers, t.assigned) : null,
        pCheckout: pair ? zTestP(c.checkoutUsers, c.assigned, t.checkoutUsers, t.assigned) : null,
      }
    })
  }, [D, abVariants])
  const abConclDate = (updatedAt ?? new Date(__BUILT_AT__)).toLocaleDateString('ru-RU')
  // Данные для вкладки «Выводы»
  const cx = useMemo(() => {
    const regsW: Row[] = [...(D.registrations_weekly ?? [])].sort((a, b) => (a.w < b.w ? -1 : 1))
    const closed = regsW.slice(0, -1)   // последняя неделя неполная
    const avg = (rs: Row[]) => rs.length ? Math.round(rs.reduce((a, r) => a + r.regs, 0) / rs.length) : 0
    const recent = avg(closed.slice(-4)), before = avg(closed.slice(-12, -4))
    const mrr: Row[] = D.mrr_monthly ?? []
    const peak = mrr.reduce((m: Row | null, r: Row) => (!m || r.mrr > m.mrr ? r : m), null)
    const cur = mrr[mrr.length - 1]
    const low = mrr.filter(r => peak && r.m > peak.m).reduce((m: Row | null, r: Row) => (!m || r.mrr < m.mrr ? r : m), null)
    const byPlan: Row[] = D.sales_by_plan ?? []
    const totalRev = byPlan.reduce((a, r) => a + r.revenue, 0)
    const baseRev = byPlan.filter(r => r.plan_name === 'Base').reduce((a, r) => a + r.revenue, 0)
    const f = (D.funnel ?? [])[0] ?? {}
    const ttv = (D.time_to_value ?? [])[0] ?? {}
    const utmRegs = (D.utm_sources ?? []).reduce((a: number, r: Row) => a + r.regs, 0)
    const ref = (D.referral_totals ?? [])[0] ?? {}
    // Meta: что было за последние 14 дней
    const since = shiftDays(TODAY, -14)
    const geo = new Map<string, Row>()
    for (const r of (D.meta_geo ?? [])) {
      if (r.date < since) continue
      const o = geo.get(r.country) ?? { country: r.country, spend: 0, clicks: 0, regs: 0 }
      o.spend += r.spend; o.clicks += r.clicks; o.regs += r.regs; geo.set(r.country, o)
    }
    const geoRows = [...geo.values()].sort((a, b) => b.spend - a.spend)
    const mSpend = geoRows.reduce((a, r) => a + r.spend, 0), mRegs = geoRows.reduce((a, r) => a + r.regs, 0), mClicks = geoRows.reduce((a, r) => a + r.clicks, 0)
    const NORTH_AFRICA = ['DZ', 'MA', 'LY', 'TN', 'MR', 'SO', 'EG']
    const naSpend = geoRows.filter(r => NORTH_AFRICA.includes(r.country)).reduce((a, r) => a + r.spend, 0)
    const dn = (c: string) => { try { return new Intl.DisplayNames(['ru'], { type: 'region' }).of(c) ?? c } catch { return c } }
    return { recent, before, peak, cur, low, baseShare: totalRev ? baseRev / totalRev * 100 : 0, f, ttv,
      utmShare: f.registered ? utmRegs / f.registered * 100 : 0, ref, mSpend, mRegs, mClicks, naShare: mSpend ? naSpend / mSpend * 100 : 0,
      topGeo: geoRows.slice(0, 2).map(r => dn(r.country)).join(' и ') }
  }, [D])
  const abTotals: Row = (D.ab_totals ?? [])[0] ?? {}
  const abUsers: number = abTotals.users ?? 0
  const abCheckouts: number = abTotals.checkout_users ?? 0
  const abInvoices: number = abTotals.paid_users ?? 0
  const abGeo = useMemo(() => {
    const top = 'ppp_pricing_geo_v1'
    const map = new Map<string, number>()
    for (const r of (D.ab_assignments ?? [])) if (r.experiment_key === top) map.set(r.country, (map.get(r.country) ?? 0) + r.users)
    return [...map.entries()].map(([country, users]) => ({ country, users })).sort((a, b) => b.users - a.users).slice(0, 8)
  }, [D, abVariants])
  const abTariffGeo = useMemo(() => {
    const src: Row[] = D.ab_tariff_geo ?? []
    const cell = new Map<string, { checkout: number; paid: number }>()
    const totals = new Map<string, number>()
    for (const r of src) {
      const k = `${r.tier}|${r.plan}|${r.period}|${r.country}`
      const o = cell.get(k) ?? { checkout: 0, paid: 0 }
      if (r.kind === 'paid') o.paid += r.n; else o.checkout += r.n
      cell.set(k, o)
      totals.set(r.country, (totals.get(r.country) ?? 0) + r.n)
    }
    const countries = [...totals.entries()].sort((a, b) => (a[0] === '?' ? 1 : b[0] === '?' ? -1 : b[1] - a[1])).map(([c]) => c)
    const rows: Array<{ key: string; plan: string; period: string; tier: string; price: number; byCountry: Record<string, { checkout: number; paid: number }>; total: { checkout: number; paid: number } }> = []
    for (const plan of ['base', 'pro']) for (const period of ['month', 'year']) for (const tier of ['tier_1', 'tier_2', 'tier_3']) {
      const byCountry: Record<string, { checkout: number; paid: number }> = {}
      const total = { checkout: 0, paid: 0 }
      for (const c of countries) {
        const v = cell.get(`${tier}|${plan}|${period}|${c}`)
        if (v) { byCountry[c] = v; total.checkout += v.checkout; total.paid += v.paid }
      }
      rows.push({ key: `${plan}|${period}|${tier}`, plan, period, tier, price: AB_EXPECTED_CENTS[`${tier}|${plan}|${period}`] / 100, byCountry, total })
    }
    return { countries, rows }
  }, [D])
  const abPrices: Row[] = D.ab_checkout_prices ?? []
  const abPriceRows = abPrices.map(r => {
    const exp = AB_EXPECTED_CENTS[`${r.tier}|${r.plan_code}|${r.period}`]
    return { ...r, expected: exp ?? null, ok: exp == null ? null : exp === r.amount_cents }
  })
  const abPriceBad = abPriceRows.filter(r => r.ok === false)
  const abFirstDay: string | null = (D.ab_assignments_daily ?? []).reduce((m: string | null, r: Row) => (!m || r.d < m ? r.d : m), null)
  const abAssignRows: Row[] = D.ab_assignments ?? []
  const abCountry = (exp: string, c: string) => abAssignRows.filter(r => r.experiment_key === exp && r.country === c).reduce((a, r) => a + r.users, 0)
  const abUaPpp = abCountry('ppp_pricing_geo_v1', 'UA'), abUaTrial = abCountry('trial_price_geo_v1', 'UA')
  const abYearlySeen = abPriceRows.some(r => r.period === 'year')
  const abProdChecks: Array<{ s: 'bug' | 'ok' | 'warn' | 'na'; t: string }> = [
    abPriceRows.length === 0
      ? { s: 'na', t: 'Цены в checkout: checkout ещё не было — сверять не с чем.' }
      : abPriceBad.length > 0
        ? { s: 'bug', t: 'Цены в checkout не совпадают с ТЗ: ' + abPriceBad.map(r => `${r.tier} ${r.plan_code}/${r.period} — $${(r.amount_cents / 100).toFixed(0)} вместо $${(r.expected / 100).toFixed(0)}`).join('; ') + '.' }
        : { s: 'ok', t: `Цены в checkout совпадают с ТЗ (комбинаций тир/план/период: ${abPriceRows.length}).` },
    abUaTrial > 0
      ? { s: 'bug', t: `Украина попала в trial за $1: ${fmtN(abUaTrial)} юзеров — по ТЗ она исключена.` }
      : { s: 'ok', t: 'Украина не попадает в trial за $1 (исключение работает).' },
    abYearlySeen
      ? { s: 'ok', t: 'Годовые checkout есть, цены сверены выше.' }
      : { s: 'na', t: 'Годовые PPP-цены (главный QA-дефект на stage) и «Yearly открывает месячный checkout»: на проде не проверить — годовых checkout ещё не было.' },
    { s: 'na', t: 'CF-IPContinent приоритетнее кода страны: по данным не видно — нужен тест с VPN/IP из пограничной страны.' },
  ]
  // Баннеры: справочник и показы — из Metabase (dim_banners, fact_banner_views),
  // клики/закрытия — из PostHog; склеиваем по banner_id.
  const banners: Row[] = useMemo(() => {
    const ph = new Map<string, Row>((D.posthog_banners ?? []).map((b: Row) => [String(b.banner_id), b]))
    const vs = new Map<string, Row>((D.banner_views_summary ?? []).map((b: Row) => [String(b.banner_id), b]))
    const metas: Row[] = D.banners_meta ?? []
    const ids = new Set<string>([...metas.map(m => String(m.banner_id)), ...ph.keys()])
    return [...ids].map(id => {
      const m = metas.find(x => String(x.banner_id) === id) ?? {}
      const p = ph.get(id) ?? {}
      const v = vs.get(id) ?? {}
      const views = v.views ?? m.views_count ?? 0
      const clicks = p.clicks ?? 0, dismissals = p.dismissals ?? 0
      return {
        banner_id: id, header: m.header_text ?? p.header ?? '(без заголовка)', status: m.status ?? '—',
        view_type: m.view_type, views, unique_users: v.unique_users ?? 0, clicks, dismissals,
        ctr: views ? clicks / views * 100 : null, dismiss_rate: views ? dismissals / views * 100 : null,
        link: p.link, start: m.start_date, end: m.end_date,
      }
    }).sort((a, b) => b.views - a.views)
  }, [D])
  // Активация до/после нового онбординга (с 03.09.2026)
  const ONBOARDING_V2_LABEL = '03.09.2026'
  const era = (which: string, src: string) => {
    const z = { n: 0, created7: 0, conn7: 0, manual7: 0, any7: 0, sync7: 0 }
    for (const r of (D.activation_by_era ?? [])) if (r.era === which && r.src === src) for (const k of Object.keys(z)) (z as Row)[k] += r[k]
    return z
  }
  const eraTable = useMemo(() => {
    const defs: Array<[string, string]> = [
      ['created7', 'Создали акаунт ≤ 7 дн'], ['conn7', 'Подключили брокера ≤ 7 дн'], ['manual7', 'Ручная позиция ≤ 7 дн'],
      ['any7', 'Активация: подключил ИЛИ ручная'], ['sync7', 'Синк ≤ 7 дн'],
    ]
    const pct = (z: Row, k: string) => (z.n ? z[k] / z.n * 100 : 0)
    return defs.map(([k, label]) => {
      const cell = (src: string) => { const a = era('pre', src), b = era('post', src); return { pre: pct(a, k), post: pct(b, k), d: pct(b, k) - pct(a, k) } }
      return { k, label, other: cell('other'), meta: cell('meta-ads') }
    })
  }, [D])
  const eraN = { preO: era('pre', 'other').n, postO: era('post', 'other').n, preM: era('pre', 'meta-ads').n, postM: era('post', 'meta-ads').n }
  const actWeekly = useMemo(() => (D.activation_weekly ?? []).map((r: Row) => ({
    ...r, label: r.w.slice(8) + '.' + r.w.slice(5, 7),
    conn_pct: r.n ? r.conn7 / r.n * 100 : 0, any_pct: r.n ? r.any7 / r.n * 100 : 0,
  })), [D])
  const obPaths: Row[] = D.onboarding_paths ?? []
  const obAuto = obPaths.find(r => r.path === 'auto'), obManual = obPaths.find(r => r.path === 'manual')
  const obChosen = (obAuto?.chosen ?? 0) + (obManual?.chosen ?? 0)
  const connAttempts: Row[] = D.connection_attempts ?? []
  const bnViews = banners.reduce((a, b) => a + b.views, 0)
  const bnUsers = banners.reduce((a, b) => a + b.unique_users, 0)
  const bnClicks = banners.reduce((a, b) => a + b.clicks, 0)
  const bnDismiss = banners.reduce((a, b) => a + b.dismissals, 0)
  const bnDaily = useMemo(() => {
    const map = new Map<string, Row>()
    const get = (d: string) => { const o = map.get(d) ?? { d, label: d.slice(8) + '.' + d.slice(5, 7), views: 0, clicks: 0, dismissals: 0 }; map.set(d, o); return o }
    for (const r of (D.banner_views_daily ?? [])) get(r.d).views += r.views
    for (const r of (D.posthog_banner_daily ?? [])) { const o = get(r.d); o.clicks += r.clicks; o.dismissals += r.dismissals }
    return [...map.values()].sort((a, b) => (a.d < b.d ? -1 : 1))
  }, [D])
  const revTotal = D.sales_daily.reduce((a: number, r: Row) => a + r.revenue, 0)
  const salesTotal = D.sales_daily.reduce((a: number, r: Row) => a + r.sales, 0)
  const curMrr = D.mrr_monthly[D.mrr_monthly.length - 1]
  const renClosed = D.renewals_monthly.slice(0, -1)
  const renDue = renClosed.reduce((a: number, r: Row) => a + r.due, 0)
  const renOk = renClosed.reduce((a: number, r: Row) => a + r.renewed, 0)

  // Те же метрики, но под глобальный фильтр периода — отдельно от revTotal/
  // curMrr/renDue/renOk выше, которые остаются «за всё время» для карточек
  // на вкладке Подписки (там это заявлено в названии секции).
  const salesDailyInRange = useMemo(() => D.sales_daily.filter((r: Row) => inRange(r.d, range)), [rkey, D])
  const revTotalKpi = salesDailyInRange.reduce((a: number, r: Row) => a + r.revenue, 0)
  const salesTotalKpi = salesDailyInRange.reduce((a: number, r: Row) => a + r.sales, 0)
  const mrrInRange = useMemo(() => D.mrr_monthly.filter((r: Row) => monthInRange(r.m, range)), [rkey, D])
  const curMrrKpi = mrrInRange[mrrInRange.length - 1] ?? curMrr
  const renClosedKpi = useMemo(() => D.renewals_monthly.filter((r: Row) => monthInRange(r.due_month, range)).slice(0, -1), [rkey, D])
  const renDueKpi = renClosedKpi.reduce((a: number, r: Row) => a + r.due, 0)
  const renOkKpi = renClosedKpi.reduce((a: number, r: Row) => a + r.renewed, 0)
  // agg_users_overview даёт только общий total без разбивки по времени, но у
  // регистраций и оплат есть даты — считаем «новых» и «уникальных плательщиков»
  // за период из них, а не из фиксированного total.
  //
  // us.payers (total_purchases_count > 0 в agg_users_overview) похоже сломан:
  // там max(total_purchases_count)=1 и всего 3 «плательщика» на всю базу, а в
  // самой таблице транзакций fact_sales_transactions — 105 успешных оплат от
  // 82 разных user_id. Дальше везде считаем плательщиков из fact-таблицы
  // напрямую, а не из этого поля — стоит показать продуктовой команде.
  const newUsersKpi = useMemo(() => (D.registrations_weekly ?? [])
    .filter((r: Row) => weekInRange(r.w, range)).reduce((a: number, r: Row) => a + r.regs, 0), [rkey, D])
  const payersAllTimeKpi = useMemo(() => new Set((D.sales_users_daily ?? []).map((r: Row) => r.user_id)).size, [D])
  const payersInRangeKpi = useMemo(() => new Set(
    (D.sales_users_daily ?? []).filter((r: Row) => inRange(r.d, range)).map((r: Row) => r.user_id)
  ).size, [rkey, D])
  const utmTotal = D.utm_sources.reduce((a: number, r: Row) => a + r.visitors, 0)
  const rt = D.referral_totals[0]
  const ovva = D.utm_sources[0]
  const metaPending = D.meta_utm_pending[0]
  const pendingTotal = D.stuck_pending.reduce((a: number, r: Row) => a + r.amount, 0)

  // --- производные, зависящие от периода ---
  const salesMonthly = useMemo(() => D.sales_monthly
    .filter((r: Row) => monthInRange(r.m, range))
    .map((r: Row) => ({ ...r, label: mLabel(r.m) })), [rkey])

  const methods = useMemo(() => {
    const map = new Map<string, Row>()
    for (const r of D.pay_attempts_daily) {
      if (!inRange(r.d, range)) continue
      const o = map.get(r.payment_method) ?? { payment_method: r.payment_method, success: 0, pending: 0, failed: 0 }
      o.success += r.success; o.pending += r.pending; o.failed += r.failed
      map.set(r.payment_method, o)
    }
    return [...map.values()].sort((a, b) => (b.success + b.pending + b.failed) - (a.success + a.pending + a.failed))
  }, [rkey, D])

  const plans = useMemo(() => {
    const names: Row = { monthly: 'мес.', yearly: 'год.', unlimited: 'безлим.' }
    const map = new Map<string, Row>()
    for (const r of D.plan_daily) {
      if (!inRange(r.d, range)) continue
      const key = r.plan_name + ' · ' + (names[r.subs_period] ?? r.subs_period)
      const o = map.get(key) ?? { name: key, sales: 0, revenue: 0 }
      o.sales += r.sales; o.revenue += r.revenue
      map.set(key, o)
    }
    return [...map.values()].sort((a, b) => b.revenue - a.revenue)
  }, [rkey, D])

  const mrrRows = useMemo(() => D.mrr_monthly
    .filter((r: Row) => monthInRange(r.m, range))
    .map((r: Row) => ({ ...r, label: mLabel(r.m) })), [rkey])

  const renRows = useMemo(() => D.renewals_monthly
    .filter((r: Row) => monthInRange(r.due_month, range))
    .map((r: Row) => ({ ...r, label: mLabel(r.due_month), rate: r.due ? r.renewed / r.due * 100 : 0 })), [rkey])

  const funnel = useMemo(() => {
    const acc = { visitors: 0, registered: 0, created: 0, connected: 0, paid: 0 }
    for (const r of D.ga4_sessions_monthly ?? []) {
      if (!monthInRange(r.m, range)) continue
      acc.visitors += r.users
    }
    for (const r of D.funnel_by_month) {
      if (!monthInRange(r.m, range)) continue
      acc.registered += r.registered; acc.created += r.created
      acc.connected += r.connected; acc.paid += r.paid
    }
    return acc
  }, [rkey, D])

  const regs = useMemo(() => D.registrations_weekly
    .filter((r: Row) => weekInRange(r.w, range))
    .map((r: Row) => ({ date: new Date(r.w), regs: r.regs })), [rkey])

  const conns = useMemo(() => D.events_weekly
    .filter((r: Row) => r.kind === 'Подключение аккаунта' && r.w >= '2024-05-01' && weekInRange(r.w, range))
    .map((r: Row) => ({ date: new Date(r.w), n: r.n })), [rkey])

  const ga4Weekly = useMemo(() => (D.ga4_sessions_weekly ?? [])
    .filter((r: Row) => weekInRange(r.w, range))
    .map((r: Row) => ({ date: new Date(r.w), sessions: r.sessions, users: r.users, pageviews: r.pageviews })), [rkey])

  const ga4AppWeekly = useMemo(() => (D.ga4_app_sessions_weekly ?? [])
    .filter((r: Row) => weekInRange(r.w, range))
    .map((r: Row) => ({ date: new Date(r.w), sessions: r.sessions, users: r.users, pageviews: r.pageviews })), [rkey])

  const webFunnel = useMemo(() => {
    const sum = (rows: Row[]) => rows.filter((r: Row) => monthInRange(r.m, range)).reduce((a: number, r: Row) => a + r.users, 0)
    return { landing: sum(D.ga4_sessions_monthly ?? []), app: sum(D.ga4_app_sessions_monthly ?? []) }
  }, [rkey, D])

  // Платный/реферальный трафик vs органика → регистрация. GA4 не трекает регистрацию
  // как событие на лендинге, поэтому регистрации по каналам считаем из того, что
  // реально измеримо: Meta Ads (пиксель) + реферальная система; органика — остаток
  // от общего числа юзеров. Всё за всю историю (сессии по периоду GA4 не хранятся
  // помесячно по каналам).
  const channelFunnels = useMemo(() => {
    const channels = D.ga4_channels ?? []
    const PAID_REF = ['Paid Other', 'Paid Social', 'Display', 'Referral']
    const sumUsers = (groups: string[]) => channels
      .filter((r: Row) => groups.includes(r.sessionDefaultChannelGroup))
      .reduce((a: number, r: Row) => a + r.totalUsers, 0)

    const paidUsers = sumUsers(PAID_REF)
    const allUsers = channels.reduce((a: number, r: Row) => a + r.totalUsers, 0)
    const organicUsers = allUsers - paidUsers
    // Direct — не доказанная органика, а «неизвестно»: GA4 пишет сюда сессии без
    // referrer и без UTM — сюда попадают и репосты в мессенджерах платного контента,
    // и потерянные UTM-метки, и настоящие прямые заходы. Показываем состав честно.
    const directUsers = sumUsers(['Direct'])
    const trueOrganicUsers = sumUsers(['Organic Search', 'Organic Social', 'Organic Video', 'Organic Shopping'])
    const unknownUsers = organicUsers - directUsers - trueOrganicUsers

    const metaRegsTotal = (D.meta_spend_monthly ?? []).reduce((a: number, r: Row) => a + r.regs, 0)
    const referralRegs = rt.regs
    const paidRegs = metaRegsTotal + referralRegs
    const organicRegs = Math.max(0, us.total_users - paidRegs)

    // Показы/клики — только Meta Ads (за всю историю, без привязки к периоду —
    // так же, как остальные шаги этой воронки)
    const paidImpressions = (D.meta_spend_monthly ?? []).reduce((a: number, r: Row) => a + r.impressions, 0)
    const paidClicks = (D.meta_spend_monthly ?? []).reduce((a: number, r: Row) => a + r.clicks, 0)

    return { paidUsers, paidRegs, organicUsers, organicRegs, directUsers, trueOrganicUsers, unknownUsers, paidImpressions, paidClicks }
  }, [D])

  const metaMonthly = useMemo(() => (D.meta_spend_monthly ?? [])
    .filter((r: Row) => monthInRange(r.m, range))
    .map((r: Row) => ({
      ...r, label: mLabel(r.m),
      cost_per_reg: r.regs ? r.spend / r.regs : null,
    })), [rkey])

  const metaKpi = useMemo(() => {
    const acc = { spend: 0, impressions: 0, clicks: 0, regs: 0, leads: 0, payments: 0, revenue: 0 }
    for (const r of D.meta_spend_monthly ?? []) {
      if (!monthInRange(r.m, range)) continue
      acc.spend += r.spend; acc.impressions += r.impressions; acc.clicks += r.clicks; acc.regs += r.regs; acc.leads += r.leads
    }
    for (const r of D.meta_utm_sales_monthly ?? []) {
      if (!monthInRange(r.m, range)) continue
      acc.payments += r.payments; acc.revenue += r.revenue
    }
    return acc
  }, [rkey, D])

  // То же самое, но только для раздела «Платный трафик» — своим периодом
  // (по умолчанию текущий месяц), не завязанным на глобальный фильтр сверху.
  const adsMonthly = useMemo(() => (D.meta_spend_monthly ?? [])
    .filter((r: Row) => monthInRange(r.m, adsRange))
    .map((r: Row) => ({
      ...r, label: mLabel(r.m),
      cost_per_reg: r.regs ? r.spend / r.regs : null,
    })), [adsRkey])

  const adsKpi = useMemo(() => {
    const acc = { spend: 0, impressions: 0, clicks: 0, regs: 0, leads: 0, payments: 0, revenue: 0 }
    for (const r of D.meta_spend_monthly ?? []) {
      if (!monthInRange(r.m, adsRange)) continue
      acc.spend += r.spend; acc.impressions += r.impressions; acc.clicks += r.clicks; acc.regs += r.regs; acc.leads += r.leads
    }
    for (const r of D.meta_utm_sales_monthly ?? []) {
      if (!monthInRange(r.m, adsRange)) continue
      acc.payments += r.payments; acc.revenue += r.revenue
    }
    return acc
  }, [adsRkey, D])

  const AGE_ORDER = ['18-24', '25-34', '35-44', '45-54', '55-64', '65+']
  // Гео/плейсменты/креативы приходят по дням — агрегируем под выбранный на
  // вкладке период (adsRange). Демография — исключение: связка breakdown
  // age+gender с разбивкой по дням у Meta Insights API воспроизводимо не
  // работает (Service temporarily unavailable), поэтому для неё бэкенд
  // присылает 4 готовых снимка (month/30/90/all) под кнопки периода —
  // 'custom' точного снимка не имеет, берём ближайший по охвату (90 дней).
  const metaDemographics = useMemo(() => {
    const snapshots = D.meta_demographics ?? {}
    const rows = (snapshots[adsPreset] ?? snapshots['90'] ?? []).filter((r: Row) => AGE_ORDER.includes(r.age))
    const totalSpend = rows.reduce((a, r) => a + r.spend, 0)
    return AGE_ORDER.map(age => {
      const female = rows.find(r => r.age === age && r.gender === 'Женщины')?.spend ?? 0
      const male = rows.find(r => r.age === age && r.gender === 'Мужчины')?.spend ?? 0
      return { age, female, male, total: female + male }
    }).filter(r => r.total > 0).map(r => ({ ...r, share: totalSpend ? r.total / totalSpend * 100 : 0 }))
  }, [adsPreset, D])

  const adsGeo = useMemo(() => {
    const bucket = new Map<string, Row>()
    for (const r of (D.meta_geo ?? [])) {
      if (!inRange(r.date, adsRange)) continue
      const o = bucket.get(r.country) ?? { country: r.country, spend: 0, impressions: 0, clicks: 0, regs: 0, leads: 0 }
      o.spend += r.spend; o.impressions += r.impressions; o.clicks += r.clicks; o.regs += r.regs; o.leads += r.leads
      bucket.set(r.country, o)
    }
    return [...bucket.values()].sort((a, b) => b.spend - a.spend)
  }, [adsRkey, D])

  const googleAds = useMemo(() => {
    const bucket = new Map<string, Row>()
    for (const r of (D.google_ads_daily ?? [])) {
      if (!inRange(r.date, adsRange)) continue
      const o = bucket.get(r.campaign) ?? { campaign: r.campaign, spend: 0, impressions: 0, clicks: 0, sessions: 0 }
      o.spend += r.spend; o.impressions += r.impressions; o.clicks += r.clicks; o.sessions += r.sessions
      bucket.set(r.campaign, o)
    }
    return [...bucket.values()].sort((a, b) => b.spend - a.spend)
  }, [adsRkey, D])

  const adsPlacement = useMemo(() => {
    const bucket = new Map<string, Row>()
    for (const r of (D.meta_placement ?? [])) {
      if (!inRange(r.date, adsRange)) continue
      const o = bucket.get(r.platform) ?? { platform: r.platform, spend: 0, impressions: 0, clicks: 0 }
      o.spend += r.spend; o.impressions += r.impressions; o.clicks += r.clicks
      bucket.set(r.platform, o)
    }
    return [...bucket.values()].sort((a, b) => b.spend - a.spend)
  }, [adsRkey, D])

  const adsCreatives = useMemo(() => {
    const thumbs = D.meta_creative_thumbnails ?? {}
    const bucket = new Map<string, Row>()
    for (const r of (D.meta_creatives ?? [])) {
      if (!inRange(r.date, adsRange)) continue
      const o = bucket.get(r.ad_id) ?? { ad_id: r.ad_id, ad_name: r.ad_name, campaign_name: r.campaign_name, spend: 0, impressions: 0, clicks: 0, regs: 0, leads: 0 }
      o.spend += r.spend; o.impressions += r.impressions; o.clicks += r.clicks; o.regs += r.regs; o.leads += r.leads
      bucket.set(r.ad_id, o)
    }
    return [...bucket.values()]
      .filter(r => r.regs > 0 || r.leads > 0)
      .map(r => ({ ...r, cost_per_reg: r.regs ? Math.round(r.spend / r.regs * 100) / 100 : null, thumbnail_url: thumbs[r.ad_id] ?? null }))
      .sort((a, b) => b.spend - a.spend)
      .slice(0, 12)
  }, [adsRkey, D])

  const KINDS = ['Синк журнала', 'Подключение аккаунта', 'Ручные позиции', 'AI-запросы', 'Экспорт XLSX', 'Заметки']
  const evWeeks = useMemo(() => {
    const weeks = [...new Set(D.events_weekly
      .filter((r: Row) => r.w >= '2026-06-15' && weekInRange(r.w, range))
      .map((r: Row) => r.w as string))].sort()
    return weeks.map(w => {
      const o: Row = { w, label: wLabel(w).slice(0, -3) }
      for (const k of KINDS) o[k] = D.events_weekly.find((r: Row) => r.w === w && r.kind === k)?.n ?? 0
      return o
    })
  }, [rkey, D])

  const provRaw = D.connections_by_provider.map((r: Row) => ({ ...r, provider: r.provider || '(не указан)' }))
  const provTop = [...provRaw.slice(0, 6),
    { provider: `прочие (${provRaw.length - 6})`,
      users: provRaw.slice(6).reduce((a: number, r: Row) => a + r.users, 0),
      connections: provRaw.slice(6).reduce((a: number, r: Row) => a + r.connections, 0) }]

  const notesMonthly = useMemo(() => (D.notes_monthly ?? [])
    .filter((r: Row) => monthInRange(r.m, range))
    .map((r: Row) => ({ ...r, label: mLabel(r.m) })), [rkey])

  const spentOrder = ['1-24', '25-49', '50-99', '100-199', '200+']
  const spent = spentOrder.map(b => ({ bucket: '$' + b, users: D.spent_distribution.find((r: Row) => r.bucket === b)?.users ?? 0 }))

  const fmtDays = (d: number | null) => d == null ? '—'
    : d < 0.005 ? 'сразу'
    : d < 1 ? '≈' + Math.round(d * 1440) + ' мин'
    : comma(d) + ' дн.'

  const statusLegend = [
    { label: 'успех', color: GOOD }, { label: 'в ожидании', color: WARN }, { label: 'отказ', color: CRIT }]

  const ovAll = D.sales_by_method.find((r: Row) => r.payment_method === 'overpay')

  // PostHog: воронки онбординга и trial — за последние 30 дней (окно фиксирует
  // сам PostHog при выгрузке), не привязаны к глобальному фильтру периода.
  const posthogEvent = (id: string) => (D.posthog_events ?? []).find((r: Row) => r.event === id)?.count ?? 0
  const onboardingFunnelData = [
    { label: 'Регистрация', value: posthogEvent('user_signed_up'), displayValue: fmtN(posthogEvent('user_signed_up')) },
    { label: 'Онбординг начат', value: posthogEvent('onboarding_started'), displayValue: fmtN(posthogEvent('onboarding_started')) },
    { label: 'Выбрал ветку', value: posthogEvent('onboarding_path_selected'), displayValue: fmtN(posthogEvent('onboarding_path_selected')) },
  ]
  const trialFunnelData = [
    { label: 'Оформление trial', value: posthogEvent('trial_checkout_started'), displayValue: fmtN(posthogEvent('trial_checkout_started')) },
    { label: 'Trial активен', value: posthogEvent('trial_started'), displayValue: fmtN(posthogEvent('trial_started')) },
  ]
  const onboardingResumed = posthogEvent('onboarding_resumed')

  // Управление подпиской — события выкачены на прод 04.09.2026, живых данных пока 0.
  const cancelFunnelData = [
    { label: 'Клик Get support', value: posthogEvent('cancellation_support_clicked'), displayValue: fmtN(posthogEvent('cancellation_support_clicked')) },
    { label: 'Продолжил отмену', value: posthogEvent('cancellation_continued'), displayValue: fmtN(posthogEvent('cancellation_continued')) },
    { label: 'Указал причину', value: posthogEvent('cancellation_reason_submitted'), displayValue: fmtN(posthogEvent('cancellation_reason_submitted')) },
    { label: 'Подписка отменена', value: posthogEvent('subscription_cancelled'), displayValue: fmtN(posthogEvent('subscription_cancelled')) },
  ]
  const reactivationFunnelData = [
    { label: 'Клик «реактивировать»', value: posthogEvent('subscription_reactivation_clicked'), displayValue: fmtN(posthogEvent('subscription_reactivation_clicked')) },
    { label: 'Подписка реактивирована', value: posthogEvent('subscription_reactivated'), displayValue: fmtN(posthogEvent('subscription_reactivated')) },
  ]
  const deletionFunnelData = [
    { label: 'Начал удаление', value: posthogEvent('account_deletion_flow_started'), displayValue: fmtN(posthogEvent('account_deletion_flow_started')) },
    { label: 'Подтвердил причину', value: posthogEvent('account_deletion_verification_requested'), displayValue: fmtN(posthogEvent('account_deletion_verification_requested')) },
    { label: 'Удаление завершено', value: posthogEvent('account_deletion_confirmed'), displayValue: fmtN(posthogEvent('account_deletion_confirmed')) },
  ]

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex max-w-[1400px] items-start gap-6 px-6 pb-16 pt-8">
        <nav className="sticky top-8 hidden w-52 shrink-0 space-y-1 md:block">
          {TABS.map(t => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)}
              className={'block w-full rounded-lg px-3 py-2 text-left text-[13.5px] transition-colors ' +
                (tab === t.id ? 'bg-primary text-primary-foreground font-medium' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
              {t.label}
            </button>
          ))}
          <a href="/userflow.html"
            className="mt-3 block w-full rounded-lg border border-border px-3 py-2 text-left text-[13.5px] font-medium text-foreground transition-colors hover:bg-accent">
            Userflow
          </a>
          <a href="/onboarding.html"
            className="mt-1 block w-full rounded-lg border border-border px-3 py-2 text-left text-[13.5px] font-medium text-foreground transition-colors hover:bg-accent">
            Onboarding
          </a>
        </nav>
        <div className="min-w-0 flex-1 text-[15px]">
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div>
            <ProductSwitch current="journal" onSwitch={onSwitch} />
            <h1 className="mt-3 text-[26px] font-semibold text-balance">Scope360 Journal — аналитика продукта и продаж</h1>
          </div>
          <div className="flex flex-col items-end gap-1 pt-1.5">
            <button type="button" onClick={refresh} disabled={refreshing}
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-[13px] text-foreground transition-colors hover:bg-accent disabled:opacity-60">
              <span className={refreshing ? 'animate-spin' : ''}><RefreshIcon /></span>
              {refreshing ? 'Обновляю…' : 'Обновить'}
            </button>
            <span className="text-xs text-muted-foreground">
              Данные: {fmtDT(updatedAt ?? new Date(__BUILT_AT__))}
            </span>
            {refreshErr && <span className="max-w-72 text-right text-xs text-amber-500">{refreshErr}</span>}
          </div>
        </header>

        <div className="mt-4 flex overflow-x-auto rounded-lg border border-border md:hidden [&>button+button]:border-l [&>button+button]:border-border">
          {TABS.map(t => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)}
              className={'flex-1 whitespace-nowrap px-3 py-2 text-[13px] transition-colors ' +
                (tab === t.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}>
              {t.label}
            </button>
          ))}
          <a href="/userflow.html"
            className="flex-1 whitespace-nowrap border-l border-border px-3 py-2 text-center text-[13px] font-medium text-foreground">
            Userflow
          </a>
          <a href="/onboarding.html"
            className="flex-1 whitespace-nowrap border-l border-border px-3 py-2 text-center text-[13px] font-medium text-foreground">
            Onboarding
          </a>
        </div>

        {tab !== 'ads' && tab !== 'banners' && tab !== 'ab' && (
          <FilterBar preset={preset} setPreset={setPreset} from={from} setFrom={setFrom} to={to} setTo={setTo}
            right={tab === 'subscriptions' ? <DataSinceTag date="04.09.2026" /> : undefined} />
        )}

        {tab === 'kpi' && (<>
        <Section title="Ключевые показатели" right={<SourceTag source="Metabase" />}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Пользователи" value={fmtN(newUsersKpi)} sub={`новых регистраций за период · всего ${fmtN(us.total_users)}`} />
            <Tile label="Платящие" value={fmtN(payersInRangeKpi)} sub={`уникальных за период · всего ${fmtN(payersAllTimeKpi)}`} />
            <Tile label="Выручка" value={fmtM(revTotalKpi)} sub={fmtN(salesTotalKpi) + ' успешных оплат за период'} />
            <Tile label="Средний чек" value={salesTotalKpi ? '$' + comma((revTotalKpi / salesTotalKpi).toFixed(2)) : '—'} sub="на успешную оплату за период" />
            <Tile label="ARPPU" value={payersInRangeKpi ? '$' + comma((revTotalKpi / payersInRangeKpi).toFixed(2)) : '—'}
              sub={`на плательщика за период · всего $${payersAllTimeKpi ? comma((revTotal / payersAllTimeKpi).toFixed(2)) : '—'}`} />
            <Tile label="MRR сейчас" value={fmtM(curMrrKpi.mrr)} sub={`${curMrrKpi.monthly_subs} месячных + ${curMrrKpi.yearly_subs} годовых, на конец периода`} />
            <Tile label="Продлеваемость месячных" value={renDueKpi ? Math.round(renOkKpi / renDueKpi * 100) + '%' : '—'}
              sub={`${renOkKpi} продлений из ${renDueKpi} истёкших за период`} />
            <Tile label="Применений промокодов" value={fmtN(D.promo_usage[0].uses)} sub="за всю историю" />
          </div>
        </Section>

        <Section title="Деньги" right={<SourceTag source="Metabase" />}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <RevenueCard range={range} daily={D.sales_daily} />
            <Card title="Платежи по месяцам" note="Число успешных оплат; покупатели — в подсказке.">
              {salesMonthly.length ? (
                <BarChart key={rkey} data={salesMonthly} xDataKey="label"
                  aspectRatio="16 / 7" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                  <Bar dataKey="sales" fill={C[0]} lineCap={3} />
                  <BarXAxis maxLabels={8} />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[0], label: 'оплат', value: fmtN(p.sales) },
                    { color: 'transparent', label: 'покупателей', value: fmtN(p.buyers) },
                  ]} />
                </BarChart>
              ) : <EmptyNote />}
            </Card>
            <Card title="Платёжные методы: исходы попыток" note="Попытки оплаты по статусам за период. Stripe теперь тоже приходит из Метабейза." right={<SourceTag source="Metabase" />}>
              {methods.length ? (
                <>
                  <BarChart key={rkey} data={methods} xDataKey="payment_method" barWidth={26}
                    aspectRatio="16 / 7" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                    <Grid horizontal />
                    <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                    <Bar dataKey="success" fill={GOOD} lineCap={2} />
                    <Bar dataKey="pending" fill={WARN} lineCap={2} />
                    <Bar dataKey="failed" fill={CRIT} lineCap={2} />
                    <BarXAxis showAllLabels />
                    <ChartTooltip showDatePill={false} rows={(p: Row) => [
                      { color: GOOD, label: 'успех', value: fmtN(p.success) },
                      { color: WARN, label: 'в ожидании', value: fmtN(p.pending) },
                      { color: CRIT, label: 'отказ', value: fmtN(p.failed) },
                    ]} />
                  </BarChart>
                  <Legend items={statusLegend} />
                </>
              ) : <EmptyNote />}
            </Card>
            <Card title="Выручка по тарифам" note="Успешные платежи за период, план × период подписки.">
              {plans.length ? (
                <BarChart key={rkey} data={plans} xDataKey="name" orientation="horizontal" aspectRatio="16 / 7"
                  margin={{ top: 8, right: 24, bottom: 8, left: 84 }}>
                  <Bar dataKey="revenue" fill={C[0]} lineCap={3} />
                  <BarYAxis />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[0], label: 'выручка', value: fmtM(p.revenue) },
                    { color: 'transparent', label: 'оплат', value: fmtN(p.sales) },
                  ]} />
                </BarChart>
              ) : <EmptyNote />}
            </Card>
            <Card title="Зависшие платежи (pending)" note="За всю историю — кандидаты на восстановление.">
              <BarChart data={D.stuck_pending} xDataKey="payment_method" orientation="horizontal"
                aspectRatio="16 / 7" margin={{ top: 8, right: 24, bottom: 8, left: 70 }}>
                <Bar dataKey="amount" fill={WARN} lineCap={3} />
                <BarYAxis />
                <ChartTooltip showDatePill={false} rows={(p: Row) => [
                  { color: WARN, label: 'зависло', value: fmtM(p.amount) },
                  { color: 'transparent', label: 'платежей', value: fmtN(p.n) },
                  { color: 'transparent', label: 'старейший', value: (p.oldest as string).split('-').reverse().join('.') },
                ]} />
              </BarChart>
            </Card>
          </div>
          <Callout>
            <b className="text-foreground">Отказы платежей.</b> У overpay из {ovAll.attempts} попыток за всю историю провалились {ovAll.failed} ({Math.round(ovAll.failed / ovAll.attempts * 100)}%) —
            это до {fmtM(ovAll.failed * (revTotal / salesTotal))} потенциально потерянной выручки в среднем чеке.
            В pending висит {fmtM(pendingTotal)}.
          </Callout>
        </Section>

        <Section title="Подписочная экономика" right={<SourceTag source="Metabase" />}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card title="MRR по месяцам, $" note="Активные подписки на конец месяца; годовые — как цена/12.">
              {mrrRows.length ? (
                <BarChart key={rkey} data={mrrRows} xDataKey="label"
                  aspectRatio="16 / 7" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => fmtM(v)} />
                  <Bar dataKey="mrr" fill={C[0]} lineCap={3} />
                  <BarXAxis maxLabels={8} />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[0], label: 'MRR', value: fmtM(p.mrr) },
                    { color: 'transparent', label: 'месячных', value: fmtN(p.monthly_subs) },
                    { color: 'transparent', label: 'годовых', value: fmtN(p.yearly_subs) },
                  ]} />
                </BarChart>
              ) : <EmptyNote />}
            </Card>
            <Card title="Продлеваемость месячных подписок" note="Повторная оплата в течение 45 дней. Последний месяц предварительный.">
              {renRows.length ? (
                <BarChart key={rkey} data={renRows} xDataKey="label" aspectRatio="16 / 7"
                  margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => Math.round(v) + '%'} />
                  <Bar dataKey="rate" fill={C[0]} lineCap={3} />
                  <BarXAxis maxLabels={8} />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[0], label: 'продлеваемость', value: Math.round(p.rate) + '%' },
                    { color: 'transparent', label: 'истекло', value: fmtN(p.due) },
                    { color: 'transparent', label: 'продлено', value: fmtN(p.renewed) },
                  ]} />
                </BarChart>
              ) : <EmptyNote />}
            </Card>
            <Card wide title="Когорты: регистрация → первая оплата"
              note="Доля когорты, оплатившей за N дней. Продажи трекаются с конца ноября 2025; «—» — окно ещё не закрылось.">
              <CohortTable range={range} cohorts={D.cohort_conversion} />
            </Card>
          </div>
        </Section>

        <Section title="Воронка">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card wide title="От посетителя сайта до оплаты"
              note="Посетители — уникальные пользователи лендинга (GA4) за период; остальные шаги — пользователи, зарегистрированные в периоде, достигшие шага когда-либо.">
              {funnel.registered ? (
                <FunnelChart key={rkey}
                  data={[
                    ...(funnel.visitors ? [{ label: 'Посетил сайт', value: funnel.visitors, displayValue: fmtN(funnel.visitors) }] : []),
                    { label: 'Зарегистрировался', value: funnel.registered, displayValue: fmtN(funnel.registered) },
                    { label: 'Создал торговый аккаунт', value: funnel.created, displayValue: fmtN(funnel.created) },
                    { label: 'Подключил аккаунт', value: funnel.connected, displayValue: fmtN(funnel.connected) },
                    { label: 'Оплатил', value: funnel.paid, displayValue: fmtN(funnel.paid) },
                  ]}
                  color="var(--chart-1)" orientation="horizontal" className="w-full"
                  formatPercentage={(p: number) => comma(p.toFixed(p < 1 ? 2 : 1)) + '%'}
                />
              ) : <EmptyNote />}
            </Card>
            <Card wide title="Скорость пути к ценности"
              note="Медианное время от регистрации до шага, за всю историю — по пользователям, зарегистрированным при живом трекинге шага.">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                <Tile label="До создания аккаунта" value={fmtDays(tv.med_create_d)} sub="медиана" />
                <Tile label="До подключения" value={fmtDays(tv.med_conn_d)} sub="медиана" />
                <Tile label="До первого синка" value={fmtDays(tv.med_sync_d)} sub="медиана, рег. после 15.06" />
                <Tile label="До первой оплаты" value={fmtDays(tv.med_pay_d)} sub="медиана по платящим" />
                <Tile label="Активация за 7 дней" value={comma(tv.activation7_pct) + '%'} sub="только подключение брокера, рег. за 90 дней — см. блок ниже" />
              </div>
            </Card>
            <Card wide title={`Активация до и после нового онбординга (с ${ONBOARDING_V2_LABEL})`}
              note="Новый онбординг просит выбрать путь, и большинство берёт ручной журнал — поэтому «только подключение брокера» больше не отражает реальность. Здесь активация = подключил брокера ИЛИ создал ручную позицию за 7 дней после регистрации. Только те, у кого 7-дневное окно уже закрылось.">
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="text-left text-muted-foreground">
                      <th className="pb-1 pr-3 font-medium" rowSpan={2}>Показатель</th>
                      <th className="pb-1 pr-3 text-center font-medium" colSpan={3}>Органика (без Meta)</th>
                      <th className="pb-1 text-center font-medium" colSpan={3}>Meta-реклама</th>
                    </tr>
                    <tr className="text-right text-[11px] text-muted-foreground">
                      <th className="pb-2 pr-2 font-normal">до (июл–авг)<br />n={fmtN(eraN.preO)}</th><th className="pb-2 pr-2 font-normal">после<br />n={fmtN(eraN.postO)}</th><th className="pb-2 pr-3 font-normal">Δ п.п.</th>
                      <th className="pb-2 pr-2 font-normal">до<br />n={fmtN(eraN.preM)}</th><th className="pb-2 pr-2 font-normal">после<br />n={fmtN(eraN.postM)}</th><th className="pb-2 font-normal">Δ п.п.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {eraTable.map(r => (
                      <tr key={r.k} className={'border-t border-border ' + (r.k === 'any7' ? 'font-semibold' : '')}>
                        <td className="py-1.5 pr-3">{r.label}</td>
                        {[r.other, r.meta].map((c, i) => (
                          <Fragment key={i}>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{comma(c.pre.toFixed(1))}%</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{comma(c.post.toFixed(1))}%</td>
                            <td className={'py-1.5 text-right tabular-nums ' + (i === 0 ? 'pr-3 ' : '') + (Math.abs(c.d) < 1 ? 'text-muted-foreground' : c.d > 0 ? 'text-emerald-500' : 'text-red-500')}>{c.d > 0 ? '+' : ''}{comma(c.d.toFixed(1))}</td>
                          </Fragment>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <div className="mb-1 text-[12.5px] font-semibold">Когорты по неделе регистрации, %</div>
                  {actWeekly.length ? (
                    <>
                      <BarChart data={actWeekly} xDataKey="label" aspectRatio="16 / 8" margin={{ top: 12, right: 40, bottom: 32, left: 8 }}>
                        <Grid horizontal />
                        <YAxis orientation="right" numTicks={4} formatValue={v => comma(v.toFixed(0)) + '%'} />
                        <Bar dataKey="conn_pct" fill={C[0]} lineCap={2} />
                        <Bar dataKey="any_pct" fill={GOOD} lineCap={2} />
                        <BarXAxis maxLabels={7} />
                        <ChartTooltip showDatePill={false} rows={(p: Row) => [
                          { color: C[0], label: 'подключили', value: comma(p.conn_pct.toFixed(1)) + '% (' + fmtN(p.conn7) + ')' },
                          { color: GOOD, label: 'подключили или ручная', value: comma(p.any_pct.toFixed(1)) + '% (' + fmtN(p.any7) + ')' },
                          { color: 'transparent', label: 'зарегистрировалось', value: fmtN(p.n) },
                        ]} />
                      </BarChart>
                      <Legend items={[{ label: 'подключили брокера', color: C[0] }, { label: 'подключили или ручная позиция', color: GOOD }]} />
                    </>
                  ) : <EmptyNote />}
                </div>
                <div className="space-y-3 text-[12.5px]">
                  <div>
                    <div className="mb-1 font-semibold">Выбор пути в новом онбординге</div>
                    {obChosen ? (
                      <div className="text-muted-foreground">
                        Ручной журнал — <b className="text-foreground">{fmtN(obManual?.chosen ?? 0)}</b> ({comma(((obManual?.chosen ?? 0) / obChosen * 100).toFixed(0))}%),
                        автоподключение — <b className="text-foreground">{fmtN(obAuto?.chosen ?? 0)}</b>.
                      </div>
                    ) : <EmptyNote />}
                  </div>
                  {obAuto && (
                    <div>
                      <div className="mb-1 font-semibold">Автоподключение</div>
                      <div className="text-muted-foreground">выбрали {fmtN(obAuto.chosen)} → начали попытку {fmtN(obAuto.step1)} → подключили {fmtN(obAuto.step2)} → завершили онбординг {fmtN(obAuto.step3)}</div>
                    </div>
                  )}
                  {obManual && (
                    <div>
                      <div className="mb-1 font-semibold">Ручной журнал</div>
                      <div className="text-muted-foreground">выбрали {fmtN(obManual.chosen)} → создали ручной акаунт {fmtN(obManual.step1)} → добавили сделку {fmtN(obManual.step2)} → завершили онбординг {fmtN(obManual.step3)}</div>
                    </div>
                  )}
                  {connAttempts.length > 0 && (
                    <div>
                      <div className="mb-1 font-semibold">Попытки подключения</div>
                      <div className="text-muted-foreground">
                        {connAttempts.map((r: Row, i: number) => (
                          <span key={i}>{i > 0 && ' · '}{r.result === 'success' ? 'успех' : 'ошибка' + (r.error_code ? ' ' + r.error_code : '')}: <b className="text-foreground">{fmtN(r.attempts)}</b> ({fmtN(r.users)} юзеров)</span>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="text-[11px] text-muted-foreground">PostHog + Metabase · новый трекинг онбординга идёт с {ONBOARDING_V2_LABEL}, выборка пока небольшая.</div>
                </div>
              </div>
            </Card>
          </div>
        </Section>
        </>)}

        {tab === 'users' && (<>
        <Section title="Пользователи">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card wide title="Регистрации по неделям" note="Последняя неделя неполная.">
              {regs.length ? (
                <AreaChart key={rkey} data={regs} xDataKey="date" aspectRatio="16 / 5" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                  <Area dataKey="regs" fill={C[0]} />
                  <XAxis />
                  <ChartTooltip rows={(p: Row) => [{ color: C[0], label: 'регистраций', value: fmtN(p.regs) }]} />
                </AreaChart>
              ) : <EmptyNote />}
            </Card>
            <Card title="Текущие тарифы" note={fmtN(us.total_users) + ' пользователей сейчас.'}>
              <BarChart data={D.plans_current} xDataKey="plan" orientation="horizontal"
                aspectRatio="16 / 7" margin={{ top: 8, right: 24, bottom: 8, left: 76 }}>
                <Bar dataKey="users" fill={C[0]} lineCap={3} />
                <BarYAxis />
                <ChartTooltip showDatePill={false} rows={(p: Row) => [
                  { color: C[0], label: 'пользователей', value: fmtN(p.users) },
                  { color: 'transparent', label: 'доля', value: comma((p.users / us.total_users * 100).toFixed(1)) + '%' },
                ]} />
              </BarChart>
            </Card>
            <Card title="Сколько потратил платящий, $" note="По сумме всех покупок за всю историю.">
              <BarChart data={spent} xDataKey="bucket" aspectRatio="16 / 7" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                <Grid horizontal />
                <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                <Bar dataKey="users" fill={C[0]} lineCap={3} />
                <BarXAxis showAllLabels />
                <ChartTooltip showDatePill={false} rows={(p: Row) => [{ color: C[0], label: 'платящих', value: fmtN(p.users) }]} />
              </BarChart>
            </Card>
          </div>
        </Section>

        <Section title="Продукт">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card wide title="Подключения торговых аккаунтов по неделям" note="Последняя неделя неполная.">
              {conns.length ? (
                <AreaChart key={rkey} data={conns} xDataKey="date" aspectRatio="16 / 5" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                  <Area dataKey="n" fill={C[0]} />
                  <XAxis />
                  <ChartTooltip rows={(p: Row) => [{ color: C[0], label: 'подключений', value: fmtN(p.n) }]} />
                </AreaChart>
              ) : <EmptyNote />}
            </Card>
            <Card title="Провайдеры: уникальные пользователи" note="За всю историю.">
              <BarChart data={provTop} xDataKey="provider" orientation="horizontal"
                aspectRatio="16 / 9" margin={{ top: 8, right: 24, bottom: 8, left: 92 }}>
                <Bar dataKey="users" fill={C[0]} lineCap={3} />
                <BarYAxis />
                <ChartTooltip showDatePill={false} rows={(p: Row) => [
                  { color: C[0], label: 'пользователей', value: fmtN(p.users) },
                  { color: 'transparent', label: 'подключений', value: fmtN(p.connections) },
                ]} />
              </BarChart>
            </Card>
            <Card wide title="Активность в продукте" note="Последние недели. Синк, AI и экспорт трекаются с 15 июня 2026; заметки — с 2024 года.">
              {evWeeks.length ? (
                <>
                  <BarChart key={rkey} data={evWeeks} xDataKey="label" aspectRatio="16 / 6" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                    <Grid horizontal />
                    <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                    {KINDS.map((k, i) => <Bar key={k} dataKey={k} fill={C[i]} lineCap={2} />)}
                    <BarXAxis maxLabels={10} />
                    <ChartTooltip showDatePill={false} rows={(p: Row) =>
                      KINDS.map((k, i) => ({ color: C[i], label: k, value: fmtN(p[k]) }))} />
                  </BarChart>
                  <Legend items={KINDS.map((k, i) => ({ label: k, color: C[i] }))} />
                </>
              ) : <EmptyNote />}
            </Card>
            <Card title="Все функции по событиям" note="За всю историю. Без автосозданных папок заметок (системный шум при регистрации).">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(D.feature_events_summary ?? []).map((r: Row, i: number) => (
                  <div key={i} className="rounded-lg border border-border bg-background/40 p-2.5">
                    <div className="truncate text-[11.5px] leading-tight text-muted-foreground" title={r.feat}>{r.feat}</div>
                    <div className="mt-1 text-[18px] font-semibold leading-tight">{fmtN(r.n)}</div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">{fmtN(r.users)} польз.</div>
                  </div>
                ))}
              </div>
            </Card>
            <Card stretch title="Заметки: создание по месяцам" note="С февраля 2024. Без тегов и автопапок.">
              {notesMonthly.length ? (
                <BarChart key={rkey} data={notesMonthly} xDataKey="label" className="h-full" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                  <Bar dataKey="notes" fill={C[0]} lineCap={3} />
                  <BarXAxis maxLabels={12} />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[0], label: 'заметок', value: fmtN(p.notes) },
                    { color: 'transparent', label: 'авторов', value: fmtN(p.users) },
                  ]} />
                </BarChart>
              ) : <EmptyNote />}
            </Card>
          </div>
        </Section>

        <Section title="UX-сигналы" right={<SourceTag source="Clarity" />}>
          {cl ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Card title="Активность" note={`Свежий срез Clarity за последние ${cl.num_days} дня. Истории у API нет — записи сессий смотреть в самом Clarity.`}>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Tile label="Сессии" value={fmtN(cl.sessions)} sub={`${fmtN(cl.distinct_users)} уник. · ${fmtN(cl.bot_sessions)} ботов`} />
                  <Tile label="Страниц на сессию" value={comma(cl.pages_per_session.toFixed(1))} />
                  <Tile label="Активное время" value={`${cl.active_time_min} мин`} sub={`из ${cl.total_time_min} мин всего`} />
                  <Tile label="Глубина скролла" value={comma(cl.avg_scroll_depth.toFixed(0)) + '%'} sub="в среднем" />
                </div>
              </Card>
              <Card title="Трение в интерфейсе" note="Клик/скролл без реакции, злые клики, быстрый уход — за тот же период.">
                <div className="space-y-1.5 text-[12.5px]">
                  {[
                    ['Мёртвые клики', cl.dead_clicks],
                    ['Rage-клики (злые)', cl.rage_clicks],
                    ['Быстрый возврат назад', cl.quick_backs],
                    ['Избыточный скролл', cl.excessive_scroll],
                    ['JS-ошибки', cl.script_errors],
                    ['Клики по элементам с ошибкой', cl.error_clicks],
                  ].map(([label, m]: [string, Row]) => (
                    <div key={label} className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">{label}</span>
                      <span className="shrink-0">
                        <b className={m.count > 0 ? 'text-foreground' : 'text-muted-foreground'}>{fmtN(m.count)}</b>
                        <span className="text-muted-foreground"> · в {comma((m.sessions_pct ?? 0).toFixed(1))}% сессий</span>
                      </span>
                    </div>
                  ))}
                </div>
              </Card>
              <Card title="Самые посещаемые страницы" note="По просмотрам за период.">
                <div className="space-y-1.5 text-[12.5px]">
                  {(cl.top_pages ?? []).map((p: Row, i: number) => (
                    <div key={i} className="flex items-center justify-between gap-3">
                      <span className="truncate text-muted-foreground" title={p.url}>{(p.url ?? '').replace(/^https?:\/\/[^/]+/, '') || '/'}</span>
                      <b className="shrink-0">{fmtN(p.visits)}</b>
                    </div>
                  ))}
                </div>
              </Card>
              <Card title="Страницы с трением" note="Мёртвые + rage + error-клики по страницам. Кандидаты на разбор в записях Clarity.">
                {(D.clarity_pages ?? []).length ? (
                  <div className="space-y-1.5 text-[12.5px]">
                    {(D.clarity_pages ?? []).map((p: Row, i: number) => (
                      <div key={i} className="flex items-center justify-between gap-3">
                        <span className="truncate text-muted-foreground" title={p.url}>/{p.path}</span>
                        <span className="shrink-0 tabular-nums">
                          {p.dead_clicks > 0 && <span title="мёртвые клики"> <b className="text-foreground">{fmtN(p.dead_clicks)}</b><span className="text-muted-foreground">✗</span></span>}
                          {p.rage_clicks > 0 && <span title="rage-клики" className="text-[var(--chart-4)]"> {fmtN(p.rage_clicks)}⚡</span>}
                          {p.error_clicks > 0 && <span title="error-клики" className="text-rose-500"> {fmtN(p.error_clicks)}!</span>}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : <EmptyNote />}
              </Card>
              <Card wide title="Трение во времени"
                note={clHist.length >= 2
                  ? 'Свою историю копим сами — у Clarity API её нет. Каждая точка — «за последние 3 дня» на эту дату.'
                  : 'История начнёт накапливаться со следующих обновлений (у Clarity API своей истории нет). Пока только один снимок.'}>
                {clHist.length >= 2 ? (
                  <AreaChart data={clHist} xDataKey="date" aspectRatio="16 / 6" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                    <Grid horizontal />
                    <YAxis orientation="right" numTicks={4} formatValue={v => comma(v.toFixed(0)) + '%'} />
                    <Area dataKey="dead_clicks_pct" fill={CRIT} />
                    <Area dataKey="rage_clicks_pct" fill={WARN} />
                    <XAxis />
                    <ChartTooltip rows={(p: Row) => [
                      { color: CRIT, label: 'мёртвые клики', value: comma((p.dead_clicks_pct ?? 0).toFixed(1)) + '% · ' + fmtN(p.dead_clicks) },
                      { color: WARN, label: 'rage-клики', value: comma((p.rage_clicks_pct ?? 0).toFixed(1)) + '% · ' + fmtN(p.rage_clicks) },
                      { color: 'transparent', label: 'сессий', value: fmtN(p.sessions) },
                    ]} />
                  </AreaChart>
                ) : <EmptyNote />}
              </Card>
            </div>
          ) : <EmptyNote />}
        </Section>
        </>)}

        {tab === 'marketing' && (<>
        <Section title="Маркетинг">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Tile label="Реферальных ссылок" value={fmtN(rt.links)} sub="все активны" />
            <Tile label="Кликов по ссылкам" value={fmtN(rt.clicks)} sub="за всю историю" />
            <Tile label="Регистраций по рефам" value={fmtN(rt.regs)} />
            <Tile label="Оплат по рефам" value={fmtN(rt.payments)} sub={'на ' + fmtM(rt.revenue)} />
            <Tile label="Юзеров с UTM-метками" value={fmtN(utmTotal)}
              sub={`из ${fmtN(us.total_users)} — ${comma((utmTotal / us.total_users * 100).toFixed(1))}%`} />
            <Tile label="Расходы на рекламу" value={fmtM(metaKpi.spend)} sub="Meta Ads, за период" />
            <Tile label="Показы" value={fmtN(metaKpi.impressions)} sub="Meta Ads, за период" />
            <Tile label="Клики" value={fmtN(metaKpi.clicks)}
              sub={metaKpi.impressions ? `CTR ${comma((metaKpi.clicks / metaKpi.impressions * 100).toFixed(2))}%` : undefined} />
            <Tile label="Регистраций с рекламы" value={fmtN(metaKpi.regs)}
              sub={metaKpi.regs ? `по $${comma((metaKpi.spend / metaKpi.regs).toFixed(2))} за рег.` : 'нет данных'} />
          </div>
        </Section>
        </>)}

        {tab === 'ads' && (<>
        <Section title="Платный трафик (Meta Ads)">
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="text-[13px] font-medium text-muted-foreground">Период (только этот раздел)</span>
            <div className="flex overflow-hidden rounded-lg border border-border [&>button+button]:border-l [&>button+button]:border-border">
              {[['month', 'Текущий месяц'], ['30', '30 дней'], ['90', '90 дней'], ['all', 'Всё время']].map(([v, label]) => (
                <button key={v} type="button" onClick={() => setAdsPreset(v)} aria-pressed={adsPreset === v}
                  className={'px-3 py-1.5 text-[13px] transition-colors ' +
                    (adsPreset === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
                  {label}
                </button>
              ))}
              <button type="button" onClick={() => setAdsPreset('custom')} aria-pressed={adsPreset === 'custom'}
                aria-label="Свой период" title="Свой период"
                className={'px-3 py-1.5 text-[13px] transition-colors ' +
                  (adsPreset === 'custom' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
                <CalendarIcon />
              </button>
            </div>
            {adsPreset === 'custom' && (
              <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
                <input type="date" value={adsFrom} min={MIN_DATE} max={TODAY} onChange={e => setAdsFrom(e.target.value)}
                  className="rounded-lg border border-border bg-card px-2 py-1 text-[13px] text-foreground" />
                —
                <input type="date" value={adsTo} min={MIN_DATE} max={TODAY} onChange={e => setAdsTo(e.target.value)}
                  className="rounded-lg border border-border bg-card px-2 py-1 text-[13px] text-foreground" />
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            <Tile label="Расходы" value={fmtM(adsKpi.spend)} sub="Facebook + Instagram" />
            <Tile label="Показы" value={fmtN(adsKpi.impressions)} />
            <Tile label="Клики" value={fmtN(adsKpi.clicks)}
              sub={adsKpi.impressions ? `CTR ${comma((adsKpi.clicks / adsKpi.impressions * 100).toFixed(2))}%` : undefined} />
            <Tile label="CPM" value={adsKpi.impressions ? '$' + comma((adsKpi.spend / adsKpi.impressions * 1000).toFixed(2)) : '—'}
              sub="за 1000 показов" />
            <Tile label="CPC" value={adsKpi.clicks ? '$' + comma((adsKpi.spend / adsKpi.clicks).toFixed(2)) : '—'}
              sub="за клик" />
            <Tile label="Регистраций" value={fmtN(adsKpi.regs)}
              sub={adsKpi.regs ? `по $${comma((adsKpi.spend / adsKpi.regs).toFixed(2))} за рег.` : 'нет данных'} />
            <Tile label="Лидов" value={fmtN(adsKpi.leads)} sub="заявки с рекламы" />
            <Tile label="Оплаты" value={fmtN(adsKpi.payments)}
              sub={adsKpi.payments
                ? fmtM(adsKpi.revenue) + ' выручки'
                : metaPending?.pending ? `${metaPending.pending} в pending` : 'ни одной успешной'} />
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card wide title="Расходы и цена регистрации по месяцам" note="Facebook + Instagram Ads. Цена за регистрацию — в подсказке, отдельно на каждый месяц.">
              {adsMonthly.length ? (
                <BarChart key={adsRkey} data={adsMonthly} xDataKey="label" aspectRatio="16 / 6" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => fmtM(v)} />
                  <Bar dataKey="spend" fill={C[2]} lineCap={3} />
                  <BarXAxis showAllLabels />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[2], label: 'расходы', value: fmtM(p.spend) },
                    { color: 'transparent', label: 'регистраций', value: fmtN(p.regs) },
                    { color: 'transparent', label: 'лидов', value: fmtN(p.leads) },
                    { color: 'transparent', label: 'цена рег.', value: p.cost_per_reg != null ? '$' + comma(p.cost_per_reg.toFixed(2)) : '—' },
                    { color: 'transparent', label: 'CTR', value: p.impressions ? comma((p.clicks / p.impressions * 100).toFixed(2)) + '%' : '—' },
                  ]} />
                </BarChart>
              ) : <EmptyNote />}
            </Card>

            <Card wide title="Топ креативов" note="По расходам за выбранный период. Наведите — покажется картинка креатива.">
              {adsCreatives.length ? (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
                  {adsCreatives.map((r: Row, i: number) => <CreativeTile key={i} r={r} />)}
                </div>
              ) : <EmptyNote />}
            </Card>

            <Card title="География" note="Расходы за выбранный период. Наведите на страну.">
              {adsGeo.length ? (
                <WorldSpendMap data={adsGeo} fmtMoney={fmtM} fmtNum={fmtN} />
              ) : <EmptyNote />}
            </Card>

            <Card title="Страны: расходы и регистрации" note="Топ-12 по расходам за выбранный период. Красным — потратили $20+ и ни одной регистрации.">
              {adsGeo.filter((r: Row) => r.spend > 0).length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        <th className="pb-2 pr-3 font-medium">Страна</th>
                        <th className="pb-2 pr-3 text-right font-medium">Расходы</th>
                        <th className="pb-2 pr-3 text-right font-medium">Клики</th>
                        <th className="pb-2 pr-3 text-right font-medium">Регистрации</th>
                        <th className="pb-2 text-right font-medium">$ за регистрацию</th>
                      </tr>
                    </thead>
                    <tbody>
                      {adsGeo.filter((r: Row) => r.spend > 0).slice(0, 12).map((r: Row) => {
                        let name = r.country
                        try { name = new Intl.DisplayNames(['ru'], { type: 'region' }).of(r.country) ?? r.country } catch { /* оставляем код */ }
                        const bad = r.spend >= 20 && r.regs === 0
                        return (
                          <tr key={r.country} className={'border-t border-border ' + (bad ? 'text-red-500' : '')}>
                            <td className="py-1.5 pr-3">{name}</td>
                            <td className="py-1.5 pr-3 text-right tabular-nums">{fmtM(r.spend)}</td>
                            <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.clicks)}</td>
                            <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.regs)}</td>
                            <td className="py-1.5 text-right tabular-nums">{r.regs ? fmtM(r.spend / r.regs) : '—'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : <EmptyNote />}
            </Card>

            <Card title="Google Ads (YouTube)" note="Данные из GA4 после связки аккаунта, с 1 ноября. Регистрации из этой рекламы смотрим по UTM в Metabase.">
              {googleAds.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        <th className="pb-2 pr-3 font-medium">Кампания</th>
                        <th className="pb-2 pr-3 text-right font-medium">Расходы</th>
                        <th className="pb-2 pr-3 text-right font-medium">Показы</th>
                        <th className="pb-2 pr-3 text-right font-medium">Клики</th>
                        <th className="pb-2 text-right font-medium">Сессии на сайте</th>
                      </tr>
                    </thead>
                    <tbody>
                      {googleAds.map((r: Row) => (
                        <tr key={r.campaign} className="border-t border-border">
                          <td className="py-1.5 pr-3">{r.campaign}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{fmtM(r.spend)}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.impressions)}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.clicks)}</td>
                          <td className="py-1.5 text-right tabular-nums">{fmtN(r.sessions)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <EmptyNote />}
            </Card>

            <Card title="Плейсменты" note="Расходы за выбранный период, по платформам.">
              {adsPlacement.filter((r: Row) => r.spend > 0).length ? (
                <BarChart key={adsRkey} data={adsPlacement.filter((r: Row) => r.spend > 0)} xDataKey="platform" orientation="horizontal"
                  aspectRatio="16 / 9" margin={{ top: 8, right: 24, bottom: 8, left: 96 }}>
                  <Bar dataKey="spend" fill={C[2]} lineCap={3} />
                  <BarYAxis />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[2], label: 'расходы', value: fmtM(p.spend) },
                    { color: 'transparent', label: 'показы', value: fmtN(p.impressions) },
                    { color: 'transparent', label: 'клики', value: fmtN(p.clicks) },
                  ]} />
                </BarChart>
              ) : <EmptyNote />}
            </Card>

            <Card title="Возраст и пол аудитории" note={'Расходы по кликнувшим на рекламу' + (adsPreset === 'custom' ? ' за 90 дней (свой период здесь не поддержан — у Meta нестабильно отдаётся).' : ' за выбранный период.')}>
              {metaDemographics.length ? (
                <div className="space-y-1.5">
                  {metaDemographics.map(r => (
                    <div key={r.age} className="flex items-center gap-2 text-[12.5px]">
                      <span className="w-12 shrink-0 text-muted-foreground">{r.age}</span>
                      <div className="flex h-4 flex-1 overflow-hidden rounded-full bg-accent">
                        <div className="h-full bg-[var(--chart-1)]" style={{ width: `${r.total ? r.female / r.total * 100 : 0}%` }} />
                        <div className="h-full bg-[var(--chart-3)]" style={{ width: `${r.total ? r.male / r.total * 100 : 0}%` }} />
                      </div>
                      <span className="w-16 shrink-0 text-right font-medium">{fmtM(r.total)}</span>
                      <span className="w-12 shrink-0 text-right text-muted-foreground">{comma(r.share.toFixed(0))}%</span>
                    </div>
                  ))}
                  <div className="mt-2 flex items-center gap-4 text-[11.5px] text-muted-foreground">
                    <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[var(--chart-1)]" />женщины</span>
                    <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[var(--chart-3)]" />мужчины</span>
                  </div>
                </div>
              ) : <EmptyNote />}
            </Card>
          </div>
        </Section>
        </>)}

        {tab === 'marketing' && (<>
        <Section title="Веб-аналитика (GA4)">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card wide title="До логина и после" note="Уникальные пользователи за выбранный период. Два разных ресурса GA4: сайт до логина и сайт после логина.">
              {webFunnel.landing ? (
                <FunnelChart key={rkey}
                  data={[
                    { label: 'scope360.io — до логина', value: webFunnel.landing, displayValue: fmtN(webFunnel.landing) },
                    { label: 'scope360.io/futures — после логина', value: webFunnel.app, displayValue: fmtN(webFunnel.app) },
                  ]}
                  color="var(--chart-1)" orientation="horizontal" className="w-full"
                  formatPercentage={(p: number) => comma(p.toFixed(p < 1 ? 2 : 1)) + '%'}
                />
              ) : <EmptyNote />}
            </Card>
            <Card title="Сессии по неделям" note="scope360.io — до логина (лендинг). Последняя неделя неполная.">
              {ga4Weekly.length ? (
                <AreaChart key={rkey} data={ga4Weekly} xDataKey="date" aspectRatio="16 / 7" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                  <Area dataKey="sessions" fill={C[0]} />
                  <XAxis />
                  <ChartTooltip rows={(p: Row) => [
                    { color: C[0], label: 'сессий', value: fmtN(p.sessions) },
                    { color: 'transparent', label: 'пользователей', value: fmtN(p.users) },
                    { color: 'transparent', label: 'просмотров', value: fmtN(p.pageviews) },
                  ]} />
                </AreaChart>
              ) : <EmptyNote />}
            </Card>
            <Card title="Сессии по неделям" note="scope360.io/futures — после логина (личный кабинет). Последняя неделя неполная.">
              {ga4AppWeekly.length ? (
                <AreaChart key={rkey} data={ga4AppWeekly} xDataKey="date" aspectRatio="16 / 7" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                  <Area dataKey="sessions" fill={C[1]} />
                  <XAxis />
                  <ChartTooltip rows={(p: Row) => [
                    { color: C[1], label: 'сессий', value: fmtN(p.sessions) },
                    { color: 'transparent', label: 'пользователей', value: fmtN(p.users) },
                    { color: 'transparent', label: 'просмотров', value: fmtN(p.pageviews) },
                  ]} />
                </AreaChart>
              ) : <EmptyNote />}
            </Card>
            <Card title="Каналы трафика" note="За всю историю.">
              {(D.ga4_channels ?? []).length ? (
                <BarChart data={D.ga4_channels} xDataKey="sessionDefaultChannelGroup" orientation="horizontal"
                  aspectRatio="16 / 9" margin={{ top: 8, right: 24, bottom: 8, left: 96 }}>
                  <Bar dataKey="sessions" fill={C[0]} lineCap={3} />
                  <BarYAxis />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[0], label: 'сессий', value: fmtN(p.sessions) },
                    { color: 'transparent', label: 'пользователей', value: fmtN(p.totalUsers) },
                    { color: 'transparent', label: 'вовлечённость', value: comma(p.engagementRate) + '%' },
                  ]} />
                </BarChart>
              ) : <EmptyNote />}
            </Card>
            <Card title="Топ страниц" note="По просмотрам за всю историю.">
              {(D.ga4_top_pages ?? []).length ? (
                <BarChart data={D.ga4_top_pages} xDataKey="pagePath" orientation="horizontal"
                  aspectRatio="16 / 9" margin={{ top: 8, right: 24, bottom: 8, left: 96 }}>
                  <Bar dataKey="screenPageViews" fill={C[0]} lineCap={3} />
                  <BarYAxis />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[0], label: 'просмотров', value: fmtN(p.screenPageViews) },
                    { color: 'transparent', label: 'пользователей', value: fmtN(p.totalUsers) },
                  ]} />
                </BarChart>
              ) : <EmptyNote />}
            </Card>
            <Card title="Платный + реферальный трафик → регистрация"
              note="Клики — только Meta Ads; пользователи (GA4) и регистрации — Meta Ads + реферальная система. Всё за всю историю; регистрации — по Meta Ads (пиксель) и реферальной системе, точнее, чем UTM в БД (там охват 5,7%).">
              <FunnelChart key="paid-funnel"
                data={[
                  { label: 'Кликов (Meta)', value: channelFunnels.paidClicks, displayValue: fmtN(channelFunnels.paidClicks) },
                  { label: 'Пользователей (GA4)', value: channelFunnels.paidUsers, displayValue: fmtN(channelFunnels.paidUsers) },
                  { label: 'Зарегистрировалось', value: channelFunnels.paidRegs, displayValue: fmtN(channelFunnels.paidRegs) },
                ]}
                color="var(--chart-3)" orientation="horizontal" className="w-full"
                formatPercentage={(p: number) => comma(p.toFixed(p < 1 ? 2 : 1)) + '%'}
              />
            </Card>
            <Card title="Всё остальное → регистрация"
              note={`Не платное и не реферальное: ${fmtN(channelFunnels.trueOrganicUsers)} настоящей органики (поиск/соцсети/видео) + ${fmtN(channelFunnels.directUsers)} Direct — а Direct это не доказанная органика, а «неизвестно»: сюда попадают репосты в мессенджерах платного контента и потерянные UTM-метки. GA4 их не различает. Регистрации — остаток от общего числа за вычетом платных и реферальных.`}>
              <FunnelChart key="organic-funnel"
                data={[
                  { label: 'Пользователей (GA4)', value: channelFunnels.organicUsers, displayValue: fmtN(channelFunnels.organicUsers) },
                  { label: 'Зарегистрировалось', value: channelFunnels.organicRegs, displayValue: fmtN(channelFunnels.organicRegs) },
                ]}
                color="var(--chart-1)" orientation="horizontal" className="w-full"
                formatPercentage={(p: number) => comma(p.toFixed(p < 1 ? 2 : 1)) + '%'}
              />
            </Card>
            <Card wide title="UTM и партнёрские ссылки" note="По регистрациям; клики, оплаты и выручка — в подсказке. За всю историю.">
              <BarChart data={D.attribution_links.map((r: Row) => ({ ...r, label: r.kind === 'UTM' ? r.category : 'Партнёрская' }))}
                xDataKey="label" orientation="horizontal" aspectRatio="16 / 6" margin={{ top: 8, right: 24, bottom: 8, left: 112 }}>
                <Bar dataKey="regs" fill={C[2]} lineCap={3} />
                <BarYAxis />
                <ChartTooltip showDatePill={false} rows={(p: Row) => [
                  { color: C[2], label: 'регистраций', value: fmtN(p.regs) },
                  { color: 'transparent', label: 'кликов', value: fmtN(p.clicks) },
                  { color: 'transparent', label: 'оплат', value: fmtN(p.payments) },
                  { color: 'transparent', label: 'выручка', value: fmtM(p.revenue) },
                ]} />
              </BarChart>
            </Card>
          </div>

          <Callout>
            <b className="text-foreground">Атрибуция в БД неполная.</b> UTM-метки на аккаунте есть только у {comma((utmTotal / us.total_users * 100).toFixed(1))}% пользователей —
            метка пишется лишь при регистрации. Крупнейший источник {ovva.source} привёл {fmtN(ovva.regs)} регистраций и <b className="text-foreground">0 успешных оплат</b> по этим данным
            {ovva.pending_payers ? <> ({ovva.pending_payers} {ovva.pending_payers === 1 ? 'попытка зависла' : 'попытки зависли'} в pending, не отказ платить — а сломанная оплата)</> : null}.
            Полную картину по трафику (в т.ч. ссылки через bitly) смотрите в таблице ниже — там UTM читается из URL перехода для всех сессий, а не только зарегистрированных.
          </Callout>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card wide title="UTM по данным GA4 (полное покрытие)"
              note="Источник трафика на лендинг, все сессии (не только зарегистрированные). Отсортировано по людям, а не по заходам — так дубли и спам-боты не лезут наверх. Служебный и спам-трафик (dev-заходы, спам-рефереры) убран; варианты одной и той же Meta-кампании из-за разного тегирования ссылок объединены. Наведите на столбик — поясним, что это за источник.">
              <BarChart data={D.ga4_utm_campaigns ?? []} xDataKey="sessionSource" orientation="horizontal"
                aspectRatio="16 / 12" margin={{ top: 8, right: 24, bottom: 8, left: 128 }}>
                <Bar dataKey="totalUsers" fill={C[2]} lineCap={3} />
                <BarYAxis />
                <ChartTooltip showDatePill={false} rows={(p: Row) => {
                  const explain = utmExplain(p.sessionSource, p.sessionCampaignName)
                  const rows = [
                    { color: C[2], label: 'пользователей', value: fmtN(p.totalUsers) },
                    { color: 'transparent', label: 'сессий', value: fmtN(p.sessions) },
                    { color: 'transparent', label: 'канал', value: mediumLabel(p.sessionMedium) },
                    { color: 'transparent', label: 'кампания', value: p.sessionCampaignName },
                  ]
                  if (explain) rows.push({ color: 'transparent', label: 'что это', value: explain })
                  return rows
                }} />
              </BarChart>
            </Card>
          </div>
        </Section>
        </>)}

        {tab === 'conclusions' && (<>
        <Section title="Выводы" right={<span className="rounded-full border border-border px-2 py-0.5 text-[10.5px] font-semibold text-foreground">на {abConclDate}</span>}>
          <ul className="grid gap-2.5 text-sm text-muted-foreground">
            {[
              <><b className="text-foreground">Новый онбординг (с {ONBOARDING_V2_LABEL}) увёл людей в ручной журнал: «подключение» рухнуло, но не потому, что подключение сломалось.</b>{' '}
                Метрика «подключил брокера за 7 дней» упала у органики с {comma(eraTable[1].other.pre.toFixed(0))}% до {comma(eraTable[1].other.post.toFixed(0))}%, а «подключил или ручная позиция» — с {comma(eraTable[3].other.pre.toFixed(0))}% до {comma(eraTable[3].other.post.toFixed(0))}%.
                Причина — выбор пути: {obChosen ? comma(((obManual?.chosen ?? 0) / obChosen * 100).toFixed(0)) : '—'}% берут ручной журнал.
                Среди выбравших автоподключение до конца доходят {obAuto ? fmtN(obAuto.step2) : '—'} из {obAuto ? fmtN(obAuto.chosen) : '—'} — на уровне прежних ~19%.
                Реальная активация просела ({comma(eraTable[3].other.post.toFixed(0))}% против {comma(eraTable[3].other.pre.toFixed(0))}%): ручной путь пока не дожимает — до конца доходит лишь {obManual && obManual.chosen ? comma((obManual.step3 / obManual.chosen * 100).toFixed(0)) : '—'}%.
                Скорость первого шага, наоборот, выросла: путь выбирают за полминуты, ручной аккаунт создают за ~1,5 мин.</>,
              connAttempts.some((r: Row) => r.result !== 'success') && <><b className="text-foreground">Треть попыток подключения брокера заканчивается ошибкой</b> ({connAttempts.filter((r: Row) => r.result !== 'success').map((r: Row) => `${r.error_code || 'ошибка'} — ${fmtN(r.attempts)}`).join(', ')} против {fmtN(connAttempts.filter((r: Row) => r.result === 'success').reduce((a: number, r: Row) => a + r.attempts, 0))} успешных).
                Это самый короткий путь поднять «подключение»: разобрать причину ошибки и понятнее показывать её пользователю.</>,
              onboardingResumed > 0 && <><b className="text-foreground">Онбординг редко проходят с одного захода:</b> ещё {fmtN(onboardingResumed)} человек
                за тот же период (PostHog, 30 дней) вернулись в онбординг повторно — это не отдельный шаг воронки, а сигнал, что часть выбравших ветку
                на самом деле повторные попытки.</>,
              trialFunnelData[0].value > 0 && trialFunnelData[1].value < trialFunnelData[0].value && <><b className="text-foreground">Резкий провал на активации trial:</b> {fmtN(trialFunnelData[0].value - trialFunnelData[1].value)} из {fmtN(trialFunnelData[0].value)} начавших
                оформление (PostHog, 30 дней) не дошли до активации — объём пока небольшой, но стоит проверить этот шаг отдельно.</>,
              <><b className="text-foreground">Платёжка теряет деньги: у overpay {Math.round(ovAll.failed / ovAll.attempts * 100)}% попыток заканчиваются отказом.</b> Починка
                overpay — самый быстрый способ поднять выручку без роста трафика; плюс {fmtM(pendingTotal)} висит в pending.</>,
              cx.mSpend > 20 && <><b className="text-foreground">Реклама Meta сейчас почти не приводит регистраций.</b> За последние 14 дней потрачено {fmtM(cx.mSpend)}, кликов {fmtN(cx.mClicks)}, регистраций — {fmtN(cx.mRegs)}{cx.mRegs ? ` (≈ ${fmtM(cx.mSpend / cx.mRegs)} за регистрацию)` : ''}.
                {cx.naShare >= 50 && <> {Math.round(cx.naShare)}% бюджета ушло на страны Северной Африки ({cx.topGeo}): клики там дешёвые, но люди не регистрируются.</>}{' '}
                Летом при другом гео регистрация стоила $2–4. Решение — вернуть бюджет в страны, которые давали регистрации, и оптимизировать на событие регистрации.</>,
              <><b className="text-foreground">Регистрации {cx.recent < cx.before * 0.9 ? 'упали' : cx.recent > cx.before * 1.1 ? 'растут' : 'держатся на одном уровне'}:</b> за последние 4 полные недели в среднем {fmtN(cx.recent)} в неделю против {fmtN(cx.before)} за 8 недель до этого.
                {cx.recent < cx.before * 0.9 ? ' Вероятная причина — рекламный трафик: он на паузе или идёт в страны, которые не регистрируются.' : ''} Конверсия в оплату за всю историю — {cx.f.registered ? comma((cx.f.paid / cx.f.registered * 100).toFixed(1)) : '—'}%.</>,
              cx.peak && cx.cur && <><b className="text-foreground">MRR восстанавливается, но ещё ниже февральского пика:</b> {fmtM(cx.cur.mrr)} сейчас против {fmtM(cx.peak.mrr)} ({cx.peak.m.slice(5, 7)}.{cx.peak.m.slice(0, 4)})
                {cx.low ? <>, минимум {fmtM(cx.low.mrr)} ({cx.low.m.slice(5, 7)}.{cx.low.m.slice(0, 4)})</> : null}. Рост идёт за счёт подписчиков, которых привели летом.</>,
              <><b className="text-foreground">Продлеваемость месячных подписок — {renDue ? Math.round(renOk / renDue * 100) : 0}%.</b> Практически
                все платящие уходят после первого месяца; удержание подписчиков — проблема №1 монетизации.</>,
              <><b className="text-foreground">Деньги приносит Base-тариф ({Math.round(cx.baseShare)}% выручки).</b> Pro покупают единицы — либо он недопродан
                в продукте, либо его ценность не видна.</>,
              <><b className="text-foreground">Продукт цепляет мгновенно, а платят через полтора месяца:</b> подключение аккаунта — медиана
                {cx.ttv.med_conn_d != null ? ` ${Math.max(1, Math.round(cx.ttv.med_conn_d * 24 * 60))} мин` : ''} после регистрации, первая оплата — {cx.ttv.med_pay_d != null ? comma(String(cx.ttv.med_pay_d)) : '—'} дн. Разрыв воронки — между «создал аккаунт» и «подключил»
                (теряем {cx.f.created_account ? Math.round((1 - cx.f.connected / cx.f.created_account) * 100) : '—'}%).</>,
              <><b className="text-foreground">Атрибуция почти слепая:</b> UTM есть лишь у {comma(cx.utmShare.toFixed(1))}% пользователей; рефералка: {fmtN(cx.ref.links ?? 0)} ссылок → {fmtN(cx.ref.clicks ?? 0)} кликов → {fmtN(cx.ref.payments ?? 0)} оплат.
                В GA4 нет событий регистрации и оплаты, поэтому каналы по конверсии там не сравнить.</>,
              abSource === 'prod' && <><b className="text-foreground">А/В-тесты (PPP и trial за $1):</b> {fmtN(abUsers)} юзеров, {fmtN(abInvoices)} оплат из экспериментов. Контрольные группы уже набираются, но различий между вариантами пока нет — вывод рано.
                Подробности — на вкладке «А/В тестування».</>,
            ].filter(Boolean).map((x, i) => (
              <li key={i} className="rounded-xl border border-border bg-card px-4 py-3">{x}</li>
            ))}
          </ul>
        </Section>
        </>)}

        {tab === 'banners' && (<>
        <Section title="Банери" right={<><SourceTag source="Metabase" /> <SourceTag source="PostHog" /></>}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Tile label="Показы" value={fmtN(bnViews)} sub="все показы (fact_banner_views)" />
            <Tile label="Уникальных юзеров" value={fmtN(bnUsers)} sub="видели баннер" />
            <Tile label="Клики" value={fmtN(bnClicks)} sub="по кнопке баннера" />
            <Tile label="CTR" value={bnViews ? comma((bnClicks / bnViews * 100).toFixed(1)) + '%' : '—'} sub="клики ÷ показы" />
            <Tile label="Закрыли" value={bnViews ? comma((bnDismiss / bnViews * 100).toFixed(1)) + '%' : '—'} sub={`${fmtN(bnDismiss)} закрытий ÷ показы`} />
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3">
            <Card title="Баннеры: показы, клики, закрытия"
              note="Показы — Metabase (dim_banners / fact_banner_views), клики и закрытия — PostHog (banner_clicked / banner_dismissed). Не зависит от фильтра периода."
              right={<span className="text-[11px] text-muted-foreground">CTR = клики ÷ показы</span>}>
              {banners.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        <th className="pb-2 pr-3 font-medium">Баннер</th>
                        <th className="pb-2 pr-3 text-right font-medium">Показы</th>
                        <th className="pb-2 pr-3 text-right font-medium">Уник.</th>
                        <th className="pb-2 pr-3 text-right font-medium">Клики</th>
                        <th className="pb-2 pr-3 text-right font-medium">CTR</th>
                        <th className="pb-2 pr-3 text-right font-medium">Закрыли</th>
                        <th className="pb-2 pr-3 font-medium">Тип показа</th>
                        <th className="pb-2 font-medium">Период</th>
                      </tr>
                    </thead>
                    <tbody>
                      {banners.map((b: Row) => (
                        <tr key={b.banner_id} className="border-t border-border">
                          <td className="py-2 pr-3">
                            <b>{b.header}</b> <span className="text-muted-foreground">#{b.banner_id}</span>
                            <span className={'ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ' + (b.status === 'active' ? 'bg-emerald-500/10 text-emerald-500' : 'bg-muted text-muted-foreground')}>{b.status}</span>
                            {b.link && <div className="text-[11px] text-muted-foreground">→ {String(b.link).replace(/^https?:\/\/[^/]+/, '')}</div>}
                          </td>
                          <td className="py-2 pr-3 text-right tabular-nums">{fmtN(b.views)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{fmtN(b.unique_users)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{fmtN(b.clicks)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums"><b>{b.ctr != null ? comma(b.ctr.toFixed(1)) + '%' : '—'}</b></td>
                          <td className="py-2 pr-3 text-right tabular-nums">{fmtN(b.dismissals)}{b.dismiss_rate != null && <span className="text-muted-foreground"> · {comma(b.dismiss_rate.toFixed(1))}%</span>}</td>
                          <td className="py-2 pr-3 text-muted-foreground">{b.view_type === 'one_time' ? 'один раз' : b.view_type === 'multiple_times' ? 'многократно' : '—'}</td>
                          <td className="py-2 text-muted-foreground">{b.start && b.end ? b.start + ' — ' + b.end : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <EmptyNote />}
            </Card>
            <Card title="По дням" note="Показы приходят из Metabase, клики и закрытия — из PostHog.">
              {bnDaily.length ? (
                <>
                  <BarChart data={bnDaily} xDataKey="label" aspectRatio="16 / 6" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                    <Grid horizontal />
                    <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                    <Bar dataKey="views" fill={C[0]} lineCap={2} />
                    <Bar dataKey="clicks" fill={GOOD} lineCap={2} />
                    <Bar dataKey="dismissals" fill={WARN} lineCap={2} />
                    <BarXAxis showAllLabels />
                    <ChartTooltip showDatePill={false} rows={(p: Row) => [
                      { color: C[0], label: 'показы', value: fmtN(p.views) },
                      { color: GOOD, label: 'клики', value: fmtN(p.clicks) },
                      { color: WARN, label: 'закрытия', value: fmtN(p.dismissals) },
                    ]} />
                  </BarChart>
                  <Legend items={[{ label: 'показы', color: C[0] }, { label: 'клики', color: GOOD }, { label: 'закрытия', color: WARN }]} />
                </>
              ) : <EmptyNote />}
            </Card>
          </div>
        </Section>
        </>)}

        {tab === 'ab' && (<>
        <Section title="А/В тестування" right={<><SourceTag source="Metabase" /> <SourceTag source="PostHog" /></>}>
          {abSource !== 'prod' && (
            <div className="mb-3 rounded-xl border border-amber-500/60 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-500">
              {abSource === 'stage'
                ? <>Таблиц экспериментов на проде пока нет — ниже данные <b>STAGE</b> (тестовые аккаунты QA, не живые юзеры). Вкладка переключится на прод автоматически, как только таблицы выкатят.</>
                : <>Таблиц экспериментов нет ни на проде, ни на stage — показан только статус по ТЗ и анализ длины trial.</>}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Tile
              label={<span className="flex flex-wrap items-center gap-2">Users in test
                {abFirstDay && <span className="rounded-full border border-border px-2 py-0.5 text-[10.5px] font-semibold text-foreground">from {abFirstDay.slice(8)}.{abFirstDay.slice(5, 7)}</span>}
              </span>}
              value={fmtN(abUsers)} />
            <Tile label="Дошли до checkout (юзеры)" value={fmtN(abCheckouts)} />
            <Tile label="Оплатили (юзеры)" value={fmtN(abInvoices)} />
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3">
            {abCompare.map((e: Row) => {
              const meta = AB_ITEMS.find(x => x.key === e.exp)
              const names: Record<string, [string, string]> = {
                ppp_pricing_geo_v1: ['Regular prices', 'A/B prices'], trial_price_geo_v1: ['Free trial', '$1 trial'],
              }
              const [ctrlName, testName] = names[e.exp] ?? ['Control', e.testVar === 'treatment' ? 'Test' : e.testVar || 'Test']
              const sig = (pv: number | null) => pv == null ? null : pv < 0.05
              const state = !e.hasControl ? { t: 'ждём контроль', c: 'bg-amber-500/10 text-amber-500' }
                : { t: 'идёт сбор', c: 'bg-emerald-500/10 text-emerald-500' }
              const pct = (r: number | null) => r == null ? '—' : comma(r.toFixed(1)) + '%'
              const Stat = ({ label, value, sub, big }: { label: string; value: ReactNode; sub?: ReactNode; big?: boolean }) => (
                <div>
                  <div className="text-[11.5px] text-muted-foreground">{label}</div>
                  <div className={(big ? 'text-[24px]' : 'text-[20px]') + ' font-semibold leading-tight tabular-nums'}>{value}</div>
                  {sub != null && <div className="text-[11px] text-muted-foreground">{sub}</div>}
                </div>
              )
              const Side = ({ title, o }: { title: string; o: Row }) => (
                <div className="rounded-xl border border-border bg-background/40 p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <div><b className="text-[14px]">{title}</b></div>
                    <div className="text-[12px] tabular-nums text-muted-foreground"><b className="text-[15px] text-foreground">{fmtN(o.assigned)}</b> юзеров</div>
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-3">
                    <Stat label="Дошли до checkout" value={pct(o.checkoutRate)} sub={fmtN(o.checkoutUsers) + ' юзеров'} />
                    <Stat label="Оплатили" value={pct(o.paidRate)} sub={fmtN(o.paidUsers) + ' юзеров'} />
                    <Stat label="$ на юзера" value={o.arpu != null ? '$' + comma(o.arpu.toFixed(2)) : '—'} sub={fmtM(o.revenue) + ' всего'} />
                  </div>
                </div>
              )
              const dPp = (a: number | null, b: number | null) => a == null || b == null ? '—' : (b - a >= 0 ? '+' : '−') + comma(Math.abs(b - a).toFixed(1)) + ' п.п.'
              const dUsd = e.c.arpu == null || e.t.arpu == null ? '—' : (e.t.arpu - e.c.arpu >= 0 ? '+' : '−') + '$' + comma(Math.abs(e.t.arpu - e.c.arpu).toFixed(2))
              const chip = (v: boolean | null) => v == null ? null
                : <span className={'ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ' + (v ? 'bg-emerald-500/10 text-emerald-500' : 'bg-muted text-muted-foreground')}>{v ? 'значимо' : 'шум'}</span>
              const sigAny = (e.pPaid != null && e.pPaid < 0.05) || (e.pCheckout != null && e.pCheckout < 0.05)
              const better = e.c.arpu != null && e.t.arpu != null ? e.t.arpu - e.c.arpu : null
              const verdict = !e.hasControl || better == null
                ? { label: 'Waiting', text: 'bg-muted text-muted-foreground', box: 'border-border' }
                : sigAny && better > 0 ? { label: 'Success', text: 'bg-emerald-500/10 text-emerald-500', box: 'border-emerald-500/40' }
                : sigAny && better < 0 ? { label: 'Not working', text: 'bg-red-500/10 text-red-500', box: 'border-red-500/40' }
                : { label: 'No clear result', text: 'bg-amber-500/10 text-amber-500', box: 'border-amber-500/40' }
              return (
                <Card key={e.exp} title={meta?.title ?? AB_TITLES[e.exp] ?? e.exp}
                  right={<span className={'rounded-full px-2 py-0.5 text-[10.5px] font-semibold ' + state.c}>{state.t}</span>}>
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                    <Side title={ctrlName} o={e.c} />
                    <Side title={testName} o={e.t} />
                  </div>
                  <div className={'mt-3 rounded-xl border px-4 py-3 ' + verdict.box}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground">Result</span>
                      <span className={'rounded-full px-2 py-0.5 text-[10.5px] font-semibold ' + verdict.text}>{verdict.label}</span>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-3">
                      <Stat label="Checkout" value={<>{dPp(e.c.checkoutRate, e.t.checkoutRate)}{chip(sig(e.pCheckout))}</>} />
                      <Stat label="Payment" value={<>{dPp(e.c.paidRate, e.t.paidRate)}{chip(sig(e.pPaid))}</>} />
                      <Stat label="$ per user" value={dUsd} />
                    </div>
                  </div>
                  {meta?.what && <div className="mt-3 text-[11.5px] text-muted-foreground">{meta.what}</div>}
                </Card>
              )
            })}

            <div className="grid grid-cols-1 gap-3">
              <Card title="A/B Geo">
                {abGeo.length ? (
                  <BarChart data={abGeo} xDataKey="country" orientation="horizontal" aspectRatio="4 / 1" margin={{ top: 8, right: 24, bottom: 8, left: 44 }}>
                    <Bar dataKey="users" fill={C[2]} lineCap={3} />
                    <BarYAxis />
                    <ChartTooltip showDatePill={false} rows={(p: Row) => [{ color: C[2], label: 'юзеров', value: fmtN(p.users) }]} />
                  </BarChart>
                ) : <EmptyNote />}
              </Card>
              <Card title="Тарифы по гео" note="Checkout (и оплаты) по тарифу, цене и стране регистрации.">
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        <th className="pb-2 pr-3 font-medium">Тариф</th>
                        <th className="pb-2 pr-3 font-medium">Период</th>
                        <th className="pb-2 pr-3 font-medium">Тир</th>
                        <th className="pb-2 pr-3 text-right font-medium">Цена</th>
                        {abTariffGeo.countries.map(c => <th key={c} className="pb-2 pr-3 text-right font-medium">{c === '?' ? 'вне теста' : c}</th>)}
                        <th className="pb-2 text-right font-medium">Всего</th>
                      </tr>
                    </thead>
                    <tbody>
                      {abTariffGeo.rows.map(r => (
                        <tr key={r.key} className={'border-t border-border ' + (r.total.checkout || r.total.paid ? '' : 'text-muted-foreground/60')}>
                          <td className="py-1.5 pr-3">{r.plan === 'base' ? 'Base' : 'Pro'}</td>
                          <td className="py-1.5 pr-3">{r.period === 'month' ? 'мес' : 'год'}</td>
                          <td className="py-1.5 pr-3">{r.tier.replace('tier_', 'Tier ')}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">${fmtN(r.price)}</td>
                          {abTariffGeo.countries.map(c => {
                            const v = r.byCountry[c]
                            return <td key={c} className="py-1.5 pr-3 text-right tabular-nums">{v ? <>{fmtN(v.checkout)}{v.paid > 0 && <span className="text-emerald-500"> · {fmtN(v.paid)} paid</span>}</> : '—'}</td>
                          })}
                          <td className="py-1.5 text-right tabular-nums">{r.total.checkout || r.total.paid ? <>{fmtN(r.total.checkout)}{r.total.paid > 0 && <span className="text-emerald-500"> · {fmtN(r.total.paid)} paid</span>}</> : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>

            <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
            <Card title="Баги на проде" note="Автопроверка по данным прода из Metabase — пересчитывается при каждом обновлении. Показываем только то, что видно в данных; UI-баги (кнопки, бейджи) отсюда не увидеть."
              right={<span className="rounded-full border border-border px-2 py-0.5 text-[10.5px] font-semibold text-foreground">{abSource === 'prod' ? 'данные прода' : 'прод ещё без данных'}</span>}>
              {abSource === 'prod' ? (
                <div className="space-y-1.5 text-[12.5px]">
                  {abProdChecks.map((c, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <span className={'mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ' + (c.s === 'bug' ? 'bg-red-500/10 text-red-500' : c.s === 'ok' ? 'bg-emerald-500/10 text-emerald-500' : c.s === 'warn' ? 'bg-amber-500/10 text-amber-500' : 'bg-muted text-muted-foreground')}>
                        {c.s === 'bug' ? 'баг' : c.s === 'ok' ? 'ок' : c.s === 'warn' ? 'внимание' : 'не видно'}
                      </span>
                      <span>{c.t}</span>
                    </div>
                  ))}
                </div>
              ) : <EmptyNote />}
            </Card>
            <Card title="Выводы" right={<span className="rounded-full border border-border px-2 py-0.5 text-[10.5px] font-semibold text-foreground">на {abConclDate}</span>}>
              <ul className="grid gap-2.5 text-[13px] text-muted-foreground">
                {[
                  abSource === 'prod'
                    ? <><b className="text-foreground">Эксперименты на проде{abFirstDay ? ' с ' + abFirstDay.slice(8) + '.' + abFirstDay.slice(5, 7) : ''}:</b> {fmtN(abUsers)} юзеров в тесте, {fmtN(abCheckouts)} дошли до checkout, {fmtN(abInvoices)} оплатили. Оплат мало — разницу между вариантами считать надёжной только там, где отмечено «значимо».</>
                    : <><b className="text-foreground">Эксперименты ещё не в бою.</b> Таблицы есть только на stage — {fmtN(abUsers)} тестовых юзеров QA, это проверка механики, не результат.</>,
                  ...abCompare.map((e: Row) => {
                    const name = e.exp.startsWith('ppp') ? 'Гео-цены (PPP)' : e.exp.startsWith('trial_price') ? 'Trial за $1' : AB_TITLES[e.exp] ?? e.exp
                    if (!e.hasControl) return <><b className="text-foreground">{name}:</b> контрольной группы с данными ещё нет — сравнение недоступно.</>
                    const d = e.c.arpu != null && e.t.arpu != null ? e.t.arpu - e.c.arpu : null
                    const sg = (e.pPaid != null && e.pPaid < 0.05) || (e.pCheckout != null && e.pCheckout < 0.05)
                    return <><b className="text-foreground">{name}:</b> {d == null ? 'данных для сравнения нет' : `A/B даёт $${comma(e.t.arpu.toFixed(2))} на юзера против $${comma(e.c.arpu.toFixed(2))} у контроля`}; {sg ? 'различие значимо' : 'значимого различия пока нет'}.</>
                  }),
                  abSource === 'prod' && abUaTrial === 0 && abUaPpp > 0 && <><b className="text-foreground">Украина не попадает в trial за $1</b> — исключение работает: {fmtN(abUaPpp)} украинских юзеров только в ценовом эксперименте.</>,
                  abPriceBad.length > 0 && <><b className="text-foreground">Цены в checkout не совпадают с ТЗ</b> у {fmtN(abPriceBad.reduce((a, r) => a + r.checkouts, 0))} checkout — результат PPP-теста нельзя интерпретировать, пока это так.</>,
                ].filter(Boolean).map((x, i) => (
                  <li key={i} className="rounded-xl border border-border bg-background/40 px-4 py-3">{x}</li>
                ))}
              </ul>
            </Card>
            </div>
          </div>
        </Section>
        </>)}

        {tab === 'subscriptions' && (<>
        <Section title="Подписки: онбординг и trial">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
            <Tile label="Регистрация" value={fmtN(posthogEvent('user_signed_up'))} sub="PostHog, 30 дней" />
            <Tile label="Онбординг начат" value={fmtN(posthogEvent('onboarding_started'))} />
            <Tile label="Выбрал ветку" value={fmtN(posthogEvent('onboarding_path_selected'))} />
            <Tile label="Вернулись повторно" value={fmtN(onboardingResumed)} sub="не прошли с 1 раза" />
            <Tile label="Оформление trial" value={fmtN(posthogEvent('trial_checkout_started'))} />
            <Tile label="Trial активен" value={fmtN(posthogEvent('trial_started'))} />
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card title="Воронка онбординга" note="Регистрация формы → начал онбординг → выбрал ветку." right={<SourceTag source="PostHog" />}>
              {onboardingFunnelData[0].value ? (
                <FunnelChart key="onboarding-funnel"
                  data={onboardingFunnelData}
                  color="var(--chart-1)" orientation="horizontal" className="w-full"
                  formatPercentage={(p: number) => comma(p.toFixed(p < 1 ? 2 : 1)) + '%'}
                />
              ) : <EmptyNote />}
            </Card>

            <Card title="Воронка trial" note="Начал оформление → trial реально активирован." right={<SourceTag source="PostHog" />}>
              {trialFunnelData[0].value ? (
                <FunnelChart key="trial-funnel"
                  data={trialFunnelData}
                  color="var(--chart-3)" orientation="horizontal" className="w-full"
                  formatPercentage={(p: number) => comma(p.toFixed(p < 1 ? 2 : 1)) + '%'}
                />
              ) : <EmptyNote />}
            </Card>
          </div>
        </Section>

        <Section title="Оплаты за всё время">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <Tile label="Выручка" value={fmtM(revTotal)} sub={fmtN(salesTotal) + ' успешных оплат'} />
              <Tile label="MRR сейчас" value={fmtM(curMrr.mrr)} sub={`${curMrr.monthly_subs} месячных + ${curMrr.yearly_subs} годовых`} />
              <Tile label="Средний чек" value={'$' + comma((revTotal / salesTotal).toFixed(2))} sub="на успешную оплату" />
              <Tile label="Продлеваемость месячных" value={renDue ? Math.round(renOk / renDue * 100) + '%' : '—'}
                sub={`${renOk} продлений из ${renDue} истёкших`} />
              <Tile label="Отказы overpay" value={ovAll ? Math.round(ovAll.failed / ovAll.attempts * 100) + '%' : '—'}
                sub={ovAll ? `${ovAll.failed} из ${ovAll.attempts} попыток` : undefined} />
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              <Card title="Платежи по месяцам" note="Число успешных оплат; покупатели — в подсказке." right={<SourceTag source="Metabase" />}>
                {salesMonthly.length ? (
                  <BarChart key={rkey} data={salesMonthly} xDataKey="label"
                    aspectRatio="16 / 7" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                    <Grid horizontal />
                    <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                    <Bar dataKey="sales" fill={C[0]} lineCap={3} />
                    <BarXAxis maxLabels={8} />
                    <ChartTooltip showDatePill={false} rows={(p: Row) => [
                      { color: C[0], label: 'оплат', value: fmtN(p.sales) },
                      { color: 'transparent', label: 'покупателей', value: fmtN(p.buyers) },
                    ]} />
                  </BarChart>
                ) : <EmptyNote />}
              </Card>
              <Card title="Платёжные методы: исходы попыток" note="Попытки оплаты по статусам за период." right={<SourceTag source="Metabase" />}>
                {methods.length ? (
                  <>
                    <BarChart key={rkey} data={methods} xDataKey="payment_method" barWidth={26}
                      aspectRatio="16 / 7" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                      <Grid horizontal />
                      <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                      <Bar dataKey="success" fill={GOOD} lineCap={2} />
                      <Bar dataKey="pending" fill={WARN} lineCap={2} />
                      <Bar dataKey="failed" fill={CRIT} lineCap={2} />
                      <BarXAxis showAllLabels />
                      <ChartTooltip showDatePill={false} rows={(p: Row) => [
                        { color: GOOD, label: 'успех', value: fmtN(p.success) },
                        { color: WARN, label: 'в ожидании', value: fmtN(p.pending) },
                        { color: CRIT, label: 'отказ', value: fmtN(p.failed) },
                      ]} />
                    </BarChart>
                    <Legend items={statusLegend} />
                  </>
                ) : <EmptyNote />}
              </Card>
              <Card title="Stripe: оформление trial по плану" right={<SourceTag source="PostHog" />}>
                {(D.posthog_trial_by_plan ?? []).length ? (
                  <BarChart data={D.posthog_trial_by_plan.map((r: Row) => ({ ...r, label: `${r.step} · ${r.plan}` }))}
                    xDataKey="label" orientation="horizontal" aspectRatio="16 / 7" margin={{ top: 8, right: 24, bottom: 8, left: 84 }}>
                    <Bar dataKey="amount" fill={C[3]} lineCap={3} />
                    <BarYAxis />
                    <ChartTooltip showDatePill={false} rows={(p: Row) => [
                      { color: C[3], label: 'сумма', value: `$${comma(p.amount.toFixed(2))} ${p.currency?.toUpperCase()}` },
                      { color: 'transparent', label: 'кол-во', value: fmtN(p.count) },
                    ]} />
                  </BarChart>
                ) : <EmptyNote />}
              </Card>
            </div>
        </Section>

        <Section title="Управление подпиской">
          <DataSinceTag date="04.09.2026" />
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card title="Смена плана" right={<SourceTag source="PostHog" />}>
              <Tile label="Клик «сменить план»" value={fmtN(posthogEvent('plan_change_clicked'))} />
            </Card>

            <Card title="Реактивация" right={<SourceTag source="PostHog" />}>
              {reactivationFunnelData[0].value ? (
                <FunnelChart key="reactivation-funnel" data={reactivationFunnelData}
                  color="var(--chart-2)" orientation="horizontal" className="w-full"
                  formatPercentage={(p: number) => comma(p.toFixed(p < 1 ? 2 : 1)) + '%'}
                />
              ) : <EmptyNote />}
              <div className="mt-3">
                <Tile label="Клик «вернуть план» (из отменённых)" value={fmtN(posthogEvent('plan_reupgrade_link_clicked'))} />
              </div>
            </Card>

            <Card wide title="Отмена подписки" note="Основной путь: Get support → продолжил → указал причину → отменено." right={<SourceTag source="PostHog" />}>
              {cancelFunnelData[0].value ? (
                <FunnelChart key="cancel-funnel" data={cancelFunnelData}
                  color={CRIT} orientation="horizontal" className="w-full"
                  formatPercentage={(p: number) => comma(p.toFixed(p < 1 ? 2 : 1)) + '%'}
                />
              ) : <EmptyNote />}
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Tile label="Передумал (Keep Base plan)" value={fmtN(posthogEvent('cancellation_kept'))} />
                <Tile label="Передумал (Stay with Scope360)" value={fmtN(posthogEvent('cancellation_aborted'))} />
              </div>
            </Card>

            <Card title="Удаление аккаунта" note="Начал → подтвердил причину → удалено." right={<SourceTag source="PostHog" />}>
              {deletionFunnelData[0].value ? (
                <FunnelChart key="deletion-funnel" data={deletionFunnelData}
                  color={CRIT} orientation="horizontal" className="w-full"
                  formatPercentage={(p: number) => comma(p.toFixed(p < 1 ? 2 : 1)) + '%'}
                />
              ) : <EmptyNote />}
            </Card>
          </div>
        </Section>

        <Section title="Откуда трафик">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Card title="UTM и партнёрские ссылки" note="По регистрациям; клики, оплаты и выручка — в подсказке. За всю историю." right={<SourceTag source="Metabase" />}>
                <BarChart data={D.attribution_links.map((r: Row) => ({ ...r, label: r.kind === 'UTM' ? r.category : 'Партнёрская' }))}
                  xDataKey="label" orientation="horizontal" aspectRatio="16 / 9" margin={{ top: 8, right: 24, bottom: 8, left: 112 }}>
                  <Bar dataKey="regs" fill={C[2]} lineCap={3} />
                  <BarYAxis />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[2], label: 'регистраций', value: fmtN(p.regs) },
                    { color: 'transparent', label: 'кликов', value: fmtN(p.clicks) },
                    { color: 'transparent', label: 'оплат', value: fmtN(p.payments) },
                    { color: 'transparent', label: 'выручка', value: fmtM(p.revenue) },
                  ]} />
                </BarChart>
              </Card>
              <Card title="Каналы трафика (GA4)" note="Сессии на лендинг, за всю историю." right={<SourceTag source="GA4" />}>
                {(D.ga4_channels ?? []).length ? (
                  <BarChart data={D.ga4_channels} xDataKey="sessionDefaultChannelGroup" orientation="horizontal"
                    aspectRatio="16 / 9" margin={{ top: 8, right: 24, bottom: 8, left: 96 }}>
                    <Bar dataKey="sessions" fill={C[0]} lineCap={3} />
                    <BarYAxis />
                    <ChartTooltip showDatePill={false} rows={(p: Row) => [
                      { color: C[0], label: 'сессий', value: fmtN(p.sessions) },
                      { color: 'transparent', label: 'пользователей', value: fmtN(p.totalUsers) },
                      { color: 'transparent', label: 'вовлечённость', value: comma(p.engagementRate) + '%' },
                    ]} />
                  </BarChart>
                ) : <EmptyNote />}
              </Card>
            </div>
        </Section>
        </>)}

        <footer className="mt-11 text-xs text-muted-foreground">
          Обновление: <code>./build.sh</code> в папке scope-metabase.
          Все цифры — агрегаты, без персональных данных.
        </footer>
        </div>
      </div>
    </div>
  )
}

// ---------- выбор продукта ----------
type Product = 'journal' | 'terminal'
const PRODUCTS: Array<{ id: Product; name: string; hint: string }> = [
  { id: 'journal', name: 'Scope360 Journal', hint: 'Торговый журнал: регистрации, подписки, оплаты, реклама, А/В-тесты' },
  { id: 'terminal', name: 'Scope360 Terminal', hint: 'Торговый терминал: посетители, вход, подключение счёта, ордера, ошибки' },
]
const PRODUCT_KEY = 'scope360.product'
const readProduct = (): Product | null => {
  try { const v = sessionStorage.getItem(PRODUCT_KEY); return v === 'journal' || v === 'terminal' ? v : null } catch { return null }
}

function ProductSwitch({ current, onSwitch }: { current: Product; onSwitch: (p: Product) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-border p-0.5 text-[13px]" role="tablist" aria-label="Продукт">
      {PRODUCTS.map(p => (
        <button key={p.id} type="button" role="tab" aria-selected={current === p.id} onClick={() => onSwitch(p.id)}
          className={'rounded-md px-3 py-1.5 transition-colors ' +
            (current === p.id ? 'bg-primary font-medium text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {p.name.replace('Scope360 ', '')}
        </button>
      ))}
    </div>
  )
}

function ProductPicker({ onPick }: { onPick: (p: Product) => void }) {
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex min-h-dvh max-w-[860px] flex-col justify-center px-6 py-12">
        <h1 className="text-[28px] font-semibold text-balance">Scope360 — аналитика</h1>
        <p className="mt-2 text-[15px] text-muted-foreground">Выберите продукт, по которому хотите смотреть данные.</p>
        <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2">
          {PRODUCTS.map(p => (
            <button key={p.id} type="button" onClick={() => onPick(p.id)}
              className="rounded-2xl border border-border bg-card p-6 text-left transition-colors hover:border-primary hover:bg-accent">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[20px] font-semibold">{p.name}</span>
              </div>
              <p className="mt-3 text-[13.5px] text-muted-foreground">{p.hint}</p>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

const TERMINAL_EVENT_NAMES: Record<string, string> = {
  terminal_widget_viewed: 'Открыл виджет', terminal_instrument_search_opened: 'Открыл поиск инструмента',
  terminal_indicator_changed: 'Изменил индикатор', terminal_chart_setting_changed: 'Изменил настройки графика',
  terminal_drawing_tool_used: 'Рисовал на графике', terminal_widget_layout_changed: 'Изменил раскладку виджетов',
  terminal_timeframe_changed: 'Сменил таймфрейм', terminal_instrument_selected: 'Выбрал инструмент',
  terminal_instrument_searched: 'Искал инструмент', terminal_signin_modal_opened: 'Открыл окно входа',
  terminal_signin_method_selected: 'Выбрал способ входа', terminal_signin_code_requested: 'Запросил код входа',
  terminal_widget_added: 'Добавил виджет', terminal_widget_removed: 'Убрал виджет',
  terminal_account_first_data_shown: 'Увидел данные счёта', terminal_connect_account_opened: 'Открыл подключение счёта',
  terminal_connect_method_selected: 'Выбрал способ подключения', terminal_connect_oauth_returned: 'Вернулся с OKX OAuth',
  terminal_connect_guide_viewed: 'Открыл инструкцию подключения', terminal_order_ticket_opened: 'Открыл форму ордера',
  terminal_order_previewed: 'Посмотрел превью ордера', terminal_order_submitted: 'Отправил ордер',
  terminal_positions_tab_viewed: 'Открыл вкладку позиций', terminal_position_sheet_opened: 'Открыл карточку позиции',
  terminal_position_close_requested: 'Закрывал позицию', terminal_signed_out: 'Вышел из аккаунта',
  terminal_workspace_switched: 'Сменил рабочее пространство', terminal_workspace_created: 'Создал рабочее пространство',
  terminal_workspace_deleted: 'Удалил рабочее пространство', terminal_theme_changed: 'Сменил тему',
  terminal_privacy_mode_toggled: 'Включил режим приватности', terminal_settings_changed: 'Изменил настройки',
  terminal_timeframe_list_changed: 'Изменил список таймфреймов', terminal_active_account_switched: 'Сменил активный счёт',
  terminal_risk_confirmation_answered: 'Ответил на предупреждение о риске', terminal_signin_failed: 'Ошибка входа',
}
const TERMINAL_ORDER_SOURCES: Record<string, string> = {
  terminal: 'Из Terminal', okx_app: 'Из приложения OKX', api: 'По API', system: 'Системные',
}
const TERMINAL_REJECT_CLASSES: Record<string, string> = {
  exchange: 'Отклонила биржа', validation: 'Не прошла проверку', confirmation_required: 'Нужно подтверждение',
}
const TERMINAL_METHOD_NAMES: Record<string, string> = { okx_oauth: 'OKX OAuth', okx_api_keys: 'OKX API-ключи' }

function TerminalDashboard({ onSwitch }: { onSwitch: (p: Product) => void }) {
  const D = DATA as Row
  const sm: Row = (D.terminal_summary ?? [])[0]
  const daily: Row[] = D.terminal_daily ?? []
  const funnel: Row[] = D.terminal_funnel ?? []
  const events: Row[] = D.terminal_events ?? []
  const countries: Row[] = D.terminal_countries ?? []
  const devices: Row[] = D.terminal_devices ?? []
  const utm: Row[] = D.terminal_utm ?? []
  const errors: Row[] = D.terminal_errors ?? []
  const methods: Row[] = D.terminal_connect_methods ?? []
  const orders: Row[] = D.terminal_orders ?? []
  const dn = (c: string) => { try { return new Intl.DisplayNames(['ru'], { type: 'region' }).of(c) ?? c } catch { return c } }
  const since = sm?.since ? sm.since.slice(8) + '.' + sm.since.slice(5, 7) + '.' + sm.since.slice(0, 4) : ''
  const dailyRows = daily.map(r => ({ ...r, label: r.d.slice(8) + '.' + r.d.slice(5, 7) }))
  const th = 'pb-2 pr-3 font-medium'
  const mb: Row | undefined = (D.terminal_mb_summary ?? [])[0]
  const mbModes: Row[] = D.terminal_mb_modes ?? []
  const mbHyp: Row[] = D.terminal_mb_hypothesis ?? []
  const mbLat: Row[] = D.terminal_mb_latency ?? []
  const mbRej: Row[] = D.terminal_mb_rejections ?? []
  const mbRet: Row | undefined = (D.terminal_mb_retention ?? [])[0]
  const mbDaily = useMemo(() => {
    const byDay: Record<string, Row> = {}
    for (const r of (D.terminal_mb_daily ?? []) as Row[]) {
      const x = (byDay[r.d] ??= { d: r.d, label: r.d.slice(8) + '.' + r.d.slice(5, 7), live: 0, demo: 0 })
      x[r.mode] = r.users
    }
    return Object.values(byDay)
  }, [D])
  const modeSum = (mode: string, f: (r: Row) => boolean = () => true) =>
    mbModes.filter(r => r.mode === mode && f(r)).reduce((a, r) => a + r.orders, 0)
  const latOf = (mode: string) => mbLat.find(r => r.mode === mode)
  const hypWeeks = Array.from(new Set(mbHyp.map(r => r.w))).sort().reverse().slice(0, 8)
  const hypCell = (w: string, mode: string) => mbHyp.find(r => r.w === w && r.mode === mode)
  const pct = (a: number, b: number) => (b ? comma((a / b * 100).toFixed(0)) + '%' : '—')
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto max-w-[1400px] px-6 pb-16 pt-8">
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div>
            <ProductSwitch current="terminal" onSwitch={onSwitch} />
            <h1 className="mt-3 text-[26px] font-semibold text-balance">Scope360 Terminal — аналитика продукта</h1>
          </div>
          <span className="pt-1.5 text-xs text-muted-foreground">Данные: {fmtDT(new Date(__BUILT_AT__))}</span>
        </header>

        {!sm ? (
          <div className="mt-6 rounded-2xl border border-border bg-card p-8 text-center">
            <div className="text-[18px] font-semibold">Данные Terminal не загрузились</div>
            <p className="mx-auto mt-2 max-w-xl text-[13.5px] text-muted-foreground">Проверьте ключ PostHog Terminal и запустите обновление данных.</p>
          </div>
        ) : (<>
        {mb && (
        <Section title="Торговля в Terminal" right={<SourceTag source="Metabase" />}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Live: ордеров из Terminal" value={fmtN(modeSum('live', r => r.source === 'terminal'))} sub={'реальные деньги · ' + fmtN(mb.live_users) + ' чел. торговали live'} />
            <Tile label="Demo: ордеров из Terminal" value={fmtN(modeSum('demo', r => r.source === 'terminal'))} sub={'учебный счёт · ' + fmtN(mb.demo_users) + ' чел.'} />
            <Tile label="Подключили счёт" value={fmtN(mb.connected) + ' из ' + fmtN(mb.signed_in)} sub={mb.med_connect_min != null ? 'медиана ' + comma(Number(mb.med_connect_min).toFixed(0)) + ' мин. от входа до подключения' : undefined} />
            <Tile label="Live: стопы и тейки" value={fmtN(mb.stops_live)} sub={'выставлено или передвинуто · паник: ' + fmtN(mb.panics)} />
          </div>
          {mb.top_demo_share > 0.5 && (
            <Callout>
              {comma((mb.top_demo_share * 100).toFixed(0))}% demo-ордеров из Terminal сделал один человек (CEO, он же торгует и live). Остальные пользователи пока почти не пользуются demo — цифры по demo отражают в основном одного человека.
            </Callout>
          )}
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card wide title="Кто торгует по дням" note="Уникальные люди с активностью в Terminal за последние 60 дней, отдельно live и demo.">
              {mbDaily.length ? (<>
                <BarChart data={mbDaily} xDataKey="label" aspectRatio="16 / 5" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                  <Bar dataKey="live" fill={C[2]} lineCap={3} />
                  <Bar dataKey="demo" fill={C[0]} lineCap={3} />
                  <BarXAxis maxLabels={12} />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[2], label: 'live', value: fmtN(p.live) },
                    { color: C[0], label: 'demo', value: fmtN(p.demo) },
                  ]} />
                </BarChart>
                <Legend items={[{ label: 'live (реальные деньги)', color: C[2] }, { label: 'demo', color: C[0] }]} />
              </>) : <EmptyNote />}
            </Card>
            <Card title="Откуда берутся ордера" note="«Из Terminal» — отправлены через сам терминал. «Из приложения OKX» — сделаны в приложении биржи и подтянуты в Terminal.">
              <table className="w-full text-[12.5px]">
                <thead><tr className="text-left text-muted-foreground"><th className={th}>Режим · источник</th><th className={th + ' text-right'}>Ордеров</th><th className={th + ' text-right'}>Людей</th><th className="pb-2 text-right font-medium">Исполнено</th></tr></thead>
                <tbody>
                  {mbModes.filter(r => r.mode === 'live' || r.mode === 'demo').sort((a, b) => (a.mode === b.mode ? b.orders - a.orders : a.mode === 'live' ? -1 : 1)).map((r, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="py-1.5 pr-3">{r.mode === 'live' ? 'Live' : 'Demo'} · {TERMINAL_ORDER_SOURCES[r.source] ?? r.source}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.orders)}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.users)}</td>
                      <td className="py-1.5 text-right tabular-nums">{pct(r.filled, r.orders)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Card title="Гипотеза: открывают позиции в Terminal" note="Какая доля новых позиций открыта через Terminal, а не в приложении биржи. По неделям, последние 8.">
              <table className="w-full text-[12.5px]">
                <thead><tr className="text-left text-muted-foreground"><th className={th}>Неделя с</th><th className={th + ' text-right'}>Live: позиций</th><th className={th + ' text-right'}>в Terminal</th><th className={th + ' text-right'}>Demo: позиций</th><th className="pb-2 text-right font-medium">в Terminal</th></tr></thead>
                <tbody>
                  {hypWeeks.map(w => {
                    const l = hypCell(w, 'live'); const d = hypCell(w, 'demo')
                    return (
                      <tr key={w} className="border-t border-border">
                        <td className="py-1.5 pr-3">{w.slice(8)}.{w.slice(5, 7)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{l ? fmtN(l.positions_opened) : '—'}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{l ? comma(Number(l.terminal_share_pct).toFixed(0)) + '%' : '—'}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{d ? fmtN(d.positions_opened) : '—'}</td>
                        <td className="py-1.5 text-right tabular-nums">{d ? comma(Number(d.terminal_share_pct).toFixed(0)) + '%' : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </Card>
            <div className="grid grid-cols-1 gap-3 content-start">
              <Card title="Скорость размещения ордера" note="Полное время от нажатия до ответа биржи, миллисекунды (медиана и 95-й процентиль).">
                <table className="w-full text-[12.5px]">
                  <thead><tr className="text-left text-muted-foreground"><th className={th}>Режим</th><th className={th + ' text-right'}>Замеров</th><th className={th + ' text-right'}>Медиана</th><th className="pb-2 text-right font-medium">p95</th></tr></thead>
                  <tbody>
                    {(['live', 'demo'] as const).map(m => { const r = latOf(m); return r ? (
                      <tr key={m} className="border-t border-border">
                        <td className="py-1.5 pr-3">{m === 'live' ? 'Live' : 'Demo'}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.n)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.p50)} мс</td>
                        <td className="py-1.5 text-right tabular-nums">{fmtN(r.p95)} мс</td>
                      </tr>
                    ) : null })}
                  </tbody>
                </table>
              </Card>
              <Card title="Возвращаются ли люди" note="Когорты по первому дню активности. Выборка очень маленькая — это ориентир, не вывод.">
                {mbRet ? (
                  <table className="w-full text-[12.5px]"><tbody>
                    <tr className="border-t border-border first:border-t-0"><td className="py-1.5 pr-3">Всего в когортах</td><td className="py-1.5 text-right tabular-nums">{fmtN(mbRet.cohort)}</td></tr>
                    <tr className="border-t border-border"><td className="py-1.5 pr-3">Вернулись на 1-й день</td><td className="py-1.5 text-right tabular-nums">{fmtN(mbRet.d1)} ({pct(mbRet.d1, mbRet.cohort)})</td></tr>
                    <tr className="border-t border-border"><td className="py-1.5 pr-3">Вернулись на 7-й день</td><td className="py-1.5 text-right tabular-nums">{fmtN(mbRet.d7)} ({pct(mbRet.d7, mbRet.cohort)})</td></tr>
                    <tr className="border-t border-border"><td className="py-1.5 pr-3">Вернулись на 30-й день</td><td className="py-1.5 text-right tabular-nums">{fmtN(mbRet.d30)} ({pct(mbRet.d30, mbRet.cohort30 || mbRet.cohort)})</td></tr>
                  </tbody></table>
                ) : <EmptyNote />}
              </Card>
              <Card title="Отклонённые ордера" note="Почему ордер не прошёл.">
                <table className="w-full text-[12.5px]"><tbody>
                  {mbRej.length ? mbRej.map((r, i) => (
                    <tr key={i} className="border-t border-border first:border-t-0">
                      <td className="py-1.5 pr-3">{r.mode === 'live' ? 'Live' : 'Demo'} · {TERMINAL_REJECT_CLASSES[r.reject_class] ?? r.reject_class}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtN(r.n)}</td>
                    </tr>
                  )) : <tr><td className="text-muted-foreground">отклонений нет</td></tr>}
                </tbody></table>
              </Card>
            </div>
          </div>
        </Section>
        )}

        <Section title="Ключевые показатели" right={<><SourceTag source="PostHog" /> <span className="rounded-full border border-border px-2 py-0.5 text-[10.5px] font-semibold normal-case tracking-normal text-foreground">с {since}</span></>}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Открыли Terminal" value={fmtN(sm.visitors)} sub="уникальных людей за всё время" />
            <Tile label="Вошли в аккаунт" value={fmtN(sm.signed_in)} sub={sm.visitors ? comma((sm.signed_in / sm.visitors * 100).toFixed(0)) + '% от открывших' : undefined} />
            <Tile label="Подключили счёт" value={fmtN(sm.connected)} sub="увидели данные брокерского счёта" />
            <Tile label="Отправили ордер" value={fmtN(sm.order_users)} sub={fmtN(sm.orders) + ' ордеров всего'} />
            <Tile label="Активны сегодня" value={fmtN(sm.dau)} sub="вошедшие за последние 24 часа" />
            <Tile label="Активны за 7 дней" value={fmtN(sm.wau)} sub="вошедшие пользователи" />
            <Tile label="Активны за 30 дней" value={fmtN(sm.mau)} sub="вошедшие пользователи" />
          </div>
        </Section>

        <Section title="Динамика" right={<SourceTag source="PostHog" />}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card wide title="Посетители и вошедшие по дням" note="Открыли Terminal (уникальные люди) и вошедшие в аккаунт.">
              {dailyRows.length ? (<>
                <BarChart data={dailyRows} xDataKey="label" aspectRatio="16 / 5" margin={{ top: 16, right: 52, bottom: 36, left: 12 }}>
                  <Grid horizontal />
                  <YAxis orientation="right" numTicks={4} formatValue={v => fmtN(v)} />
                  <Bar dataKey="visitors" fill={C[0]} lineCap={3} />
                  <Bar dataKey="signed_in" fill={C[2]} lineCap={3} />
                  <BarXAxis maxLabels={12} />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [
                    { color: C[0], label: 'открыли', value: fmtN(p.visitors) },
                    { color: C[2], label: 'вошли', value: fmtN(p.signed_in) },
                    { color: 'transparent', label: 'ордеров', value: fmtN(p.orders) },
                  ]} />
                </BarChart>
                <Legend items={[{ label: 'открыли Terminal', color: C[0] }, { label: 'вошли в аккаунт', color: C[2] }]} />
              </>) : <EmptyNote />}
            </Card>
            <Card wide title="От открытия до ордера" note="Уникальные люди, достигшие шага когда-либо. Шаги не обязаны идти строго по порядку.">
              {funnel.length ? (
                <FunnelChart
                  data={funnel.map(r => ({ label: r.label, value: r.users, displayValue: fmtN(r.users) }))}
                  color="var(--chart-1)" orientation="horizontal" className="w-full"
                  formatPercentage={(p: number) => comma(p.toFixed(p < 1 ? 2 : 1)) + '%'}
                />
              ) : <EmptyNote />}
            </Card>
          </div>
        </Section>

        <Section title="Кто пользуется" right={<SourceTag source="PostHog" />}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card title="Страны" note="Уникальные люди, открывшие Terminal.">
              {countries.length ? (
                <BarChart data={countries.map(r => ({ ...r, name: dn(r.country) }))} xDataKey="name" orientation="horizontal"
                  aspectRatio="16 / 9" margin={{ top: 8, right: 24, bottom: 8, left: 110 }}>
                  <Bar dataKey="users" fill={C[1]} lineCap={3} />
                  <BarYAxis />
                  <ChartTooltip showDatePill={false} rows={(p: Row) => [{ color: C[1], label: 'людей', value: fmtN(p.users) }]} />
                </BarChart>
              ) : <EmptyNote />}
            </Card>
            <div className="grid grid-cols-1 gap-3 content-start">
              <Card title="Устройства">
                <table className="w-full text-[12.5px]"><tbody>
                  {devices.map(r => (
                    <tr key={r.device} className="border-t border-border first:border-t-0">
                      <td className="py-1.5 pr-3">{r.device === 'Desktop' ? 'Компьютер' : r.device === 'Mobile' ? 'Телефон' : r.device}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtN(r.users)}</td>
                    </tr>
                  ))}
                </tbody></table>
              </Card>
              <Card title="Откуда пришли" note="По первой UTM-метке при открытии Terminal. «Без метки» — прямой заход или органика.">
                <table className="w-full text-[12.5px]">
                  <thead><tr className="text-left text-muted-foreground"><th className={th}>Источник</th><th className={th}>Кампания</th><th className="pb-2 text-right font-medium">Людей</th></tr></thead>
                  <tbody>
                    {utm.map((r, i) => (
                      <tr key={i} className="border-t border-border">
                        <td className="py-1.5 pr-3">{r.source}</td>
                        <td className="py-1.5 pr-3 text-muted-foreground">{r.campaign || '—'}</td>
                        <td className="py-1.5 text-right tabular-nums">{fmtN(r.users)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          </div>
        </Section>

        <Section title="Что делают в Terminal" right={<SourceTag source="PostHog" />}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card title="Действия пользователей" note="Сколько людей и сколько раз. Технические события скрыты.">
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead><tr className="text-left text-muted-foreground"><th className={th}>Действие</th><th className={th + ' text-right'}>Людей</th><th className="pb-2 text-right font-medium">Раз</th></tr></thead>
                  <tbody>
                    {events.map(r => (
                      <tr key={r.event} className="border-t border-border">
                        <td className="py-1.5 pr-3">{TERMINAL_EVENT_NAMES[r.event] ?? r.event.replace('terminal_', '').replace(/_/g, ' ')}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.users)}</td>
                        <td className="py-1.5 text-right tabular-nums">{fmtN(r.count)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <div className="grid grid-cols-1 gap-3 content-start">
              <Card title="Подключение счёта" note="Способ подключения, который выбрали люди.">
                <table className="w-full text-[12.5px]"><tbody>
                  {methods.length ? methods.map(r => (
                    <tr key={r.method} className="border-t border-border first:border-t-0">
                      <td className="py-1.5 pr-3">{TERMINAL_METHOD_NAMES[r.method] ?? r.method}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtN(r.users)}</td>
                    </tr>
                  )) : <tr><td className="text-muted-foreground">пока нет данных</td></tr>}
                </tbody></table>
              </Card>
              <Card title="Ордера" note="Отправленные из формы ордера.">
                <table className="w-full text-[12.5px]">
                  <thead><tr className="text-left text-muted-foreground"><th className={th}>Тип</th><th className={th + ' text-right'}>Ордеров</th><th className="pb-2 text-right font-medium">Людей</th></tr></thead>
                  <tbody>
                    {orders.map((r, i) => (
                      <tr key={i} className="border-t border-border">
                        <td className="py-1.5 pr-3">{r.side === 'buy' ? 'Покупка' : r.side === 'sell' ? 'Продажа' : r.side} · {r.order_type === 'market' ? 'по рынку' : r.order_type === 'limit' ? 'лимитный' : r.order_type}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.count)}</td>
                        <td className="py-1.5 text-right tabular-nums">{fmtN(r.users)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          </div>
        </Section>

        <Section title="Ошибки" right={<SourceTag source="PostHog" />}>
          <Card title="Ошибки API" note="Запросы терминала, которые завершились ошибкой, по коду. Много ошибок на одного человека — признак зацикленного запроса.">
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead><tr className="text-left text-muted-foreground"><th className={th}>Код ошибки</th><th className={th + ' text-right'}>Раз</th><th className={th + ' text-right'}>Людей</th><th className="pb-2 text-right font-medium">Раз на человека</th></tr></thead>
                <tbody>
                  {errors.map(r => (
                    <tr key={r.code} className="border-t border-border">
                      <td className="py-1.5 pr-3">{r.code}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.count)}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{fmtN(r.users)}</td>
                      <td className={'py-1.5 text-right tabular-nums ' + (r.users && r.count / r.users > 100 ? 'text-red-500' : '')}>{r.users ? fmtN(r.count / r.users) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </Section>
        </>)}
      </div>
    </div>
  )
}

export default function App() {
  const [product, setProduct] = useState<Product | null>(readProduct)
  const pick = (p: Product | null) => {
    setProduct(p)
    try { p ? sessionStorage.setItem(PRODUCT_KEY, p) : sessionStorage.removeItem(PRODUCT_KEY) } catch { /* без хранилища просто не запоминаем */ }
    window.scrollTo(0, 0)
  }
  if (product === 'journal') return <JournalDashboard onSwitch={pick} />
  if (product === 'terminal') return <TerminalDashboard onSwitch={pick} />
  return <ProductPicker onPick={pick} />
}
