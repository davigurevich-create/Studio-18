export type ProductCategory = 'carro' | 'moto' | 'motor'

export interface Product {
  id: string
  sku: string
  name: string
  category: ProductCategory
  brand_model: string | null
  scale: string
  piece_count: number | null
  cost_price_brl: number
  sale_price_brl: number
  min_stock_alert: number
  image_url: string | null
  image_urls?: string[]
  manufacturer?: string | null
  collection_tag?: string | null
  automotive_history?: string | null
  dimensions?: string | null
  spec_highlights?: string[] | null
  length_cm?: number | null
  height_cm?: number | null
  width_cm?: number | null
  ncm?: string | null
  active: boolean
  created_at: string
}

export type ContainerStatus = 'em_transito' | 'chegou' | 'liberado'

export interface Container {
  id: string
  code: string
  origin: string
  status: ContainerStatus
  eta_date: string | null
  arrival_date: string | null
  purchase_cost_brl: number
  freight_cost_brl: number
  customs_cost_brl: number
  notes: string | null
  created_at: string
}

export type MovementType = 'entrada' | 'saida' | 'ajuste'

// Só se aplica a saídas que não são venda: por enquanto, só o envio de um
// set para um influenciador em troca de conteúdo nas redes.
export type MovementReason = 'investimento_influencer'

export interface InventoryMovement {
  id: string
  product_id: string
  type: MovementType
  quantity: number
  unit_cost_brl: number | null
  container_id: string | null
  sale_id: string | null
  notes: string | null
  reason: MovementReason | null
  influencer_name: string | null
  moved_at: string
  created_at: string
}

export type SalesChannel = 'site' | 'whatsapp' | 'instagram' | 'feira' | 'outro'
export type SaleStatus = 'pendente' | 'pago' | 'enviado' | 'entregue' | 'cancelado'
export type PaymentMethod = 'pix' | 'cartao' | 'boleto' | 'dinheiro' | 'outro'

export interface Sale {
  id: string
  sale_date: string
  channel: SalesChannel
  customer_name: string | null
  customer_contact: string | null
  payment_method: PaymentMethod | null
  status: SaleStatus
  shipping_cost_brl: number
  discount_brl: number
  coupon_code?: string | null
  club_coupon_code?: string | null
  installments?: number | null
  installment_fee_brl?: number
  notes: string | null
  created_at: string
  payment_provider?: string | null
  provider_payment_id?: string | null
  provider_status?: string | null
  shipping_zip_code?: string | null
  shipping_street_name?: string | null
  shipping_street_number?: string | null
  shipping_neighborhood?: string | null
  shipping_city?: string | null
  shipping_federal_unit?: string | null
  shipping_complement?: string | null
  customer_cpf?: string | null
  customer_phone?: string | null
  shipping_service?: string | null
  shipping_service_id?: string | null
  shipping_days?: string | null
  shipping_label_url?: string | null
  shipping_tracking_code?: string | null
  melhor_envio_order_id?: string | null
  invoice_status?: 'nao_emitida' | 'processando' | 'autorizada' | 'erro' | 'cancelada' | null
  invoice_number?: string | null
  invoice_series?: string | null
  invoice_key?: string | null
  invoice_ref?: string | null
  invoice_pdf_url?: string | null
  invoice_xml_url?: string | null
  invoice_error?: string | null
}

export interface SaleItem {
  id: string
  sale_id: string
  product_id: string
  quantity: number
  unit_price_brl: number
  unit_cost_brl: number
}

export type ExpenseCategory =
  | 'importacao'
  | 'marketing'
  | 'operacional'
  | 'frete'
  | 'taxas'
  | 'outros'

export type ExpenseRecurrence = 'pontual' | 'mensal' | 'anual'

export interface Expense {
  id: string
  expense_date: string
  category: ExpenseCategory
  description: string
  amount_brl: number
  container_id: string | null
  paid_by: string | null
  recurrence: ExpenseRecurrence
  created_at: string
}

