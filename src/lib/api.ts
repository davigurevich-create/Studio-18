import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import { makeTable, newId } from '@/lib/localStore'
import {
  DEMO_MARKET_RATES,
  seedAuditLog,
  seedBlogPosts,
  seedContainers,
  seedCoupons,
  seedExpenses,
  seedMovements,
  seedPartnerNews,
  seedPartnerNewsComments,
  seedPartRequests,
  seedProducts,
  seedRestockWaitlist,
  seedSaleItems,
  seedSales,
  seedSocialContentIdeas,
} from '@/lib/mockData'
import type {
  AuditAction,
  AuditLogEntry,
  BlogPost,
  Container,
  CustomerClubOverview,
  Coupon,
  Expense,
  InventoryMovement,
  Lead,
  MarketRates,
  PartnerNews,
  PartnerNewsComment,
  PartRequest,
  PartRequestStatus,
  PointsLedgerEntry,
  Product,
  ProductStock,
  RestockWaitlistEntry,
  Sale,
  SaleItem,
  SocialContentIdea,
  SocialContentStatus,
  Testimonial,
  TestimonialStatus,
  SetPhotoModeration,
  SetPhotoStatus,
} from '@/types/domain'

const productsTable = makeTable<Product>('products', seedProducts)
const containersTable = makeTable<Container>('containers', seedContainers)
const movementsTable = makeTable<InventoryMovement>('movements', seedMovements)
const salesTable = makeTable<Sale>('sales', seedSales)
const saleItemsTable = makeTable<SaleItem>('sale_items', seedSaleItems)
const expensesTable = makeTable<Expense>('expenses', seedExpenses)
const couponsTable = makeTable<Coupon>('coupons', seedCoupons)
const blogPostsTable = makeTable<BlogPost>('blog_posts', seedBlogPosts)
const partRequestsTable = makeTable<PartRequest>('part_requests', seedPartRequests)
const restockWaitlistTable = makeTable<RestockWaitlistEntry>('restock_waitlist', seedRestockWaitlist)
const leadsTable = makeTable<Lead>('leads', [])
const testimonialsTable = makeTable<Testimonial>('testimonials', [])
const pointsLedgerTable = makeTable<PointsLedgerEntry>('customer_points_ledger', [])
const socialContentIdeasTable = makeTable<SocialContentIdea>('social_content_ideas', seedSocialContentIdeas)
const auditLogTable = makeTable<AuditLogEntry>('audit_log', seedAuditLog)
const partnerNewsTable = makeTable<PartnerNews>('partner_news', seedPartnerNews)
const partnerNewsCommentsTable = makeTable<PartnerNewsComment>('partner_news_comments', seedPartnerNewsComments)

/** True when reading from the local demo store instead of Supabase. */
export const isDemoMode = !isSupabaseConfigured

// ---------------------------------------------------------------------------
// Log de auditoria — registra quem fez o quê e quando. Nunca derruba a
// operação principal se o registro falhar (só loga o erro no console).
// ---------------------------------------------------------------------------
async function logAudit(action: AuditAction, entity: string, entityId: string | null, summary: string): Promise<void> {
  try {
    if (supabase) {
      const { data } = await supabase.auth.getUser()
      const actorEmail = data.user?.email ?? 'desconhecido'
      const { error } = await supabase
        .from('audit_log')
        .insert({ actor_email: actorEmail, action, entity, entity_id: entityId, summary })
      if (error) throw error
      return
    }
    auditLogTable.insert({
      id: newId(),
      created_at: new Date().toISOString(),
      actor_email: 'demo@studio18',
      action,
      entity,
      entity_id: entityId,
      summary,
    })
  } catch (err) {
    console.error('Falha ao registrar log de auditoria:', err)
  }
}

