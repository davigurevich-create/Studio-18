-- Studio 18 — portal de crédito de atacado (primeiro caso de uso: Rildo,
-- Apex Quadros, R$32.000 em 6x sem juros, 25% de desconto — valores
-- a confirmar por linha, ver o INSERT de exemplo comentado no final).
--
-- Fluxo: a equipe cria um "crédito" com o valor total e o desconto do
-- parceiro, gera um link com token secreto, e o parceiro (sem precisar de
-- login/conta) entra, paga o valor total uma única vez no cartão (função
-- charge-partner-credit), e então vai escolhendo sets que abatem do saldo:
--   - se o set já está em estoque, vira um PEDIDO DE VERDADE na hora
--     (desconta estoque, aparece em Vendas) — já com 100% de desconto
--     registrado nele mesmo, porque o dinheiro já entrou na cobrança
--     única, então o Financeiro não conta a receita duas vezes.
--   - se o set só está chegando (sem estoque ainda), vira uma RESERVA —
--     sem mexer em estoque — que a equipe confirma manualmente quando o
--     container chegar de verdade (transformando em pedido, como acima).
--
-- Rode no SQL Editor do Supabase.

-- ---------------------------------------------------------------------------
-- 1. Quantidade esperada de cada SKU por container — hoje não existia (só
-- tínhamos o container em si, sem itens). Só informativo/estimado; a
-- entrada real de estoque continua sendo lançada manualmente em Estoque
-- quando o container de fato libera.
-- ---------------------------------------------------------------------------
create table if not exists container_items (
  id uuid primary key default gen_random_uuid(),
  container_id uuid not null references containers(id) on delete cascade,
  product_id uuid not null references products(id) on delete cascade,
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now(),
  unique (container_id, product_id)
);

alter table container_items enable row level security;
create policy "staff full access" on container_items
  for all using (is_staff()) with check (is_staff());

-- ---------------------------------------------------------------------------
-- 2. O crédito de atacado em si.
-- ---------------------------------------------------------------------------
create table if not exists partner_credits (
  id uuid primary key default gen_random_uuid(),
  partner_name text not null,
  -- token do link — ninguém faz login, só quem tem o link entra
  access_token text unique not null default encode(gen_random_bytes(16), 'hex'),
  total_granted_brl numeric(12, 2) not null check (total_granted_brl > 0),
  discount_pct numeric not null default 25 check (discount_pct >= 0 and discount_pct <= 100),
  installments integer not null default 6 check (installments between 1 and 12),
  -- preenchido só depois que ele efetivamente passa o cartão (função
  -- charge-partner-credit) — enquanto nulo, o portal pede o pagamento
  -- antes de liberar a escolha de sets.
  charge_sale_id uuid references sales(id),
  -- endereço/dados do próprio parceiro, usados em todo pedido que ele for
  -- gerando (pra não pedir de novo a cada set escolhido)
  customer_cpf text,
  customer_phone text,
  customer_contact text,
  shipping_zip_code text,
  shipping_street_name text,
  shipping_street_number text,
  shipping_complement text,
  shipping_neighborhood text,
  shipping_city text,
  shipping_federal_unit text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table partner_credits enable row level security;
create policy "staff full access" on partner_credits
  for all using (is_staff()) with check (is_staff());

-- ---------------------------------------------------------------------------
-- 3. Reservas de sets que ainda não chegaram (sem estoque pra debitar
-- ainda) — viram sales_id quando a equipe confirma, depois que o container
-- chega de verdade.
-- ---------------------------------------------------------------------------
create table if not exists partner_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  partner_credit_id uuid not null references partner_credits(id) on delete cascade,
  product_id uuid not null references products(id),
  container_id uuid references containers(id),
  quantity integer not null check (quantity > 0),
  unit_price_brl numeric(12, 2) not null, -- já com o desconto do parceiro aplicado
  status text not null default 'reservado' check (status in ('reservado', 'confirmado', 'cancelado')),
  sale_id uuid references sales(id),
  created_at timestamptz not null default now()
);

alter table partner_credit_reservations enable row level security;
create policy "staff full access" on partner_credit_reservations
  for all using (is_staff()) with check (is_staff());

