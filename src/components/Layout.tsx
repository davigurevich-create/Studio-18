import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { motion } from 'framer-motion'
import { LayoutDashboard, Package, ShoppingCart, Wallet, Ship, Newspaper, Wrench, ScrollText, LogOut, Bell, Megaphone, Menu, X, Ticket, KeyRound, Mail, MessageSquareQuote, Globe, Images, Trophy } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import {
  getBlogPosts,
  getLeads,
  getPartnerNews,
  getPartRequests,
  getRestockWaitlist,
  getSales,
  getSetPhotosForModeration,
  getTestimonials,
} from '@/lib/api'

// Vendas e leads não têm um estado "pendente" natural (toda venda e todo
// lead ficam registrados pra sempre) — então o contador de novidades usa a
// data da última vez que a aba foi aberta neste navegador, guardada aqui.
function getLastSeen(key: string): string {
  const stored = localStorage.getItem(key)
  if (stored) return stored
  const now = new Date().toISOString()
  localStorage.setItem(key, now)
  return now
}

function markSeenNow(key: string) {
  localStorage.setItem(key, new Date().toISOString())
}

const SEEN_SALES_KEY = 'studio18_seen_vendas_at'
const SEEN_LEADS_KEY = 'studio18_seen_leads_at'
const SEEN_CRITICAL_NEWS_KEY = 'studio18_seen_noticias_criticas_at'

// Mesma lógica de "ativo" que o NavLink usa por baixo dos panos — calculada
// à parte (em vez de usar a render-prop do NavLink) porque o pill deslizante
// (motion.span com layoutId) precisa ser um filho normal do NavLink,
// misturado com os outros badges condicionais, e o NavLink só aceita uma
// função OU elementos como children, nunca os dois juntos.
function isNavItemActive(pathname: string, to: string, end?: boolean): boolean {
  if (end) return pathname === to
  return pathname === to || pathname.startsWith(`${to}/`)
}

const navItems = [
  { to: '/', label: 'Visão geral', icon: LayoutDashboard, end: true },
  { to: '/estoque', label: 'Estoque', icon: Package },
  { to: '/vendas', label: 'Vendas', icon: ShoppingCart },
  { to: '/pecas-faltantes', label: 'Peças faltantes', icon: Wrench },
  { to: '/lista-espera', label: 'Lista de espera', icon: Bell },
  { to: '/leads', label: 'Leads', icon: Mail },
  { to: '/depoimentos', label: 'Depoimentos', icon: MessageSquareQuote },
  { to: '/clube', label: 'Clube & Pontos', icon: Trophy },
  { to: '/fotos-sets', label: 'Fotos de colecionadores', icon: Images },
  { to: '/financeiro', label: 'Financeiro', icon: Wallet },
  { to: '/cupons', label: 'Cupons', icon: Ticket },
  { to: '/containers', label: 'Containers', icon: Ship },
  { to: '/blog', label: 'Blog', icon: Newspaper },
  { to: '/social-media', label: 'Social Media', icon: Megaphone },
  { to: '/noticias', label: 'Notícias', icon: Globe },
  { to: '/log-auditoria', label: 'Log de auditoria', icon: ScrollText },
]