export async function getAuditLog(): Promise<AuditLogEntry[]> {
  if (supabase) {
    const { data, error } = await supabase.from('audit_log').select('*').order('created_at', { ascending: false })
    if (error) throw error
    return data as AuditLogEntry[]
  }
  return [...auditLogTable.all()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------
export async function getProducts(): Promise<Product[]> {
  if (supabase) {
    const { data, error } = await supabase.from('products').select('*').order('name')
    if (error) throw error
    return data as Product[]
  }
  return productsTable.all()
}

export async function createProduct(input: Omit<Product, 'id' | 'created_at'>): Promise<Product> {
  let created: Product
  if (supabase) {
    const { data, error } = await supabase.from('products').insert(input).select().single()
    if (error) throw error
    created = data as Product
  } else {
    created = productsTable.insert({ ...input, id: newId(), created_at: new Date().toISOString() })
  }
  await logAudit('criar', 'produto', created.id, `Cadastrou o produto ${input.sku} — ${input.name}`)
  return created
}

export async function updateProduct(id: string, patch: Partial<Product>, summary: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('products').update(patch).eq('id', id)
    if (error) throw error
  } else {
    productsTable.update(id, patch)
  }
  await logAudit('editar', 'produto', id, summary)
}

// ---------------------------------------------------------------------------
// Stock (derived: entradas - saidas por produto)
// ---------------------------------------------------------------------------
export async function getStock(): Promise<ProductStock[]> {
  if (supabase) {
    // get_product_stock() (não a view direto) — só devolve algo se
    // is_staff(), ver migration 125.
    const { data, error } = await supabase.rpc('get_product_stock')
    if (error) throw error
    return data as ProductStock[]
  }
  const products = productsTable.all()
  const movements = movementsTable.all()
  return products.map((p) => {
    const qty = movements
      .filter((m) => m.product_id === p.id)
      .reduce((sum, m) => {
        if (m.type === 'entrada' || m.type === 'ajuste') return sum + m.quantity
        if (m.type === 'saida') return sum - m.quantity
        return sum
      }, 0)
    return {
      product_id: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category,
      manufacturer: p.manufacturer ?? null,
      min_stock_alert: p.min_stock_alert,
      cost_price_brl: p.cost_price_brl,
      sale_price_brl: p.sale_price_brl,
      length_cm: p.length_cm ?? null,
      height_cm: p.height_cm ?? null,
      width_cm: p.width_cm ?? null,
      quantity_in_stock: qty,
      piece_count: p.piece_count ?? null,
      ncm: p.ncm ?? null,
    }
  })
}

// ---------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------
export async function getContainers(): Promise<Container[]> {
  if (supabase) {
    const { data, error } = await supabase.from('containers').select('*').order('eta_date')
    if (error) throw error
    return data as Container[]
  }
  return containersTable.all()
}

export async function createContainer(input: Omit<Container, 'id' | 'created_at'>): Promise<Container> {
  let created: Container
  if (supabase) {
    const { data, error } = await supabase.from('containers').insert(input).select().single()
    if (error) throw error
    created = data as Container
  } else {
    created = containersTable.insert({ ...input, id: newId(), created_at: new Date().toISOString() })
  }
  await logAudit('criar', 'container', created.id, `Criou o container ${input.code} (origem: ${input.origin})`)
  return created
}

export async function updateContainer(id: string, patch: Partial<Container>, summary: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('containers').update(patch).eq('id', id)
    if (error) throw error
  } else {
    containersTable.update(id, patch)
  }
  await logAudit('editar', 'container', id, summary)
}

// ---------------------------------------------------------------------------
// Inventory movements
// ---------------------------------------------------------------------------
export async function getMovements(): Promise<InventoryMovement[]> {
  if (supabase) {
    const { data, error } = await supabase
      .from('inventory_movements')
      .select('*')
      .order('moved_at', { ascending: false })
    if (error) throw error
    return data as InventoryMovement[]
  }
  return [...movementsTable.all()].sort((a, b) => b.moved_at.localeCompare(a.moved_at))
}

export async function addMovement(
  input: Omit<InventoryMovement, 'id' | 'created_at'>,
  productLabel: string,
): Promise<InventoryMovement> {
  let created: InventoryMovement
  if (supabase) {
    const { data, error } = await supabase.from('inventory_movements').insert(input).select().single()
    if (error) throw error
    created = data as InventoryMovement
  } else {
    created = movementsTable.insert({ ...input, id: newId(), created_at: new Date().toISOString() })
  }
  const typeLabel = input.type === 'entrada' ? 'Entrada' : input.type === 'saida' ? 'Saída' : 'Ajuste'
  const reasonSuffix =
    input.reason === 'investimento_influencer'
      ? ` — investimento com influencer${input.influencer_name ? ` (${input.influencer_name})` : ''}`
      : ''
  await logAudit(
    'criar',
    'movimentacao',
    created.id,
    `${typeLabel} de ${input.quantity} unidade(s) — ${productLabel}${reasonSuffix}`,
  )
  return created
}

