// Cria uma cobrança na Rede/e.Rede (PIX ou cartão) e registra o pedido como
// uma venda "pendente" no Supabase. PV e client secret ficam só aqui
// (variáveis de ambiente da function), nunca no site.
//
// Diferenças importantes em relação ao mp-create-payment (Mercado Pago):
// - Não existe um componente tipo o Bricks pra tokenizar o cartão no
//   navegador do cliente — o número do cartão chega até aqui (o front manda
//   direto pra esta function, nunca fica salvo em lugar nenhum).
// - A Rede usa OAuth2 (client_credentials) em vez de um token fixo — o
//   access_token expira em 24 minutos, então pedimos um novo a cada request
//   em vez de tentar cachear entre invocações.
// - Boleto não existe aqui — não faz parte do negócio.
import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const REDE_PV = Deno.env.get('REDE_PV')!
const REDE_CLIENT_SECRET = Deno.env.get('REDE_CLIENT_SECRET')!
// 'sandbox' (padrão) ou 'production' — trocar só isso quando migrarmos pra valer
const REDE_ENV = Deno.env.get('REDE_ENV') ?? 'sandbox'
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

// PIX usa /v1/transactions (endpoint diferente do cartão, que é /v2) —
// confirmado visualmente no exemplo oficial do PDF da Rede ("QR Code
// request example", POST /v1/transactions) depois que o corpo já batia
// exatamente com a doc e mesmo assim dava erro 3076 batendo em /v2.
const REDE_URLS =
  REDE_ENV === 'production'
    ? {
        auth: 'https://api.userede.com.br/redelabs/oauth2/token',
        transactions: 'https://api.userede.com.br/erede/v2/transactions',
        pixTransactions: 'https://api.userede.com.br/erede/v1/transactions',
      }
    : {
        auth: 'https://rl7-sandbox-api.useredecloud.com.br/oauth2/token',
        transactions: 'https://sandbox-erede.useredecloud.com.br/v2/transactions',
        pixTransactions: 'https://sandbox-erede.useredecloud.com.br/v1/transactions',
      }

// --- E-mail transacional (Resend) ------------------------------------------
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')
const EMAIL_FROM = Deno.env.get('EMAIL_FROM') ?? 'Studio 18 <onboarding@resend.dev>'
const SITE_URL = Deno.env.get('SITE_URL') ?? 'https://studio18.vercel.app'

async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  if (!RESEND_API_KEY) {
    console.error('RESEND_API_KEY não configurada — e-mail não enviado.')
    return
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: EMAIL_FROM, to, subject, html }),
    })
    if (!res.ok) console.error('Falha ao enviar e-mail:', await res.text())
  } catch (err) {
    console.error('Erro ao enviar e-mail:', err)
  }
}

// E-mail em tabela (não div) com bgcolor explícito em cada célula — Outlook
// desktop (engine do Word) ignora/falha em aplicar background de CSS em
// <div> de forma consistente, o que fazia o fundo escuro "sumir" em
// pedaços e a mensagem chegar com listras pretas/brancas quebradas pra
// quem usa o Outlook no tema claro do Windows. Tabela com bgcolor (atributo
// HTML, não CSS) é o jeito confiável de garantir a mesma aparência em
// qualquer cliente de e-mail, independente do tema do sistema da pessoa —
// as meta tags de color-scheme reforçam isso nos clientes mais modernos.
function emailShell(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark light" />
    <meta name="supported-color-schemes" content="dark light" />
    <title>${title}</title>
  </head>
  <body style="margin:0;padding:0;background:#060606;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#060606" style="background:#060606;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0c0c0c" style="max-width:520px;background:#0c0c0c;border:1px solid #262626;border-radius:12px;">
            <tr>
              <td bgcolor="#0c0c0c" style="padding:20px 28px;border-bottom:1px solid #262626;background:#0c0c0c;">
                <img src="${SITE_URL}/logo-studio18.png" alt="Studio 18" height="28" style="height:28px;width:auto;display:block;" />
              </td>
            </tr>
            <tr>
              <td bgcolor="#0c0c0c" style="padding:28px;background:#0c0c0c;font-family:Helvetica,Arial,sans-serif;">
                <h1 style="margin:0 0 16px;font-size:20px;color:#f3f1ec;">${title}</h1>
                <div style="font-size:14px;line-height:1.6;color:#b7b3a9;">${bodyHtml}</div>
              </td>
            </tr>
            <tr>
              <td bgcolor="#0c0c0c" style="padding:20px 28px;border-top:1px solid #262626;background:#0c0c0c;font-size:12px;color:#7a766d;font-family:Helvetica,Arial,sans-serif;">
                Studio 18 — Do nosso Studio ao seu.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

type PaymentMethod = 'pix' | 'cartao'

// Desconto de 5% para pagamento à vista no PIX — mesmo valor usado no
// front-end (site/src/lib/pricing.ts).
const PIX_DISCOUNT = 0.05
function pixPrice(fullPrice: number): number {
  return Math.round(fullPrice * (1 - PIX_DISCOUNT) * 100) / 100
}

// De 1x a 6x não tem juros (fica por conta da loja). De 7x a 12x aplica
// juros compostos de 1,99% ao mês (padrão de varejo online) pela tabela
// Price — quanto mais parcelas, maior o total pago. Mesma regra e mesmos
// valores do front-end (site/src/lib/pricing.ts).
const INSTALLMENT_SURCHARGE_FROM = 7
const INSTALLMENT_MONTHLY_INTEREST_RATE = 0.0199
function installmentTotal(total: number, installments: number): number {
  if (installments < INSTALLMENT_SURCHARGE_FROM) return total
  const i = INSTALLMENT_MONTHLY_INTEREST_RATE
  const factor = (i * (1 + i) ** installments) / ((1 + i) ** installments - 1)
  const value = Math.round(total * factor * 100) / 100
  return Math.round(value * installments * 100) / 100
}

interface Address {
  zipCode: string
  streetName: string
  streetNumber: string
  complement?: string
  neighborhood: string
  city: string
  federalUnit: string
}

interface CheckoutItem {
  productId: string
  quantity: number
  withMotor?: boolean
}

interface CardInput {
  number: string
  holderName: string
  expirationMonth: number
  expirationYear: number
  securityCode: string
}

// dados do navegador do cliente, usados pelo 3DS 2.0 "frictionless" (o
// banco emissor decide se autentica em segundo plano sem pedir nada ao
// cliente) — sem isso o 3DS não tem como avaliar o risco da transação
interface DeviceFingerprint {
  colorDepth: number
  javaEnabled: boolean
  language: string
  screenHeight: number
  screenWidth: number
  timeZoneOffset: number
  userAgent: string
}

interface RequestBody {
  items: CheckoutItem[]
  customerName: string
  customerEmail: string
  customerCpf: string
  customerPhone: string
  paymentMethod: PaymentMethod
  // só para cartão — nunca fica salvo, só repassado pra Rede
  card?: CardInput
  device?: DeviceFingerprint
  installments?: number
  address: Address
  couponCode?: string
  // cupom do benefício de clube — campo à parte do cupom acima, pra somar
  // com ele em vez de competir pelo mesmo cupom (ver Checkout.tsx)
  clubCouponCode?: string
  shipping?: { id: number; service: string; company: string; price: number; deliveryDays: string }
  turnstileToken?: string | null
}

const TURNSTILE_SECRET_KEY = Deno.env.get('TURNSTILE_SECRET_KEY')

async function verifyTurnstile(token: string | null | undefined): Promise<boolean> {
  if (!TURNSTILE_SECRET_KEY) return true
  if (!token) {
    console.error('Turnstile: nenhum token recebido do navegador.')
    return false
  }
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: TURNSTILE_SECRET_KEY, response: token }),
    })
    const data = await res.json().catch(() => null)
    if (!data?.success) {
      console.error('Turnstile recusou o token:', JSON.stringify(data))
    }
    return Boolean(data?.success)
  } catch (err) {
    console.error('Turnstile: erro ao chamar siteverify:', err)
    return false
  }
}

