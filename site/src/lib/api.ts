import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import { mockCatalog } from '@/lib/mockCatalog'
import { mockBlogPosts } from '@/lib/mockBlog'
import type { BlogPost, CatalogProduct, CheckoutInput, ShippingOption } from '@/types/catalog'

export const isDemoMode = !isSupabaseConfigured

/**
 * Chama uma Edge Function e devolve o corpo já tipado. Quando a function
 * responde com status de erro (4xx/5xx), o supabase-js não expõe a
 * mensagem — só um "Edge Function returned a non-2xx status code" genérico
 * — então busca o JSON de verdade (com o campo "error" que as functions
 * sempre devolvem) direto da resposta antes de desistir.
 */
async function invokeEdgeFunction<T>(name: string, body: unknown): Promise<T> {
  const { data, error } = await supabase!.functions.invoke(name, { body: body as Record<string, unknown> })
  if (error) {
    const context = (error as { context?: Response }).context
    const parsed = await context?.clone().json().catch(() => null)
    throw new Error(parsed?.error || error.message)
  }
  if (data?.error) throw new Error(data.error)
  return data as T
}

// Última resposta do catálogo, guardada só em memória. Não substitui a busca
// (estoque e preço sempre são recarregados): serve pra Home e a página de
// produto já montarem com conteúdo no primeiro render ao navegar entre elas —
// sem isso a transição card → produto não teria a foto de destino na tela.
let catalogCache: CatalogProduct[] | null = null

export function peekCatalog(): CatalogProduct[] | null {
  return catalogCache
}

export function peekProduct(id: string): CatalogProduct | undefined {
  return catalogCache?.find((p) => p.id === id)
}

export async function getCatalog(): Promise<CatalogProduct[]> {
  if (supabase) {
    const { data, error } = await supabase.from('public_catalog').select('*').order('name')
    if (error) throw error
    catalogCache = (data as CatalogProduct[]).map((p) => ({ ...p, image_urls: p.image_urls ?? [] }))
    return catalogCache
  }
  catalogCache = mockCatalog
  return mockCatalog
}

export async function getProduct(id: string): Promise<CatalogProduct | undefined> {
  const catalog = await getCatalog()
  return catalog.find((p) => p.id === id)
}

export interface CreatePaymentResult {
  orderId: string
  status: string
  pix?: { qrCode?: string; qrCodeBase64?: string }
  error?: string
}

/**
 * Erro de pagamento recusado em que a causa provável foi o banco ter
 * pedido uma confirmação de 3DS que a gente pulou (ver rede-create-payment)
 * — carrega needsBankConfirmation pro checkout oferecer "pagar com Pix" em
 * vez de só mostrar o texto do erro.
 */
export class PaymentError extends Error {
  needsBankConfirmation: boolean
  constructor(message: string, needsBankConfirmation: boolean) {
    super(message)
    this.name = 'PaymentError'
    this.needsBankConfirmation = needsBankConfirmation
  }
}

/**
 * Cria a cobranca real na Rede via Supabase Edge Function (PV e chave de
 * integracao ficam so no servidor) e registra o pedido em Vendas com
 * status "pendente" ate a confirmacao do pagamento chegar pelo webhook
 * (pix) ou de forma sincrona (cartao).
 */
export async function createPayment(input: CheckoutInput): Promise<CreatePaymentResult> {
  if (supabase) {
    const { data, error } = await supabase.functions.invoke('rede-create-payment', { body: input as unknown as Record<string, unknown> })
    if (error) {
      const context = (error as { context?: Response }).context
      const parsed = await context?.clone().json().catch(() => null)
      throw new PaymentError(parsed?.error || error.message, Boolean(parsed?.needsBankConfirmation))
    }
    if (data?.error) throw new PaymentError(data.error, Boolean(data.needsBankConfirmation))
    return data as CreatePaymentResult
  }

  // Modo demonstracao: nao ha backend para processar o pagamento.
  await new Promise((resolve) => setTimeout(resolve, 600))
  return { orderId: `demo-${Date.now()}`, status: 'pendente' }
}

/**
 * Cota frete em tempo real (Melhor Envio) via Supabase Edge Function — o
 * token da API fica só no servidor. Retorna as opções ordenadas por preço,
 * ou uma mensagem quando não há nenhuma disponível para o CEP informado.
 */
export async function getShippingOptions(
  zipCode: string,
  items: { productId: string; quantity: number }[],
): Promise<{ options: ShippingOption[]; message?: string }> {
  if (supabase) {
    return invokeEdgeFunction<{ options: ShippingOption[]; message?: string }>('calculate-shipping', { zipCode, items })
  }

  // Modo demonstração: simula duas opções fixas.
  await new Promise((resolve) => setTimeout(resolve, 500))
  return {
    options: [
      { id: 1, service: 'PAC', company: 'Correios', price: 32.9, deliveryDays: '7' },
      { id: 2, service: 'SEDEX', company: 'Correios', price: 54.0, deliveryDays: '3' },
    ],
  }
}

