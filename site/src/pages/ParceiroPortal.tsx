import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import {
  chargePartnerCredit,
  getPartnerActivity,
  getPartnerCatalog,
  getPartnerCreditSummary,
  redeemPartnerCredit,
  type PartnerActivityItem,
  type PartnerCatalogItem,
  type PartnerCreditSummary,
} from '@/lib/api'
import { formatBRL } from '@/lib/format'

// Portal de crédito de atacado (ver migration 131) — ambiente dedicado pra
// um parceiro de atacado (hoje: Rildo, Apex Quadros) pagar um valor fechado
// de uma vez e depois ir escolhendo sets que abatem desse saldo, sem passar
// pelo checkout normal. Fica FORA do <Layout> compartilhado de propósito —
// mesma identidade visual do site (cores, tipografia, componentes), mas sem
// o nav/carrinho/rodapé do catálogo público, que não fazem sentido aqui.

function formatCPF(value: string): string {
  const d = value.replace(/\D/g, '').slice(0, 11)
  if (d.length <= 3) return d
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
}

function formatPhone(value: string): string {
  const d = value.replace(/\D/g, '').slice(0, 11)
  if (d.length === 0) return ''
  if (d.length <= 2) return `(${d}`
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}

function formatCEP(value: string): string {
  const d = value.replace(/\D/g, '').slice(0, 8)
  if (d.length <= 5) return d
  return `${d.slice(0, 5)}-${d.slice(5)}`
}

function formatCardNumber(value: string): string {
  return value.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ')
}

function formatCardExpiry(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 4)
  if (digits.length <= 2) return digits
  return `${digits.slice(0, 2)}/${digits.slice(2)}`
}

function Field({
  label,
  value,
  onChange,
  required,
  type = 'text',
  placeholder,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  required?: boolean
  type?: string
  placeholder?: string
}) {
  return (
    <div>
      <label className="mb-2 block text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
        {label.toUpperCase()}
      </label>
      <input
        required={required}
        type={type}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border bg-transparent px-4 py-2.5 text-sm outline-none"
        style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
      />
    </div>
  )
}

function PortalShell({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ background: 'var(--carbon-0)', color: 'var(--ink)', minHeight: '100vh' }}>
      <header className="border-b" style={{ borderColor: 'var(--hairline)' }}>
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-5">
          <img src="/logo-studio18.png" alt="Studio 18" className="h-8 w-auto sm:h-9" />
          <span className="text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
            PORTAL DE PARCEIRO
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-12">{children}</main>
    </div>
  )
}

export function ParceiroPortal() {
  const { token } = useParams<{ token: string }>()
  const accessToken = token ?? ''

  const [summary, setSummary] = useState<PartnerCreditSummary | null | undefined>(undefined)
  const [catalog, setCatalog] = useState<PartnerCatalogItem[]>([])
  const [activity, setActivity] = useState<PartnerActivityItem[]>([])

  const reload = useCallback(() => {
    getPartnerCreditSummary(accessToken).then(setSummary)
    getPartnerCatalog(accessToken).then(setCatalog)
    getPartnerActivity(accessToken).then(setActivity)
  }, [accessToken])

  useEffect(() => {
    if (accessToken) reload()
  }, [accessToken, reload])

  if (summary === undefined) {
    return (
      <PortalShell>
        <p style={{ color: 'var(--ink-muted)' }}>Carregando...</p>
      </PortalShell>
    )
  }

  if (summary === null) {
    return (
      <PortalShell>
        <div className="mx-auto max-w-md rounded-2xl border p-8 text-center" style={{ borderColor: 'var(--hairline)' }}>
          <h1 className="mb-2 text-xl">Link inválido</h1>
          <p className="text-sm" style={{ color: 'var(--ink-secondary)' }}>
            Esse link de acesso não existe mais ou foi desativado. Fale com a gente pra receber um novo.
          </p>
        </div>
      </PortalShell>
    )
  }

  if (!summary.charged) {
    return (
      <PortalShell>
        <PaymentStep accessToken={accessToken} summary={summary} onPaid={reload} />
      </PortalShell>
    )
  }

  return (
    <PortalShell>
      <CatalogStep accessToken={accessToken} summary={summary} catalog={catalog} activity={activity} onRedeemed={reload} />
    </PortalShell>
  )
}