export interface ProductStock {
  product_id: string
  sku: string
  name: string
  category: ProductCategory
  manufacturer: string | null
  min_stock_alert: number
  cost_price_brl: number
  sale_price_brl: number
  length_cm: number | null
  height_cm: number | null
  width_cm: number | null
  quantity_in_stock: number
  piece_count: number | null
  ncm: string | null
}

export interface SaleWithItems extends Sale {
  items: (SaleItem & { product?: Product })[]
}

export type ReplacementType = 'impressao_3d' | 'original_fabricante'
export type PartRequestStatus = 'pendente' | 'em_producao' | 'enviado' | 'concluido'

export interface PartRequest {
  id: string
  created_at: string
  customer_name: string
  customer_email: string
  order_reference: string
  product_model: string
  part_description: string
  replacement_type: ReplacementType
  status: PartRequestStatus
  admin_notes: string | null
  photo_url: string | null
}

export interface RestockWaitlistEntry {
  id: string
  created_at: string
  product_id: string
  customer_name: string | null
  customer_email: string
  notified: boolean
  notified_at: string | null
}

export interface Lead {
  id: string
  created_at: string
  email: string
  source: string
  blackfriday_email_sent_at?: string | null
  unsubscribed_at?: string | null
}

export interface PointsLedgerEntry {
  id: string
  created_at: string
  customer_email: string
  points: number
  reason: string
  sale_id: string | null
  issued_at: string | null
}

export type TestimonialStatus = 'pendente' | 'aprovado' | 'rejeitado'

export interface Testimonial {
  id: string
  created_at: string
  sale_id: string
  product_id: string | null
  product_names: string[] | null
  customer_name: string
  customer_email: string
  rating: number
  message: string
  photo_url: string | null
  status: TestimonialStatus
}

// Fase 1 da comunidade de colecionadores: fotos dos sets montados, enviadas
// pelo cliente na própria conta e aprovadas aqui antes de ficar públicas
// (mesmo status 'pendente'/'aprovado'/'rejeitado' dos depoimentos).
export type SetPhotoStatus = 'pendente' | 'aprovado' | 'rejeitado'

export interface SetPhotoModeration {
  id: string
  photo_url: string
  status: SetPhotoStatus
  created_at: string
  product_name: string
  customer_email: string
}

export type AuditAction = 'criar' | 'editar' | 'excluir'

export interface AuditLogEntry {
  id: string
  created_at: string
  actor_email: string
  action: AuditAction
  entity: string
  entity_id: string | null
  summary: string
}

export type SocialPlatform = 'instagram' | 'tiktok'
export type SocialContentStatus = 'sugerido' | 'em_producao' | 'publicado'

export interface SocialContentIdea {
  id: string
  created_at: string
  platform: SocialPlatform
  format: string
  pillar: string
  title: string
  script: string
  hashtags: string | null
  cta: string | null
  visual_prompt: string | null
  status: SocialContentStatus
}

export interface Coupon {
  id: string
  code: string
  discount_pct: number
  influencer_name: string | null
  active: boolean
  max_uses: number | null
  uses_count: number
  expires_at: string | null
  free_shipping: boolean
  created_at: string
}

export interface BlogPost {
  id: string
  slug: string
  title: string
  excerpt: string | null
  cover_image_url: string | null
  cover_image_prompt: string | null
  content: string
  author: string
  published: boolean
  published_at: string | null
  ai_generated: boolean
  created_at: string
  updated_at: string
}

export interface PartnerNewsComment {
  id: string
  news_id: string
  author_email: string
  body: string
  created_at: string
}

export interface PartnerNews {
  id: string
  title: string
  url: string
  source: string | null
  summary: string | null
  published_at: string | null
  topics: string[]
  is_critical: boolean
  critical_reason: string | null
  added_by: string | null
  created_at: string
  comments?: PartnerNewsComment[]
}

export interface MarketRates {
  usd_brl: number | null
  cny_brl: number | null
  brent_usd: number | null
  updated_at: string
}

export interface CustomerClubOverview {
  customer_email: string
  customer_name: string | null
  total_points: number
  rank_position: number
  club_name: string | null
  club_discount_pct: number | null
  active_coupon_code: string | null
  active_coupon_pct: number | null
  active_coupon_used: boolean | null
}
