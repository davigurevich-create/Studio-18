import { useEffect, useMemo, useState } from 'react'
import { getCustomersClubOverview } from '@/lib/api'
import { Badge, Card, PageHeader, StatTile } from '@/components/ui'
import type { CustomerClubOverview } from '@/types/domain'

function clubTone(clubName: string | null): 'muted' | 'good' | 'info' | 'warning' {
  if (!clubName) return 'muted'
  if (clubName === 'Clube 100K' || clubName === 'Clube 75K') return 'good'
  if (clubName === 'Clube 50K') return 'info'
  return 'warning'
}

export function Clube() {
  const [rows, setRows] = useState<CustomerClubOverview[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [clubFilter, setClubFilter] = useState('todos')

  useEffect(() => {
    getCustomersClubOverview()
      .then(setRows)
      .finally(() => setLoading(false))
  }, [])

  const clubs = useMemo(() => {
    const present = new Set(rows.map((r) => r.club_name).filter((c): c is string => !!c))
    return ['todos', ...Array.from(present)]
  }, [rows])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (clubFilter !== 'todos' && r.club_name !== clubFilter) return false
      if (q && !r.customer_name?.toLowerCase().includes(q) && !r.customer_email.toLowerCase().includes(q)) return false
      return true
    })
  }, [rows, search, clubFilter])

  const totalClientes = rows.length
  const totalNoClube = rows.filter((r) => r.club_name).length
  const cuponsPendentes = rows.filter((r) => r.active_coupon_code && !r.active_coupon_used).length

  if (loading) return <div style={{ color: 'var(--text-secondary)' }}>Carregando...</div>

  return (
    <div>
      <PageHeader title="Clube & Pontos" description="Pontos acumulados, clube atual e benefício de desconto de cada cliente" />

      <div className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
        <StatTile label="Colecionadores com pontos" value={String(totalClientes)} />
        <StatTile label="Em algum clube" value={String(totalNoClube)} />
        <StatTile label="Cupons de clube pendentes de uso" value={String(cuponsPendentes)} />
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <input
          type="text"
          placeholder="Buscar por nome ou e-mail..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm"
          style={{ background: 'var(--surface-2)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
        />
        <select
          value={clubFilter}
          onChange={(e) => setClubFilter(e.target.value)}
          className="rounded-lg border px-3 py-2 text-sm"
          style={{ background: 'var(--surface-2)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
        >
          {clubs.map((c) => (
            <option key={c} value={c}>
              {c === 'todos' ? 'Todos os clubes' : c}
            </option>
          ))}
        </select>
      </div>

      <Card className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead>
            <tr style={{ color: 'var(--text-secondary)' }}>
              <th className="px-4 py-3 font-medium">Cliente</th>
              <th className="px-4 py-3 font-medium">Pontos</th>
              <th className="px-4 py-3 font-medium">Ranking</th>
              <th className="px-4 py-3 font-medium">Clube</th>
              <th className="px-4 py-3 font-medium">Desconto</th>
              <th className="px-4 py-3 font-medium">Cupom de benefício</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.customer_email} style={{ borderTop: '1px solid var(--border)' }}>
                <td className="px-4 py-3">
                  <div className="font-medium">{r.customer_name ?? '—'}</div>
                  <div style={{ color: 'var(--text-secondary)' }}>{r.customer_email}</div>
                </td>
                <td className="px-4 py-3">{r.total_points.toLocaleString('pt-BR')}</td>
                <td className="px-4 py-3">#{r.rank_position}</td>
                <td className="px-4 py-3">
                  <Badge tone={clubTone(r.club_name)}>{r.club_name ?? 'Sem clube ainda'}</Badge>
                </td>
                <td className="px-4 py-3">{r.club_discount_pct ? `${r.club_discount_pct}%` : '—'}</td>
                <td className="px-4 py-3">
                  {!r.active_coupon_code ? (
                    <span style={{ color: 'var(--text-secondary)' }}>—</span>
                  ) : r.active_coupon_used ? (
                    <Badge tone="muted">{r.active_coupon_code} (já usado)</Badge>
                  ) : (
                    <Badge tone="good">{r.active_coupon_code} (pendente de uso)</Badge>
                  )}
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td className="px-4 py-6 text-center" style={{ color: 'var(--text-secondary)' }} colSpan={6}>
                  Nenhum cliente encontrado.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
