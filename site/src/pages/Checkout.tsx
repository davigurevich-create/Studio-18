import { forwardRef, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Award, Gift, Lock, Truck } from 'lucide-react'
import { SpotifySection } from '@/components/SpotifySection'
import { TrustBadges } from '@/components/TrustBadges'
import {
  checkPixStatus,
  createPayment,
  PaymentError,
  ensureClubBenefit,
  getCatalog,
  getMyAddresses,
  getMyOrders,
  getMyProfile,
  getShippingOptions,
  isDemoMode,
  validateCoupon,
  type CreatePaymentResult,
} from '@/lib/api'
import { formatBRL, formatBRLRounded } from '@/lib/format'
import { INSTALLMENT_SURCHARGE_FROM, installmentTotal, installmentValue, PIX_DISCOUNT, pixPrice, unitPriceWithMotor } from '@/lib/pricing'
import { useCart } from '@/lib/cart'
import { useAuth } from '@/lib/auth'
import { consumePendingCoupon, markHasPurchased } from '@/lib/welcomeOffer'
import { useTurnstile } from '@/lib/useTurnstile'
import { trackEvent } from '@/lib/metaPixel'
import type { CatalogProduct, PaymentMethod, ShippingOption } from '@/types/catalog'

const methods: { id: PaymentMethod; label: string; hint: string; badge?: string }[] = [
  { id: 'cartao', label: 'Cartão', hint: 'Crédito, em até 12x' },
  { id: 'pix', label: 'PIX', hint: 'Aprovação em minutos', badge: '-5%' },
]

