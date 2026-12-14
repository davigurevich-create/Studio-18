-- Studio 18 — promoção de Natal em parceria com o Rogério Toys.
--
-- ROGERIOTOYS20: 20% de desconto, válido até 25/12/2026, pros seguidores
-- dele (substitui a parceria anterior, ROGERIOTOYS15, desativada em
-- 100_coupon_inactive_message.sql).
--
-- R1300GS50: 50% de desconto na moto BMW R1300GS (S18-002) — só fica
-- disponível pra quem já tem uma compra PAGA no histórico usando o cupom
-- ROGERIOTOYS20. Não é um cupom pessoal gerado por cliente (como o
-- CLUBE-XXXXXX do benefício de clube): é um único código compartilhado,
-- cuja elegibilidade é checada a cada tentativa de uso — ninguém mais
-- precisa ser avisado nem nada precisa ser criado quando o primeiro pedido
-- é pago, a checagem acontece na hora.
--
-- Rode no SQL Editor do Supabase.

-- inactive_message deveria já existir (criada em 100_coupon_inactive_message.sql),
-- mas essa migration aparentemente nunca rodou em produção — "if not exists"
-- cobre os dois casos sem dar erro.
alter table coupons add column if not exists inactive_message text;
alter table coupons add column if not exists requires_prior_coupon_code text;
alter table coupons add column if not exists restricted_to_sku text;

insert into coupons (code, discount_pct, active, kind, expires_at)
values ('ROGERIOTOYS20', 20, true, 'staff', '2026-12-26T00:00:00-03:00')
on conflict (code) do update set
  discount_pct = 20,
  active = true,
  expires_at = '2026-12-26T00:00:00-03:00';

insert into coupons (code, discount_pct, active, kind, requires_prior_coupon_code, restricted_to_sku, inactive_message)
values (
  'R1300GS50',
  50,
  true,
  'staff',
  'ROGERIOTOYS20',
  'S18-002',
  'Esse cupom é exclusivo pra quem já finalizou uma compra usando o cupom ROGERIOTOYS20, levando só o set BMW R1300GS no carrinho.'
)
on conflict (code) do update set
  discount_pct = 50,
  active = true,
  requires_prior_coupon_code = 'ROGERIOTOYS20',
  restricted_to_sku = 'S18-002',
  inactive_message = excluded.inactive_message;

-- validate_coupon precisa do formato de retorno (e agora dos parâmetros)
-- trocado — Postgres não deixa mudar isso com CREATE OR REPLACE, precisa
-- apagar antes de recriar. Aproveitando pra trazer de volta o campo
-- "message" (mensagem customizada de cupom inativo/inelegível), que
-- 106_coupon_free_shipping.sql derrubou sem querer ao recriar a função sem
-- ele — desde então todo cupom inativo mostrava só o genérico "cupom
-- inválido, expirado ou esgotado" no checkout, mesmo os poucos com
-- inactive_message cadastrado.
drop function if exists validate_coupon(text);

create function validate_coupon(coupon_code text, customer_email text default null, cart_skus text[] default null)
returns table (valid boolean, discount_pct numeric, free_shipping boolean, additive_with_pix boolean, message text)
language plpgsql
security definer
set search_path = public
as $$
declare
  c coupons%rowtype;
  eligible boolean;
begin
  select * into c from coupons where lower(code) = lower(coupon_code) limit 1;

  if c.id is null then
    return query select false, null::numeric, false, false, null::text;
    return;
  end if;

  eligible := true;

  -- elegibilidade por compra anterior (ex: R1300GS50 exige ROGERIOTOYS20
  -- já usado numa compra PAGA — pendente/cancelada não conta)
  if eligible and c.requires_prior_coupon_code is not null then
    eligible := customer_email is not null and exists (
      select 1 from sales s
      where lower(s.customer_contact) = lower(customer_email)
        and s.status in ('pago', 'enviado', 'entregue')
        and lower(s.coupon_code) = lower(c.requires_prior_coupon_code)
    );
  end if;

  -- restrição de carrinho (ex: R1300GS50 só vale levando só aquele SKU)
  if eligible and c.restricted_to_sku is not null then
    eligible := cart_skus is not null
      and array_length(cart_skus, 1) = 1
      and cart_skus[1] = c.restricted_to_sku;
  end if;

  if c.active
    and (c.expires_at is null or c.expires_at > now())
    and (c.max_uses is null or c.uses_count < c.max_uses)
    and eligible
  then
    return query select true, c.discount_pct, c.free_shipping, c.additive_with_pix, null::text;
  else
    return query select false, null::numeric, false, false, c.inactive_message;
  end if;
end;
$$;

grant execute on function validate_coupon(text, text, text[]) to anon;
