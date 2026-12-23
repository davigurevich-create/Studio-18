-- Studio 18 — duas ações:
--
-- 1. Zera o estoque de TODOS os produtos (lança uma saída igual ao
--    estoque atual de cada um, pra registrar a baixa no histórico em vez
--    de apagar movimentações antigas) — o site passa a mostrar
--    "Esgotado" em tudo.
-- 2. Remove de vez o Audi RS6 Avant (S18-018), Aston Martin Valour
--    (S18-021) e AMG ONE (S18-023) — os 3 eram "placeholders" sem preço
--    definido e zero estoque real desde que entraram (ver migrations
--    061/097), então seguem o mesmo padrão já usado pro McLaren Senna
--    GTR (095): confere que não tem venda de verdade antes, e só então
--    apaga.
--
-- Rode no SQL Editor do Supabase, bloco por bloco.

-- ---------------------------------------------------------------------------
-- Bloco 1 — zera o estoque de tudo (idempotente: rodar de novo não faz
-- nada, porque depois disso quantity_in_stock já está em 0 em todo mundo).
-- ---------------------------------------------------------------------------
insert into inventory_movements (product_id, type, quantity, notes)
select product_id, 'saida', quantity_in_stock, 'Encerramento das operações — estoque zerado manualmente'
from product_stock
where quantity_in_stock > 0;

-- ---------------------------------------------------------------------------
-- Bloco 2 — confere que os 3 produtos não têm nenhuma venda de verdade
-- antes de apagar. Se aparecer alguma linha aqui, PARE e me avise antes
-- de rodar o Bloco 3 — a remoção falharia de qualquer forma por
-- segurança (FK), mas é bom saber o motivo antes.
-- ---------------------------------------------------------------------------
select p.sku, p.name, s.id as sale_id, s.sale_date, s.customer_name, si.quantity, si.unit_price_brl
from sale_items si
join sales s on s.id = si.sale_id
join products p on p.id = si.product_id
where p.sku in ('S18-018', 'S18-021', 'S18-023');

-- ---------------------------------------------------------------------------
-- Bloco 3 — apaga os 3 produtos (lista de espera/favoritos associados
-- vão junto, é cascade). Se existir alguma venda de verdade (Bloco 2 não
-- vazio), isso vai dar erro de "violates foreign key constraint" em vez
-- de apagar — nesse caso, me chama antes de continuar.
-- ---------------------------------------------------------------------------
delete from products
where sku in ('S18-018', 'S18-021', 'S18-023');