export interface CouponValidation {
  valid: boolean
  discountPct: number
  freeShipping: boolean
  additiveWithPix: boolean
  message?: string | null
}

/**
 * Valida um cupom de desconto (parcerias com influenciadores) direto no
 * Postgres via função security definer — não expõe a lista de cupons
 * cadastrados, só se o código informado está válido agora e qual o
 * desconto. A cobrança real (Edge Function rede-create-payment) reconfere
 * o cupom no servidor antes de aplicar o desconto de verdade.
 */
export async function validateCoupon(code: string, customerEmail?: string, cartSkus?: string[]): Promise<CouponValidation> {
  if (!supabase) {
    // Modo demonstração: qualquer código de 4+ caracteres é aceito como
    // exemplo, para dar para testar a experiência sem backend.
    await new Promise((resolve) => setTimeout(resolve, 400))
    if (code.trim().length >= 4) return { valid: true, discountPct: 8, freeShipping: false, additiveWithPix: false }
    return { valid: false, discountPct: 0, freeShipping: false, additiveWithPix: false }
  }
  const { data, error } = await supabase.rpc('validate_coupon', {
    coupon_code: code,
    customer_email: customerEmail || null,
    cart_skus: cartSkus && cartSkus.length > 0 ? cartSkus : null,
  })
  if (error || !data || data.length === 0) return { valid: false, discountPct: 0, freeShipping: false, additiveWithPix: false }
  const row = data[0] as {
    valid: boolean
    discount_pct: number | null
    free_shipping?: boolean | null
    additive_with_pix?: boolean | null
    message?: string | null
  }
  return {
    valid: row.valid,
    discountPct: row.valid ? Number(row.discount_pct) : 0,
    freeShipping: row.valid ? Boolean(row.free_shipping) : false,
    additiveWithPix: row.valid ? Boolean(row.additive_with_pix) : false,
    message: row.message,
  }
}

export interface OrderStatus {
  id: string
  sale_date: string
  status: string
  shipping_city: string | null
  shipping_federal_unit: string | null
  shipping_tracking_code: string | null
  shipping_service: string | null
  product_names: string[]
}

/**
 * Consulta publica de status de pedido — o cliente precisa saber o numero
 * do pedido E o e-mail usado na compra, senao a function get_order_status
 * (Postgres, security definer) nao retorna nada.
 */
export async function getOrderStatus(orderId: string, email: string): Promise<OrderStatus | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('get_order_status', {
    order_id: orderId,
    buyer_email: email,
  })
  if (error || !data || data.length === 0) return null
  return data[0] as OrderStatus
}

/**
 * Consulta ATIVA do status de um PIX direto na Rede (em vez de só esperar
 * o webhook) — usada no polling da tela de "aguardando confirmação" no
 * checkout. Devolve o status atual do pedido (já atualizado no banco, se a
 * consulta detectar que foi pago).
 */
export async function checkPixStatus(orderId: string, email: string): Promise<{ status: string } | null> {
  if (!supabase) return null
  const { data, error } = await supabase.functions.invoke('check-pix-status', { body: { orderId, email } })
  if (error || data?.error) return null
  return data
}

export interface PartRequestInput {
  orderId: string
  productModel: string
  partDescription: string
  replacementType: 'impressao_3d' | 'original_fabricante'
  photoUrl?: string
}

/**
 * Envia a foto da peça faltante direto para o Storage do Supabase (bucket
 * publico "part-request-photos") e devolve a URL publica para ser salva
 * junto da solicitacao. Em modo demo, nao ha upload real.
 */
export async function uploadPartRequestPhoto(file: File): Promise<string> {
  if (!supabase) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    return URL.createObjectURL(file)
  }
  const ext = file.name.split('.').pop() ?? 'jpg'
  const path = `${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('part-request-photos').upload(path, file)
  if (error) throw error
  const { data } = supabase.storage.from('part-request-photos').getPublicUrl(path)
  return data.publicUrl
}

/**
 * Envia uma solicitacao de reposicao de peca faltante — exige o cliente
 * logado na área da conta, vinculada a um pedido real dele (orderId).
 * Sempre gratuito para o cliente — a Edge Function confere a posse do
 * pedido, registra em part_requests e dispara o e-mail de confirmacao.
 */
export async function submitPartRequest(input: PartRequestInput): Promise<{ requestId: string }> {
  if (supabase) {
    return invokeEdgeFunction<{ requestId: string }>('submit-part-request', input)
  }

  // Modo demonstracao: nao ha backend para registrar a solicitacao.
  await new Promise((resolve) => setTimeout(resolve, 600))
  return { requestId: `demo-${Date.now()}` }
}

/**
 * Envia a foto do set montado, anexada ao depoimento (opcional) — mesmo
 * esquema do uploadPartRequestPhoto, bucket público próprio.
 */
export async function uploadTestimonialPhoto(file: File): Promise<string> {
  if (!supabase) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    return URL.createObjectURL(file)
  }
  const ext = file.name.split('.').pop() ?? 'jpg'
  const path = `${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('testimonial-photos').upload(path, file)
  if (error) throw error
  const { data } = supabase.storage.from('testimonial-photos').getPublicUrl(path)
  return data.publicUrl
}