export function Checkout() {
  const navigate = useNavigate()
  const { session } = useAuth()
  const { lines, clear, setQuantity, removeItem } = useCart()
  const [catalog, setCatalog] = useState<CatalogProduct[] | undefined>(undefined)
  const [method, setMethod] = useState<PaymentMethod>('cartao')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [cpf, setCpf] = useState('')
  const [phone, setPhone] = useState('')
  const [zipCode, setZipCode] = useState('')
  const [cepLoading, setCepLoading] = useState(false)
  const [cepNotFound, setCepNotFound] = useState(false)
  const zipCodeRef = useRef<HTMLInputElement>(null)
  const streetNumberRef = useRef<HTMLInputElement>(null)
  const [streetName, setStreetName] = useState('')
  const [streetNumber, setStreetNumber] = useState('')
  const [complement, setComplement] = useState('')
  const [neighborhood, setNeighborhood] = useState('')
  const [city, setCity] = useState('')
  const [federalUnit, setFederalUnit] = useState('')
  const [step, setStep] = useState<'form' | 'done'>('form')
  const [submitting, setSubmitting] = useState(false)
  const [fillComplete, setFillComplete] = useState(false)
  const [result, setResult] = useState<CreatePaymentResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [needsBankConfirmation, setNeedsBankConfirmation] = useState(false)
  const [copiedField, setCopiedField] = useState<'order' | 'pix' | 'partnerCoupon' | null>(null)
  const [couponInput, setCouponInput] = useState('')
  const [couponStatus, setCouponStatus] = useState<'idle' | 'checking' | 'valid' | 'invalid'>('idle')
  const [couponMessage, setCouponMessage] = useState<string | null>(null)
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountPct: number; freeShipping: boolean; additiveWithPix: boolean } | null>(null)
  // cupom do benefício de clube — sempre ativo/aplicado sozinho (sem o
  // cliente precisar digitar nada), num slot à parte do cupom acima, pra
  // somar com ele em vez de competir pelo mesmo cupom.
  const [clubCoupon, setClubCoupon] = useState<{ code: string; discountPct: number } | null>(null)
  const [shippingOptions, setShippingOptions] = useState<ShippingOption[] | null>(null)
  const [shippingLoading, setShippingLoading] = useState(false)
  const [shippingMessage, setShippingMessage] = useState<string | null>(null)
  const [selectedShipping, setSelectedShipping] = useState<ShippingOption | null>(null)
  const [cardNumber, setCardNumber] = useState('')
  const [cardHolderName, setCardHolderName] = useState('')
  const [cardExpiry, setCardExpiry] = useState('')
  const [cardCvv, setCardCvv] = useState('')
  const [cardInstallments, setCardInstallments] = useState(1)
  const [pixWaitingLong, setPixWaitingLong] = useState(false)
  const { containerRef: turnstileRef, getToken: getTurnstileToken } = useTurnstile()
  const initiateCheckoutFiredRef = useRef(false)
  const purchaseFiredRef = useRef(false)
  const orderSnapshotRef = useRef<{
    contentIds: string[]
    value: number
    numItems: number
    // "Ganhou X pontos + selo do set Y" na tela de confirmação — mesma
    // fórmula (1 peça = 1 ponto, +500 por motor) usada no banco pra
    // calcular de verdade (get_my_points/get_my_badges), só que aqui já
    // sabemos de antemão o que essa compra específica rendeu, sem precisar
    // esperar o próximo carregamento da conta.
    pointsEarned: number
    badges: { sku: string; name: string }[]
  } | null>(null)

  const copyToClipboard = useCallback((field: 'order' | 'pix' | 'partnerCoupon', text: string) => {
    navigator.clipboard.writeText(text)
    setCopiedField(field)
    setTimeout(() => setCopiedField((current) => (current === field ? null : current)), 2000)
  }, [])

  useEffect(() => {
    getCatalog().then(setCatalog)
  }, [])

  useEffect(() => {
    // Se o cliente já estiver logado, pré-preenche com o e-mail da sessão,
    // nome/CPF salvos em "Meus dados" e o endereço marcado como padrão —
    // com o endereço do pedido mais recente como reserva, caso ele ainda
    // não tenha salvo nenhum endereço. Só agiliza, nunca é obrigatório
    // estar logado para comprar.
    if (!session?.user.email) return
    setEmail(session.user.email)
    Promise.all([getMyProfile(), getMyAddresses(), getMyOrders()])
      .then(([profile, addresses, orders]) => {
        if (profile.fullName) setName(profile.fullName)
        if (profile.cpf) setCpf(formatCPF(profile.cpf))

        const defaultAddress = addresses.find((a) => a.is_default) ?? addresses[0]
        if (defaultAddress) {
          setZipCode(formatCEP(defaultAddress.zip_code))
          setStreetName(defaultAddress.street_name)
          setStreetNumber(defaultAddress.street_number)
          setComplement(defaultAddress.complement ?? '')
          setNeighborhood(defaultAddress.neighborhood)
          setCity(defaultAddress.city)
          setFederalUnit(defaultAddress.federal_unit)
          return
        }

        const last = orders[0]
        if (!last) return
        if (!profile.fullName && last.customer_name) setName(last.customer_name)
        if (last.shipping_zip_code) setZipCode(formatCEP(last.shipping_zip_code))
        if (last.shipping_street_name) setStreetName(last.shipping_street_name)
        if (last.shipping_street_number) setStreetNumber(last.shipping_street_number)
        if (last.shipping_complement) setComplement(last.shipping_complement)
        if (last.shipping_neighborhood) setNeighborhood(last.shipping_neighborhood)
        if (last.shipping_city) setCity(last.shipping_city)
        if (last.shipping_federal_unit) setFederalUnit(last.shipping_federal_unit)
      })
      .catch(() => {})
  }, [session])

  // Ao trocar pra tela de confirmação (ou de espera do PIX), volta pro
  // topo — sem isso a página abria na posição de scroll que o formulário
  // estava, o que quase sempre deixava o conteúdo novo (bem mais curto)
  // começando fora da tela, como se tivesse rolado tudo sozinho.
  useEffect(() => {
    if (step === 'done') window.scrollTo(0, 0)
  }, [step])

  // PIX: a tela de "pedido registrado" fica só com o QR Code até o
  // pagamento ser confirmado — nada de número do pedido, card de conta ou
  // Spotify antes disso (essas informações só fazem sentido depois que a
  // compra realmente aconteceu). Consulta ATIVAMENTE o status a cada 5s
  // (check-pix-status consulta direto na Rede, em vez de só confiar no
  // webhook — confirmado em produção que a notificação da Rede só chega na
  // criação do QR Code, não na confirmação do pagamento). Assim que vira
  // "pago" (ou "cancelado"), o result é atualizado e a tela troca sozinha.
  useEffect(() => {
    if (step !== 'done' || method !== 'pix' || !result || result.status === 'pago' || result.status === 'cancelado') {
      setPixWaitingLong(false)
      return
    }

    const orderId = result.orderId
    const poll = setInterval(async () => {
      const order = await checkPixStatus(orderId, email).catch(() => null)
      if (order && order.status !== result.status) {
        setResult((current) => (current ? { ...current, status: order.status } : current))
      }
    }, 5000)

    const longWaitTimer = setTimeout(() => setPixWaitingLong(true), 120000)

    return () => {
      clearInterval(poll)
      clearTimeout(longWaitTimer)
    }
  }, [step, method, result, email])

  const items = useMemo(
    () =>
      lines
        .map((l) => ({ line: l, product: catalog?.find((p) => p.id === l.productId) }))
        .filter((i): i is { line: typeof lines[number]; product: CatalogProduct } => Boolean(i.product)),
    [lines, catalog],
  )

  const subtotal = items.reduce((t, i) => t + unitPriceWithMotor(i.product, Boolean(i.line.withMotor)) * i.line.quantity, 0)
  const priceBeforeCoupon = method === 'pix' ? pixPrice(subtotal) : subtotal
  // O benefício de clube soma com o cupom normal (cumulativo) em vez de
  // competir pelo mesmo slot — os dois percentuais são somados antes de
  // aplicar, igual à mesma regra "additive" já usada pro Pix (soma simples
  // em vez de empilhamento multiplicativo). Precisa bater com o mesmo
  // cálculo em rede-create-payment, senão o valor mostrado aqui diverge do
  // cobrado.
  const combinedDiscountPct = (appliedCoupon?.discountPct ?? 0) + (clubCoupon?.discountPct ?? 0)
  const additiveWithPix = Boolean(appliedCoupon?.additiveWithPix)
  const productsTotal =
    combinedDiscountPct > 0
      ? additiveWithPix && method === 'pix'
        ? Math.round(subtotal * (1 - (combinedDiscountPct + PIX_DISCOUNT * 100) / 100) * 100) / 100
        : Math.round(priceBeforeCoupon * (1 - combinedDiscountPct / 100) * 100) / 100
      : priceBeforeCoupon
  const shippingCost = appliedCoupon?.freeShipping ? 0 : (selectedShipping?.price ?? 0)
  // Preço de produto sem centavos (decisão de pricing) — o cliente paga de
  // fato esse valor fechado no Pix/1x-6x; precisa bater exatamente com o
  // mesmo floor em rede-create-payment, senão o botão mostra um valor e a
  // cobrança real sai outro. De 7x-12x o total ainda pode ter centavos —
  // é o juro de verdade sendo somado em cima do valor já fechado.
  const total = Math.floor(productsTotal + shippingCost)
  const cardTotal = method === 'cartao' ? installmentTotal(total, cardInstallments) : total

  useEffect(() => {
    if (initiateCheckoutFiredRef.current || items.length === 0) return
    initiateCheckoutFiredRef.current = true
    trackEvent('InitiateCheckout', {
      content_ids: items.map((i) => i.product.id),
      value: subtotal,
      currency: 'BRL',
      num_items: items.reduce((t, i) => t + i.line.quantity, 0),
    })
  }, [items, subtotal])

  useEffect(() => {
    if (result?.status === 'pago' && !purchaseFiredRef.current && orderSnapshotRef.current) {
      purchaseFiredRef.current = true
      trackEvent('Purchase', {
        content_ids: orderSnapshotRef.current.contentIds,
        value: orderSnapshotRef.current.value,
        num_items: orderSnapshotRef.current.numItems,
        currency: 'BRL',
        order_id: result.orderId,
      })
    }
  }, [result])

  const applyCoupon = useCallback(async () => {
    const code = couponInput.trim()
    if (!code) return
    setCouponStatus('checking')
    setCouponMessage(null)
    try {
      const res = await validateCoupon(code, email, items.map((i) => i.product.sku))
      if (res.valid) {
        setAppliedCoupon({ code: code.toUpperCase(), discountPct: res.discountPct, freeShipping: res.freeShipping, additiveWithPix: res.additiveWithPix })
        setCouponStatus('valid')
      } else {
        setAppliedCoupon(null)
        setCouponStatus('invalid')
        setCouponMessage(res.message ?? null)
      }
    } catch {
      setAppliedCoupon(null)
      setCouponStatus('invalid')
      setCouponMessage(null)
    }
  }, [couponInput])

  const removeCoupon = useCallback(() => {
    setAppliedCoupon(null)
    setCouponStatus('idle')
    setCouponMessage(null)
    setCouponInput('')
  }, [])

  // Aplica sozinho o cupom de quem acabou de deixar o e-mail no pop-up de
  // boas-vindas, sem precisar digitar o código de novo — a marca no
  // localStorage já foi consumida (removida) por consumePendingCoupon, então
  // isso só acontece uma vez, no primeiro checkout depois do pop-up. Fica no
  // slot do cupom normal, que soma com o benefício de clube (efeito abaixo).
  useEffect(() => {
    const pending = consumePendingCoupon()
    if (!pending) return
    setCouponInput(pending)
    ;(async () => {
      setCouponStatus('checking')
      try {
        const res = await validateCoupon(pending, email, items.map((i) => i.product.sku))
        if (res.valid) {
          setAppliedCoupon({ code: pending.toUpperCase(), discountPct: res.discountPct, freeShipping: res.freeShipping, additiveWithPix: res.additiveWithPix })
          setCouponStatus('valid')
        } else {
          setCouponStatus('idle')
        }
      } catch {
        setCouponStatus('idle')
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Ativa (se ainda não tiver) e aplica sozinho o benefício do clube atual —
  // o cliente não precisa clicar em nada nem lembrar/copiar código nenhum.
  // Fica num slot à parte do cupom normal acima, então os dois somam em vez
  // de competir pelo mesmo cupom.
  useEffect(() => {
    if (!session) return
    ensureClubBenefit()
      .then((benefit) => {
        setClubCoupon(benefit ? { code: benefit.code, discountPct: benefit.discountPct } : null)
      })
      .catch(() => {})
  }, [session])

  const checkoutItems = useMemo(
    () => items.map((i) => ({ productId: i.product.id, quantity: i.line.quantity, withMotor: Boolean(i.line.withMotor) })),
    [items],
  )

  // busca endereço (ViaCEP) e cota o frete (Melhor Envio) em paralelo, assim
  // que o CEP completa 8 dígitos — nenhuma das duas depende de clique
  const lookupAddressAndShipping = useCallback(
    async (cep: string) => {
      const digits = cep.replace(/\D/g, '')
      if (digits.length !== 8) return
      setCepLoading(true)
      setCepNotFound(false)
      setShippingLoading(true)
      setShippingMessage(null)
      setShippingOptions(null)
      setSelectedShipping(null)

      const [viaCepResult, shippingResult] = await Promise.allSettled([
        fetch(`https://viacep.com.br/ws/${digits}/json/`).then((r) => r.json()),
        getShippingOptions(cep, checkoutItems),
      ])

      if (viaCepResult.status === 'fulfilled' && !viaCepResult.value.erro) {
        const data = viaCepResult.value
        setStreetName(data.logradouro || '')
        setNeighborhood(data.bairro || '')
        setCity(data.localidade || '')
        setFederalUnit(data.uf || '')
        // Só rouba o foco pro campo Número se o cliente ainda estiver
        // parado no campo do CEP esperando o preenchimento automático —
        // a busca é assíncrona (viacep + frete), então se ele já clicou
        // em outro campo nesse meio-tempo (ex: CPF), não faz sentido
        // arrancar o foco de lá quando a resposta chegar.
        if (document.activeElement === zipCodeRef.current) {
          streetNumberRef.current?.focus()
        }
      } else {
        setCepNotFound(true)
      }

      if (shippingResult.status === 'fulfilled') {
        setShippingOptions(shippingResult.value.options)
        if (shippingResult.value.options.length === 0) {
          setShippingMessage(shippingResult.value.message ?? 'Nenhuma opção de frete disponível para este CEP.')
        } else if (shippingResult.value.options.length === 1) {
          setSelectedShipping(shippingResult.value.options[0])
        }
      } else {
        setShippingOptions([])
        setShippingMessage('Não foi possível calcular o frete agora. Tente novamente.')
      }

      setCepLoading(false)
      setShippingLoading(false)
    },
    [checkoutItems],
  )

  // Se o CEP mudar, o endereço/frete anteriores não valem mais — limpa e,
  // assim que os 8 dígitos estiverem completos, dispara a busca sozinha.
  useEffect(() => {
    setShippingOptions(null)
    setSelectedShipping(null)
    setShippingMessage(null)
    const digits = zipCode.replace(/\D/g, '')
    if (digits.length !== 8) {
      setCepNotFound(false)
      return
    }
    lookupAddressAndShipping(zipCode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zipCode])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (items.length === 0) return
    if (!isValidCPF(cpf)) {
      setError('Informe um CPF válido.')
      return
    }
    if (phone.replace(/\D/g, '').length < 10) {
      setError('Informe um telefone válido, com DDD.')
      return
    }
    if (!zipCode || !streetName || !streetNumber || !neighborhood || !city || !federalUnit) {
      setError('Preencha o endereço de entrega completo.')
      return
    }
    if (!selectedShipping) {
      setError('Calcule e escolha uma opção de frete antes de continuar.')
      return
    }

    let card: { number: string; holderName: string; expirationMonth: number; expirationYear: number; securityCode: string } | undefined
    if (method === 'cartao') {
      const [expMonthStr, expYearStr] = cardExpiry.split('/').map((v) => v.trim())
      const expirationMonth = Number(expMonthStr)
      const expirationYear = Number(expYearStr?.length === 2 ? `20${expYearStr}` : expYearStr)
      if (!cardNumber.replace(/\D/g, '') || !cardHolderName || !expirationMonth || !expirationYear || !cardCvv) {
        setError('Preencha todos os dados do cartão.')
        return
      }
      if (cardCvv.length < 3) {
        setError('O CVV (código de segurança do cartão) está incompleto — confira os 3 ou 4 números no verso do cartão.')
        return
      }
      card = { number: cardNumber.replace(/\D/g, ''), holderName: cardHolderName, expirationMonth, expirationYear, securityCode: cardCvv }
    }

    setError(null)
    setNeedsBankConfirmation(false)
    setSubmitting(true)
    setFillComplete(false)
    try {
      const turnstileToken = await getTurnstileToken()
      const res = await createPayment({
        items: checkoutItems,
        customerName: name,
        customerEmail: email,
        customerCpf: cpf,
        customerPhone: phone,
        paymentMethod: method,
        card,
        device:
          method === 'cartao'
            ? {
                colorDepth: window.screen.colorDepth,
                javaEnabled: typeof navigator.javaEnabled === 'function' ? navigator.javaEnabled() : false,
                language: navigator.language || 'pt-BR',
                screenHeight: window.screen.height,
                screenWidth: window.screen.width,
                // getTimezoneOffset() é minutos A OESTE de UTC (Brasil = 180);
                // a Rede espera o oposto (Brasil = -3), por isso o sinal invertido
                timeZoneOffset: -(new Date().getTimezoneOffset() / 60),
                userAgent: navigator.userAgent,
              }
            : undefined,
        installments: method === 'cartao' ? cardInstallments : undefined,
        address: { zipCode, streetName, streetNumber, complement, neighborhood, city, federalUnit },
        couponCode: appliedCoupon?.code,
        clubCouponCode: clubCoupon?.code,
        shipping: selectedShipping,
        turnstileToken,
      })
      // Preenche a faixa dourada até o fim e só troca de tela 1 segundo
      // depois disso — a barra "termina de carregar" antes da própria
      // página, em vez de sumir de repente assim que a resposta chega.
      setFillComplete(true)
      // 350ms é o tempo que a barra leva pra terminar de preencher (ver
      // transition abaixo) + 1000ms parada no 100% antes de trocar de tela.
      await new Promise((resolve) => setTimeout(resolve, 350 + 1000))
      // MOTOR_BONUS_POINTS e o cálculo abaixo (1 peça = 1 ponto) precisam
      // bater exatamente com o que o backend vai creditar de verdade no
      // ledger — por ora, antes da implementação completa, é só pra exibir
      // na tela de confirmação (ver banner "você ganhou X pontos" abaixo).
      const MOTOR_BONUS_POINTS = 500
      const pointsEarned = items.reduce((t, i) => {
        const piecePoints = (i.product.piece_count ?? 0) * i.line.quantity
        const motorBonus = i.line.withMotor ? MOTOR_BONUS_POINTS * i.line.quantity : 0
        return t + piecePoints + motorBonus
      }, 0)
      const badges = items.map((i) => ({ sku: i.product.sku, name: i.product.name }))

      orderSnapshotRef.current = {
        contentIds: checkoutItems.map((i) => i.productId),
        value: method === 'cartao' ? cardTotal : total,
        numItems: checkoutItems.reduce((t, i) => t + i.quantity, 0),
        pointsEarned,
        badges,
      }
      setResult(res)
      setStep('done')
      clear()
      markHasPurchased()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível processar seu pedido agora. Tente novamente.')
      setNeedsBankConfirmation(err instanceof PaymentError && err.needsBankConfirmation)
      setFillComplete(false)
    } finally {
      setSubmitting(false)
    }
  }

  const cardBrand = useMemo(() => detectCardBrand(cardNumber), [cardNumber])

  if (catalog === undefined) {
    return <div className="px-6 py-40 text-center" style={{ color: 'var(--ink-muted)' }}>Carregando...</div>
  }

  if (step !== 'done' && items.length === 0) {
    return (
      <div className="px-6 py-40 text-center">
        <p style={{ color: 'var(--ink-muted)' }}>Seu carrinho está vazio.</p>
        <Link to="/" className="mt-4 inline-block text-sm" style={{ color: 'var(--gold)' }}>
          Voltar para a coleção
        </Link>
      </div>
    )
  }

  if (step === 'done' && result && result.status === 'cancelado') {
    return (
      <div className="mx-auto max-w-lg px-6 py-40 text-center">
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}>
          <div className="mb-5 text-4xl" style={{ color: '#e88b8b' }}>✕</div>
          <h1 className="mb-3 text-2xl">Pagamento não aprovado</h1>
          <p className="text-sm" style={{ color: 'var(--ink-secondary)' }}>
            O pagamento do seu pedido não foi aprovado. Você pode tentar novamente com outro cartão ou forma de
            pagamento.
          </p>
          <button
            onClick={() => {
              setStep('form')
              setResult(null)
            }}
            className="mt-8 inline-block rounded-full px-6 py-2.5 text-sm font-medium"
            style={{ background: 'var(--gold)', color: '#0a0a0a' }}
          >
            Tentar novamente
          </button>
        </motion.div>
      </div>
    )
  }

  // PIX ainda não confirmado: só o QR Code + copia-e-cola, sem número do
  // pedido, card de conta ou Spotify — essas informações só aparecem
  // depois que o pagamento é confirmado de verdade (ver useEffect de
  // polling acima, que troca pra tela de confirmação completa sozinho).
  if (step === 'done' && result && method === 'pix' && result.status !== 'pago') {
    return (
      <div className="mx-auto max-w-lg px-6 py-40 text-center">
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}>
          <h1 className="mb-3 text-2xl">Escaneie o QR Code pra pagar</h1>
          <p className="mb-6 text-sm" style={{ color: 'var(--ink-secondary)' }}>
            Abra o app do seu banco, escaneie o código abaixo (ou use o PIX copia e cola) e conclua o pagamento.
          </p>

          {result.pix?.qrCodeBase64 && (
            <div className="mb-6 rounded-xl border p-5" style={{ borderColor: 'var(--hairline)', background: 'var(--carbon-2)' }}>
              <img
                src={`data:image/png;base64,${result.pix.qrCodeBase64}`}
                alt="QR Code PIX"
                className="mx-auto mb-4 h-48 w-48 rounded-lg bg-white p-2"
              />
              <p className="mb-2 text-xs" style={{ color: 'var(--ink-muted)' }}>
                PIX copia e cola
              </p>
              <div className="flex items-center gap-2 rounded-lg border p-2" style={{ borderColor: 'var(--hairline)' }}>
                <code className="flex-1 truncate text-left text-[11px]" style={{ color: 'var(--ink-secondary)' }}>
                  {result.pix.qrCode}
                </code>
                <button
                  type="button"
                  onClick={() => copyToClipboard('pix', result.pix?.qrCode ?? '')}
                  className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    background: copiedField === 'pix' ? '#3f7f4f' : 'var(--gold)',
                    color: copiedField === 'pix' ? '#f3f1ec' : '#0a0a0a',
                  }}
                >
                  {copiedField === 'pix' ? '✓ Copiado!' : 'Copiar'}
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--ink-muted)' }}>
            <span className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: 'var(--gold)' }} />
            Aguardando confirmação do pagamento...
          </div>

          {pixWaitingLong && (
            <p className="mt-4 text-xs" style={{ color: 'var(--ink-muted)' }}>
              Ainda não recebemos a confirmação. Verifique se você concluiu o PIX no app do seu banco — assim que
              cair, esta tela atualiza sozinha.
            </p>
          )}
        </motion.div>
      </div>
    )
  }

  if (step === 'done' && result) {
    // Mesmo formato curto (8 primeiros caracteres do id) usado em Minha
    // Conta e no e-mail de confirmação — o UUID inteiro nunca aparece pro
    // cliente, só serve internamente pras chamadas de API.
    const shortOrderId = result.orderId.slice(0, 8)
    // Split em duas colunas no desktop: confirmação + card de conta à
    // esquerda, playlists do Spotify à direita (ocupando a altura das
    // duas). No mobile tudo empilha, mas o Spotify entra logo depois da
    // confirmação principal — antes do card de conta — pra não ficar
    // escondido lá embaixo, depois de tudo.
    return (
      <div className="mx-auto max-w-4xl px-6 py-32 text-center lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-12 lg:py-40 lg:text-left">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="lg:col-start-1 lg:row-start-1"
        >
          <div className="mb-5 text-4xl" style={{ color: 'var(--gold)' }}>✓</div>
          <h1 className="mb-3 text-2xl">Pagamento aprovado</h1>
          <p className="mb-3 text-sm" style={{ color: 'var(--ink-secondary)' }}>
            Recebemos seu pedido via{' '}
            <strong style={{ color: 'var(--ink)' }}>{methods.find((m) => m.id === method)?.label}</strong>.
          </p>

          {/* Bônus de pontos/selo na confirmação de compra — como incentivo
              extra pro login, pra conferir em Minha Conta > Meus Selos. */}
          {orderSnapshotRef.current && orderSnapshotRef.current.pointsEarned > 0 && (
            <div
              className="mb-6 rounded-2xl border p-5 text-left"
              style={{ borderColor: 'var(--gold-dim)', background: 'var(--gold-wash)' }}
            >
              <div className="flex items-start gap-3">
                <div
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                  style={{ background: 'linear-gradient(135deg, var(--gold-bright), var(--gold))' }}
                >
                  <Award size={20} strokeWidth={2} style={{ color: '#1a1206' }} />
                </div>
                <div>
                  <p className="text-sm font-semibold" style={{ color: 'var(--gold-bright)' }}>
                    Você ganhou {orderSnapshotRef.current.pointsEarned.toLocaleString('pt-BR')} pontos!
                  </p>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                    {orderSnapshotRef.current.badges.length === 1
                      ? `E já desbloqueou o selo digital do ${orderSnapshotRef.current.badges[0].name}.`
                      : `E já desbloqueou os selos digitais de ${orderSnapshotRef.current.badges.length} sets.`}
                  </p>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {orderSnapshotRef.current.badges.map((b) => (
                  <div
                    key={b.sku}
                    className="flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-xs"
                    style={{ borderColor: 'var(--gold-dim)', background: 'rgba(6,6,6,0.35)', color: 'var(--ink)' }}
                  >
                    <span
                      className="flex h-6 w-6 items-center justify-center rounded-full"
                      style={{ background: 'var(--carbon-2)' }}
                    >
                      <Award size={12} strokeWidth={2} style={{ color: 'var(--gold-bright)' }} />
                    </span>
                    {b.name}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => navigate('/conta')}
                className="mt-4 w-full rounded-full px-6 py-2.5 text-sm font-medium"
                style={{ background: 'var(--gold)', color: '#0a0a0a' }}
              >
                Entrar e ver meus pontos e ranking →
              </button>
            </div>
          )}

          {/* Promoção de Natal com o Rogério Toys (ver migration 130) — só
              aparece pra quem pagou usando o ROGERIOTOYS20. Pro cartão
              (aprova na hora) já nasce com result.status "pago"; pro PIX,
              aparece assim que o polling acima detectar a confirmação. */}
          {result.status === 'pago' && appliedCoupon?.code === 'ROGERIOTOYS20' && (
            <div
              className="mb-6 rounded-2xl border p-5 text-left"
              style={{ borderColor: 'var(--gold-dim)', background: 'var(--gold-wash)' }}
            >
              <div className="flex items-start gap-3">
                <div
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg"
                  style={{ background: 'linear-gradient(135deg, var(--gold-bright), var(--gold))' }}
                >
                  🏍️
                </div>
                <div>
                  <p className="text-sm font-semibold" style={{ color: 'var(--gold-bright)' }}>
                    Cupom surpresa desbloqueado!
                  </p>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                    Comprando com o cupom do Rogério Toys, você ganhou 50% OFF na BMW R1300GS — válido até 25/12.
                  </p>
                </div>
              </div>

              <div
                className="mt-4 flex items-center justify-center gap-2 rounded-lg border px-4 py-3 text-xs"
                style={{ borderColor: 'var(--gold-dim)', background: 'rgba(6,6,6,0.35)', color: 'var(--ink-muted)' }}
              >
                <span>Seu cupom:</span>
                <code style={{ color: 'var(--gold-bright)' }}>R1300GS50</code>
                <button
                  type="button"
                  onClick={() => copyToClipboard('partnerCoupon', 'R1300GS50')}
                  className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    background: copiedField === 'partnerCoupon' ? '#3f7f4f' : 'var(--gold)',
                    color: copiedField === 'partnerCoupon' ? '#f3f1ec' : '#0a0a0a',
                  }}
                >
                  {copiedField === 'partnerCoupon' ? '✓ Copiado!' : 'Copiar'}
                </button>
              </div>
              <p className="mt-2 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                Também te mandamos por e-mail. Vale levando só a moto no carrinho.
              </p>
            </div>
          )}

          <div
            className="mb-6 flex items-center justify-center gap-2 rounded-lg border px-4 py-3 text-xs lg:justify-start"
            style={{ borderColor: 'var(--hairline)', background: 'var(--carbon-2)', color: 'var(--ink-muted)' }}
          >
            <span>Número do pedido:</span>
            <code style={{ color: 'var(--gold-bright)' }}>{shortOrderId}</code>
            <button
              type="button"
              onClick={() => copyToClipboard('order', shortOrderId)}
              className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
              style={{
                background: copiedField === 'order' ? '#3f7f4f' : 'var(--gold)',
                color: copiedField === 'order' ? '#f3f1ec' : '#0a0a0a',
              }}
            >
              {copiedField === 'order' ? '✓ Copiado!' : 'Copiar'}
            </button>
          </div>

          <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
            Guarde o número do pedido acima e o e-mail usado na compra — você vai precisar deles pra acompanhar o
            envio.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
          className="mt-10 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:mt-0 lg:flex lg:h-full lg:flex-col lg:justify-center lg:self-stretch lg:border-l lg:pl-10"
          style={{ borderColor: 'var(--hairline)' }}
        >
          <SpotifySection compact />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mt-10 lg:col-start-1 lg:row-start-2 lg:mt-8"
        >
          <div
            className="mb-6 rounded-2xl border p-6 text-left"
            style={{ borderColor: 'var(--gold-dim)', background: 'var(--gold-wash)' }}
          >
            <p className="mb-4 text-sm font-medium" style={{ color: 'var(--ink)' }}>
              Entre na sua área da conta com o e-mail <strong style={{ color: 'var(--gold-bright)' }}>{email}</strong> para:
            </p>
            <ul className="mb-5 flex flex-col gap-3 text-sm" style={{ color: 'var(--ink-secondary)' }}>
              <li className="flex items-start gap-2.5">
                <Truck size={16} className="mt-0.5 shrink-0" style={{ color: 'var(--gold)' }} />
                Acompanhar o rastreio do seu pedido em tempo real
              </li>
              <li className="flex items-start gap-2.5">
                <Gift size={16} className="mt-0.5 shrink-0" style={{ color: 'var(--gold)' }} />
                Pegar seu cupom de indicação — 5% pra você e pra quem indicar
              </li>
            </ul>
            <button
              type="button"
              onClick={() => navigate('/conta')}
              className="w-full rounded-full px-6 py-2.5 text-sm font-medium"
              style={{ background: 'var(--gold)', color: '#0a0a0a' }}
            >
              Entrar na área da conta
            </button>
          </div>

          <Link
            to="/"
            className="inline-block rounded-full border px-6 py-2.5 text-sm font-medium"
            style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
          >
            Voltar para a coleção
          </Link>
        </motion.div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl px-6 pb-24 pt-32">
      <div ref={turnstileRef} />
      <button onClick={() => navigate(-1)} className="mb-8 text-sm" style={{ color: 'var(--ink-muted)' }}>
        ← Voltar
      </button>

      <h1 className="mb-8 text-3xl">Finalizar pedido</h1>

      {isDemoMode && (
        <div
          className="mb-6 rounded-lg px-4 py-3 text-xs"
          style={{ background: 'var(--gold-wash)', color: 'var(--gold-bright)', border: '1px solid var(--gold-dim)' }}
        >
          Modo demonstração: o pagamento não será processado de verdade (conecte o Supabase para cobrar pedidos
          reais).
        </div>
      )}

      <div className="lg:grid lg:grid-cols-[1fr_1px_380px] lg:items-start lg:gap-x-10">
        <form id="checkout-form" onSubmit={handleSubmit} className="flex flex-col gap-8 lg:col-start-1 lg:row-start-1">
          <section className="flex flex-col gap-6">
            <SectionLabel>Dados pessoais</SectionLabel>
            <Field label="Nome completo" value={name} onChange={setName} required autoComplete="name" />
            <Field label="E-mail" value={email} onChange={setEmail} type="email" required autoComplete="email" />
            <div className="grid grid-cols-2 gap-4">
              <Field label="CPF" value={cpf} onChange={(v) => setCpf(formatCPF(v))} required placeholder="000.000.000-00" />
              <Field
                label="Telefone (com DDD)"
                value={phone}
                onChange={(v) => setPhone(formatPhone(v))}
                required
                placeholder="(11) 98100-8013"
                autoComplete="tel"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <Field
                label="CEP"
                value={zipCode}
                onChange={(v) => setZipCode(formatCEP(v))}
                required
                placeholder="00000-000"
                autoComplete="postal-code"
                hint={cepLoading ? 'Buscando endereço e frete...' : cepNotFound ? 'CEP não encontrado — preencha manualmente.' : undefined}
                ref={zipCodeRef}
              />
              <Field label="Número" value={streetNumber} onChange={setStreetNumber} required ref={streetNumberRef} />
              <div className="col-span-2">
                <Field label="Rua" value={streetName} onChange={setStreetName} required autoComplete="address-line1" />
              </div>
              <div className="col-span-2">
                <Field
                  label="Complemento (opcional)"
                  value={complement}
                  onChange={setComplement}
                  placeholder="Apto, bloco, casa..."
                  autoComplete="address-line2"
                />
              </div>
              <Field label="Bairro" value={neighborhood} onChange={setNeighborhood} required />
              <Field label="Cidade" value={city} onChange={setCity} required autoComplete="address-level2" />
              <Field
                label="Estado (UF)"
                value={federalUnit}
                onChange={(v) => setFederalUnit(v.toUpperCase().slice(0, 2))}
                required
                placeholder="SP"
                autoComplete="address-level1"
              />
            </div>
          </section>

          <section className="flex flex-col gap-4">
            <SectionLabel>Forma de pagamento</SectionLabel>
            <div className={`grid gap-3 ${methods.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {methods.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMethod(m.id)}
                  className="relative rounded-lg border p-3 text-left transition"
                  style={{
                    borderColor: method === m.id ? 'var(--gold)' : 'var(--hairline)',
                    background: method === m.id ? 'var(--gold-wash)' : 'var(--carbon-2)',
                  }}
                >
                  {m.badge && (
                    <span
                      className="absolute -top-2 right-2 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ background: 'var(--gold)', color: '#0a0a0a' }}
                    >
                      {m.badge}
                    </span>
                  )}
                  <div className="text-sm font-medium" style={{ color: method === m.id ? 'var(--gold-bright)' : 'var(--ink)' }}>
                    {m.label}
                  </div>
                  <div className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                    {m.hint}
                  </div>
                </button>
              ))}
            </div>

            <AnimatePresence initial={false}>
              {method === 'cartao' && (
                <motion.div
                  key="card-fields"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.25, ease: 'easeInOut' }}
                  className="overflow-hidden"
                >
                  <div className="flex flex-col gap-4 rounded-xl border p-4" style={{ borderColor: 'var(--hairline)', background: 'var(--carbon-2)' }}>
                    <div>
                      <label className="mb-2 block text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
                        NÚMERO DO CARTÃO
                      </label>
                      <div className="relative">
                        <input
                          required={method === 'cartao'}
                          type="text"
                          inputMode="numeric"
                          autoComplete="cc-number"
                          placeholder="0000 0000 0000 0000"
                          value={cardNumber}
                          onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                          className="w-full rounded-lg border bg-transparent px-4 py-2.5 pr-16 text-sm outline-none"
                          style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
                        />
                        {cardBrand && (
                          <span className="absolute right-3 top-1/2 -translate-y-1/2">
                            <CardBrandIcon brand={cardBrand} />
                          </span>
                        )}
                      </div>
                    </div>
                    <Field
                      label="Nome impresso no cartão"
                      value={cardHolderName}
                      onChange={setCardHolderName}
                      required={method === 'cartao'}
                      autoComplete="cc-name"
                    />
                    <div className="grid grid-cols-2 gap-4">
                      <Field
                        label="Validade (MM/AA)"
                        value={cardExpiry}
                        onChange={(v) => setCardExpiry(formatCardExpiry(v))}
                        required={method === 'cartao'}
                        placeholder="12/28"
                        autoComplete="cc-exp"
                      />
                      <Field
                        label="CVV"
                        value={cardCvv}
                        onChange={(v) => setCardCvv(v.replace(/\D/g, '').slice(0, 4))}
                        required={method === 'cartao'}
                        placeholder="123"
                        autoComplete="cc-csc"
                      />
                    </div>
                    <div>
                      <label className="mb-2 block text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
                        PARCELAS
                      </label>
                      <select
                        value={cardInstallments}
                        onChange={(e) => setCardInstallments(Number(e.target.value))}
                        className="w-full rounded-lg border bg-transparent px-4 py-2.5 text-sm outline-none"
                        style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
                      >
                        {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n} style={{ background: '#0a0a0a' }}>
                            {n}x de {formatBRL(installmentValue(total, n))}
                            {n === 1 ? ' à vista' : n >= INSTALLMENT_SURCHARGE_FROM ? ' com juros' : ' sem juros'}
                          </option>
                        ))}
                      </select>
                      {cardInstallments >= INSTALLMENT_SURCHARGE_FROM && (
                        <p className="mt-1.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                          Parcelamento em {cardInstallments}x tem acréscimo — total de {formatBRL(cardTotal)}.
                        </p>
                      )}
                    </div>
                    <p className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                      <Lock size={11} strokeWidth={2} />
                      Pagamento processado com segurança pela Rede — seus dados de cartão nunca ficam salvos aqui.
                    </p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {method === 'pix' && (
              <PaymentNote text={`Após confirmar, geramos o QR Code / código PIX copia-e-cola para pagamento — com 5% de desconto já aplicado (${formatBRL(total)}).`} />
            )}
          </section>

          <section className="flex flex-col gap-3">
            <SectionLabel>Frete</SectionLabel>

            {!zipCode && <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>Informe o CEP acima pra calcular o frete.</p>}

            {shippingLoading && (
              <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                Calculando frete...
              </p>
            )}

            {shippingMessage && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs" style={{ color: '#e88b8b' }}>
                  {shippingMessage}
                </p>
                <button
                  type="button"
                  onClick={() => lookupAddressAndShipping(zipCode)}
                  className="shrink-0 text-xs underline"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  Tentar novamente
                </button>
              </div>
            )}

            {shippingOptions && shippingOptions.length > 0 && (
              <div className="flex flex-col gap-2">
                {shippingOptions.map((opt) => (
                  <button
                    key={`${opt.company}-${opt.service}`}
                    type="button"
                    onClick={() => setSelectedShipping(opt)}
                    className="flex items-center justify-between rounded-lg border px-4 py-3 text-left text-sm transition"
                    style={{
                      borderColor: selectedShipping === opt ? 'var(--gold)' : 'var(--hairline)',
                      background: selectedShipping === opt ? 'var(--gold-wash)' : 'var(--carbon-2)',
                    }}
                  >
                    <div>
                      <div style={{ color: selectedShipping === opt ? 'var(--gold-bright)' : 'var(--ink)' }}>
                        {opt.company} {opt.service}
                      </div>
                      <div className="mt-0.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                        Até {opt.deliveryDays} dias úteis
                      </div>
                    </div>
                    <div className="tabular shrink-0 font-medium" style={{ color: 'var(--gold-bright)' }}>
                      {appliedCoupon?.freeShipping ? 'Grátis' : formatBRL(opt.price)}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

        </form>

        <div
          className="hidden lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:block lg:h-full lg:w-px"
          style={{ background: 'var(--hairline)' }}
        />

        <div
          className="mt-10 flex flex-col gap-3 rounded-xl border p-4 lg:sticky lg:top-28 lg:col-start-3 lg:row-start-1 lg:row-span-2 lg:mt-0"
          style={{ borderColor: 'var(--hairline)', background: 'var(--carbon-2)' }}
        >
          <h2 className="text-lg font-semibold" style={{ color: 'var(--ink)' }}>
            Resumo do pedido
          </h2>
          {items.map(({ line, product }) => (
            <div key={product.id} className="flex items-center gap-3">
              <div
                className="h-16 w-16 shrink-0 overflow-hidden rounded-lg"
                style={{ background: 'var(--carbon-1)' }}
              >
                {product.image_url && (
                  <img src={product.image_url} alt={product.name} className="h-full w-full object-cover" />
                )}
              </div>
              <div className="flex flex-1 items-center justify-between gap-3">
                <div>
                  <div className="text-sm" style={{ color: 'var(--ink)' }}>
                    {product.name}
                  </div>
                  <div className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                    {product.manufacturer} · {product.scale}
                    {line.withMotor && ' · com motor funcional'}
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setQuantity(product.id, line.quantity - 1)}
                      className="flex h-6 w-6 items-center justify-center rounded-full border text-xs"
                      style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
                    >
                      −
                    </button>
                    <span className="tabular text-sm" style={{ color: 'var(--ink)' }}>
                      {line.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuantity(product.id, line.quantity + 1)}
                      className="flex h-6 w-6 items-center justify-center rounded-full border text-xs"
                      style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      onClick={() => removeItem(product.id)}
                      className="ml-1 text-xs"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      remover
                    </button>
                  </div>
                </div>
                <div className="tabular shrink-0 text-sm font-medium" style={{ color: 'var(--gold-bright)' }}>
                  {formatBRLRounded(unitPriceWithMotor(product, Boolean(line.withMotor)) * line.quantity)}
                </div>
              </div>
            </div>
          ))}
          <div className="border-t pt-3" style={{ borderColor: 'var(--hairline)' }}>
            {clubCoupon && (
              <div
                className="mb-2 flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs"
                style={{ background: 'var(--gold-wash)', border: '1px solid var(--gold-dim)', color: 'var(--gold-bright)' }}
              >
                <span>
                  ✓ Benefício de clube <strong>{clubCoupon.code}</strong> aplicado — {clubCoupon.discountPct}% de desconto
                </span>
              </div>
            )}
            <label className="mb-2 block text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
              {clubCoupon ? 'TEM OUTRO CUPOM? ACUMULA COM O BENEFÍCIO ACIMA' : 'CUPOM DE DESCONTO'}
            </label>
            {appliedCoupon ? (
              <div
                className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs"
                style={{ background: 'rgba(143,206,143,0.1)', border: '1px solid rgba(143,206,143,0.3)', color: '#8fce8f' }}
              >
                <span>
                  ✓ Cupom <strong>{appliedCoupon.code}</strong> aplicado —{' '}
                  {appliedCoupon.additiveWithPix && method === 'pix'
                    ? `${appliedCoupon.discountPct + PIX_DISCOUNT * 100}% de desconto no Pix`
                    : `${appliedCoupon.discountPct}% de desconto`}
                </span>
                <button type="button" onClick={removeCoupon} className="underline" style={{ color: '#8fce8f' }}>
                  Remover
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  value={couponInput}
                  onChange={(e) => {
                    setCouponInput(e.target.value.toUpperCase())
                    if (couponStatus === 'invalid') setCouponStatus('idle')
                  }}
                  placeholder="Ex: GARAGEM8"
                  className="w-full rounded-lg border bg-transparent px-3 py-2 text-sm uppercase outline-none"
                  style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
                />
                <button
                  type="button"
                  onClick={applyCoupon}
                  disabled={couponStatus === 'checking' || !couponInput.trim()}
                  className="shrink-0 rounded-lg border px-4 py-2 text-xs font-medium disabled:opacity-50"
                  style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
                >
                  {couponStatus === 'checking' ? 'Validando...' : 'Aplicar'}
                </button>
              </div>
            )}
            {couponStatus === 'invalid' && (
              <p className="mt-2 text-xs" style={{ color: '#e88b8b' }}>
                {couponMessage || 'Cupom inválido, expirado ou esgotado.'}
              </p>
            )}
          </div>

          {selectedShipping && (
            <div className="flex items-center justify-between border-t pt-3 text-xs" style={{ borderColor: 'var(--hairline)', color: 'var(--ink-secondary)' }}>
              <span>
                Frete — {selectedShipping.company} {selectedShipping.service}
              </span>
              {appliedCoupon?.freeShipping ? (
                <span className="tabular font-medium" style={{ color: 'var(--gold-bright)' }}>
                  Grátis
                </span>
              ) : (
                <span className="tabular">{formatBRL(selectedShipping.price)}</span>
              )}
            </div>
          )}

          <div className="flex items-center justify-between border-t pt-3" style={{ borderColor: 'var(--hairline)' }}>
            <span className="text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
              {method === 'pix' ? 'TOTAL À VISTA NO PIX' : 'TOTAL'}
            </span>
            <div className="flex items-baseline gap-2">
              {method === 'cartao' && cardTotal !== total ? (
                <span className="tabular text-xs" style={{ color: 'var(--ink-muted)' }}>
                  {formatBRL(total)} + acréscimo
                </span>
              ) : (
                (method === 'pix' || appliedCoupon) && (
                  <span className="tabular text-xs line-through" style={{ color: 'var(--ink-muted)' }}>
                    {formatBRLRounded(subtotal)}
                  </span>
                )
              )}
              <span className="tabular text-lg font-semibold" style={{ color: 'var(--gold-bright)' }}>
                {formatBRL(method === 'cartao' ? cardTotal : total)}
              </span>
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-4 lg:col-start-1 lg:row-start-2 lg:mt-8">
          <TrustBadges />

          {error && (
            <div className="rounded-lg px-4 py-3 text-sm" style={{ background: 'rgba(208,59,59,0.12)', color: '#e88b8b' }}>
              <p>{error}</p>
              {needsBankConfirmation && (
                <button
                  type="button"
                  onClick={() => {
                    setMethod('pix')
                    setError(null)
                    setNeedsBankConfirmation(false)
                  }}
                  className="mt-3 rounded-full px-5 py-2 text-xs font-medium"
                  style={{ background: 'var(--gold)', color: '#0a0a0a' }}
                >
                  Pagar com Pix em vez disso
                </button>
              )}
            </div>
          )}

          <button
            type="submit"
            form="checkout-form"
            disabled={submitting}
            className="relative overflow-hidden rounded-full px-8 py-3 text-sm font-medium tracking-wide disabled:opacity-100"
            style={{ background: 'var(--gold)', color: '#0a0a0a' }}
          >
            {submitting && (
              // Preenchimento da esquerda pra direita: uma faixa escura
              // ancorada na direita encolhe, dando a sensação de progresso
              // enquanto o pedido é confirmado. Avança devagar (sem nunca
              // terminar sozinha) enquanto aguarda a resposta do servidor;
              // assim que ela chega, completa rápido e só troca de tela
              // 1s depois — a barra "chega" antes da própria página.
              <motion.span
                className="absolute inset-y-0 right-0"
                style={{ background: 'rgba(10,10,10,0.22)' }}
                initial={{ width: '100%' }}
                animate={{ width: fillComplete ? '0%' : '8%' }}
                transition={fillComplete ? { duration: 0.35, ease: 'easeInOut' } : { duration: 9, ease: 'easeOut' }}
              />
            )}
            <span className="relative z-10">
              {submitting
                ? 'Processando pedido...'
                : method === 'cartao'
                  ? `Pagar ${formatBRL(cardTotal)}`
                  : `Confirmar pedido — ${formatBRL(total)}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  )
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--gold)' }}>
      {children}
    </h2>
  )
}

