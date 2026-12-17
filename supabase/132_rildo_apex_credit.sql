-- Studio 18 — cria o crédito de atacado do Rildo (Apex Quadros).
-- Rode no SQL Editor do Supabase.

insert into partner_credits (partner_name, total_granted_brl, discount_pct, installments)
values ('Rildo Tristão da Silva — Apex Quadros', 32000, 25, 6);

-- Rode essa consulta logo em seguida pra pegar o token do link:
select access_token, partner_name
from partner_credits
where partner_name = 'Rildo Tristão da Silva — Apex Quadros'
order by created_at desc
limit 1;