export interface TestimonialInput {
  saleId: string
  email: string
  customerName: string
  rating: number
  message: string
  photoUrl?: string
}

/**
 * Envia o depoimento do cliente (link mandado 5 dias após a entrega) — a
 * Edge Function confere se o e-mail bate com o pedido, grava como
 * "pendente" (só aparece no site depois de aprovado no painel) e credita o
 * bônus de 1000 pontos.
 */
export async function submitTestimonial(input: TestimonialInput): Promise<{ testimonialId: string }> {
  if (!supabase) {
    await new Promise((resolve) => setTimeout(resolve, 600))
    return { testimonialId: `demo-${Date.now()}` }
  }
  return invokeEdgeFunction<{ testimonialId: string }>('submit-testimonial', input)
}

export interface Testimonial {
  id: string
  customer_name: string
  rating: number
  message: string
  photo_url: string | null
  product_names: string[] | null
  created_at: string
}

/**
 * Depoimentos já aprovados pela equipe, pra seção "o que dizem" da home —
 * lê direto da tabela (a policy de select só libera status='aprovado' pra
 * quem não está logado no painel).
 */
export async function getApprovedTestimonials(): Promise<Testimonial[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('testimonials')
    .select('id, customer_name, rating, message, photo_url, product_names, created_at')
    .eq('status', 'aprovado')
    .order('created_at', { ascending: false })
  if (error) throw error
  return data as Testimonial[]
}

/**
 * Cadastra o cliente na lista de espera de reposição de um SKU esgotado.
 * Grava direto na tabela (sem Edge Function) — a policy de insert é aberta
 * para qualquer visitante, e o painel de gestão é quem consulta e avisa o
 * cliente manualmente quando o estoque volta.
 */
export async function joinRestockWaitlist(input: {
  productId: string
  customerName?: string
  customerEmail: string
}): Promise<void> {
  if (!supabase) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    return
  }
  const { error } = await supabase.from('restock_waitlist').insert({
    product_id: input.productId,
    customer_name: input.customerName || null,
    customer_email: input.customerEmail,
  })
  // Já estar na lista (violação da constraint unique) não é um erro para o
  // usuário — ele só confirma que já está cadastrado.
  if (error && error.code !== '23505') throw error
}

/**
 * Registra o e-mail de um lead (pop-up de boas-vindas) e manda o e-mail com
 * o cupom — por isso passa por uma Edge Function em vez de gravar direto na
 * tabela (diferente do joinRestockWaitlist): o pop-up promete na tela que o
 * cupom "também vai por e-mail", então precisa acontecer de verdade.
 */
export async function submitLead(email: string, source = 'popup_boas_vindas'): Promise<void> {
  if (!supabase) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    return
  }
  await invokeEdgeFunction<{ ok: true }>('submit-lead', { email, source })
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export async function sendChatMessage(messages: ChatMessage[], turnstileToken?: string | null): Promise<string> {
  if (!supabase) {
    return 'Modo demonstração: conecte o Supabase e a API da Anthropic para conversar com o assistente de verdade.'
  }
  const data = await invokeEdgeFunction<{ reply: string }>('site-chat', { messages, turnstileToken })
  return data.reply
}

export interface RecommendationPick {
  sku: string
  reason: string
}

/**
 * IA proprietária que sugere 1 a 3 sets do catálogo a partir de uma
 * descrição livre do cliente ("um carro esportivo italiano, pra exibir na
 * sala"). A Edge Function já valida que os SKUs retornados existem de
 * verdade no catálogo — aqui só repassa a lista.
 */
export async function recommendSets(query: string, turnstileToken?: string | null): Promise<RecommendationPick[]> {
  if (!supabase) {
    await new Promise((resolve) => setTimeout(resolve, 600))
    return []
  }
  const data = await invokeEdgeFunction<{ picks: RecommendationPick[] }>('recommend-sets', { query, turnstileToken })
  return data.picks ?? []
}

// ---------------------------------------------------------------------------
// Blog
// ---------------------------------------------------------------------------
export async function getBlogPosts(): Promise<BlogPost[]> {
  if (supabase) {
    const { data, error } = await supabase.from('public_blog_posts').select('*')
    if (error) throw error
    return data as BlogPost[]
  }
  return mockBlogPosts
}

