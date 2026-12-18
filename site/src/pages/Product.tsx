import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Cog, Heart, Truck } from 'lucide-react'
import { ProductGallery } from '@/components/ProductGallery'
import { RestockWaitlistForm } from '@/components/RestockWaitlistForm'
import { getProduct, getShippingOptions, peekProduct } from '@/lib/api'
import { BLACK_FRIDAY_BANNER_HEIGHT } from '@/components/BlackFridayBanner'
import { isBlackFridayActive } from '@/lib/blackFriday'
import { navigateWithCoverTransition } from '@/lib/coverTransition'
import { formatBRL, formatBRLRounded, formatBRLRoundedParts } from '@/lib/format'
import { installmentValue, INTEREST_FREE_INSTALLMENTS, LOW_STOCK_THRESHOLD, pixPrice, unitPriceWithMotor } from '@/lib/pricing'
import { useCart } from '@/lib/cart'
import { useAuth } from '@/lib/auth'
import { useFavorites } from '@/lib/favorites'
import { trackEvent } from '@/lib/metaPixel'
import type { CatalogProduct, ShippingOption } from '@/types/catalog'

export function Product() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { addItem } = useCart()
  const { session } = useAuth()
  const { isFavorite, toggleFavorite } = useFavorites()
  // vindo de um card da vitrine o catálogo já está em memória: a página
  // monta direto com o produto (sem "Carregando..."), que é o que permite a
  // foto do card virar a capa daqui. A busca abaixo só atualiza os dados.
  const [product, setProduct] = useState<CatalogProduct | null | undefined>(() => (id ? peekProduct(id) : undefined))
  const openedFromCache = useRef(product !== undefined).current
  const [quantity, setQuantity] = useState(1)
  const [added, setAdded] = useState(false)
  const [wantMotor, setWantMotor] = useState(false)

  useEffect(() => {
    if (!id) return
    getProduct(id).then((p) => setProduct(p ?? null))
  }, [id])

  useEffect(() => {
    if (!product) return
    trackEvent('ViewContent', {
      content_ids: [product.id],
      content_name: product.name,
      content_type: 'product',
      value: product.sale_price_brl,
      currency: 'BRL',
    })
  }, [product])

  if (product === undefined) {
    return <div className="px-6 py-40 text-center" style={{ color: 'var(--ink-muted)' }}>Carregando...</div>
  }

  if (product === null) {
    return (
      <div className="px-6 py-40 text-center">
        <p style={{ color: 'var(--ink-muted)' }}>Modelo não encontrado.</p>
        <Link to="/" className="mt-4 inline-block text-sm" style={{ color: 'var(--gold)' }}>
          Voltar para a coleção
        </Link>
      </div>
    )
  }

  const hasMotorOption = Boolean(product.motor_product_id && product.motor_price_brl)
  const motorStock = product.motor_quantity_available ?? 0
  // Precisa cobrir a quantidade escolhida, não só ter pelo menos 1 motor —
  // senão dava pra marcar o motor com 1 unidade e depois subir a
  // quantidade à vontade sem o motor acompanhar (foi assim que uma venda
  // real saiu com motor sem estoque suficiente).
  const canEnableMotor = motorStock >= quantity
  const withMotor = hasMotorOption && canEnableMotor && wantMotor
  const effectivePrice = unitPriceWithMotor(product, withMotor)
  const priceUnknown = product.sale_price_brl <= 0

  // volta pra vitrine com a capa "voando" de volta pro card de onde saiu
  // (Home.tsx rola até ele). O `source` é a capa visível no momento — a do
  // layout mobile ou a do mosaico desktop; a outra está com display:none.
  const goBack = () => {
    const covers = Array.from(document.querySelectorAll<HTMLElement>('[data-product-cover]'))
    const source = covers.find((el) => el.offsetParent !== null) ?? null
    navigateWithCoverTransition(
      source,
      () => navigate(-1),
      () => document.querySelector<HTMLElement>(`[data-card-cover="${product.id}"]`),
    )
  }

  // No mobile a capa encosta no topo da tela (logo abaixo da faixa da Black
  // Friday, quando ativa) e o cabeçalho do site passa por cima dela; no
  // desktop a página mantém o respiro de sempre.
  const mobileTop = isBlackFridayActive() ? BLACK_FRIDAY_BANNER_HEIGHT : 0

  return (
    <div className="mx-auto max-w-6xl px-6 pb-24 pt-[var(--mobile-top)] sm:pt-32" style={{ '--mobile-top': `${mobileTop}px` } as CSSProperties}>
      <button
        onClick={goBack}
        className="mb-8 hidden text-sm sm:block"
        style={{ color: 'var(--ink-muted)' }}
      >
        ← Voltar para a coleção
      </button>

      <div className="grid grid-cols-1 gap-8 sm:gap-12 lg:grid-cols-2">
        <motion.div
          initial={openedFromCache ? false : { opacity: 0, x: -16 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.5 }}
        >
          <ProductGallery
            key={product.id}
            product={product}
            className="w-full"
            mobileOverlay={
              <button
                type="button"
                onClick={goBack}
                className="absolute bottom-3 left-3 rounded-full px-3 py-1.5 text-xs font-medium backdrop-blur-sm"
                style={{ background: 'rgba(6,6,6,0.6)', color: 'var(--ink)', border: '1px solid var(--hairline)' }}
              >
                ← Voltar para a coleção
              </button>
            }
          />
        </motion.div>

        <motion.div initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, delay: 0.1 }}>
          <div className="mb-4 flex items-center justify-between gap-3">
            {product.collection_tag ? (
              <span
                className="inline-block rounded-full px-3 py-1 text-[11px] font-semibold tracking-widest"
                style={{ background: 'var(--gold-wash)', color: 'var(--gold-bright)', border: '1px solid var(--gold-dim)' }}
              >
                {product.collection_tag.toUpperCase()}
              </span>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => {
                if (!session) {
                  navigate('/conta')
                  return
                }
                toggleFavorite(product.id)
              }}
              className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
              style={{
                borderColor: isFavorite(product.id) ? 'var(--gold-dim)' : 'var(--hairline)',
                color: isFavorite(product.id) ? 'var(--gold-bright)' : 'var(--ink-secondary)',
              }}
            >
              <Heart size={14} strokeWidth={2} fill={isFavorite(product.id) ? 'var(--gold-bright)' : 'none'} />
              {isFavorite(product.id) ? 'Favoritado' : 'Favoritar'}
            </button>
          </div>
          <h1 className="text-3xl sm:text-4xl">{product.name}</h1>

          <dl className="mt-6 grid grid-cols-2 gap-4 border-y py-6 sm:grid-cols-4" style={{ borderColor: 'var(--hairline)' }}>
            <Info label="Fabricante" value={product.manufacturer ?? '—'} />
            <Info label="Escala" value={product.scale} />
            <Info label="Peças" value={product.piece_count?.toLocaleString('pt-BR') ?? '—'} />
            <Info label="Dimensões" value={formatDimensions(product)} />
          </dl>

          <div className="mt-8">
            <h2 className="mb-2 text-sm font-semibold tracking-wide" style={{ color: 'var(--ink)' }}>
              História automotiva
            </h2>
            <p className="whitespace-pre-line text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
              {product.automotive_history ??
                'A história completa deste modelo está sendo preparada pela nossa curadoria e chega em breve — mas o legado de engenharia por trás dele já está presente em cada uma das peças deste set.'}
            </p>
          </div>

          {product.spec_highlights && product.spec_highlights.length > 0 && (
            <div className="mt-6">
              <h2 className="mb-3 text-sm font-semibold tracking-wide" style={{ color: 'var(--ink)' }}>
                Ficha técnica
              </h2>
              <ul className="flex flex-col gap-2">
                {product.spec_highlights.map((item, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm" style={{ color: 'var(--ink-secondary)' }}>
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full" style={{ background: 'var(--gold)' }} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-10 border-t pt-6" style={{ borderColor: 'var(--hairline)' }}>
            {product.quantity_available > 0 && product.quantity_available <= LOW_STOCK_THRESHOLD && (
              <div className="mb-3 text-sm font-medium" style={{ color: '#e2a33f' }}>
                Restam só {product.quantity_available} unidades neste lote
              </div>
            )}

            {hasMotorOption && (
              <button
                type="button"
                onClick={() => {
                  if (withMotor) setWantMotor(false)
                  else if (canEnableMotor) setWantMotor(true)
                }}
                disabled={!withMotor && !canEnableMotor}
                className="mb-4 flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  borderColor: withMotor ? 'var(--gold-dim)' : 'var(--hairline)',
                  background: withMotor ? 'var(--gold-wash)' : 'transparent',
                }}
              >
                <span className="flex items-center gap-2">
                  <Cog size={16} strokeWidth={2} style={{ color: withMotor ? 'var(--gold-bright)' : 'var(--ink-secondary)' }} />
                  <span>
                    <span className="block text-sm font-medium" style={{ color: withMotor ? 'var(--gold-bright)' : 'var(--ink)' }}>
                      Adicionar motor funcional
                    </span>
                    <span className="block text-xs" style={{ color: 'var(--ink-muted)' }}>
                      {canEnableMotor
                        ? 'Réplica funcional do motor, peça a peça'
                        : motorStock > 0
                          ? `Só há motor pra ${motorStock} ${motorStock === 1 ? 'unidade' : 'unidades'} — reduza a quantidade`
                          : 'Sem estoque no momento'}
                    </span>
                  </span>
                </span>
                <span className="flex items-center gap-2 shrink-0">
                  <span className="tabular text-sm font-medium" style={{ color: withMotor ? 'var(--gold-bright)' : 'var(--ink-secondary)' }}>
                    +{formatBRLRounded(product.motor_price_brl!)}
                  </span>
                  <span
                    className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                    style={{ background: withMotor ? 'var(--gold)' : 'var(--carbon-2)' }}
                  >
                    <span
                      className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
                      style={{ transform: withMotor ? 'translateX(18px)' : 'translateX(2px)' }}
                    />
                  </span>
                </span>
              </button>
            )}

            <div className="flex items-end justify-between">
              <div>
                {priceUnknown ? (
                  <div className="text-lg font-medium" style={{ color: 'var(--ink-secondary)' }}>
                    Preço em breve
                  </div>
                ) : (
                  <>
                    <div className="text-[10px] tracking-widest" style={{ color: 'var(--ink-muted)' }}>
                      À VISTA NO PIX
                    </div>
                    <div className="flex items-baseline gap-3">
                      <span className="tabular inline-flex items-baseline gap-1 text-3xl font-semibold" style={{ color: 'var(--gold-bright)' }}>
                        <span className="text-base font-medium">{formatBRLRoundedParts(pixPrice(effectivePrice)).symbol}</span>
                        <span>{formatBRLRoundedParts(pixPrice(effectivePrice)).amount}</span>
                      </span>
                      <span className="tabular text-sm line-through" style={{ color: 'var(--ink-muted)' }}>
                        {formatBRLRounded(effectivePrice)}
                      </span>
                    </div>
                    <div className="mt-1 text-xs" style={{ color: 'var(--ink-muted)' }}>
                      ou {INTEREST_FREE_INSTALLMENTS}x de {formatBRL(installmentValue(effectivePrice, INTEREST_FREE_INSTALLMENTS))} sem juros
                    </div>
                  </>
                )}
              </div>

              {product.quantity_available > 0 && (
                <div className="flex items-center gap-2 rounded-full border px-2 py-1.5" style={{ borderColor: 'var(--hairline)' }}>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="flex h-7 w-7 items-center justify-center rounded-full text-sm"
                    style={{ color: 'var(--ink)' }}
                  >
                    −
                  </button>
                  <span className="tabular w-5 text-center text-sm" style={{ color: 'var(--ink)' }}>
                    {quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.min(product.quantity_available, q + 1))}
                    disabled={quantity >= product.quantity_available}
                    className="flex h-7 w-7 items-center justify-center rounded-full text-sm disabled:cursor-not-allowed disabled:opacity-40"
                    style={{ color: 'var(--ink)' }}
                  >
                    +
                  </button>
                </div>
              )}
            </div>

            {product.quantity_available > 0 ? (
              <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => {
                    addItem(product.id, quantity, product.name, withMotor)
                    trackEvent('AddToCart', {
                      content_ids: [product.id],
                      content_name: product.name,
                      value: effectivePrice * quantity,
                      currency: 'BRL',
                    })
                    setAdded(true)
                    setTimeout(() => setAdded(false), 2000)
                  }}
                  className="flex-1 rounded-full border px-8 py-3 text-sm font-medium tracking-wide"
                  style={{ borderColor: 'var(--gold)', color: 'var(--gold-bright)' }}
                >
                  {added ? 'Adicionado ✓' : 'Adicionar ao carrinho'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    addItem(product.id, quantity, undefined, withMotor)
                    trackEvent('AddToCart', {
                      content_ids: [product.id],
                      content_name: product.name,
                      value: effectivePrice * quantity,
                      currency: 'BRL',
                    })
                    navigate('/checkout')
                  }}
                  className="flex-1 rounded-full px-8 py-3 text-sm font-medium tracking-wide"
                  style={{ background: 'var(--gold)', color: '#0a0a0a' }}
                >
                  Comprar agora
                </button>
              </div>
            ) : (
              <div className="mt-5 rounded-xl border p-4" style={{ borderColor: 'var(--hairline)', background: 'var(--carbon-1)' }}>
                <p className="mb-3 text-sm font-medium" style={{ color: 'var(--ink)' }}>
                  Esgotado no lote atual
                </p>
                <RestockWaitlistForm productId={product.id} />
              </div>
            )}

            <ShippingCalculator productId={product.id} quantity={quantity} />
          </div>
        </motion.div>
      </div>
    </div>
  )
}

