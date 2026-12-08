-- Studio 18 — apaga 2 tentativas de compra canceladas com nomes ofensivos
-- (mensagem direta a um dos sócios, 07/12/2026) — não são clientes reais,
-- só lixo/assédio que não deve ficar residindo na base. Rode no SQL Editor
-- do Supabase.
--
-- sale_items é apagado sozinho (on delete cascade). Casando pelo prefixo do
-- ID mostrado no painel de Vendas (8 caracteres) — a chance de colisão é
-- desprezível, mas o bloco 1 serve pra conferir antes de apagar de verdade.

-- Bloco 1 — rode primeiro só pra conferir que são exatamente essas 2 vendas
select id, sale_date, customer_name, customer_contact, status, shipping_cost_brl, discount_brl
from sales
where status = 'cancelado'
  and (id::text like '25e9d22a%' or id::text like 'dc520a8c%');

-- Bloco 2 — depois de conferir a lista acima, rode este delete
delete from sales
where status = 'cancelado'
  and (id::text like '25e9d22a%' or id::text like 'dc520a8c%');