export async function getBlogPost(slug: string): Promise<BlogPost | undefined> {
  const posts = await getBlogPosts()
  return posts.find((p) => p.slug === slug)
}

// ---------------------------------------------------------------------------
// Minha Conta — área logada do cliente (login por código, Supabase Auth)
// ---------------------------------------------------------------------------
export interface MyOrderItem {
  product_name: string
  quantity: number
  unit_price_brl: number
}

export interface MyOrder {
  id: string
  sale_date: string
  status: string
  payment_method: string | null
  shipping_city: string | null
  shipping_federal_unit: string | null
  shipping_zip_code: string | null
  shipping_street_name: string | null
  shipping_street_number: string | null
  shipping_complement: string | null
  shipping_neighborhood: string | null
  shipping_tracking_code: string | null
  shipping_service: string | null
  customer_name: string | null
  items: MyOrderItem[]
  has_testimonial: boolean
}

const demoOrders: MyOrder[] = [
  {
    id: 'demo-a1b2c3d4-0000-0000-0000-000000000001',
    sale_date: new Date(Date.now() - 6 * 86400000).toISOString(),
    status: 'enviado',
    payment_method: 'pix',
    shipping_city: 'São Paulo',
    shipping_federal_unit: 'SP',
    shipping_zip_code: '01310-100',
    shipping_street_name: 'Av. Paulista',
    shipping_street_number: '1000',
    shipping_complement: 'Apto 52',
    shipping_neighborhood: 'Bela Vista',
    shipping_tracking_code: 'OJ123456789BR',
    shipping_service: 'Correios SEDEX',
    customer_name: 'Cliente Demonstração',
    items: [{ product_name: 'Bugatti Tourbillon', quantity: 1, unit_price_brl: 1366.43 }],
    has_testimonial: false,
  },
  {
    id: 'demo-a1b2c3d4-0000-0000-0000-000000000002',
    sale_date: new Date(Date.now() - 32 * 86400000).toISOString(),
    status: 'entregue',
    payment_method: 'cartao',
    shipping_city: 'São Paulo',
    shipping_federal_unit: 'SP',
    shipping_zip_code: '01310-100',
    shipping_street_name: 'Av. Paulista',
    shipping_street_number: '1000',
    shipping_complement: 'Apto 52',
    shipping_neighborhood: 'Bela Vista',
    shipping_tracking_code: 'OJ987654321BR',
    shipping_service: 'Correios PAC',
    customer_name: 'Cliente Demonstração',
    items: [{ product_name: 'Ferrari Enzo', quantity: 1, unit_price_brl: 1491.03 }],
    has_testimonial: false,
  },
]

/**
 * Traz o histórico de pedidos do cliente logado — via função Postgres
 * security definer get_my_orders, que já confere que o e-mail bate com a
 * sessão (não é possível ver pedidos de outra pessoa).
 */
export async function getMyOrders(): Promise<MyOrder[]> {
  if (!supabase) return demoOrders
  const { data, error } = await supabase.rpc('get_my_orders')
  if (error) throw error
  return (data ?? []) as MyOrder[]
}

export interface MyPartRequest {
  id: string
  created_at: string
  product_model: string
  part_description: string
  replacement_type: 'impressao_3d' | 'original_fabricante'
  status: string
  photo_url: string | null
}

export async function getMyPartRequests(): Promise<MyPartRequest[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_my_part_requests')
  if (error) throw error
  return (data ?? []) as MyPartRequest[]
}

export interface MyWaitlistEntry {
  id: string
  product_id: string
  created_at: string
  notified: boolean
  product: { name: string; image_url: string | null } | null
}

export async function getMyWaitlist(): Promise<MyWaitlistEntry[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('restock_waitlist')
    .select('id, product_id, created_at, notified, product:products(name, image_url)')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as unknown as MyWaitlistEntry[]
}

export async function leaveWaitlist(id: string): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('restock_waitlist').delete().eq('id', id)
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Favoritos
// ---------------------------------------------------------------------------
export interface MyFavorite {
  id: string
  product_id: string
  created_at: string
  product: {
    id: string
    name: string
    sale_price_brl: number
    image_url: string | null
    manufacturer: string | null
    scale: string | null
    collection_tag: string | null
  } | null
}

export async function getFavorites(): Promise<MyFavorite[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('favorites')
    .select('id, product_id, created_at, product:products(id, name, sale_price_brl, image_url, manufacturer, scale, collection_tag)')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as unknown as MyFavorite[]
}

export async function addFavorite(productId: string): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('favorites').insert({ product_id: productId })
  // Já estar favoritado (violação da constraint unique) não é um erro real.
  if (error && error.code !== '23505') throw error
}

