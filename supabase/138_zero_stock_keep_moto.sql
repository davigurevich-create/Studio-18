-- Studio 18 — zera o estoque de novo, dessa vez mantendo só as 5
-- unidades da BMW R1300GS (S18-002) de fora da baixa.
-- Rode no SQL Editor do Supabase.

insert into inventory_movements (product_id, type, quantity, notes)
select product_id, 'saida', quantity_in_stock, 'Encerramento das operações — estoque zerado manualmente (mantendo a moto)'
from product_stock
where quantity_in_stock > 0
  and sku <> 'S18-002';
