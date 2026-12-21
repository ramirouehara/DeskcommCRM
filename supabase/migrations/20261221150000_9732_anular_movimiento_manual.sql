-- manifest: Anular un movimiento cargado a mano en Facturación (ramirouehara/noventacamisetas#53): función `fn_anular_movimiento_manual` y el índice único `financial_entries_una_anulacion_idx`. Un movimiento manual pagado no se borra ni se modifica (`trg_financial_entries_imutavel`): se anula con un movimiento opuesto (mismo monto, misma cuenta, dirección contraria, fecha de hoy en el huso de la organización) ligado por `reverses_entry_id`, con el motivo en la descripción. Solo Gerente o Administrador. Las ventas y compras de Productos se siguen anulando desde Productos. El índice garantiza que cada movimiento tenga a lo sumo una anulación. No cambia ningún dato existente.

-- Un movimiento se anula una sola vez, aunque lleguen dos pedidos al mismo tiempo.
create unique index if not exists financial_entries_una_anulacion_idx
  on public.financial_entries (reverses_entry_id)
  where reverses_entry_id is not null;

create or replace function public.fn_anular_movimiento_manual(
  p_org uuid,
  p_entry uuid,
  p_motivo text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_orig     record;
  v_motivo   text := trim(coalesce(p_motivo, ''));
  v_reversal uuid;
begin
  if auth.uid() is null or not public.fn_role_at_least(p_org, 'manager') then
    raise exception 'anulacion_forbidden' using errcode = '42501';
  end if;
  if v_motivo = '' then
    raise exception 'motivo_obligatorio' using errcode = '22023';
  end if;

  select * into v_orig from public.financial_entries
   where id = p_entry and organization_id = p_org
   for update;
  if not found then
    raise exception 'movimiento_no_encontrado' using errcode = 'P0002';
  end if;

  -- Ventas, compras y anulaciones tienen su propio camino (Productos).
  if v_orig.origin <> 'manual' then
    raise exception 'no_es_manual' using errcode = '22023';
  end if;
  -- Un movimiento pendiente todavía se puede borrar.
  if v_orig.paid_at is null then
    raise exception 'movimiento_pendiente' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.financial_entries
     where reverses_entry_id = v_orig.id and organization_id = p_org
  ) then
    raise exception 'movimiento_ya_anulado' using errcode = '22023';
  end if;

  insert into public.financial_entries
    (organization_id, account_id, account_plan_id, direction, amount_cents,
     currency, description, entry_date, status, paid_at, origin, reverses_entry_id, created_by_user_id)
  values (
    p_org, v_orig.account_id, v_orig.account_plan_id,
    case when v_orig.direction = 'in' then 'out' else 'in' end,
    v_orig.amount_cents, v_orig.currency,
    format('Anulación: %s (motivo: %s)', coalesce(v_orig.description, 'movimiento'), v_motivo),
    (now() at time zone (select fuso from public.fn_mes_de_custo(p_org)))::date,
    'paid', now(), 'reversal', v_orig.id, auth.uid()
  )
  returning id into v_reversal;

  return jsonb_build_object('entry_id', p_entry, 'reversal_entry_id', v_reversal);
end $$;

revoke execute on function public.fn_anular_movimiento_manual(uuid, uuid, text) from public, anon;
grant execute on function public.fn_anular_movimiento_manual(uuid, uuid, text) to authenticated;

-- Para volver atrás: borrar la función `fn_anular_movimiento_manual` y después
-- el índice `financial_entries_una_anulacion_idx`. Las anulaciones ya anotadas
-- quedan: son movimientos como cualquier otro.