function PaymentStep({ accessToken, summary, onPaid }: { accessToken: string; summary: PartnerCreditSummary; onPaid: () => void }) {
  const [name, setName] = useState('')
  const [cpf, setCpf] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [zipCode, setZipCode] = useState('')
  const [streetName, setStreetName] = useState('')
  const [streetNumber, setStreetNumber] = useState('')
  const [city, setCity] = useState('')
  const [federalUnit, setFederalUnit] = useState('')
  const [cardNumber, setCardNumber] = useState('')
  const [cardHolderName, setCardHolderName] = useState('')
  const [cardExpiry, setCardExpiry] = useState('')
  const [cardCvv, setCardCvv] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    const [expMonthStr, expYearStr] = cardExpiry.split('/').map((v) => v.trim())
    const expirationMonth = Number(expMonthStr)
    const expirationYear = Number(expYearStr?.length === 2 ? `20${expYearStr}` : expYearStr)
    if (!cardNumber.replace(/\D/g, '') || !cardHolderName || !expirationMonth || !expirationYear || cardCvv.length < 3) {
      setError('Confira os dados do cartão.')
      return
    }
    setSubmitting(true)
    try {
      await chargePartnerCredit({
        accessToken,
        customerName: name,
        customerCpf: cpf,
        customerPhone: phone,
        customerEmail: email,
        address: { streetName, streetNumber, city, federalUnit, zipCode },
        card: { number: cardNumber.replace(/\D/g, ''), holderName: cardHolderName, expirationMonth, expirationYear, securityCode: cardCvv },
      })
      onPaid()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível processar o pagamento.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-lg">
      <h1 className="mb-1 text-2xl">Olá, {summary.partnerName.split(' ')[0]}</h1>
      <p className="mb-8 text-sm" style={{ color: 'var(--ink-secondary)' }}>
        Pague o valor combinado em {summary.installments}x sem juros no cartão, e depois é só ir escolhendo os sets — cada um abate do seu
        saldo, com {summary.discountPct}% de desconto já aplicado.
      </p>

      <div className="mb-8 rounded-2xl border p-6 text-center" style={{ borderColor: 'var(--gold-dim)', background: 'var(--gold-wash)' }}>
        <div className="text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
          VALOR TOTAL
        </div>
        <div className="mt-1 text-3xl" style={{ color: 'var(--gold-bright)' }}>
          {formatBRL(summary.totalGrantedBrl)}
        </div>
        <div className="mt-1 text-sm" style={{ color: 'var(--ink-secondary)' }}>
          em {summary.installments}x de {formatBRL(summary.totalGrantedBrl / summary.installments)} sem juros
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Nome completo" value={name} onChange={setName} required />
        <div className="grid grid-cols-2 gap-4">
          <Field label="CPF" value={cpf} onChange={(v) => setCpf(formatCPF(v))} required />
          <Field label="Telefone" value={phone} onChange={(v) => setPhone(formatPhone(v))} required />
        </div>
        <Field label="E-mail" value={email} onChange={setEmail} type="email" required />

        <div className="pt-2 text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
          ENDEREÇO DE ENTREGA
        </div>
        <div className="grid grid-cols-3 gap-4">
          <Field label="CEP" value={zipCode} onChange={(v) => setZipCode(formatCEP(v))} required />
          <div className="col-span-2">
            <Field label="Rua" value={streetName} onChange={setStreetName} required />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-4">
          <Field label="Número" value={streetNumber} onChange={setStreetNumber} required />
          <div className="col-span-2">
            <Field label="Cidade" value={city} onChange={setCity} required />
          </div>
        </div>
        <Field label="UF" value={federalUnit} onChange={(v) => setFederalUnit(v.toUpperCase().slice(0, 2))} required />

        <div className="pt-2 text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
          CARTÃO DE CRÉDITO
        </div>
        <Field label="Número do cartão" value={cardNumber} onChange={(v) => setCardNumber(formatCardNumber(v))} required />
        <Field label="Nome impresso no cartão" value={cardHolderName} onChange={setCardHolderName} required />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Validade" value={cardExpiry} onChange={(v) => setCardExpiry(formatCardExpiry(v))} placeholder="MM/AA" required />
          <Field label="CVV" value={cardCvv} onChange={(v) => setCardCvv(v.replace(/\D/g, '').slice(0, 4))} required />
        </div>

        {error && (
          <p className="text-sm" style={{ color: '#e08a8a' }}>
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-full px-6 py-3 text-sm font-medium disabled:opacity-60"
          style={{ background: 'var(--gold)', color: '#0a0a0a' }}
        >
          {submitting ? 'Processando...' : `Pagar ${formatBRL(summary.totalGrantedBrl)} em ${summary.installments}x`}
        </button>
      </form>
    </div>
  )
}

function CatalogStep({
  accessToken,
  summary,
  catalog,
  activity,
  onRedeemed,
}: {
  accessToken: string
  summary: PartnerCreditSummary
  catalog: PartnerCatalogItem[]
  activity: PartnerActivityItem[]
  onRedeemed: () => void
}) {
  const [busyProductId, setBusyProductId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  const handleRedeem = async (item: PartnerCatalogItem) => {
    setBusyProductId(item.productId)
    setFeedback(null)
    try {
      const result = await redeemPartnerCredit(accessToken, item.productId, 1)
      setFeedback(
        result.kind === 'pedido'
          ? `✓ ${item.name} adicionado — já vira pedido, entra na fila de envio.`
          : `✓ ${item.name} reservado — ainda está a caminho no container, confirmamos assim que chegar.`,
      )
      onRedeemed()
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Não foi possível adicionar esse set.')
    } finally {
      setBusyProductId(null)
    }
  }

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-6" style={{ borderColor: 'var(--gold-dim)', background: 'var(--gold-wash)' }}>
        <div>
          <div className="text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
            SALDO DISPONÍVEL
          </div>
          <div className="mt-1 text-3xl" style={{ color: 'var(--gold-bright)' }}>
            {formatBRL(summary.balanceRemainingBrl)}
          </div>
        </div>
        <div className="text-sm" style={{ color: 'var(--ink-secondary)' }}>
          de {formatBRL(summary.totalGrantedBrl)} totais — {summary.discountPct}% de desconto já aplicado em cada set
        </div>
      </div>

      {feedback && (
        <div className="mb-6 rounded-lg border px-4 py-3 text-sm" style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}>
          {feedback}
        </div>
      )}

      <h2 className="mb-4 text-lg">Escolha os sets</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {catalog.map((item) => {
          const affordable = item.discountedPriceBrl <= summary.balanceRemainingBrl
          const available = item.quantityInStock > 0 || item.quantityIncoming > 0
          return (
            <div
              key={item.productId}
              className="flex flex-col overflow-hidden rounded-xl border"
              style={{ borderColor: 'var(--hairline)', background: 'var(--carbon-1)' }}
            >
              {item.imageUrl && <img src={item.imageUrl} alt={item.name} className="aspect-[4/3] w-full object-cover" />}
              <div className="flex flex-1 flex-col gap-2 p-4">
                <h3 className="text-sm font-medium">{item.name}</h3>
                <div className="flex items-baseline gap-2">
                  <span style={{ color: 'var(--gold-bright)' }}>{formatBRL(item.discountedPriceBrl)}</span>
                  <span className="text-xs line-through" style={{ color: 'var(--ink-muted)' }}>
                    {formatBRL(item.fullPriceBrl)}
                  </span>
                </div>
                <div className="text-xs" style={{ color: item.quantityInStock > 0 ? '#8fce8f' : 'var(--ink-muted)' }}>
                  {item.quantityInStock > 0
                    ? `${item.quantityInStock} em estoque — pronto pra envio`
                    : item.quantityIncoming > 0
                      ? `Chegando${item.nearestEta ? ` (previsão ${new Date(item.nearestEta).toLocaleDateString('pt-BR')})` : ''}`
                      : 'Indisponível no momento'}
                </div>
                <button
                  type="button"
                  disabled={!available || !affordable || busyProductId === item.productId}
                  onClick={() => handleRedeem(item)}
                  className="mt-auto rounded-full px-4 py-2 text-xs font-medium disabled:opacity-40"
                  style={{ background: 'var(--gold)', color: '#0a0a0a' }}
                >
                  {busyProductId === item.productId ? 'Adicionando...' : !affordable ? 'Saldo insuficiente' : !available ? 'Indisponível' : 'Escolher este set'}
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {activity.length > 0 && (
        <div className="mt-12">
          <h2 className="mb-4 text-lg">Sua seleção até agora</h2>
          <div className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--hairline)' }}>
            <table className="w-full text-left text-sm">
              <thead>
                <tr style={{ color: 'var(--ink-muted)' }}>
                  <th className="px-4 py-3 font-medium">Set</th>
                  <th className="px-4 py-3 font-medium">Qtd.</th>
                  <th className="px-4 py-3 font-medium">Valor</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {activity.map((a, i) => (
                  <tr key={i} style={{ borderTop: '1px solid var(--hairline)' }}>
                    <td className="px-4 py-3">{a.productName}</td>
                    <td className="px-4 py-3">{a.quantity}</td>
                    <td className="px-4 py-3">{formatBRL(a.unitPriceBrl * a.quantity)}</td>
                    <td className="px-4 py-3" style={{ color: 'var(--ink-secondary)' }}>
                      {a.kind === 'reserva' ? 'Reservado (chegando)' : a.status === 'pago' ? 'Confirmado' : a.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