// OAuth2 client_credentials — PV faz o papel de clientId, a chave de
// integração gerada no portal é o clientSecret. Token dura 24 minutos;
// como cada invocação da function é curta, pedimos um novo sempre (sem
// cache) em vez de arriscar usar um expirado.
async function getRedeAccessToken(): Promise<string> {
  const res = await fetch(REDE_URLS.auth, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${REDE_PV.trim()}:${REDE_CLIENT_SECRET.trim()}`)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.access_token) {
    console.error('Falha ao gerar access_token da Rede:', res.status, JSON.stringify(data))
    throw new Error('Não foi possível autenticar com a Rede.')
  }
  return data.access_token as string
}

// "00" = sucesso em qualquer transação da Rede (cartão ou pix)
function mapStatus(returnCode: string | undefined): string {
  return returnCode === '00' ? 'pago' : 'pendente'
}

// Confere o dígito verificador de verdade (não só se tem 11 dígitos) —
// mesmo algoritmo replicado no Checkout.tsx, mas aqui é quem de fato
// decide se aceita o pedido (nunca confia só na validação do navegador,
// que é só pra dar feedback mais rápido — alguém chamando a API direto
// passaria por cima dela). Foi um CPF aleatório (sem bater com nada) que
// motivou essa validação.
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

// Baixa automática de estoque no momento em que a venda vira "pago" — antes
// disso, nenhum ponto do sistema descontava o estoque de uma venda feita
// pelo site (só a venda manual cadastrada no painel dava baixa). Confere se
// já existe uma saída pra essa venda antes de inserir, pra nunca dar baixa
// duas vezes (ex: cartão aprovado na hora e, por algum motivo, esta function
// sendo chamada de novo pro mesmo pedido).
async function deductStockForSale(supabase: ReturnType<typeof createClient>, saleId: string): Promise<void> {
  const { data: existing } = await supabase
    .from('inventory_movements')
    .select('id')
    .eq('sale_id', saleId)
    .eq('type', 'saida')
    .limit(1)
  if (existing && existing.length > 0) return

  const { data: items } = await supabase.from('sale_items').select('product_id, quantity').eq('sale_id', saleId)
  if (!items || items.length === 0) return

  const productIds = [...new Set(items.map((i: any) => i.product_id))]
  const { data: products } = await supabase.from('products').select('id, cost_price_brl').in('id', productIds)

  const movements = items.map((i: any) => ({
    product_id: i.product_id,
    type: 'saida',
    quantity: i.quantity,
    unit_cost_brl: products?.find((p: any) => p.id === i.product_id)?.cost_price_brl ?? null,
    container_id: null,
    sale_id: saleId,
    notes: 'Baixa automática por venda confirmada',
    moved_at: new Date().toISOString(),
  }))
  const { error } = await supabase.from('inventory_movements').insert(movements)
  if (error) console.error(`Falha ao dar baixa de estoque da venda ${saleId}:`, error)
}

// Consome o cupom de benefício de clube só na confirmação do pagamento (ver
// comentário acima, onde o incremento normal é pulado pra esse tipo) —
// busca de novo pelo código em vez de reusar o objeto em memória porque
// também é chamada a partir do webhook do Pix (venda que nasceu "pendente"
// e confirma depois, sem ter o cupom já carregado no escopo).
async function redeemClubCouponOnPayment(supabase: ReturnType<typeof createClient>, couponCode: string | null): Promise<void> {
  if (!couponCode) return
  const { data: coupon } = await supabase
    .from('coupons')
    .select('id, uses_count, max_uses, kind')
    .ilike('code', couponCode)
    .maybeSingle()
  if (!coupon || coupon.kind !== 'club_reward') return
  if (coupon.max_uses !== null && coupon.uses_count >= coupon.max_uses) return
  await supabase.from('coupons').update({ uses_count: coupon.uses_count + 1 }).eq('id', coupon.id)
}

// Promoção de Natal com o Rogério Toys (ver migration 130): quem paga um
// pedido com o cupom ROGERIOTOYS20 desbloqueia o R1300GS50 (50% OFF na BMW
// R1300GS). Avisa por e-mail assim que o pagamento é confirmado — pro
// cartão (aprovação instantânea) isso roda aqui mesmo; pro PIX, o mesmo
// aviso roda no rede-pix-webhook, quando a confirmação chega depois.
const PARTNER_UNLOCK_SOURCE_CODE = 'ROGERIOTOYS20'
const PARTNER_UNLOCK_REWARD_CODE = 'R1300GS50'

async function sendPartnerUnlockEmailIfApplicable(
  couponCodeUsed: string | null,
  customerEmail: string,
  customerName: string,
  saleId: string,
): Promise<void> {
  if (!couponCodeUsed || couponCodeUsed.toUpperCase() !== PARTNER_UNLOCK_SOURCE_CODE) return
  await sendEmail(
    customerEmail,
    'Você desbloqueou 50% OFF na BMW R1300GS 🏍️',
    emailShell(
      'Cupom exclusivo desbloqueado!',
      `<p>Olá, ${customerName.split(' ')[0]}! Seu pedido <strong>#${saleId.slice(0, 8)}</strong>, feito com o cupom do Rogério Toys, acabou de ser confirmado.</p>
       <p>Isso te dá acesso a um benefício exclusivo: <strong style="color:#e6c778;">50% OFF na BMW R1300GS</strong>, usando o cupom abaixo no checkout (levando só ela no carrinho).</p>
       <div style="margin:20px 0;padding:16px;border:1px solid rgba(255,255,255,0.08);border-radius:8px;text-align:center;">
         <div style="font-size:12px;color:#7a766d;letter-spacing:0.05em;">SEU CUPOM</div>
         <div style="margin-top:4px;font-size:20px;color:#e6c778;font-family:monospace;letter-spacing:0.05em;">${PARTNER_UNLOCK_REWARD_CODE}</div>
       </div>
       <p>Válido até <strong>25/12/2026</strong> — unidades limitadas.</p>
       <p style="margin-top:20px;">
         <a href="${SITE_URL}/conta" style="color:#e6c778;">Aproveitar agora</a>
       </p>`,
    ),
  )
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    const body: RequestBody = await req.json()
    const {
      items,
      customerName,
      customerEmail,
      customerCpf,
      customerPhone,
      paymentMethod,
      card,
      device,
      installments,
      address,
      couponCode,
      clubCouponCode,
      shipping,
      turnstileToken,
    } = body

    if (!items?.length || !customerName || !customerEmail || !customerCpf || !customerPhone || !paymentMethod || !address) {
      return json({ error: 'Dados obrigatórios ausentes.' }, 400)
    }
    if (!isValidCPF(customerCpf)) {
      return json({ error: 'CPF inválido.' }, 400)
    }
    if (!shipping || !(shipping.price >= 0)) {
      return json({ error: 'Selecione uma opção de frete.' }, 400)
    }
    if (paymentMethod === 'cartao' && (!card?.number || !card.expirationMonth || !card.expirationYear || !card.securityCode)) {
      return json({ error: 'Dados do cartão incompletos.' }, 400)
    }
    // CVV com menos de 3 dígitos passa pela checagem de truthiness acima (ex:
    // "1" é verdadeiro) e só é recusado pela Rede lá na frente, com uma
    // mensagem genérica ("SecurityCode: Invalid parameter format.") que não
    // diz ao cliente qual campo errou — confirmado em log real de 3
    // tentativas canceladas de um cliente, uma delas por esse motivo exato.
    if (paymentMethod === 'cartao' && card && !/^\d{3,4}$/.test(card.securityCode)) {
      return json({ error: 'CVV inválido — confira os 3 ou 4 números do código de segurança do cartão.' }, 400)
    }
    if (!(await verifyTurnstile(turnstileToken))) {
      return json({ error: 'Não foi possível verificar que você não é um robô. Recarregue a página e tente de novo.' }, 403)
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    const { data: products, error: productsError } = await supabase
      .from('products')
      .select('id, sku, name, sale_price_brl, motor_product_id')
      .in('id', items.map((i) => i.productId))
    if (productsError || !products || products.length !== items.length) {
      return json({ error: 'Um ou mais produtos não foram encontrados.' }, 404)
    }

    const motorProductIds = items
      .map((i) => {
        if (!i.withMotor) return null
        return products.find((p) => p.id === i.productId)?.motor_product_id ?? null
      })
      .filter((id): id is string => Boolean(id))

    const { data: motorProducts } = motorProductIds.length
      ? await supabase.from('products').select('id, name, sale_price_brl').in('id', motorProductIds)
      : { data: [] as { id: string; name: string; sale_price_brl: number }[] }

    // Confere estoque ANTES de aceitar o pagamento — sem isso, nada impedia
    // vender mais unidades (do carro ou do motor) do que existe fisicamente.
    // É o caso real que descobriu esse buraco: cliente colocou 1 Land Rover
    // com motor funcional (tinha 1 no estoque) e depois clicou em "+1" pra
    // virar 2 unidades — o motor continuou marcado, mas nada recalculava se
    // ainda havia motor suficiente pras 2. Confiar só na checagem do
    // carrinho (que o navegador do cliente controla) não é suficiente; o
    // estoque real só pode ser validado aqui, contra o banco.
    const stockCheckIds = [...new Set([...items.map((i) => i.productId), ...motorProductIds])]
    const { data: stockRows } = await supabase
      .from('product_stock')
      .select('product_id, quantity_in_stock')
      .in('product_id', stockCheckIds)
    const stockById = new Map((stockRows ?? []).map((r) => [r.product_id, Number(r.quantity_in_stock)]))

    for (const i of items) {
      const product = products.find((p) => p.id === i.productId)!
      const available = stockById.get(product.id) ?? 0
      if (i.quantity > available) {
        return json(
          { error: `Estoque insuficiente para "${product.name}" (disponível: ${Math.max(0, available)}).` },
          409,
        )
      }
      if (i.withMotor && product.motor_product_id) {
        const motor = motorProducts?.find((m) => m.id === product.motor_product_id)
        const motorAvailable = stockById.get(product.motor_product_id) ?? 0
        if (motor && i.quantity > motorAvailable) {
          return json(
            { error: `Estoque insuficiente do motor funcional de "${product.name}" (disponível: ${Math.max(0, motorAvailable)}).` },
            409,
          )
        }
      }
    }

    const lineItems = items.map((i) => {
      const product = products.find((p) => p.id === i.productId)!
      const fullUnitPrice = Number(product.sale_price_brl)
      const unitPrice = paymentMethod === 'pix' ? pixPrice(fullUnitPrice) : fullUnitPrice
      return { product, quantity: i.quantity, unitPrice, fullUnitPrice }
    })

    for (const i of items) {
      if (!i.withMotor) continue
      const product = products.find((p) => p.id === i.productId)!
      if (!product.motor_product_id) continue
      const motor = motorProducts?.find((m) => m.id === product.motor_product_id)
      if (!motor) continue
      const fullUnitPrice = Number(motor.sale_price_brl)
      const unitPrice = paymentMethod === 'pix' ? pixPrice(fullUnitPrice) : fullUnitPrice
      lineItems.push({ product: motor, quantity: i.quantity, unitPrice, fullUnitPrice })
    }

    let appliedCoupon: { id: string; code: string; uses_count: number; kind: string; ownerUserId: string | null } | null = null
    let couponDiscountPct = 0
    let couponFreeShipping = false
    let couponAdditiveWithPix = false
    if (couponCode) {
      const { data: coupon } = await supabase
        .from('coupons')
        .select(
          'id, code, discount_pct, active, max_uses, uses_count, expires_at, kind, owner_user_id, free_shipping, additive_with_pix, requires_prior_coupon_code, restricted_to_sku',
        )
        .ilike('code', couponCode)
        .maybeSingle()

      // Elegibilidade/restrição reconferidas aqui — a validate_coupon() que o
      // front chama é só feedback de tela, quem decide de verdade (e cobra)
      // é este código. Mesma regra da função SQL (ver migration 130):
      // precisa de uma compra anterior PAGA com o cupom exigido, e/ou o
      // carrinho precisa ser só o SKU restrito.
      let eligible = true
      if (coupon?.requires_prior_coupon_code) {
        const { data: priorSale } = await supabase
          .from('sales')
          .select('id')
          .ilike('customer_contact', customerEmail)
          .ilike('coupon_code', coupon.requires_prior_coupon_code)
          .in('status', ['pago', 'enviado', 'entregue'])
          .limit(1)
          .maybeSingle()
        eligible = Boolean(priorSale)
      }
      if (eligible && coupon?.restricted_to_sku) {
        const cartSkus = new Set(items.map((i) => products.find((p) => p.id === i.productId)?.sku))
        eligible = cartSkus.size === 1 && cartSkus.has(coupon.restricted_to_sku)
      }

      const isValid =
        coupon &&
        // cupom de clube só entra pelo campo clubCouponCode (abaixo), com o
        // vínculo de dono conferido — nunca pelo campo de cupom normal
        coupon.kind !== 'club_reward' &&
        coupon.active &&
        (coupon.expires_at === null || new Date(coupon.expires_at) > new Date()) &&
        (coupon.max_uses === null || coupon.uses_count < coupon.max_uses) &&
        eligible
      if (isValid) {
        appliedCoupon = {
          id: coupon.id,
          code: coupon.code,
          uses_count: coupon.uses_count,
          kind: coupon.kind,
          ownerUserId: coupon.owner_user_id,
        }
        couponDiscountPct = Number(coupon.discount_pct)
        couponFreeShipping = Boolean(coupon.free_shipping)
        couponAdditiveWithPix = Boolean(coupon.additive_with_pix)
      }
    }

    // Benefício de clube — num campo à parte do cupom normal acima, pra
    // somar com ele em vez de ocupar o mesmo slot. Confere que o cupom
    // pertence mesmo ao cliente que está comprando (pelo e-mail da conta
    // dona do cupom), senão qualquer um que descobrisse o código de outra
    // pessoa conseguiria usar o benefício dela.
    let clubCoupon: { id: string; code: string; uses_count: number } | null = null
    let clubDiscountPct = 0
    if (clubCouponCode) {
      const { data: coupon } = await supabase
        .from('coupons')
        .select('id, code, discount_pct, active, max_uses, uses_count, expires_at, kind, owner_user_id')
        .ilike('code', clubCouponCode)
        .maybeSingle()
      let ownerEmailMatches = false
      if (coupon?.owner_user_id) {
        const { data: ownerUser } = await supabase.auth.admin.getUserById(coupon.owner_user_id)
        ownerEmailMatches = (ownerUser?.user?.email ?? '').toLowerCase() === customerEmail.toLowerCase()
      }
      const isValid =
        coupon &&
        coupon.kind === 'club_reward' &&
        ownerEmailMatches &&
        coupon.active &&
        (coupon.expires_at === null || new Date(coupon.expires_at) > new Date()) &&
        (coupon.max_uses === null || coupon.uses_count < coupon.max_uses)
      if (isValid) {
        clubCoupon = { id: coupon.id, code: coupon.code, uses_count: coupon.uses_count }
        clubDiscountPct = Number(coupon.discount_pct)
      }
    }
    const couponAndClubDiscountPct = couponDiscountPct + clubDiscountPct

    const fullTotalAmount = lineItems.reduce((t, li) => t + li.fullUnitPrice * li.quantity, 0)
    const pixAdjustedTotal = lineItems.reduce((t, li) => t + li.unitPrice * li.quantity, 0)
    // additive_with_pix é uma exceção pontual (hoje só a BLACKFRIDAY25): em
    // vez do cupom descontar em cima do preço já reduzido pelo Pix
    // (empilhamento multiplicativo padrão — 25% + 5% dá ~28,75%), soma os
    // dois percentuais e aplica uma vez só sobre o preço cheio, fechando
    // exatamente nos 30% anunciados. Só vale pagando no Pix — no cartão/
    // outros não tem o desconto do Pix pra somar, então o cupom age normal.
    const productsTotal =
      couponAdditiveWithPix && paymentMethod === 'pix' && couponAndClubDiscountPct > 0
        ? Math.round(fullTotalAmount * (1 - (couponAndClubDiscountPct + PIX_DISCOUNT * 100) / 100) * 100) / 100
        : couponAndClubDiscountPct > 0
          ? Math.round(pixAdjustedTotal * (1 - couponAndClubDiscountPct / 100) * 100) / 100
          : pixAdjustedTotal
    // Recalcula o frete no servidor em vez de confiar no preço que o
    // cliente mandou — o cupom de frete grátis (FUNDADORES40) zera o valor
    // cobrado aqui, mas o serviço/transportadora escolhido continua o
    // mesmo (precisa dele pra gerar a etiqueta de verdade depois); o custo
    // real pago à transportadora na hora de gerar a etiqueta não muda, só
    // o que o cliente paga.
    const shippingCost = couponFreeShipping ? 0 : Math.round(shipping.price * 100) / 100
    const baseAmountRaw = Math.round((productsTotal + shippingCost) * 100) / 100
    // Preço de produto sem centavos (decisão de pricing): o cliente paga de
    // fato um valor fechado no Pix/1x-6x — precisa bater exatamente com o
    // mesmo floor em Checkout.tsx, senão o botão mostra um valor e a
    // cobrança real sai outro. De 7x-12x o total ainda pode ter centavos —
    // é o juro de verdade sendo somado em cima do valor já fechado.
    // roundingAdjustment guarda os centavos cortados aqui pra entrarem como
    // desconto (ver discountAmount/couponOnlyDiscount abaixo) — sem isso o
    // painel de Vendas (que reconstrói o total a partir dos itens) ficava
    // uns centavos acima do que foi realmente cobrado.
    const baseAmount = Math.floor(baseAmountRaw)
    const roundingAdjustment = Math.round((baseAmountRaw - baseAmount) * 100) / 100
    // parcelas só existem no cartão — no PIX/outros o valor fica sem acréscimo
    const clampedInstallments = paymentMethod === 'cartao' ? Math.min(12, Math.max(1, Math.round(installments ?? 1))) : null
    const installmentFee = clampedInstallments
      ? Math.round((installmentTotal(baseAmount, clampedInstallments) - baseAmount) * 100) / 100
      : 0
    const totalAmount = Math.round((baseAmount + installmentFee) * 100) / 100
    const discountAmount = Math.round((fullTotalAmount - productsTotal) * 100) / 100 + roundingAdjustment
    // sale_items.unit_price_brl já sai com o desconto do PIX embutido (é o
    // preço de fato usado pra montar o item da venda) — sales.discount_brl
    // precisa guardar só a parte do CUPOM (+ o arredondamento do preço
    // fechado), senão o painel de Vendas (que calcula total = soma dos itens
    // - discount_brl) subtrai o desconto do PIX duas vezes: uma já embutida
    // no preço do item, outra aqui. Isso fazia o total mostrado no painel
    // vir sempre uns 5% abaixo do valor realmente cobrado do cliente
    // (confirmado com um pedido de teste real: cobrança certa de R$0,95,
    // painel mostrando R$0,90).
    const couponOnlyDiscount = Math.round((pixAdjustedTotal - productsTotal) * 100) / 100 + roundingAdjustment
    const description =
      lineItems.length === 1
        ? lineItems[0].product.name
        : `${lineItems.reduce((t, li) => t + li.quantity, 0)} itens — ${lineItems.map((li) => li.product.name).join(', ')}`.slice(0, 250)

    const { data: sale, error: saleError } = await supabase
      .from('sales')
      .insert({
        sale_date: new Date().toISOString(),
        channel: 'site',
        customer_name: customerName,
        customer_contact: customerEmail,
        customer_cpf: customerCpf.replace(/\D/g, ''),
        customer_phone: customerPhone.replace(/\D/g, ''),
        payment_method: paymentMethod,
        status: 'pendente',
        payment_provider: 'rede',
        shipping_cost_brl: shippingCost,
        shipping_service: `${shipping.company} ${shipping.service}`.trim(),
        shipping_service_id: String(shipping.id),
        shipping_days: shipping.deliveryDays,
        discount_brl: couponOnlyDiscount,
        installments: clampedInstallments,
        installment_fee_brl: installmentFee,
        notes: `Pedido feito pelo site — ${description}`,
        shipping_zip_code: address.zipCode.replace(/\D/g, ''),
        shipping_street_name: address.streetName,
        shipping_street_number: address.streetNumber,
        shipping_complement: address.complement || null,
        shipping_neighborhood: address.neighborhood,
        shipping_city: address.city,
        shipping_federal_unit: address.federalUnit,
        coupon_code: appliedCoupon?.code ?? null,
        club_coupon_code: clubCoupon?.code ?? null,
      })
      .select()
      .single()
    if (saleError || !sale) {
      console.error('Falha ao inserir venda:', saleError)
      return json({ error: 'Não foi possível registrar o pedido.' }, 500)
    }

    if (appliedCoupon) {
      // Cupom normal: consumido aqui, na criação do pedido (diferente do
      // benefício de clube, que só vale pra 1 compra com PAGAMENTO
      // CONFIRMADO — consumo adiado pro momento em que finalStatus vira
      // "pago" mais abaixo, ou pro webhook do Pix, se não aprovar na hora).
      await supabase.from('coupons').update({ uses_count: appliedCoupon.uses_count + 1 }).eq('id', appliedCoupon.id)

      if (appliedCoupon.kind === 'referral_code' && appliedCoupon.ownerUserId) {
        const REFERRAL_REWARD_PCT = 5
        const rewardCode = `OBRIGADO-${sale.id.replace(/-/g, '').slice(0, 6).toUpperCase()}`
        const { error: rewardError } = await supabase.from('coupons').insert({
          code: rewardCode,
          discount_pct: REFERRAL_REWARD_PCT,
          active: true,
          max_uses: 1,
          kind: 'referral_reward',
          owner_user_id: appliedCoupon.ownerUserId,
          source_referral_code: appliedCoupon.code,
        })
        if (rewardError) console.error('Falha ao gerar cupom de recompensa por indicação:', rewardError)
      }
    }

    await supabase.from('sale_items').insert(
      lineItems.map((li) => ({
        sale_id: sale.id,
        product_id: li.product.id,
        quantity: li.quantity,
        unit_price_brl: li.unitPrice,
        unit_cost_brl: 0,
      })),
    )

    // campo "reference" da Rede aceita só até 16 alfanuméricos — não cabe
    // um UUID inteiro, então usamos um recorte dele (só pra referência
    // legível; quem identifica a venda de fato é o nosso sale.id/tid)
    const shortReference = sale.id.replace(/-/g, '').slice(0, 16)
    const amountInCents = Math.round(totalAmount * 100)

    // O cartão (v2) usa OAuth2 — token Bearer obtido via client_credentials.
    // O PIX (v1) é uma API mais antiga da Rede que não fala OAuth2: o
    // suporte da Rede confirmou (chamado RITM7838124/RITM7845169) que o
    // endpoint v1 espera Basic base64(pv:chave de integração) direto no
    // header Authorization de cada chamada — era isso que gerava o erro
    // "authorization"/"pv inválido", porque estávamos mandando um Bearer
    // token (que não é um pv de verdade) pra um endpoint que não entende
    // OAuth2. .trim() nos dois valores como segurança extra contra espaço
    // ou quebra de linha invisível colados na hora de configurar a secret.
    const accessToken = paymentMethod === 'cartao' ? await getRedeAccessToken() : null
    const pixAuthHeader = `Basic ${btoa(`${REDE_PV.trim()}:${REDE_CLIENT_SECRET.trim()}`)}`

    let redeBody: Record<string, unknown>
    // corpo sem threeDSecure, usado como plano B se o banco pedir um
    // desafio de autenticação (returnCode 220) que ainda não sabemos tratar
    let cardFallbackBody: Record<string, unknown> | null = null
    // true assim que o banco pedir o desafio 3DS (220) e a gente repetir
    // sem ele — se essa segunda tentativa também for recusada, a causa
    // provável é a confirmação que faltou, não o cartão/limite em si.
    let needsBankConfirmation = false
    if (paymentMethod === 'pix') {
      const expiration = new Date(Date.now() + 30 * 60 * 1000) // QR Code válido por 30 minutos
      redeBody = {
        kind: 'pix',
        reference: shortReference,
        // no PIX o exemplo oficial da Rede manda "amount" como STRING
        // (diferente do cartão, que é numérico) — provavelmente a causa
        // real do erro "Expiration Date parameter missing": o corpo
        // inteiro falha a validação do schema deles e a mensagem que
        // sobra é sobre o próximo campo obrigatório, não sobre a causa
        amount: String(amountInCents),
        // campo correto é "dateTimeExpiration" (camelCase, sem espaço) —
        // confirmado pelo suporte da Rede (chamado sobre o returnCode
        // 370): o nome usado antes, "Date timeExpiration", chegava como
        // campo desconhecido pra API deles, então o dateTimeExpiration
        // real ficava null e a validação falhava
        qrCode: { dateTimeExpiration: expiration.toISOString().slice(0, 19) },
      }
    } else {
      // IP público do cliente — vem do header que a infra da Supabase
      // repassa; a Rede só aceita IPv4, então descarta qualquer IPv6
      const forwardedFor = req.headers.get('x-forwarded-for')
      const clientIp = forwardedFor
        ?.split(',')
        .map((ip) => ip.trim())
        .find((ip) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip))

      cardFallbackBody = {
        capture: true,
        kind: 'credit',
        reference: shortReference,
        amount: amountInCents,
        installments: clampedInstallments ?? 1,
        cardholderName: card!.holderName,
        cardNumber: card!.number,
        expirationMonth: card!.expirationMonth,
        expirationYear: card!.expirationYear,
        securityCode: card!.securityCode,
      }

      redeBody = {
        ...cardFallbackBody,
        // 3DS 2.0 "frictionless" — manda os dados do navegador pro banco
        // avaliar o risco em segundo plano, sem pedir nada ao cliente.
        // "onFailure: continue" só cobre o caso de a autenticação FALHAR —
        // quando o banco pede confirmação ativa (challenge, returnCode
        // "220") a Rede devolve isso como uma resposta separada, não como
        // falha, e some com a cobrança se a gente não completar o desafio.
        // Como ainda não temos a tela de challenge, detectamos esse caso
        // logo abaixo e refazemos a chamada sem 3DS pra não travar a compra.
        threeDSecure: {
          embedded: true,
          onFailure: 'continue',
          userAgent: device?.userAgent ?? req.headers.get('user-agent') ?? '',
          ipAddress: clientIp ?? '0.0.0.0',
          responseMode: 'event',
          device: {
            colorDepth: device?.colorDepth ?? 24,
            deviceType3ds: 'BROWSER',
            javaEnabled: device?.javaEnabled ?? false,
            language: device?.language ?? 'pt-BR',
            screenHeight: device?.screenHeight ?? 1080,
            screenWidth: device?.screenWidth ?? 1920,
            timeZoneOffset: device?.timeZoneOffset ?? -3,
          },
          billing: {
            address: `${address.streetName}, ${address.streetNumber}`,
            city: address.city,
            // a Rede exige o CEP com o traço (formato "12345-678", 9
            // caracteres) — confirmado no exemplo oficial do PDF; sem o
            // traço dá "PostalCode: Invalid parameter size" (fica com 8)
            postalcode: address.zipCode.replace(/\D/g, '').replace(/^(\d{5})(\d{3})$/, '$1-$2'),
            state: address.federalUnit,
            country: 'Brasil',
            emailAddress: customerEmail,
            phoneNumber: customerPhone.replace(/\D/g, ''),
          },
        },
        urls: [
          { kind: 'threeDSecureSuccess', url: `${SITE_URL}/checkout` },
          { kind: 'threeDSecureFailure', url: `${SITE_URL}/checkout` },
        ],
      }
    }

    const transactionsUrl = paymentMethod === 'pix' ? REDE_URLS.pixTransactions : REDE_URLS.transactions

    if (paymentMethod === 'pix') {
      console.log('Corpo enviado pra Rede (PIX):', JSON.stringify(redeBody))
    }

    let redeResponse = await fetch(transactionsUrl, {
      method: 'POST',
      headers: {
        Authorization: paymentMethod === 'pix' ? pixAuthHeader : `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(redeBody),
    })
    let payment = await redeResponse.json().catch(() => null)

    if (paymentMethod === 'pix') {
      console.log('Resposta da Rede (PIX):', redeResponse.status, JSON.stringify(payment))
    }

    // returnCode 220 = o banco pediu um desafio de autenticação (ex:
    // confirmar no app) e a Rede devolveu uma URL de redirecionamento —
    // não é uma recusa, mas como não temos a tela pra completar esse
    // desafio ainda, refazemos a cobrança sem 3DS pra não travar a compra
    // (perde o repasse de responsabilidade por fraude só nessa transação)
    if (paymentMethod === 'cartao' && payment?.returnCode === '220' && cardFallbackBody) {
      console.error('3DS pediu challenge (220) — repetindo sem 3DS:', JSON.stringify(payment))
      needsBankConfirmation = true
      redeResponse = await fetch(REDE_URLS.transactions, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(cardFallbackBody),
      })
      payment = await redeResponse.json().catch(() => null)
    }

    // Mensagem amigável pra quando a recusa provavelmente foi só por causa
    // da confirmação de 3DS que pulamos (needsBankConfirmation) — em vez do
    // texto cru da operadora, que não ajuda o cliente a entender o que
    // fazer. needsBankConfirmation vem junto na resposta pro front-end
    // oferecer "pagar com Pix" (que não passa por 3DS) na hora.
    const bankConfirmationMessage =
      'Seu banco pediu uma confirmação extra pra aprovar essa compra (comum em valores mais altos) e não conseguimos continuar sem ela. Dá uma olhada no app do seu banco — pode ter uma aprovação pendente aí. Se preferir, o Pix não passa por essa confirmação e costuma aprovar na hora.'

    if (!redeResponse.ok || !payment) {
      console.error('Falha na chamada à Rede:', redeResponse.status, JSON.stringify(payment))
      await supabase.from('sales').update({ status: 'cancelado', provider_status: 'error' }).eq('id', sale.id)
      return json(
        {
          error: needsBankConfirmation ? bankConfirmationMessage : (payment?.returnMessage ?? 'Falha ao criar pagamento na Rede.'),
          needsBankConfirmation,
        },
        502,
      )
    }

    // resposta da Rede: cartão tem "returnCode" na raiz; pix tem
    // "returnCode" na raiz também (referente à criação do QR Code — o
    // status de PAGAMENTO em si só chega depois, pelo webhook)
    const finalStatus = paymentMethod === 'pix' ? 'pendente' : mapStatus(payment.returnCode)

    if (paymentMethod === 'cartao' && payment.returnCode !== '00') {
      await supabase
        .from('sales')
        .update({ status: 'cancelado', provider_status: payment.returnCode, provider_payment_id: payment.tid ? String(payment.tid) : null })
        .eq('id', sale.id)
      return json(
        {
          error: needsBankConfirmation ? bankConfirmationMessage : (payment.returnMessage ?? 'Pagamento recusado pela operadora do cartão.'),
          needsBankConfirmation,
        },
        402,
      )
    }

    await supabase
      .from('sales')
      .update({
        provider_payment_id: payment.tid ? String(payment.tid) : null,
        provider_status: payment.returnCode ?? null,
        status: finalStatus,
      })
      .eq('id', sale.id)

    // Cartão aprova na hora — se já nasceu "pago", desconta o estoque já.
    // PIX nasce sempre "pendente" aqui; a baixa dele acontece no webhook ou
    // no polling, quando o pagamento é confirmado de verdade.
    if (finalStatus === 'pago') {
      await deductStockForSale(supabase, sale.id)
      await redeemClubCouponOnPayment(supabase, sale.club_coupon_code)
      await sendPartnerUnlockEmailIfApplicable(appliedCoupon?.code ?? null, customerEmail, customerName, sale.id)
    }

    const itemsListHtml = lineItems
      .map(
        (li) =>
          `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
            <span>${li.quantity}x ${li.product.name}</span>
            <span>R$ ${(li.unitPrice * li.quantity).toFixed(2).replace('.', ',')}</span>
          </div>`,
      )
      .join('')

    const discountLabel = [
      // Corrigido de "10%" fixo pro valor real da constante PIX_DISCOUNT
      // (5%) — rótulo errado não afetava a cobrança (só o texto do
      // e-mail), mas aproveitei que já estava mexendo aqui perto.
      paymentMethod === 'pix' ? `à vista no PIX (${PIX_DISCOUNT * 100}%)` : null,
      appliedCoupon ? `cupom ${appliedCoupon.code} (${couponDiscountPct}%)` : null,
      clubCoupon ? `benefício de clube ${clubCoupon.code} (${clubDiscountPct}%)` : null,
    ]
      .filter(Boolean)
      .join(' + ')
    const discountRowHtml =
      discountAmount > 0
        ? `<div style="display:flex;justify-content:space-between;padding:6px 0;color:#8fce8f;">
            <span>Desconto ${discountLabel}</span><span>-R$ ${discountAmount.toFixed(2).replace('.', ',')}</span>
          </div>`
        : ''
    const shippingRowHtml = `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
            <span>Frete — ${shipping.company} ${shipping.service}</span><span>${couponFreeShipping ? 'Grátis' : `R$ ${shippingCost.toFixed(2).replace('.', ',')}`}</span>
          </div>`
    const installmentFeeRowHtml =
      installmentFee > 0
        ? `<div style="display:flex;justify-content:space-between;padding:6px 0;">
            <span>Acréscimo parcelamento (${clampedInstallments}x)</span><span>R$ ${installmentFee.toFixed(2).replace('.', ',')}</span>
          </div>`
        : ''
    const installmentsLabel = clampedInstallments && clampedInstallments > 1 ? ` em ${clampedInstallments}x` : ''

    const paymentBlockHtml =
      paymentMethod === 'pix'
        ? '<p>Pague com o PIX Copia e Cola ou o QR Code que enviamos na tela de confirmação. Assim que o pagamento for identificado, você recebe um novo e-mail confirmando.</p>'
        : `<p style="color:#8fce8f;">Pagamento aprovado${installmentsLabel}! Seu pedido já está confirmado.</p>`

    await sendEmail(
      customerEmail,
      `Pedido recebido — Studio 18 #${sale.id.slice(0, 8)}`,
      emailShell(
        'Recebemos seu pedido!',
        `<p>Olá, ${customerName.split(' ')[0]}! Seu pedido <strong>#${sale.id.slice(0, 8)}</strong> foi registrado com sucesso.</p>
         <div style="margin:16px 0;">${itemsListHtml}${shippingRowHtml}${installmentFeeRowHtml}${discountRowHtml}</div>
         <div style="display:flex;justify-content:space-between;padding:10px 0;font-weight:700;color:#f3f1ec;">
           <span>Total</span><span>R$ ${totalAmount.toFixed(2).replace('.', ',')}</span>
         </div>
         ${paymentBlockHtml}
         <p style="margin-top:20px;">Entrega para: ${address.streetName}, ${address.streetNumber}${address.complement ? ` — ${address.complement}` : ''} — ${address.neighborhood}, ${address.city}/${address.federalUnit}</p>
         <p style="margin-top:24px;">
           <a href="${SITE_URL}/conta" style="color:#e6c778;">Acompanhe seu pedido a qualquer momento em Minha Conta</a>
         </p>`,
      ),
    )

    return json({
      orderId: sale.id,
      status: finalStatus,
      pix:
        paymentMethod === 'pix'
          ? {
              qrCode: payment.qrCodeResponse?.qrCodeData,
              qrCodeBase64: payment.qrCodeResponse?.qrCodeImage,
            }
          : undefined,
    })
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : 'Erro inesperado.' }, 500)
  }
})

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