function PaymentNote({ text }: { text: string }) {
  return (
    <p className="rounded-lg border px-4 py-3 text-xs" style={{ borderColor: 'var(--hairline)', color: 'var(--ink-muted)' }}>
      {text}
    </p>
  )
}

// Confere o dígito verificador de verdade (não só se tem 11 dígitos) —
// mesmo algoritmo replicado em rede-create-payment, que é quem de fato
// decide se aceita o pedido (nunca confia só na validação do navegador).
function isValidCPF(value: string): boolean {
  const d = value.replace(/\D/g, '')
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false
  const checkDigit = (base: string) => {
    let total = 0
    let factor = base.length + 1
    for (const char of base) total += Number(char) * factor--
    const rest = total % 11
    return rest < 2 ? 0 : 11 - rest
  }
  const d1 = checkDigit(d.slice(0, 9))
  const d2 = checkDigit(d.slice(0, 9) + d1)
  return d === d.slice(0, 9) + d1 + d2
}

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
  return value
    .replace(/\D/g, '')
    .slice(0, 19)
    .replace(/(\d{4})(?=\d)/g, '$1 ')
}

function formatCardExpiry(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 4)
  if (digits.length <= 2) return digits
  return `${digits.slice(0, 2)}/${digits.slice(2)}`
}