export async function removeFavorite(productId: string): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('favorites').delete().eq('product_id', productId)
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Indicação de amigos
// ---------------------------------------------------------------------------
export interface ReferralInfo {
  code: string
  discountPct: number
}

export interface MyRewardCoupon {
  id: string
  code: string
  discount_pct: number
  active: boolean
  uses_count: number
  max_uses: number | null
  created_at: string
}

/**
 * Retorna o código de indicação pessoal e permanente do cliente logado —
 * criado na primeira vez que ele abre a aba (função Postgres security
 * definer, já que o cliente comum não tem INSERT direto em `coupons`).
 */
export async function getReferralCode(): Promise<ReferralInfo> {
  if (!supabase) return { code: 'AMIGO-DEMO01', discountPct: 5 }
  const { data, error } = await supabase.rpc('get_or_create_referral_code')
  if (error) throw error
  const row = (data ?? [])[0] as { code: string; discount_pct: number } | undefined
  return { code: row?.code ?? '', discountPct: row ? Number(row.discount_pct) : 5 }
}

export async function getMyRewardCoupons(): Promise<MyRewardCoupon[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_my_reward_coupons')
  if (error) throw error
  return (data ?? []) as MyRewardCoupon[]
}

// ---------------------------------------------------------------------------
// Selos Digitais — pontos, clubes e ranking (direto na conta do site, sem
// depender do portal externo da BOB). Pontos de compra nunca são
// "creditados" manualmente em lugar nenhum: são sempre calculados ao vivo a
// partir do histórico de vendas pagas (ver migration 111), então todo mundo
// já aparece com a pontuação correta desde o primeiro dia, sem backfill.
// ---------------------------------------------------------------------------
export interface MyPoints {
  totalPoints: number
  rankPosition: number | null
  totalCollectors: number
  setsPoints: number
  testimonialPoints: number
}

export async function getMyPoints(): Promise<MyPoints> {
  if (!supabase) return { totalPoints: 12840, rankPosition: 7, totalCollectors: 80, setsPoints: 11840, testimonialPoints: 1000 }
  const { data, error } = await supabase.rpc('get_my_points')
  if (error) throw error
  const row = (data ?? [])[0] as
    | { total_points: number; rank_position: number | null; total_collectors: number; sets_points: number; testimonial_points: number }
    | undefined
  return {
    totalPoints: row ? Number(row.total_points) : 0,
    rankPosition: row?.rank_position != null ? Number(row.rank_position) : null,
    totalCollectors: row ? Number(row.total_collectors) : 0,
    setsPoints: row ? Number(row.sets_points) : 0,
    testimonialPoints: row ? Number(row.testimonial_points) : 0,
  }
}

export interface MyBadge {
  sku: string
  name: string
  points: number
  productId: string
}

export async function getMyBadges(): Promise<MyBadge[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_my_badges')
  if (error) throw error
  return ((data ?? []) as { sku: string; name: string; points: number; product_id: string }[]).map((r) => ({
    sku: r.sku,
    name: r.name,
    points: Number(r.points),
    productId: r.product_id,
  }))
}

export interface LeaderboardEntry {
  rankPosition: number
  displayName: string
  totalPoints: number
  isYou: boolean
  publicUserId: string | null
}

export async function getLeaderboard(limit = 10): Promise<LeaderboardEntry[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_leaderboard', { p_limit: limit })
  if (error) throw error
  return (
    (data ?? []) as { rank_position: number; display_name: string; total_points: number; is_you: boolean; public_user_id: string | null }[]
  ).map((r) => ({
    rankPosition: Number(r.rank_position),
    displayName: r.display_name,
    totalPoints: Number(r.total_points),
    isYou: r.is_you,
    publicUserId: r.public_user_id,
  }))
}

export interface BadgesPublicStats {
  totalPieces: number
  totalBadges: number
  totalCollectors: number
}

export async function getBadgesPublicStats(): Promise<BadgesPublicStats> {
  if (!supabase) return { totalPieces: 52000, totalBadges: 18, totalCollectors: 80 }
  const { data, error } = await supabase.rpc('get_badges_public_stats')
  if (error) throw error
  const row = (data ?? [])[0] as { total_pieces: number; total_badges: number; total_collectors: number } | undefined
  return {
    totalPieces: row ? Number(row.total_pieces) : 0,
    totalBadges: row ? Number(row.total_badges) : 0,
    totalCollectors: row ? Number(row.total_collectors) : 0,
  }
}

export interface ClubBenefit {
  code: string
  discountPct: number
  clubName: string
}

/**
 * Ativa (se ainda não tiver) e devolve o cupom do clube atual, sem nunca dar
 * erro — se o cliente ainda não tem clube, ou já usou o benefício desse
 * nível, simplesmente devolve null. Feita pra ser chamada sozinha, sem
 * nenhuma ação do cliente (ver Conta.tsx e Checkout.tsx).
 */
