-- Studio 18 — visão de pontos e clube por cliente, pra nova aba "Clube" no
-- painel de gestão. Hoje a equipe não tem onde ver, de forma consolidada,
-- quantos pontos cada cliente tem, em qual clube ele está e se já tem (ou já
-- usou) o cupom de benefício daquele nível — só dava pra ver isso espiando o
-- próprio "Minha Conta" do cliente. Rode no SQL Editor do Supabase.
--
-- Reaproveita a mesma lógica de faixas/desconto de activate_club_benefit()
-- (migration 111) — se um dia mudar os limiares/percentuais do clube, mudar
-- nos dois lugares (ou extrair pra uma função auxiliar única, se virar mais
-- um ponto de manutenção).
create or replace function get_customers_club_overview()
returns table (
  customer_email text,
  customer_name text,
  total_points bigint,
  rank_position bigint,
  club_name text,
  club_discount_pct numeric,
  active_coupon_code text,
  active_coupon_pct numeric,
  active_coupon_used boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with ranked as (
    select customer_email, total_points,
      rank() over (order by total_points desc) as rank_position
    from customer_total_points
  )
  select
    r.customer_email,
    -- Nome completo (não o truncado de get_display_name, que existe só pra
    -- não vazar nome de outro cliente no ranking público do site) — a
    -- equipe já vê o nome completo em Vendas, faz sentido ver aqui também.
    coalesce(
      (
        select cp.full_name from customer_profiles cp
        join auth.users u on u.id = cp.user_id
        where u.email = r.customer_email and cp.full_name is not null and trim(cp.full_name) <> ''
        limit 1
      ),
      (select s.customer_name from sales s where s.customer_contact = r.customer_email order by s.created_at desc limit 1)
    ) as customer_name,
    r.total_points,
    r.rank_position,
    case
      when r.total_points >= 100000 then 'Clube 100K'
      when r.total_points >= 75000 then 'Clube 75K'
      when r.total_points >= 50000 then 'Clube 50K'
      when r.total_points >= 25000 then 'Clube 25K'
      when r.total_points >= 10000 then 'Clube 10K'
      else null
    end as club_name,
    case
      when r.total_points >= 100000 then 50
      when r.total_points >= 75000 then 35
      when r.total_points >= 50000 then 20
      when r.total_points >= 25000 then 10
      when r.total_points >= 10000 then 5
      else null
    end as club_discount_pct,
    c.code as active_coupon_code,
    c.discount_pct as active_coupon_pct,
    (c.uses_count > 0) as active_coupon_used
  from ranked r
  left join lateral (
    select cc.code, cc.discount_pct, cc.uses_count
    from coupons cc
    join customer_profiles cp on cp.user_id = cc.owner_user_id
    join auth.users u on u.id = cp.user_id
    where u.email = r.customer_email and cc.kind = 'club_reward'
    order by cc.created_at desc
    limit 1
  ) c on true
  where is_staff()
  order by r.total_points desc;
$$;

grant execute on function get_customers_club_overview() to authenticated;
