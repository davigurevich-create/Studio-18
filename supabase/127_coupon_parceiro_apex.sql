-- ---------------------------------------------------------------------------
-- Cupom exclusivo do parceiro Apex — compra em lote com 35% OFF sobre o
-- preço cheio. 31,58% (não 30%) porque o desconto do Pix (5%) já embutido
-- no site empilha multiplicativamente com o do cupom: 0,95 × (1-31,58%) ≈
-- 0,65 do preço cheio. max_uses=1 por ser uma condição de uma compra só —
-- ajuste pelo painel (agora corrigido pra aceitar 2 casas decimais) se
-- precisar de outro limite.
-- ---------------------------------------------------------------------------
insert into coupons (code, discount_pct, free_shipping, active, max_uses, kind)
values ('PARCEIROAPEX', 31.58, true, true, 1, 'staff')
on conflict (code) do update set
  discount_pct = 31.58,
  free_shipping = true,
  active = true,
  max_uses = 1;
