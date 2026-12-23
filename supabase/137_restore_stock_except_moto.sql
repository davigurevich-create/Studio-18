-- Studio 18 — desfaz o zeramento de estoque (migration 136) pra todos os
-- produtos, EXCETO a BMW R1300GS (S18-002), que fica zerada e ganha 5
-- unidades novas que voltaram.
--
-- Mecanismo: a 136 lançou uma saída com a nota exata "Encerramento das
-- operações — estoque zerado manualmente" pra cada produto que tinha
-- estoque — apagar essas linhas (menos a da moto) restaura o saldo de
-- cada produto pro que era antes, sem precisar saber os números de
-- cabeça. A linha da moto permanece (mantém ela zerada), e uma entrada
-- nova de 5 unidades é lançada por cima.
--
-- Rode no SQL Editor do Supabase.

-- Bloco 1 — confere o que vai ser restaurado antes de rodar de vez
-- (cada linha aqui é um produto que volta a ter o estoque de antes).
select p.sku, p.name, m.quantity as sera_restaurado
from inventory_movements m
join products p on p.id = m.product_id
where m.notes = 'Encerramento das operações — estoque zerado manualmente'
  and p.sku <> 'S18-002'
order by p.sku;

-- Bloco 2 — restaura todo mundo, menos a moto.
delete from inventory_movements
where notes = 'Encerramento das operações — estoque zerado manualmente'
  and product_id <> (select id from products where sku = 'S18-002');

-- Bloco 3 — as 5 unidades novas da BMW R1300GS (continua zerada antes
-- disso, pela saída da 136 que permanece).
insert into inventory_movements (product_id, type, quantity, notes)
select id, 'entrada', 5, 'Reposição — 5 unidades que voltaram'
from products
where sku = 'S18-002';