// ---------------------------------------------------------------------------
// Sales (+ items, + stock deduction via movements)
// ---------------------------------------------------------------------------
export interface NewSaleItemInput {
  product_id: string
  quantity: number
  unit_price_brl: number
  unit_cost_brl: number
}

export async function getSales(): Promise<Sale[]> {
  if (supabase) {
    const { data, error } = await supabase.from('sales').select('*').order('sale_date', { ascending: false })
    if (error) throw error
    return data as Sale[]
  }
  return [...salesTable.all()].sort((a, b) => b.sale_date.localeCompare(a.sale_date))
}

export async function getSaleItems(saleId?: string): Promise<SaleItem[]> {
  if (supabase) {
    let query = supabase.from('sale_items').select('*')
    if (saleId) query = query.eq('sale_id', saleId)
    const { data, error } = await query
    if (error) throw error
    return data as SaleItem[]
  }
  const items = saleItemsTable.all()
  return saleId ? items.filter((i) => i.sale_id === saleId) : items
}

export async function createSale(
  sale: Omit<Sale, 'id' | 'created_at'>,
  items: NewSaleItemInput[],
): Promise<Sale> {
  const created = await createSaleInternal(sale, items)
  await logAudit(
    'criar',
    'venda',
    created.id,
    `Registrou venda pelo canal ${sale.channel} para ${sale.customer_name ?? 'cliente não informado'}`,
  )
  return created
}

async function createSaleInternal(
  sale: Omit<Sale, 'id' | 'created_at'>,
  items: NewSaleItemInput[],
): Promise<Sale> {
  if (supabase) {
    const { data: createdSale, error: saleError } = await supabase
      .from('sales')
      .insert(sale)
      .select()
      .single()
    if (saleError) throw saleError

    const itemsPayload = items.map((i) => ({ ...i, sale_id: createdSale.id }))
    const { error: itemsError } = await supabase.from('sale_items').insert(itemsPayload)
    if (itemsError) throw itemsError

    const movementsPayload = items.map((i) => ({
      product_id: i.product_id,
      type: 'saida' as const,
      quantity: i.quantity,
      unit_cost_brl: i.unit_cost_brl,
      container_id: null,
      sale_id: createdSale.id,
      notes: 'Baixa automatica por venda',
      moved_at: sale.sale_date,
    }))
    const { error: movError } = await supabase.from('inventory_movements').insert(movementsPayload)
    if (movError) throw movError

    return createdSale as Sale
  }

  const createdSale = salesTable.insert({ ...sale, id: newId(), created_at: new Date().toISOString() })
  for (const item of items) {
    saleItemsTable.insert({ ...item, id: newId(), sale_id: createdSale.id })
    movementsTable.insert({
      id: newId(),
      product_id: item.product_id,
      type: 'saida',
      quantity: item.quantity,
      unit_cost_brl: item.unit_cost_brl,
      container_id: null,
      sale_id: createdSale.id,
      notes: 'Baixa automatica por venda',
      reason: null,
      influencer_name: null,
      moved_at: sale.sale_date,
      created_at: new Date().toISOString(),
    })
  }
  return createdSale
}

export async function updateSaleStatus(id: string, status: Sale['status'], previousStatus: Sale['status']): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('sales').update({ status }).eq('id', id)
    if (error) throw error
  } else {
    salesTable.update(id, { status })
  }
  await logAudit('editar', 'venda', id, `Alterou status da venda de "${previousStatus}" para "${status}"`)
}

/**
 * Corrige os dados do cliente num pedido já feito (nome, e-mail/contato,
 * CPF, telefone) — útil quando a nota fiscal ou a etiqueta rejeitam por
 * dado errado/digitado errado no checkout (ex: CPF inválido) e o cliente
 * já confirmou o valor certo por outro canal.
 */