function ShippingCalculator({ productId, quantity }: { productId: string; quantity: number }) {
  const [zipCode, setZipCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [options, setOptions] = useState<ShippingOption[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const calculate = async () => {
    const digits = zipCode.replace(/\D/g, '')
    if (digits.length !== 8) return
    setLoading(true)
    setMessage(null)
    setOptions(null)
    try {
      const res = await getShippingOptions(zipCode, [{ productId, quantity }])
      setOptions(res.options)
      if (res.options.length === 0) setMessage(res.message ?? 'Nenhuma opção de frete disponível para este CEP.')
    } catch {
      setOptions([])
      setMessage('Não foi possível calcular o frete agora. Tente novamente.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="mt-5 rounded-xl border p-4" style={{ borderColor: 'var(--hairline)', background: 'var(--carbon-1)' }}>
      <div className="mb-3 flex items-center gap-2 text-sm font-medium" style={{ color: 'var(--ink)' }}>
        <Truck size={16} style={{ color: 'var(--gold)' }} />
        Calcular frete e prazo
      </div>
      <div className="flex gap-2">
        <input
          value={zipCode}
          onChange={(e) => setZipCode(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && calculate()}
          placeholder="00000-000"
          className="w-full rounded-lg border bg-transparent px-4 py-2.5 text-sm outline-none"
          style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
        />
        <button
          type="button"
          onClick={calculate}
          disabled={loading || zipCode.replace(/\D/g, '').length !== 8}
          className="shrink-0 rounded-lg border px-4 py-2 text-xs font-medium disabled:opacity-50"
          style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
        >
          {loading ? 'Calculando...' : 'Calcular'}
        </button>
      </div>

      {message && (
        <p className="mt-3 text-xs" style={{ color: '#e88b8b' }}>
          {message}
        </p>
      )}

      {options && options.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {options.map((opt) => (
            <div
              key={`${opt.company}-${opt.service}`}
              className="flex items-center justify-between text-xs"
              style={{ color: 'var(--ink-secondary)' }}
            >
              <span>
                {opt.company} {opt.service} · até {opt.deliveryDays} dias úteis
              </span>
              <span className="tabular font-medium" style={{ color: 'var(--gold-bright)' }}>
                {formatBRL(opt.price)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function formatDimensions(product: CatalogProduct): string {
  const { length_cm, height_cm, width_cm } = product
  if (length_cm != null && height_cm != null && width_cm != null) {
    const fmt = (n: number) => String(n).replace('.', ',')
    return `${fmt(length_cm)} × ${fmt(height_cm)} × ${fmt(width_cm)} cm`
  }
  return product.dimensions ?? 'Em breve'
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[10px] tracking-widest" style={{ color: 'var(--ink-muted)' }}>
        {label.toUpperCase()}
      </div>
      <div className="mt-1 text-sm" style={{ color: 'var(--ink)' }}>
        {value}
      </div>
    </div>
  )
}