export async function ensureClubBenefit(): Promise<ClubBenefit | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('ensure_club_benefit')
  if (error) throw error
  const row = (data ?? [])[0] as { code: string; discount_pct: number; club_name: string } | undefined
  return row ? { code: row.code, discountPct: Number(row.discount_pct), clubName: row.club_name } : null
}

export interface NewClubMilestone {
  isNewClub: boolean
  clubName?: string
  discountPct?: number
}

/**
 * Confere (no banco, nunca no cliente) se essa é a primeira vez que a
 * pessoa está logada depois de cruzar a pontuação de algum clube — se for,
 * já dispara o e-mail de boas-vindas (ver Edge Function) e devolve os
 * dados pra comemorar na tela (confete). Sem efeito nenhum se não for a
 * primeira vez.
 */
export async function checkNewClubMilestone(): Promise<NewClubMilestone> {
  if (!supabase) return { isNewClub: false }
  return invokeEdgeFunction<NewClubMilestone>('send-club-welcome-email', {})
}

// ---------------------------------------------------------------------------
// Comunidade — fotos dos sets montados (aprovação da equipe antes de
// ficar público, mesmo padrão dos depoimentos), curtidas e perfil público
// opcional do colecionador (linkável a partir do ranking).
// ---------------------------------------------------------------------------
export async function getMyPublicProfileFlag(): Promise<boolean> {
  if (!supabase) return false
  const { data, error } = await supabase.from('customer_profiles').select('public_profile').maybeSingle()
  if (error) throw error
  return Boolean(data?.public_profile)
}