export async function updateCustomerInfo(
  id: string,
  patch: { customer_name: string | null; customer_contact: string | null; customer_cpf: string | null; customer_phone: string | null },
): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('sales').update(patch).eq('id', id)
    if (error) throw error
  } else {
    salesTable.update(id, patch)
  }
  await logAudit('editar', 'venda', id, 'Corrigiu os dados do cliente (nome/contato/CPF/telefone)')
}

/**
 * Compra e gera a etiqueta de envio de um pedido pago via Melhor Envio —
 * gasta saldo real da carteira, por isso só é chamado quando a equipe
 * clica no botão "Gerar etiqueta" (nunca automaticamente).
 */
export async function generateShippingLabel(
  saleId: string,
): Promise<{ labelUrl: string | null; trackingCode: string | null; alreadyGenerated?: boolean }> {
  if (!supabase) throw new Error('Conecte o Supabase para gerar etiquetas de envio.')
  const { data, error } = await supabase.functions.invoke('generate-shipping-label', { body: { saleId } })
  if (error) {
    // O supabase-js não expõe a mensagem de erro real quando a function
    // responde com status 4xx/5xx (só um "non-2xx status code" genérico) —
    // busca o JSON de verdade (com o campo "error") direto da resposta.
    const context = (error as { context?: Response }).context
    const parsed = await context?.clone().json().catch(() => null)
    throw new Error(parsed?.error || error.message)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

/**
 * Emite a NF-e (modelo 55) de um pedido pago via Focus NFe — só é chamado
 * quando a equipe clica no botão "Emitir nota" (nunca automaticamente).
 */
export async function emitInvoice(
  saleId: string,
): Promise<{ status: string; invoiceKey: string | null; pdfUrl: string | null; error?: string | null }> {
  if (!supabase) throw new Error('Conecte o Supabase para emitir nota fiscal.')
  const { data, error } = await supabase.functions.invoke('emit-invoice', { body: { saleId } })
  if (error) {
    const context = (error as { context?: Response }).context
    const parsed = await context?.clone().json().catch(() => null)
    throw new Error(parsed?.error || error.message)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

/**
 * Cancela uma NF-e já autorizada via Focus NFe — só é chamado quando a
 * equipe clica no botão "Cancelar nota" (nunca automaticamente). A SEFAZ
 * exige uma justificativa com pelo menos 15 caracteres.
 */
export async function cancelInvoice(saleId: string, justificativa: string): Promise<{ status: string }> {
  if (!supabase) throw new Error('Conecte o Supabase para cancelar nota fiscal.')
  const { data, error } = await supabase.functions.invoke('cancel-invoice', { body: { saleId, justificativa } })
  if (error) {
    const context = (error as { context?: Response }).context
    const parsed = await context?.clone().json().catch(() => null)
    throw new Error(parsed?.error || error.message)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------
export async function getExpenses(): Promise<Expense[]> {
  if (supabase) {
    const { data, error } = await supabase.from('expenses').select('*').order('expense_date', { ascending: false })
    if (error) throw error
    return data as Expense[]
  }
  return [...expensesTable.all()].sort((a, b) => b.expense_date.localeCompare(a.expense_date))
}

export async function addExpense(input: Omit<Expense, 'id' | 'created_at'>): Promise<Expense> {
  let created: Expense
  if (supabase) {
    const { data, error } = await supabase.from('expenses').insert(input).select().single()
    if (error) throw error
    created = data as Expense
  } else {
    created = expensesTable.insert({ ...input, id: newId(), created_at: new Date().toISOString() })
  }
  await logAudit(
    'criar',
    'despesa',
    created.id,
    `Registrou despesa de ${input.category}: R$ ${input.amount_brl.toFixed(2)} — ${input.description}`,
  )
  return created
}

export async function deleteExpense(id: string, description: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('expenses').delete().eq('id', id)
    if (error) throw error
  } else {
    expensesTable.remove(id)
  }
  await logAudit('excluir', 'despesa', id, `Excluiu a despesa: "${description}"`)
}

// ---------------------------------------------------------------------------
// Coupons — cupons de desconto para parcerias com influenciadores. A
// validação real no checkout do site passa pela função Postgres
// validate_coupon (e é reconferida no servidor ao fechar o pedido); aqui é
// só o CRUD usado pelo painel de gestão.
// ---------------------------------------------------------------------------
export async function getCoupons(): Promise<Coupon[]> {
  if (supabase) {
    const { data, error } = await supabase.from('coupons').select('*').order('created_at', { ascending: false })
    if (error) throw error
    return data as Coupon[]
  }
  return [...couponsTable.all()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export async function addCoupon(
  input: Omit<Coupon, 'id' | 'created_at' | 'uses_count'>,
): Promise<Coupon> {
  let created: Coupon
  const payload = { ...input, code: input.code.trim().toUpperCase() }
  if (supabase) {
    const { data, error } = await supabase.from('coupons').insert({ ...payload, uses_count: 0 }).select().single()
    if (error) throw error
    created = data as Coupon
  } else {
    created = couponsTable.insert({ ...payload, uses_count: 0, id: newId(), created_at: new Date().toISOString() })
  }
  await logAudit(
    'criar',
    'cupom',
    created.id,
    `Criou o cupom "${created.code}" (${created.discount_pct}% de desconto)${created.influencer_name ? ` — ${created.influencer_name}` : ''}`,
  )
  return created
}

export async function setCouponActive(id: string, code: string, active: boolean): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('coupons').update({ active }).eq('id', id)
    if (error) throw error
  } else {
    couponsTable.update(id, { active })
  }
  await logAudit('editar', 'cupom', id, `${active ? 'Reativou' : 'Desativou'} o cupom "${code}"`)
}

export async function deleteCoupon(id: string, code: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('coupons').delete().eq('id', id)
    if (error) throw error
  } else {
    couponsTable.remove(id)
  }
  await logAudit('excluir', 'cupom', id, `Excluiu o cupom "${code}"`)
}

// ---------------------------------------------------------------------------
// Blog
// ---------------------------------------------------------------------------
/**
 * Envia a imagem de capa direto para o Storage do Supabase (bucket público
 * "blog-covers") e devolve a URL pública — evita depender de um host de
 * imagens externo. Em modo demo, usa uma URL local temporária.
 */
export async function uploadBlogCoverImage(file: File): Promise<string> {
  if (!supabase) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    return URL.createObjectURL(file)
  }
  const ext = file.name.split('.').pop() ?? 'jpg'
  const path = `${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('blog-covers').upload(path, file)
  if (error) throw error
  const { data } = supabase.storage.from('blog-covers').getPublicUrl(path)
  return data.publicUrl
}

export async function getBlogPosts(): Promise<BlogPost[]> {
  if (supabase) {
    const { data, error } = await supabase.from('blog_posts').select('*').order('created_at', { ascending: false })
    if (error) throw error
    return data as BlogPost[]
  }
  return [...blogPostsTable.all()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export type NewBlogPostInput = Omit<BlogPost, 'id' | 'created_at' | 'updated_at'>

export async function createBlogPost(input: NewBlogPostInput): Promise<BlogPost> {
  const now = new Date().toISOString()
  let created: BlogPost
  if (supabase) {
    const { data, error } = await supabase.from('blog_posts').insert(input).select().single()
    if (error) throw error
    created = data as BlogPost
  } else {
    created = blogPostsTable.insert({ ...input, id: newId(), created_at: now, updated_at: now })
  }
  await logAudit('criar', 'post_blog', created.id, `Criou o post "${input.title}"${input.published ? ' (publicado)' : ' (rascunho)'}`)
  return created
}

export async function updateBlogPost(id: string, patch: Partial<NewBlogPostInput>, summary: string): Promise<void> {
  const payload = { ...patch, updated_at: new Date().toISOString() }
  if (supabase) {
    const { error } = await supabase.from('blog_posts').update(payload).eq('id', id)
    if (error) throw error
  } else {
    blogPostsTable.update(id, payload)
  }
  await logAudit('editar', 'post_blog', id, summary)
}

export async function deleteBlogPost(id: string, title: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('blog_posts').delete().eq('id', id)
    if (error) throw error
  } else {
    blogPostsTable.remove(id)
  }
  await logAudit('excluir', 'post_blog', id, `Excluiu o post "${title}"`)
}

// ---------------------------------------------------------------------------
// Solicitações de peças faltantes
// ---------------------------------------------------------------------------
export async function getPartRequests(): Promise<PartRequest[]> {
  if (supabase) {
    const { data, error } = await supabase.from('part_requests').select('*').order('created_at', { ascending: false })
    if (error) throw error
    return data as PartRequest[]
  }
  return [...partRequestsTable.all()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export async function updatePartRequestStatus(
  id: string,
  status: PartRequestStatus,
  previousStatus: PartRequestStatus,
): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('part_requests').update({ status }).eq('id', id)
    if (error) throw error
  } else {
    partRequestsTable.update(id, { status })
  }
  await logAudit(
    'editar',
    'solicitacao_peca',
    id,
    `Alterou status da solicitação de peça de "${previousStatus}" para "${status}"`,
  )
}

export async function updatePartRequestNotes(id: string, admin_notes: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('part_requests').update({ admin_notes }).eq('id', id)
    if (error) throw error
  } else {
    partRequestsTable.update(id, { admin_notes })
  }
  await logAudit('editar', 'solicitacao_peca', id, `Atualizou notas internas: "${admin_notes}"`)
}

// ---------------------------------------------------------------------------
// Lista de espera de reposição — o site grava direto (sem Edge Function),
// o painel só le e marca como avisado quando o time contata o cliente.
// ---------------------------------------------------------------------------
export async function getRestockWaitlist(): Promise<RestockWaitlistEntry[]> {
  if (supabase) {
    const { data, error } = await supabase
      .from('restock_waitlist')
      .select('*')
      .order('created_at', { ascending: false })
    if (error) throw error
    return data as RestockWaitlistEntry[]
  }
  return [...restockWaitlistTable.all()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export async function sendRestockNotification(waitlistEntryId: string): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.functions.invoke('notify-restock', { body: { waitlistEntryId } })
  if (error) throw error
}

export async function markRestockWaitlistNotified(id: string, notified: boolean): Promise<void> {
  const patch = { notified, notified_at: notified ? new Date().toISOString() : null }
  if (supabase) {
    const { error } = await supabase.from('restock_waitlist').update(patch).eq('id', id)
    if (error) throw error
  } else {
    restockWaitlistTable.update(id, patch)
  }
  await logAudit('editar', 'lista_espera', id, notified ? 'Marcou cliente como avisado da reposição' : 'Desmarcou aviso de reposição')
}

// ---------------------------------------------------------------------------
// Leads — e-mails coletados pelo pop-up de boas-vindas do site (mesmo
// esquema de leitura da lista de espera: o site grava direto, sem Edge
// Function, o painel só lê).
// ---------------------------------------------------------------------------
export async function getLeads(): Promise<Lead[]> {
  if (supabase) {
    const { data, error } = await supabase.from('leads').select('*').order('created_at', { ascending: false })
    if (error) throw error
    return data as Lead[]
  }
  return [...leadsTable.all()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

/**
 * Dispara a campanha de Black Friday pros leads. Sem `testEmail` nem
 * `confirm`, só devolve quantos leads ainda não receberam (pra confirmar
 * antes de disparar de verdade). Com `confirm: true`, manda pra todo mundo
 * pendente de verdade.
 */
export async function sendBlackFridayCampaign(
  opts: { testEmail?: string; confirm?: boolean; variant?: 'first' | 'lastdays' } = {},
): Promise<{ pending?: number; sent?: number; failed?: number; sentTest?: boolean }> {
  if (!supabase) throw new Error('Conecte o Supabase para disparar a campanha de verdade.')
  const { data, error } = await supabase.functions.invoke('send-blackfriday-campaign', { body: opts })
  if (error) {
    const context = (error as { context?: Response }).context
    const parsed = await context?.clone().json().catch(() => null)
    throw new Error(parsed?.error || error.message)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

// ---------------------------------------------------------------------------
// Depoimentos — coletados pelo site 5 dias após a entrega (ver
// request-testimonials e submit-testimonial). Moderação aqui: só depois de
// "aprovado" o depoimento aparece na seção "o que dizem" do site.
// ---------------------------------------------------------------------------
export async function getTestimonials(): Promise<Testimonial[]> {
  if (supabase) {
    const { data, error } = await supabase.from('testimonials').select('*').order('created_at', { ascending: false })
    if (error) throw error
    return data as Testimonial[]
  }
  return [...testimonialsTable.all()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export async function updateTestimonialStatus(id: string, status: TestimonialStatus, previousStatus: TestimonialStatus): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('testimonials').update({ status }).eq('id', id)
    if (error) throw error
  } else {
    testimonialsTable.update(id, { status })
  }
  await logAudit('editar', 'depoimento', id, `Alterou status do depoimento de "${previousStatus}" para "${status}"`)
}

export async function updateTestimonialMessage(id: string, message: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('testimonials').update({ message }).eq('id', id)
    if (error) throw error
  } else {
    testimonialsTable.update(id, { message })
  }
  await logAudit('editar', 'depoimento', id, 'Corrigiu o texto do depoimento antes de publicar')
}

// ---------------------------------------------------------------------------
// Pontos — hoje essa tabela só guarda bônus avulsos (o de depoimento é
// creditado sozinho no envio, ver submit-testimonial) e ajustes manuais;
// pontos de COMPRA nunca passam por aqui, são sempre calculados ao vivo a
// partir do histórico de vendas pagas (ver get_my_points/get_my_badges no
// site). Isso aqui é só a lista pra equipe acompanhar o extrato.
// ---------------------------------------------------------------------------
export async function getPointsLedger(): Promise<PointsLedgerEntry[]> {
  if (supabase) {
    const { data, error } = await supabase
      .from('customer_points_ledger')
      .select('*')
      .order('created_at', { ascending: false })
    if (error) throw error
    return data as PointsLedgerEntry[]
  }
  return [...pointsLedgerTable.all()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

// ---------------------------------------------------------------------------
// Fotos de sets da comunidade — fila de aprovação (mesmo fluxo dos
// depoimentos: cliente envia na própria conta, só aparece pra outros
// colecionadores depois de aprovado aqui).
// ---------------------------------------------------------------------------
export async function getSetPhotosForModeration(): Promise<SetPhotoModeration[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_set_photos_for_moderation')
  if (error) throw error
  return (data ?? []) as SetPhotoModeration[]
}

export async function updateSetPhotoStatus(id: string, status: SetPhotoStatus): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('set_photos').update({ status }).eq('id', id)
  if (error) throw error
  await logAudit('editar', 'foto_set', id, `Alterou status da foto do set para "${status}"`)
}

// ---------------------------------------------------------------------------
// Social Media — motor de conteúdo (sugestões de posts/vídeos para
// Instagram e TikTok), uso interno da equipe apenas.
// ---------------------------------------------------------------------------
export async function getSocialContentIdeas(): Promise<SocialContentIdea[]> {
  if (supabase) {
    const { data, error } = await supabase
      .from('social_content_ideas')
      .select('*')
      .order('created_at', { ascending: false })
    if (error) throw error
    return data as SocialContentIdea[]
  }
  return [...socialContentIdeasTable.all()].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export type NewSocialContentIdeaInput = Omit<SocialContentIdea, 'id' | 'created_at'>

export async function createSocialContentIdea(input: NewSocialContentIdeaInput): Promise<SocialContentIdea> {
  let created: SocialContentIdea
  if (supabase) {
    const { data, error } = await supabase.from('social_content_ideas').insert(input).select().single()
    if (error) throw error
    created = data as SocialContentIdea
  } else {
    created = socialContentIdeasTable.insert({ ...input, id: newId(), created_at: new Date().toISOString() })
  }
  await logAudit('criar', 'conteudo_social', created.id, `Criou sugestão de conteúdo (${input.platform}): "${input.title}"`)
  return created
}

export async function updateSocialContentIdeaStatus(
  id: string,
  status: SocialContentStatus,
  title: string,
): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('social_content_ideas').update({ status }).eq('id', id)
    if (error) throw error
  } else {
    socialContentIdeasTable.update(id, { status })
  }
  await logAudit('editar', 'conteudo_social', id, `Alterou status de "${title}" para "${status}"`)
}

export async function deleteSocialContentIdea(id: string, title: string): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('social_content_ideas').delete().eq('id', id)
    if (error) throw error
  } else {
    socialContentIdeasTable.remove(id)
  }
  await logAudit('excluir', 'conteudo_social', id, `Excluiu sugestão de conteúdo: "${title}"`)
}

// ---------------------------------------------------------------------------
// Notícias para os sócios — feed de comércio exterior/importação/exportação
// capturado automaticamente (ver function fetch-partner-news, 3x por dia),
// mais o espaço de insights dos sócios em cada notícia. Só staff enxerga
// (RLS via is_staff()) — nunca aparece pro site de clientes.
// ---------------------------------------------------------------------------
export async function getPartnerNews(): Promise<PartnerNews[]> {
  if (supabase) {
    const { data, error } = await supabase
      .from('partner_news')
      .select('*, comments:partner_news_comments(*)')
      .order('published_at', { ascending: false, nullsFirst: false })
    if (error) throw error
    return (data as PartnerNews[]).map((n) => ({
      ...n,
      comments: [...(n.comments ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)),
    }))
  }
  const news = [...partnerNewsTable.all()].sort((a, b) =>
    (b.published_at ?? b.created_at).localeCompare(a.published_at ?? a.created_at),
  )
  const comments = partnerNewsCommentsTable.all()
  return news.map((n) => ({
    ...n,
    comments: comments.filter((c) => c.news_id === n.id).sort((a, b) => a.created_at.localeCompare(b.created_at)),
  }))
}

export async function addPartnerNewsComment(newsId: string, body: string): Promise<void> {
  if (supabase) {
    const { data: userData } = await supabase.auth.getUser()
    const authorEmail = userData.user?.email ?? 'desconhecido'
    const { error } = await supabase.from('partner_news_comments').insert({ news_id: newsId, author_email: authorEmail, body })
    if (error) throw error
    return
  }
  partnerNewsCommentsTable.insert({
    id: newId(),
    news_id: newsId,
    author_email: 'demo@studio18',
    body,
    created_at: new Date().toISOString(),
  })
}

export async function togglePartnerNewsCritical(id: string, isCritical: boolean): Promise<void> {
  if (supabase) {
    const { error } = await supabase.from('partner_news').update({ is_critical: isCritical }).eq('id', id)
    if (error) throw error
  } else {
    partnerNewsTable.update(id, { is_critical: isCritical })
  }
}

export async function addManualPartnerNews(input: {
  title: string
  url: string
  source?: string
  summary?: string
  publishedAt?: string
  topics: string[]
}): Promise<void> {
  if (supabase) {
    const { data: userData } = await supabase.auth.getUser()
    const addedBy = userData.user?.email ?? null
    const { error } = await supabase.from('partner_news').insert({
      title: input.title,
      url: input.url,
      source: input.source || null,
      summary: input.summary || null,
      published_at: input.publishedAt || null,
      topics: input.topics,
      added_by: addedBy,
    })
    if (error) throw error
    return
  }
  partnerNewsTable.insert({
    id: newId(),
    title: input.title,
    url: input.url,
    source: input.source || null,
    summary: input.summary || null,
    published_at: input.publishedAt || null,
    topics: input.topics,
    is_critical: false,
    critical_reason: null,
    added_by: 'demo@studio18',
    created_at: new Date().toISOString(),
  })
}

// ---------------------------------------------------------------------------
// Cotações (dólar, yuan, petróleo Brent) — lidas de market_rates_snapshot,
// atualizada a cada 15 min pela function refresh-market-rates (ver migration
// 104_partner_news.sql). Em modo demonstração usa valores fixos de exemplo,
// já que não há cron rodando.
// ---------------------------------------------------------------------------
export async function getMarketRates(): Promise<MarketRates> {
  if (supabase) {
    const { data, error } = await supabase.from('market_rates_snapshot').select('*').eq('id', 'latest').maybeSingle()
    if (error) throw error
    return (data as MarketRates) ?? DEMO_MARKET_RATES
  }
  return DEMO_MARKET_RATES
}

// ---------------------------------------------------------------------------
// Clube & pontos por cliente — visão consolidada pra equipe (ver migration
// 128). Em modo demonstração não há como simular pontos/clubes sem um banco
// de verdade por trás, então devolve lista vazia.
// ---------------------------------------------------------------------------
export async function getCustomersClubOverview(): Promise<CustomerClubOverview[]> {
  if (supabase) {
    const { data, error } = await supabase.rpc('get_customers_club_overview')
    if (error) throw error
    return data as CustomerClubOverview[]
  }
  return []
}