export function Layout() {
  const { demo, signOut } = useAuth()
  const location = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const [pendingBlogDrafts, setPendingBlogDrafts] = useState(0)
  const [pendingPartRequests, setPendingPartRequests] = useState(0)
  const [pendingWaitlist, setPendingWaitlist] = useState(0)
  const [pendingTestimonials, setPendingTestimonials] = useState(0)
  const [pendingSetPhotos, setPendingSetPhotos] = useState(0)
  const [pendingNewSales, setPendingNewSales] = useState(0)
  const [pendingNewLeads, setPendingNewLeads] = useState(0)
  const [pendingCriticalNews, setPendingCriticalNews] = useState(0)

  useEffect(() => {
    getBlogPosts()
      .then((posts) => setPendingBlogDrafts(posts.filter((p) => p.ai_generated && !p.published).length))
      .catch(() => {})
    getPartRequests()
      .then((requests) => setPendingPartRequests(requests.filter((r) => r.status === 'pendente').length))
      .catch(() => {})
    getRestockWaitlist()
      .then((entries) => setPendingWaitlist(entries.filter((e) => !e.notified).length))
      .catch(() => {})
    getTestimonials()
      .then((testimonials) => setPendingTestimonials(testimonials.filter((t) => t.status === 'pendente').length))
      .catch(() => {})
    getSetPhotosForModeration()
      .then((photos) => setPendingSetPhotos(photos.filter((p) => p.status === 'pendente').length))
      .catch(() => {})
    const seenSalesAt = getLastSeen(SEEN_SALES_KEY)
    getSales()
      .then((sales) => setPendingNewSales(sales.filter((s) => s.created_at > seenSalesAt).length))
      .catch(() => {})
    const seenLeadsAt = getLastSeen(SEEN_LEADS_KEY)
    getLeads()
      .then((leads) => setPendingNewLeads(leads.filter((l) => l.created_at > seenLeadsAt).length))
      .catch(() => {})
    const seenCriticalNewsAt = getLastSeen(SEEN_CRITICAL_NEWS_KEY)
    getPartnerNews()
      .then((news) => setPendingCriticalNews(news.filter((n) => n.is_critical && n.created_at > seenCriticalNewsAt).length))
      .catch(() => {})
  }, [])

  useEffect(() => {
    setMenuOpen(false)
    if (location.pathname === '/vendas') {
      markSeenNow(SEEN_SALES_KEY)
      setPendingNewSales(0)
    }
    if (location.pathname === '/leads') {
      markSeenNow(SEEN_LEADS_KEY)
      setPendingNewLeads(0)
    }
    if (location.pathname === '/noticias') {
      markSeenNow(SEEN_CRITICAL_NEWS_KEY)
      setPendingCriticalNews(0)
    }
  }, [location.pathname])

  return (
    <div className="app-shell flex min-h-screen">
      {/* Barra superior — só no mobile, com o botão de abrir/fechar o menu.
          No desktop a sidebar já fica sempre visível, então isso some. */}
      <header
        className="no-print fixed inset-x-0 top-0 z-40 flex items-center justify-between border-b px-4 py-2.5 sm:hidden"
        style={{ borderColor: 'var(--border-hairline)', background: 'var(--surface-1)' }}
      >
        <div className="inline-flex px-2 py-1">
          <img src="/logo-studio18-light.png" alt="Studio 18" className="brand-logo-light h-8 w-auto" />
          <img src="/logo-studio18-dark.png" alt="Studio 18" className="brand-logo-dark h-8 w-auto" />
        </div>
        <button
          type="button"
          aria-label={menuOpen ? 'Fechar menu' : 'Abrir menu'}
          onClick={() => setMenuOpen((v) => !v)}
          className="flex h-10 w-10 items-center justify-center rounded-lg"
          style={{ color: 'var(--text-primary)' }}
        >
          {menuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </header>

      {/* Fundo escurecido atrás da sidebar quando aberta no mobile */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-40 sm:hidden"
          style={{ background: 'rgba(0,0,0,0.5)' }}
          onClick={() => setMenuOpen(false)}
        />
      )}

      <aside
        className={`no-print fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col overflow-y-auto border-r p-4 transition-transform duration-200 sm:static sm:z-auto sm:w-60 sm:translate-x-0 ${
          menuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        style={{
          borderColor: 'var(--glass-border)',
          background: 'var(--glass-surface)',
          backdropFilter: 'blur(20px) saturate(180%)',
          WebkitBackdropFilter: 'blur(20px) saturate(180%)',
        }}
      >
        <div className="mb-6 px-2">
          <div className="mb-2 inline-flex px-2 py-1.5">
            <img src="/logo-studio18-light.png" alt="Studio 18" className="brand-logo-light h-14 w-auto" />
            <img src="/logo-studio18-dark.png" alt="Studio 18" className="brand-logo-dark h-14 w-auto" />
          </div>
          <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Painel de gestão
          </div>
        </div>

        <nav className="flex flex-1 flex-col gap-1">
          {navItems.map(({ to, label, icon: Icon, end }) => {
            const active = isNavItemActive(location.pathname, to, end)
            return (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={() =>
                `relative flex items-center gap-2.5 overflow-hidden rounded-2xl px-3 py-2 text-sm font-medium transition-colors ${
                  active ? '' : 'hover:opacity-80'
                }`
              }
              style={{ color: active ? 'var(--brand-gold-ink)' : 'var(--text-secondary)' }}
            >
              {active && (
                <motion.span
                  layoutId="nav-active-pill"
                  className="absolute inset-0 rounded-2xl"
                  style={{ background: 'var(--brand-gold)' }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                />
              )}
              <span className="relative z-10 flex items-center gap-2.5">
                <Icon size={16} />
                {label}
              </span>
              {to === '/vendas' && pendingNewSales > 0 && (
                <span
                  className="relative z-10 ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold"
                  style={{ background: 'var(--status-warning)', color: '#3a2500' }}
                >
                  {pendingNewSales}
                </span>
              )}
              {to === '/leads' && pendingNewLeads > 0 && (
                <span
                  className="relative z-10 ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold"
                  style={{ background: 'var(--status-warning)', color: '#3a2500' }}
                >
                  {pendingNewLeads}
                </span>
              )}
              {to === '/blog' && pendingBlogDrafts > 0 && (
                <span
                  className="relative z-10 ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold"
                  style={{ background: 'var(--status-warning)', color: '#3a2500' }}
                >
                  {pendingBlogDrafts}
                </span>
              )}
              {to === '/pecas-faltantes' && pendingPartRequests > 0 && (
                <span
                  className="relative z-10 ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold"
                  style={{ background: 'var(--status-warning)', color: '#3a2500' }}
                >
                  {pendingPartRequests}
                </span>
              )}
              {to === '/lista-espera' && pendingWaitlist > 0 && (
                <span
                  className="relative z-10 ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold"
                  style={{ background: 'var(--status-warning)', color: '#3a2500' }}
                >
                  {pendingWaitlist}
                </span>
              )}
              {to === '/depoimentos' && pendingTestimonials > 0 && (
                <span
                  className="relative z-10 ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold"
                  style={{ background: 'var(--status-warning)', color: '#3a2500' }}
                >
                  {pendingTestimonials}
                </span>
              )}
              {to === '/fotos-sets' && pendingSetPhotos > 0 && (
                <span
                  className="relative z-10 ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold"
                  style={{ background: 'var(--status-warning)', color: '#3a2500' }}
                >
                  {pendingSetPhotos}
                </span>
              )}
              {to === '/noticias' && pendingCriticalNews > 0 && (
                <span
                  className="relative z-10 ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold"
                  style={{ background: 'var(--status-critical)', color: '#fff' }}
                >
                  {pendingCriticalNews}
                </span>
              )}
            </NavLink>
            )
          })}
        </nav>

        {demo && (
          <div
            className="mb-3 rounded-lg px-3 py-2 text-xs"
            style={{ background: 'rgba(250,178,25,0.16)', color: '#8a5b00' }}
          >
            Modo demonstração: dados salvos só neste navegador. Conecte o Supabase para dados reais.
          </div>
        )}

        {!demo && (
          <>
            <Link
              to="/redefinir-senha"
              className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium hover:opacity-80"
              style={{ color: 'var(--text-secondary)' }}
            >
              <KeyRound size={16} />
              Trocar senha
            </Link>
            <button
              onClick={signOut}
              className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium hover:opacity-80"
              style={{ color: 'var(--text-secondary)' }}
            >
              <LogOut size={16} />
              Sair
            </button>
          </>
        )}
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-4 pt-20 sm:p-8">
        <Outlet />
      </main>
    </div>
  )
}
