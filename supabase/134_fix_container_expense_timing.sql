-- Studio 18 — corrige o momento em que cada custo do container vira
-- despesa de verdade no Financeiro (regime de caixa, não de competência):
--
--   - Compra dos produtos: já foi paga no ato — entra como despesa
--     imediatamente, datada de quando o container foi registrado.
--   - Frete + Alfândega: só saem do caixa quando a mercadoria chega no
--     Brasil de verdade — antes disso ficam só como estimativa no
--     cadastro do container, sem aparecer no Financeiro. Só viram
--     despesa (datada do dia da chegada) quando "Chegou em" for
--     preenchido.
--
-- A versão anterior (migration 133) datava os 3 custos com a mesma data
-- (eta_date) e sempre que o container era editado, por qualquer motivo —
-- inclusive reabrir a data da compra pra "agora", que estava errado pra
-- um custo que já tinha sido pago antes.
--
-- Rode no SQL Editor do Supabase.

create or replace function sync_container_expenses()
returns trigger
language plpgsql
as $$
begin
  delete from expenses where container_id = new.id;

  if coalesce(new.purchase_cost_brl, 0) > 0 then
    insert into expenses (expense_date, category, description, amount_brl, container_id, recurrence)
    values (new.created_at::date, 'importacao', 'Compra dos produtos — container ' || new.code, new.purchase_cost_brl, new.id, 'pontual');
  end if;

  -- frete/alfândega só entram quando a mercadoria realmente chegou —
  -- antes disso, freight_cost_brl/customs_cost_brl são só estimativa.
  if new.arrival_date is not null then
    if coalesce(new.freight_cost_brl, 0) > 0 then
      insert into expenses (expense_date, category, description, amount_brl, container_id, recurrence)
      values (new.arrival_date, 'frete', 'Frete internacional — container ' || new.code, new.freight_cost_brl, new.id, 'pontual');
    end if;

    if coalesce(new.customs_cost_brl, 0) > 0 then
      insert into expenses (expense_date, category, description, amount_brl, container_id, recurrence)
      values (new.arrival_date, 'taxas', 'Alfândega/impostos — container ' || new.code, new.customs_cost_brl, new.id, 'pontual');
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sync_container_expenses on containers;
create trigger trg_sync_container_expenses
after insert or update of purchase_cost_brl, freight_cost_brl, customs_cost_brl, eta_date, arrival_date, code
on containers
for each row execute function sync_container_expenses();

-- Reaplica a lógica corrigida em tudo que já existe — remove na hora
-- qualquer despesa de frete/alfândega lançada cedo demais (container sem
-- "Chegou em" ainda).
update containers set code = code;
