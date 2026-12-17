import { useEffect, useState, type FormEvent } from 'react'
import { createContainer, getContainers, updateContainer } from '@/lib/api'
import { Badge, Button, Card, PageHeader, formatBRL } from '@/components/ui'
import type { Container, ContainerStatus } from '@/types/domain'

const statusTone: Record<ContainerStatus, 'muted' | 'good' | 'warning' | 'info'> = {
  em_transito: 'warning',
  chegou: 'info',
  liberado: 'good',
}

const statusLabel: Record<ContainerStatus, string> = {
  em_transito: 'Em trânsito',
  chegou: 'Chegou',
  liberado: 'Liberado (alfândega)',
}

const statusOptions: ContainerStatus[] = ['em_transito', 'chegou', 'liberado']

export function Containers() {
  const [containers, setContainers] = useState<Container[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Container | null>(null)

  const reload = () => {
    getContainers().then((c) => {
      setContainers(c)
      setLoading(false)
    })
  }

  useEffect(reload, [])

  if (loading) return <div style={{ color: 'var(--text-secondary)' }}>Carregando...</div>

  const totalInvestido = containers.reduce((t, c) => t + c.purchase_cost_brl + c.freight_cost_brl + c.customs_cost_brl, 0)

  return (
    <div>
      <PageHeader
        title="Containers"
        description="Remessas vindas da China — status, custos (compra, frete, alfândega) e previsão de chegada. Os custos entram automaticamente no Financeiro."
        action={<Button onClick={() => setShowForm((v) => !v)}>+ Container</Button>}
      />

      <div className="mb-4 text-sm" style={{ color: 'var(--text-secondary)' }}>
        Total investido em containers (compra + frete + alfândega): <strong style={{ color: 'var(--text-primary)' }}>{formatBRL(totalInvestido)}</strong>
      </div>

      {showForm && (
        <ContainerForm
          onDone={() => {
            setShowForm(false)
            reload()
          }}
        />
      )}

      {editing && (
        <ContainerForm
          container={editing}
          onDone={() => {
            setEditing(null)
            reload()
          }}
        />
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {containers.map((c) => (
          <Card key={c.id}>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                {c.code}
              </span>
              <Badge tone={statusTone[c.status]}>{statusLabel[c.status]}</Badge>
            </div>
            <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              Origem: {c.origin}
            </div>
            {c.eta_date && (
              <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                Previsão de chegada: {new Date(c.eta_date).toLocaleDateString('pt-BR')}
              </div>
            )}
            {c.arrival_date && (
              <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                Chegou em: {new Date(c.arrival_date).toLocaleDateString('pt-BR')}
              </div>
            )}
            <div className="mt-2 space-y-0.5 text-sm" style={{ color: 'var(--text-secondary)' }}>
              <div>Compra dos produtos: {formatBRL(c.purchase_cost_brl)}</div>
              <div>Frete: {formatBRL(c.freight_cost_brl)}</div>
              <div>Alfândega: {formatBRL(c.customs_cost_brl)}</div>
            </div>
            {c.notes && (
              <div className="mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                {c.notes}
              </div>
            )}
            <div className="mt-3">
              <Button variant="secondary" onClick={() => setEditing(c)}>
                Editar custos/status
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

function ContainerForm({ container, onDone }: { container?: Container; onDone: () => void }) {
  const [code, setCode] = useState(container?.code ?? '')
  const [status, setStatus] = useState<ContainerStatus>(container?.status ?? 'em_transito')
  const [eta, setEta] = useState(container?.eta_date ?? '')
  const [arrival, setArrival] = useState(container?.arrival_date ?? '')
  const [purchase, setPurchase] = useState(String(container?.purchase_cost_brl ?? 0))
  const [freight, setFreight] = useState(String(container?.freight_cost_brl ?? 0))
  const [customs, setCustoms] = useState(String(container?.customs_cost_brl ?? 0))
  const [notes, setNotes] = useState(container?.notes ?? '')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (container) {
      await updateContainer(
        container.id,
        {
          code,
          status,
          eta_date: eta || null,
          arrival_date: arrival || null,
          purchase_cost_brl: Number(purchase),
          freight_cost_brl: Number(freight),
          customs_cost_brl: Number(customs),
          notes: notes || null,
        },
        `Atualizou custos/status do container ${code}`,
      )
    } else {
      await createContainer({
        code,
        origin: 'China',
        status: 'em_transito',
        eta_date: eta || null,
        arrival_date: null,
        purchase_cost_brl: Number(purchase),
        freight_cost_brl: Number(freight),
        customs_cost_brl: Number(customs),
        notes: notes || null,
      })
    }
    onDone()
  }

  return (
    <Card className="mb-4">
      <form onSubmit={submit} className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div>
          <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Código
          </label>
          <input
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-hairline)', background: 'transparent', color: 'var(--text-primary)' }}
          />
        </div>
        {container && (
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Status
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as ContainerStatus)}
              className="w-full rounded-lg border px-3 py-2 text-sm"
              style={{ borderColor: 'var(--border-hairline)', background: 'transparent', color: 'var(--text-primary)' }}
            >
              {statusOptions.map((s) => (
                <option key={s} value={s}>
                  {statusLabel[s]}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Previsão de chegada
          </label>
          <input
            type="date"
            value={eta ?? ''}
            onChange={(e) => setEta(e.target.value)}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-hairline)', background: 'transparent', color: 'var(--text-primary)' }}
          />
        </div>
        {container && (
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Chegou em
            </label>
            <input
              type="date"
              value={arrival ?? ''}
              onChange={(e) => setArrival(e.target.value)}
              className="w-full rounded-lg border px-3 py-2 text-sm"
              style={{ borderColor: 'var(--border-hairline)', background: 'transparent', color: 'var(--text-primary)' }}
            />
          </div>
        )}
        <div>
          <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Compra dos produtos (R$)
          </label>
          <input
            type="number"
            step="0.01"
            value={purchase}
            onChange={(e) => setPurchase(e.target.value)}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-hairline)', background: 'transparent', color: 'var(--text-primary)' }}
          />
          <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Valor final em reais, já com câmbio e taxa do cartão.
          </p>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Frete (R$)
          </label>
          <input
            type="number"
            step="0.01"
            value={freight}
            onChange={(e) => setFreight(e.target.value)}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-hairline)', background: 'transparent', color: 'var(--text-primary)' }}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Alfândega (R$)
          </label>
          <input
            type="number"
            step="0.01"
            value={customs}
            onChange={(e) => setCustoms(e.target.value)}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-hairline)', background: 'transparent', color: 'var(--text-primary)' }}
          />
        </div>
        <div className="col-span-full">
          <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Notas
          </label>
          <input
            value={notes ?? ''}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-lg border px-3 py-2 text-sm"
            style={{ borderColor: 'var(--border-hairline)', background: 'transparent', color: 'var(--text-primary)' }}
          />
        </div>
        <div className="col-span-full flex justify-end gap-2">
          <Button type="submit">{container ? 'Salvar alterações' : 'Salvar container'}</Button>
        </div>
      </form>
    </Card>
  )
}
