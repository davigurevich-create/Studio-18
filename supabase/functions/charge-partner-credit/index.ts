// Cobra, uma única vez, o valor total de um crédito de atacado (ver
// migration 131) — ex: Rildo/Apex Quadros pagando R$32.000 em 6x sem
// juros, antes de começar a escolher sets no portal dele. Depois dessa
// cobrança, o saldo vai sendo abatido via redeem_partner_credit (função
// SQL, sem cobrança nova — já foi pago aqui).
//
// Mesma integração Rede do rede-create-payment, só que sem carrinho,
// frete, cupom ou PIX — é sempre cartão, sempre o valor cheio do crédito,
// de uma só vez. Duplicar em vez de importar: mesma decisão de sempre nas
// functions deste projeto (cada uma roda isolada no Deno Deploy).
import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const REDE_PV = Deno.env.get('REDE_PV')!
const REDE_CLIENT_SECRET = Deno.env.get('REDE_CLIENT_SECRET')!
const REDE_ENV = Deno.env.get('REDE_ENV') ?? 'sandbox'
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const REDE_URLS =
  REDE_ENV === 'production'
    ? { auth: 'https://api.userede.com.br/redelabs/oauth2/token', transactions: 'https://api.userede.com.br/erede/v2/transactions' }
    : {
        auth: 'https://rl7-sandbox-api.useredecloud.com.br/oauth2/token',
        transactions: 'https://sandbox-erede.useredecloud.com.br/v2/transactions',
      }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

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

interface RequestBody {
  accessToken: string
  customerName: string
  customerCpf: string
  customerPhone: string
  customerEmail: string
  address: { streetName: string; streetNumber: string; city: string; federalUnit: string; zipCode: string }
  card: { number: string; holderName: string; expirationMonth: number; expirationYear: number; securityCode: string }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const { accessToken, customerName, customerCpf, customerPhone, customerEmail, address, card }: RequestBody = await req.json()
    if (!accessToken || !customerName || !customerCpf || !customerPhone || !customerEmail || !address || !card) {
      return json({ error: 'Dados incompletos.' }, 400)
    }
    if (!isValidCPF(customerCpf)) return json({ error: 'CPF inválido.' }, 400)

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    const { data: credit, error: creditError } = await supabase
      .from('partner_credits')
      .select('id, partner_name, total_granted_brl, installments, charge_sale_id, active')
      .eq('access_token', accessToken)
      .maybeSingle()
    if (creditError || !credit || !credit.active) return json({ error: 'Crédito não encontrado ou inativo.' }, 404)
    if (credit.charge_sale_id) return json({ error: 'Esse crédito já foi pago.' }, 400)

    const amountInCents = Math.round(Number(credit.total_granted_brl) * 100)
    const shortReference = `PC${credit.id.replace(/-/g, '').slice(0, 14)}`

    const { data: sale, error: saleError } = await supabase
      .from('sales')
      .insert({
        channel: 'outro',
        customer_name: customerName,
        customer_contact: customerEmail,
        customer_cpf: customerCpf.replace(/\D/g, ''),
        customer_phone: customerPhone.replace(/\D/g, ''),
        payment_method: 'cartao',
        status: 'pendente',
        installments: credit.installments,
        partner_credit_id: credit.id,
        notes: `Crédito de atacado — ${credit.partner_name}`,
      })
      .select()
      .single()
    if (saleError || !sale) {
      console.error('Falha ao inserir venda do crédito de atacado:', saleError)
      return json({ error: 'Não foi possível registrar a cobrança.' }, 500)
    }

    const accessTokenRede = await getRedeAccessToken()
    const redeBody = {
      capture: true,
      kind: 'credit',
      reference: shortReference,
      amount: amountInCents,
      installments: credit.installments,
      cardholderName: card.holderName,
      cardNumber: card.number,
      expirationMonth: card.expirationMonth,
      expirationYear: card.expirationYear,
      securityCode: card.securityCode,
      // Sem 3DS aqui de propósito: é uma cobrança única, de valor alto, pra
      // um parceiro já conhecido pessoalmente pela equipe — não o fluxo de
      // checkout público anônimo que o 3DS do rede-create-payment protege.
    }

    const redeResponse = await fetch(REDE_URLS.transactions, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessTokenRede}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(redeBody),
    })
    const payment = await redeResponse.json().catch(() => null)

    if (!redeResponse.ok || !payment || payment.returnCode !== '00') {
      console.error('Falha na cobrança do crédito de atacado:', redeResponse.status, JSON.stringify(payment))
      await supabase
        .from('sales')
        .update({ status: 'cancelado', provider_status: payment?.returnCode ?? 'error' })
        .eq('id', sale.id)
      return json({ error: payment?.returnMessage ?? 'Pagamento recusado pela operadora do cartão.' }, 402)
    }

    await supabase
      .from('sales')
      .update({ status: 'pago', provider_payment_id: payment.tid ? String(payment.tid) : null, provider_status: payment.returnCode })
      .eq('id', sale.id)

    await supabase
      .from('partner_credits')
      .update({
        charge_sale_id: sale.id,
        customer_cpf: customerCpf.replace(/\D/g, ''),
        customer_phone: customerPhone.replace(/\D/g, ''),
        customer_contact: customerEmail,
        shipping_zip_code: address.zipCode.replace(/\D/g, ''),
        shipping_street_name: address.streetName,
        shipping_street_number: address.streetNumber,
        shipping_city: address.city,
        shipping_federal_unit: address.federalUnit,
      })
      .eq('id', credit.id)

    return json({ ok: true, saleId: sale.id })
  } catch (err) {
    console.error('Erro ao cobrar crédito de atacado:', err)
    return json({ error: err instanceof Error ? err.message : 'Erro inesperado.' }, 500)
  }
})