export async function setMyPublicProfile(value: boolean): Promise<void> {
  if (!supabase) return
  const { error } = await supabase
    .from('customer_profiles')
    .upsert({ public_profile: value, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
}

export interface MySetPhoto {
  id: string
  productId: string
  photoUrl: string
  status: 'pendente' | 'aprovado' | 'rejeitado'
  createdAt: string
}

export async function getMySetPhotos(): Promise<MySetPhoto[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_my_set_photos')
  if (error) throw error
  return ((data ?? []) as { id: string; product_id: string; photo_url: string; status: string; created_at: string }[]).map((r) => ({
    id: r.id,
    productId: r.product_id,
    photoUrl: r.photo_url,
    status: r.status as MySetPhoto['status'],
    createdAt: r.created_at,
  }))
}

/**
 * Sobe a foto pro bucket (nome aleatório — não precisa de significado,
 * só precisa ser único) e registra via submit_set_photo, que confere no
 * servidor se o cliente realmente comprou esse set antes de aceitar.
 */
export async function submitSetPhoto(productId: string, file: File): Promise<void> {
  if (!supabase) throw new Error('Modo demonstração: conecte o Supabase pra enviar fotos de verdade.')
  const ext = file.name.split('.').pop() || 'jpg'
  const path = `${crypto.randomUUID()}.${ext}`
  const { error: uploadError } = await supabase.storage.from('set-photos').upload(path, file)
  if (uploadError) throw uploadError
  const { data: pub } = supabase.storage.from('set-photos').getPublicUrl(path)
  const { error } = await supabase.rpc('submit_set_photo', { p_product_id: productId, p_photo_url: pub.publicUrl })
  if (error) throw error
}

export async function toggleSetPhotoLike(photoId: string): Promise<boolean> {
  if (!supabase) return false
  const { data, error } = await supabase.rpc('toggle_set_photo_like', { p_photo_id: photoId })
  if (error) throw error
  return Boolean(data)
}

export interface PublicProfile {
  displayName: string | null
  totalPoints: number
  isPublic: boolean
  rankPosition: number | null
}

export async function getPublicProfile(userId: string): Promise<PublicProfile> {
  if (!supabase) return { displayName: null, totalPoints: 0, isPublic: false, rankPosition: null }
  const { data, error } = await supabase.rpc('get_public_profile', { p_user_id: userId })
  if (error) throw error
  const row = (data ?? [])[0] as
    | { display_name: string | null; total_points: number; is_public: boolean; rank_position: number | null }
    | undefined
  return {
    displayName: row?.display_name ?? null,
    totalPoints: row ? Number(row.total_points) : 0,
    isPublic: Boolean(row?.is_public),
    rankPosition: row?.rank_position != null ? Number(row.rank_position) : null,
  }
}

export interface PublicBadge {
  sku: string
  name: string
  points: number
}

export async function getPublicProfileBadges(userId: string): Promise<PublicBadge[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_public_profile_badges', { p_user_id: userId })
  if (error) throw error
  return ((data ?? []) as { sku: string; name: string; points: number }[]).map((r) => ({ sku: r.sku, name: r.name, points: Number(r.points) }))
}

export interface PublicSetPhoto {
  id: string
  productId: string
  productName: string
  photoUrl: string
  likesCount: number
  likedByMe: boolean
  createdAt: string
}

export async function getPublicProfilePhotos(userId: string): Promise<PublicSetPhoto[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_public_profile_photos', { p_user_id: userId })
  if (error) throw error
  return (
    (data ?? []) as {
      id: string
      product_id: string
      product_name: string
      photo_url: string
      likes_count: number
      liked_by_me: boolean
      created_at: string
    }[]
  ).map((r) => ({
    id: r.id,
    productId: r.product_id,
    productName: r.product_name,
    photoUrl: r.photo_url,
    likesCount: Number(r.likes_count),
    likedByMe: r.liked_by_me,
    createdAt: r.created_at,
  }))
}

// ---------------------------------------------------------------------------
// Meus dados — perfil e endereços salvos
// ---------------------------------------------------------------------------
export interface MyProfile {
  fullName: string
  cpf: string
}

export async function getMyProfile(): Promise<MyProfile> {
  if (!supabase) return { fullName: 'Cliente Demonstração', cpf: '' }
  const { data, error } = await supabase.from('customer_profiles').select('full_name, cpf').maybeSingle()
  if (error) throw error
  return { fullName: data?.full_name ?? '', cpf: data?.cpf ?? '' }
}

export async function saveMyProfile(input: MyProfile): Promise<void> {
  if (!supabase) return
  const { error } = await supabase
    .from('customer_profiles')
    .upsert({ full_name: input.fullName || null, cpf: input.cpf || null, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
}

export interface MyAddress {
  id: string
  label: string | null
  zip_code: string
  street_name: string
  street_number: string
  complement: string | null
  neighborhood: string
  city: string
  federal_unit: string
  is_default: boolean
}

export async function getMyAddresses(): Promise<MyAddress[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('customer_addresses')
    .select('id, label, zip_code, street_name, street_number, complement, neighborhood, city, federal_unit, is_default')
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as MyAddress[]
}

export async function addMyAddress(input: Omit<MyAddress, 'id'>): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('customer_addresses').insert(input)
  if (error) throw error
}

export async function deleteMyAddress(id: string): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('customer_addresses').delete().eq('id', id)
  if (error) throw error
}

/**
 * Marca um endereço como padrão — limpa o padrão anterior antes, sem
 * precisar filtrar por cliente explicitamente (a RLS já garante que só
 * afeta os próprios endereços do usuário logado).
 */
export async function setDefaultAddress(id: string): Promise<void> {
  if (!supabase) return
  const { error: clearError } = await supabase.from('customer_addresses').update({ is_default: false }).eq('is_default', true)
  if (clearError) throw clearError
  const { error } = await supabase.from('customer_addresses').update({ is_default: true }).eq('id', id)
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Preferências de notificação
// ---------------------------------------------------------------------------
export interface NotificationPrefs {
  restockAlerts: boolean
  newsUpdates: boolean
}

export async function getMyNotificationPrefs(): Promise<NotificationPrefs> {
  if (!supabase) return { restockAlerts: true, newsUpdates: true }
  const { data, error } = await supabase.from('notification_preferences').select('restock_alerts, news_updates').maybeSingle()
  if (error) throw error
  return { restockAlerts: data?.restock_alerts ?? true, newsUpdates: data?.news_updates ?? true }
}

export async function saveMyNotificationPrefs(input: NotificationPrefs): Promise<void> {
  if (!supabase) return
  const { error } = await supabase
    .from('notification_preferences')
    .upsert(
      { restock_alerts: input.restockAlerts, news_updates: input.newsUpdates, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    )
  if (error) throw error
}

export interface DeliveredState {
  federalUnit: string
  cities: string[]
}

const DEMO_DELIVERED_STATES: DeliveredState[] = [
  { federalUnit: 'SP', cities: ['São Paulo', 'Campinas', 'Santos'] },
  { federalUnit: 'RJ', cities: ['Rio de Janeiro', 'Niterói'] },
  { federalUnit: 'MG', cities: ['Belo Horizonte'] },
  { federalUnit: 'PR', cities: ['Curitiba'] },
  { federalUnit: 'RS', cities: ['Porto Alegre'] },
  { federalUnit: 'SC', cities: ['Florianópolis'] },
  { federalUnit: 'BA', cities: ['Salvador'] },
  { federalUnit: 'DF', cities: ['Brasília'] },
]

/**
 * Estados (UF) e cidades onde já houve pelo menos uma entrega de verdade —
 * usado na seção "Contribuindo com coleções em X estados do Brasil" da
 * home (mapa + card de cidades no hover). Lê direto de uma function
 * pública (get_delivered_states) que só expõe estado/cidade, nunca nome
 * de cliente ou endereço completo.
 */
export async function getDeliveredStates(): Promise<DeliveredState[]> {
  if (!supabase) return DEMO_DELIVERED_STATES
  const { data, error } = await supabase.rpc('get_delivered_states')
  if (error) throw error
  return (data as { federal_unit: string; cities: string[] | null }[]).map((r) => ({
    federalUnit: r.federal_unit,
    cities: r.cities ?? [],
  }))
}

// ---------------------------------------------------------------------------
// Portal de crédito de atacado (ver migration 131) — parceiros como o
// Rildo/Apex Quadros, que compram um volume grande pagando um valor fixo
// de uma vez (cartão parcelado) e depois vão escolhendo sets que abatem
// desse saldo, sem passar pelo checkout normal do site. Tudo autenticado
// só pelo token do link (sem conta/login), por isso cada função recebe o
// accessToken explicitamente.
// ---------------------------------------------------------------------------

export interface PartnerCreditSummary {
  partnerName: string
  totalGrantedBrl: number
  discountPct: number
  installments: number
  balanceRemainingBrl: number
  charged: boolean
}

export async function getPartnerCreditSummary(accessToken: string): Promise<PartnerCreditSummary | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('get_partner_credit_summary', { p_access_token: accessToken })
  if (error || !data || data.length === 0) return null
  const row = data[0] as {
    partner_name: string
    total_granted_brl: number
    discount_pct: number
    installments: number
    balance_remaining_brl: number
    charged: boolean
  }
  return {
    partnerName: row.partner_name,
    totalGrantedBrl: Number(row.total_granted_brl),
    discountPct: Number(row.discount_pct),
    installments: Number(row.installments),
    balanceRemainingBrl: Number(row.balance_remaining_brl),
    charged: Boolean(row.charged),
  }
}

export interface PartnerCatalogItem {
  productId: string
  sku: string
  name: string
  category: string
  imageUrl: string | null
  fullPriceBrl: number
  discountedPriceBrl: number
  quantityInStock: number
  quantityIncoming: number
  nearestEta: string | null
}

export async function getPartnerCatalog(accessToken: string): Promise<PartnerCatalogItem[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_partner_catalog', { p_access_token: accessToken })
  if (error || !data) return []
  return (
    data as {
      product_id: string
      sku: string
      name: string
      category: string
      image_url: string | null
      full_price_brl: number
      discounted_price_brl: number
      quantity_in_stock: number
      quantity_incoming: number
      nearest_eta: string | null
    }[]
  ).map((row) => ({
    productId: row.product_id,
    sku: row.sku,
    name: row.name,
    category: row.category,
    imageUrl: row.image_url,
    fullPriceBrl: Number(row.full_price_brl),
    discountedPriceBrl: Number(row.discounted_price_brl),
    quantityInStock: Number(row.quantity_in_stock),
    quantityIncoming: Number(row.quantity_incoming),
    nearestEta: row.nearest_eta,
  }))
}

export interface PartnerActivityItem {
  kind: 'pedido' | 'reserva'
  productName: string
  quantity: number
  unitPriceBrl: number
  status: string
  createdAt: string
}

export async function getPartnerActivity(accessToken: string): Promise<PartnerActivityItem[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_partner_activity', { p_access_token: accessToken })
  if (error || !data) return []
  return (
    data as { kind: 'pedido' | 'reserva'; product_name: string; quantity: number; unit_price_brl: number; status: string; created_at: string }[]
  ).map((row) => ({
    kind: row.kind,
    productName: row.product_name,
    quantity: Number(row.quantity),
    unitPriceBrl: Number(row.unit_price_brl),
    status: row.status,
    createdAt: row.created_at,
  }))
}

export async function redeemPartnerCredit(
  accessToken: string,
  productId: string,
  quantity: number,
): Promise<{ kind: 'pedido' | 'reserva'; newBalanceBrl: number }> {
  if (!supabase) throw new Error('Indisponível em modo demonstração.')
  const { data, error } = await supabase.rpc('redeem_partner_credit', {
    p_access_token: accessToken,
    p_product_id: productId,
    p_quantity: quantity,
  })
  if (error) throw new Error(error.message)
  const row = (data as { kind: 'pedido' | 'reserva'; new_balance_brl: number }[])[0]
  return { kind: row.kind, newBalanceBrl: Number(row.new_balance_brl) }
}

export interface ChargePartnerCreditInput {
  accessToken: string
  customerName: string
  customerCpf: string
  customerPhone: string
  customerEmail: string
  address: { streetName: string; streetNumber: string; city: string; federalUnit: string; zipCode: string }
  card: { number: string; holderName: string; expirationMonth: number; expirationYear: number; securityCode: string }
}

export async function chargePartnerCredit(input: ChargePartnerCreditInput): Promise<{ ok: true; saleId: string }> {
  if (!supabase) throw new Error('Indisponível em modo demonstração.')
  return invokeEdgeFunction<{ ok: true; saleId: string }>('charge-partner-credit', input)
}