-- Rastreabilidade: qual crédito de atacado (se algum) gerou cada venda —
-- tanto a cobrança única quanto cada pedido resgatado.
alter table sales add column if not exists partner_credit_id uuid references partner_credits(id);

-- payment_method precisa aceitar o novo valor "credito_parceiro" (os
-- pedidos resgatados não são uma cobrança nova, são abatidos de um saldo
-- já pago — usar 'cartao'/'outro' pra isso confundiria os relatórios).
alter table sales drop constraint if exists sales_payment_method_check;
alter table sales add constraint sales_payment_method_check
  check (payment_method in ('pix', 'cartao', 'boleto', 'dinheiro', 'outro', 'credito_parceiro'));

-- ---------------------------------------------------------------------------
-- 4. Funções do portal — tudo gated pelo access_token (não por login), já
-- que o parceiro não tem conta no site. security definer pra poder ler
-- product_stock/containers sem dar acesso direto a essas tabelas pro anon.
-- ---------------------------------------------------------------------------

create or replace function get_partner_credit_summary(p_access_token text)
returns table (
  partner_name text,
  total_granted_brl numeric,
  discount_pct numeric,
  installments integer,
  balance_remaining_brl numeric,
  charged boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with pc as (
    select * from partner_credits where access_token = p_access_token and active limit 1
  ),
  consumed_sales as (
    select coalesce(sum(si.unit_price_brl * si.quantity), 0) as total
    from sale_items si
    join sales s on s.id = si.sale_id
    where s.partner_credit_id = (select id from pc) and s.status <> 'cancelado'
  ),
  consumed_reservations as (
    select coalesce(sum(unit_price_brl * quantity), 0) as total
    from partner_credit_reservations
    where partner_credit_id = (select id from pc) and status = 'reservado'
  )
  select
    pc.partner_name,
    pc.total_granted_brl,
    pc.discount_pct,
    pc.installments,
    pc.total_granted_brl - (select total from consumed_sales) - (select total from consumed_reservations),
    (pc.charge_sale_id is not null)
  from pc;
$$;

grant execute on function get_partner_credit_summary(text) to anon;

create or replace function get_partner_catalog(p_access_token text)
returns table (
  product_id uuid,
  sku text,
  name text,
  category text,
  image_url text,
  full_price_brl numeric,
  discounted_price_brl numeric,
  quantity_in_stock bigint,
  quantity_incoming bigint,
  nearest_eta date
)
language sql
stable
security definer
set search_path = public
as $$
  with pc as (
    select * from partner_credits where access_token = p_access_token and active limit 1
  )
  select
    p.id,
    p.sku,
    p.name,
    p.category,
    p.image_url,
    p.sale_price_brl,
    round(p.sale_price_brl * (1 - (select discount_pct from pc) / 100), 2),
    coalesce(ps.quantity_in_stock, 0),
    coalesce((
      select sum(ci.quantity) from container_items ci
      join containers c on c.id = ci.container_id
      where ci.product_id = p.id and c.status <> 'liberado'
    ), 0),
    (
      select min(c.eta_date) from container_items ci
      join containers c on c.id = ci.container_id
      where ci.product_id = p.id and c.status <> 'liberado'
    )
  from products p
  left join product_stock ps on ps.product_id = p.id
  where p.active and exists (select 1 from pc)
  order by p.name;
$$;

grant execute on function get_partner_catalog(text) to anon;

create or replace function get_partner_activity(p_access_token text)
returns table (
  kind text, -- 'pedido' | 'reserva'
  product_name text,
  quantity integer,
  unit_price_brl numeric,
  status text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  with pc as (
    select * from partner_credits where access_token = p_access_token and active limit 1
  )
  select 'pedido', p.name, si.quantity, si.unit_price_brl, s.status, s.created_at
  from sale_items si
  join sales s on s.id = si.sale_id
  join products p on p.id = si.product_id
  where s.partner_credit_id = (select id from pc)
  union all
  select 'reserva', p.name, r.quantity, r.unit_price_brl, r.status, r.created_at
  from partner_credit_reservations r
  join products p on p.id = r.product_id
  where r.partner_credit_id = (select id from pc)
  order by created_at desc;
$$;

grant execute on function get_partner_activity(text) to anon;

-- Resgata um set contra o saldo — cria um PEDIDO de verdade (se tiver
-- estoque) ou uma RESERVA (se não tiver). Única função que escreve;
-- tudo roda numa transação só (plpgsql), então nunca fica num estado
-- parcial (ex: estoque debitado sem o pedido existir).
create or replace function redeem_partner_credit(p_access_token text, p_product_id uuid, p_quantity integer)
returns table (kind text, new_balance_brl numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_credit partner_credits%rowtype;
  v_product products%rowtype;
  v_unit_price numeric;
  v_line_total numeric;
  v_balance numeric;
  v_stock bigint;
  v_sale_id uuid;
  v_container_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantidade inválida.';
  end if;

  select * into v_credit from partner_credits where access_token = p_access_token and active limit 1;
  if v_credit.id is null then
    raise exception 'Crédito não encontrado ou inativo.';
  end if;
  if v_credit.charge_sale_id is null then
    raise exception 'O pagamento do crédito ainda não foi confirmado.';
  end if;

  select * into v_product from products where id = p_product_id and active limit 1;
  if v_product.id is null then
    raise exception 'Produto não encontrado.';
  end if;

  v_unit_price := round(v_product.sale_price_brl * (1 - v_credit.discount_pct / 100), 2);
  v_line_total := v_unit_price * p_quantity;

  select balance_remaining_brl into v_balance from get_partner_credit_summary(p_access_token);
  if v_line_total > v_balance then
    raise exception 'Saldo insuficiente — restam R$%.', to_char(v_balance, 'FM999999990.00');
  end if;

  select quantity_in_stock into v_stock from product_stock where product_id = p_product_id;
  v_stock := coalesce(v_stock, 0);

  if v_stock >= p_quantity then
    insert into sales (
      channel, customer_name, customer_contact, customer_cpf, customer_phone,
      payment_method, status, discount_brl, partner_credit_id,
      shipping_zip_code, shipping_street_name, shipping_street_number, shipping_complement,
      shipping_neighborhood, shipping_city, shipping_federal_unit,
      notes
    ) values (
      'outro', v_credit.partner_name, v_credit.customer_contact, v_credit.customer_cpf, v_credit.customer_phone,
      'credito_parceiro', 'pago', v_line_total, v_credit.id,
      v_credit.shipping_zip_code, v_credit.shipping_street_name, v_credit.shipping_street_number, v_credit.shipping_complement,
      v_credit.shipping_neighborhood, v_credit.shipping_city, v_credit.shipping_federal_unit,
      'Resgatado do crédito de atacado — ' || v_credit.partner_name
    ) returning id into v_sale_id;

    insert into sale_items (sale_id, product_id, quantity, unit_price_brl, unit_cost_brl)
    values (v_sale_id, p_product_id, p_quantity, v_unit_price, v_product.cost_price_brl);

    insert into inventory_movements (product_id, type, quantity, sale_id, notes)
    values (p_product_id, 'saida', p_quantity, v_sale_id, 'Resgate de crédito de atacado — ' || v_credit.partner_name);

    select balance_remaining_brl into v_balance from get_partner_credit_summary(p_access_token);
    return query select 'pedido'::text, v_balance;
  else
    select ci.container_id into v_container_id
    from container_items ci
    join containers c on c.id = ci.container_id
    where ci.product_id = p_product_id and c.status <> 'liberado'
    order by c.eta_date nulls last
    limit 1;

    insert into partner_credit_reservations (partner_credit_id, product_id, container_id, quantity, unit_price_brl)
    values (v_credit.id, p_product_id, v_container_id, p_quantity, v_unit_price);

    select balance_remaining_brl into v_balance from get_partner_credit_summary(p_access_token);
    return query select 'reserva'::text, v_balance;
  end if;
end;
$$;

grant execute on function redeem_partner_credit(text, uuid, integer) to anon;

-- Exemplo de uso (NÃO roda sozinho — descomente e ajuste antes de rodar):
-- insert into partner_credits (partner_name, total_granted_brl, discount_pct, installments)
-- values ('Rildo Tristão da Silva — Apex Quadros', 32000, 25, 6)
-- returning access_token;
