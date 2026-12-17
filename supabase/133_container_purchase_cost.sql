-- Studio 18 — registra o custo de COMPRA dos produtos de cada container
-- (valor final em reais, já com câmbio e taxa do cartão embutidos — saiu
-- do caixa da empresa) e conecta os 3 custos do container (compra, frete,
-- alfândega) automaticamente ao Financeiro, sem precisar lançar nada à
-- mão em "Despesas".
--
-- Mecanismo: um trigger mantém, pra cada container, até 3 despesas
-- "espelho" (uma por tipo de custo, category importacao/frete/taxas),
-- sempre em sincronia com os valores do próprio container — editar o
-- container atualiza a despesa, zerar um custo remove a despesa
-- correspondente. Essas despesas nunca devem ser editadas direto na aba
-- Financeiro (a próxima edição do container sobrescreve), só servem pra
-- aparecer certo nos totais/gráficos que já existem lá.
--
-- Rode no SQL Editor do Supabase.

alter table containers add column if not exists purchase_cost_brl numeric(12, 2) default 0;

create or replace function sync_container_expenses()
returns trigger
language plpgsql
as $$
begin
  delete from expenses where container_id = new.id;

  if coalesce(new.purchase_cost_brl, 0) > 0 then
    insert into expenses (expense_date, category, description, amount_brl, container_id, recurrence)
    values (coalesce(new.eta_date, current_date), 'importacao', 'Compra dos produtos — container ' || new.code, new.purchase_cost_brl, new.id, 'pontual');
  end if;

  if coalesce(new.freight_cost_brl, 0) > 0 then
    insert into expenses (expense_date, category, description, amount_brl, container_id, recurrence)
    values (coalesce(new.eta_date, current_date), 'frete', 'Frete internacional — container ' || new.code, new.freight_cost_brl, new.id, 'pontual');
  end if;

  if coalesce(new.customs_cost_brl, 0) > 0 then
    insert into expenses (expense_date, category, description, amount_brl, container_id, recurrence)
    values (coalesce(new.eta_date, current_date), 'taxas', 'Alfândega/impostos — container ' || new.code, new.customs_cost_brl, new.id, 'pontual');
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sync_container_expenses on containers;
create trigger trg_sync_container_expenses
after insert or update of purchase_cost_brl, freight_cost_brl, customs_cost_brl, eta_date, code
on containers
for each row execute function sync_container_expenses();

-- Containers que já existiam antes desse trigger existir não geraram
-- despesa nenhuma até agora — este update força o trigger a rodar pra
-- cada um (é um no-op se todos os custos já estiverem zerados).
update containers set code = code;