type CardBrand = 'visa' | 'mastercard' | 'amex' | 'elo' | 'hipercard' | 'diners'

// deteccao por faixa de BIN (primeiros digitos) — cobre as bandeiras mais
// comuns no Brasil; nao e uma lista exaustiva (Elo em especial tem
// dezenas de faixas), mas cobre o caso comum de dar um feedback visual
// enquanto a pessoa digita
function detectCardBrand(cardNumber: string): CardBrand | null {
  const digits = cardNumber.replace(/\D/g, '')
  if (!digits) return null

  if (/^4/.test(digits)) return 'visa'
  if (/^(5[1-5]|2(2[2-9][1-9]|2[3-9]\d|[3-6]\d{2}|7[01]\d|720))/.test(digits)) return 'mastercard'
  if (/^3[47]/.test(digits)) return 'amex'
  if (/^(606282|3841)/.test(digits)) return 'hipercard'
  if (/^(30[0-5]|3[68])/.test(digits)) return 'diners'
  if (/^(4011|4312|4389|4514|4573|4576|5041|5066|5067|509\d|6277|6362|6363|6504|6505|6506|6507|6509|6516|6550)/.test(digits)) {
    return 'elo'
  }
  return null
}

// desenhos simplificados das marcas, em vez de só um texto colorido —
// o da Mastercard em particular precisa dos dois círculos sobrepostos
// pra ser reconhecível, um selo de texto não lembra a marca de verdade
function CardBrandIcon({ brand }: { brand: CardBrand }) {
  if (brand === 'mastercard') {
    return (
      <svg width="38" height="24" viewBox="0 0 38 24" aria-label="Mastercard">
        <rect width="38" height="24" rx="4" fill="#fff" />
        <circle cx="15" cy="12" r="7" fill="#EB001B" />
        <circle cx="23" cy="12" r="7" fill="#F79E1B" />
        <path d="M19 6.5a7 7 0 0 1 0 11 7 7 0 0 1 0-11Z" fill="#FF5F00" />
      </svg>
    )
  }
  if (brand === 'visa') {
    return (
      <svg width="38" height="24" viewBox="0 0 38 24" aria-label="Visa">
        <rect width="38" height="24" rx="4" fill="#fff" />
        <text x="19" y="16.5" textAnchor="middle" fontStyle="italic" fontWeight="800" fontSize="11" fill="#1434CB" fontFamily="Arial, sans-serif">
          VISA
        </text>
      </svg>
    )
  }
  if (brand === 'amex') {
    return (
      <svg width="38" height="24" viewBox="0 0 38 24" aria-label="American Express">
        <rect width="38" height="24" rx="4" fill="#006FCF" />
        <text x="19" y="15.5" textAnchor="middle" fontWeight="700" fontSize="8" fill="#fff" fontFamily="Arial, sans-serif">
          AMEX
        </text>
      </svg>
    )
  }
  if (brand === 'elo') {
    return (
      <svg width="38" height="24" viewBox="0 0 38 24" aria-label="Elo">
        <rect width="38" height="24" rx="4" fill="#000" />
        <text x="19" y="15.5" textAnchor="middle" fontWeight="800" fontSize="10" fill="#FFCB05" fontFamily="Arial, sans-serif">
          elo
        </text>
      </svg>
    )
  }
  if (brand === 'hipercard') {
    return (
      <svg width="38" height="24" viewBox="0 0 38 24" aria-label="Hipercard">
        <rect width="38" height="24" rx="4" fill="#AF1F24" />
        <text x="19" y="15" textAnchor="middle" fontWeight="700" fontSize="6.5" fill="#fff" fontFamily="Arial, sans-serif">
          hipercard
        </text>
      </svg>
    )
  }
  return (
    <svg width="38" height="24" viewBox="0 0 38 24" aria-label="Diners Club">
      <rect width="38" height="24" rx="4" fill="#004A97" />
      <circle cx="19" cy="12" r="7" fill="none" stroke="#fff" strokeWidth="1.5" />
    </svg>
  )
}

const Field = forwardRef<
  HTMLInputElement,
  {
    label: string
    value: string
    onChange: (v: string) => void
    required?: boolean
    type?: string
    placeholder?: string
    hint?: string
    autoComplete?: string
  }
>(function Field({ label, value, onChange, required, type = 'text', placeholder, hint, autoComplete }, ref) {
  return (
    <div>
      <label className="mb-2 block text-xs tracking-widest" style={{ color: 'var(--ink-muted)' }}>
        {label.toUpperCase()}
      </label>
      <input
        ref={ref}
        required={required}
        type={type}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        className="w-full rounded-lg border bg-transparent px-4 py-2.5 text-sm outline-none"
        style={{ borderColor: 'var(--hairline)', color: 'var(--ink)' }}
      />
      {hint && (
        <p className="mt-1.5 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
          {hint}
        </p>
      )}
    </div>
  )
})
