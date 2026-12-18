-- manifest: Ventas de productos del catálogo (HU12 de Noventa Camisetas): tabla `catalog_product_sales` y las funciones `fn_registrar_venta_de_producto` y `fn_anular_venta_de_producto`. Registrar baja el stock de `catalog_products` (si el producto lo controla y alcanza) y anota el ingreso en `financial_entries`; anular devuelve el stock que se restó y anota el egreso que compensa el ingreso. Un regalo es una venta a $ 0: baja el stock y no mueve la caja. Nada se borra: la venta anulada queda con su motivo.

-- Ventas de productos del catálogo (HU12 de Noventa Camisetas).
--
-- Las comandas (`sales`) son para servicios: no tienen producto ni tocan el
-- stock. Esta tabla es la venta de UN producto del catálogo, con su cantidad.
-- La plata va al módulo Financiero como un movimiento más (`financial_entries`),
-- igual que la comanda finalizada.
--
-- Lo que se guarda al vender no se recalcula después:
-- - `unit_cost_cents`: el costo del producto en ese momento. Si después cambia
--   el costo, la venta no cambia.
-- - `stock_discounted`: si la venta restó stock. Al anular se devuelve solo lo
--   que se restó, aunque el producto haya cambiado "controla stock".
--
-- Nadie escribe la tabla directo: solo las dos funciones de abajo, que validan
-- el papel del usuario. Leer, la leen los miembros de la organización.

create table if not exists public.catalog_product_sales (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id uuid not null references public.catalog_products(id) on delete restrict,

  quantity integer not null check (quantity > 0),
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  total_cents bigint not null,
  unit_cost_cents bigint check (unit_cost_cents is null or unit_cost_cents >= 0),
  currency text not null check (char_length(currency) = 3),
  stock_discounted boolean not null,

  -- Un regalo ($ 0) no tiene forma de pago ni movimiento de caja.
  payment_method_id uuid references public.payment_methods(id) on delete restrict,
  contact_id uuid references public.contacts(id) on delete set null,
  entry_id uuid references public.financial_entries(id) on delete restrict,

  status text not null default 'registered' check (status in ('registered', 'voided')),
  voided_at timestamptz,
  void_reason text,
  voided_by_user_id uuid references auth.users(id) on delete set null,
  reversal_entry_id uuid references public.financial_entries(id) on delete restrict,

  created_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),

  constraint catalog_product_sales_total check (total_cents = quantity * unit_price_cents),
  constraint catalog_product_sales_pago check (
    (total_cents = 0 and payment_method_id is null and entry_id is null)
    or (total_cents > 0 and payment_method_id is not null and entry_id is not null)
  ),
  constraint catalog_product_sales_anulada check (
    (status = 'registered' and voided_at is null and void_reason is null and reversal_entry_id is null)
    or (status = 'voided' and voided_at is not null and length(trim(void_reason)) > 0
        and (reversal_entry_id is not null) = (entry_id is not null))
  )
);

create index if not exists catalog_product_sales_produto_idx
  on public.catalog_product_sales (organization_id, product_id, created_at desc);

alter table public.catalog_product_sales enable row level security;

drop policy if exists tenant_isolation_catalog_product_sales_select on public.catalog_product_sales;
create policy tenant_isolation_catalog_product_sales_select on public.catalog_product_sales
  for select using (
    (select public.fn_is_platform_admin())
      or organization_id in (select public.fn_user_org_ids())
  );

revoke all on public.catalog_product_sales from public, anon, authenticated;
grant select on public.catalog_product_sales to authenticated;
grant all on public.catalog_product_sales to service_role;

-- REGISTRAR una venta. Todo en una sola transacción: si algo falla, no queda
-- ni el stock bajado sin venta ni la plata anotada sin stock.
--
-- El stock se controla acá, con el producto bloqueado (`for update`): la ruta
-- ya validó con la regla R14, pero dos ventas al mismo tiempo de la última
-- camiseta solo se frenan en el banco. Si no alcanza, el error lleva en
-- `detail` cuántas quedan, para que la pantalla diga "Solo quedan N unidades."
--
-- El ingreso va con la categoría "Venta de productos" si la organización la
-- creó en el Financiero; si no, con la primera de ingresos, como la comanda.
create or replace function public.fn_registrar_venta_de_producto(
  p_org uuid,
  p_product uuid,
  p_quantity integer,
  p_unit_price_cents bigint,
  p_payment_method uuid default null,
  p_contact uuid default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_prod     record;
  v_total    bigint;
  v_conta    uuid;
  v_plano    uuid;
  v_entry    uuid;
  v_sale     uuid;
  v_restante integer;
begin
  if auth.uid() is null or not public.fn_role_at_least(p_org, 'agent') then
    raise exception 'venta_forbidden' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity < 1
     or p_unit_price_cents is null or p_unit_price_cents < 0 then
    raise exception 'venta_invalida' using errcode = '22023';
  end if;

  select * into v_prod from public.catalog_products
   where id = p_product and organization_id = p_org
   for update;
  if not found then
    raise exception 'producto_no_encontrado' using errcode = 'P0002';
  end if;
  if v_prod.controla_estoque and v_prod.quantidade < p_quantity then
    raise exception 'sin_stock' using errcode = '22023', detail = v_prod.quantidade::text;
  end if;

  if p_contact is not null and not exists (
    select 1 from public.contacts where id = p_contact and organization_id = p_org
  ) then
    raise exception 'contacto_de_otra_organizacion' using errcode = '42501';
  end if;

  v_total := p_quantity * p_unit_price_cents;

  if v_total > 0 then
    select account_id into v_conta from public.payment_methods
     where id = p_payment_method and organization_id = p_org and is_active;
    if not found then
      raise exception 'forma_de_pago_invalida' using errcode = '22023';
    end if;
    if v_conta is null then
      raise exception 'forma_sin_cuenta' using errcode = '22023';
    end if;

    select id into v_plano from public.account_plans
     where organization_id = p_org and direction = 'in' and is_active
     order by (lower(trim(name)) = 'venta de productos') desc, created_at
     limit 1;

    insert into public.financial_entries
      (organization_id, account_id, account_plan_id, direction, amount_cents,
       currency, description, status, paid_at, origin, created_by_user_id)
    values (
      p_org, v_conta, v_plano, 'in', v_total,
      v_prod.moeda, format('Venta: %s × %s', p_quantity, v_prod.nome),
      'paid', now(), 'sale', auth.uid()
    )
    returning id into v_entry;
  end if;

  if v_prod.controla_estoque then
    update public.catalog_products
       set quantidade = quantidade - p_quantity, updated_at = now()
     where id = p_product
    returning quantidade into v_restante;
  end if;

  insert into public.catalog_product_sales
    (organization_id, product_id, quantity, unit_price_cents, total_cents,
     unit_cost_cents, currency, stock_discounted, payment_method_id, contact_id,
     entry_id, created_by_user_id)
  values (
    p_org, p_product, p_quantity, p_unit_price_cents, v_total,
    v_prod.custo_cents, v_prod.moeda, v_prod.controla_estoque,
    case when v_total > 0 then p_payment_method end, p_contact,
    v_entry, auth.uid()
  )
  returning id into v_sale;

  return jsonb_build_object(
    'sale_id', v_sale,
    'total_cents', v_total,
    'entry_id', v_entry,
    'stock_restante', v_restante
  );
end $$;

revoke execute on function public.fn_registrar_venta_de_producto(uuid, uuid, integer, bigint, uuid, uuid) from public, anon;
grant execute on function public.fn_registrar_venta_de_producto(uuid, uuid, integer, bigint, uuid, uuid) to authenticated;

-- ANULAR una venta. Corrige un error de carga: la venta no se borra, queda
-- `voided` con su motivo. El stock vuelve solo si la venta lo había restado
-- (`stock_discounted`), y la caja se compensa con un egreso del mismo monto,
-- en la misma cuenta y categoría, como el estorno de la comanda: el ingreso
-- original está pagado y no se toca. Un regalo no movió la caja: no hay egreso.
--
-- ⚠️ Exige `manager`, un escalón más que registrar: deshacer plata que ya entró
-- es decisión de quien responde por la caja.
create or replace function public.fn_anular_venta_de_producto(
  p_org uuid,
  p_sale uuid,
  p_motivo text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_sale     record;
  v_orig     record;
  v_motivo   text := trim(coalesce(p_motivo, ''));
  v_reversal uuid;
  v_restante integer;
begin
  if auth.uid() is null or not public.fn_role_at_least(p_org, 'manager') then
    raise exception 'anulacion_forbidden' using errcode = '42501';
  end if;
  if v_motivo = '' then
    raise exception 'motivo_obligatorio' using errcode = '22023';
  end if;

  select * into v_sale from public.catalog_product_sales
   where id = p_sale and organization_id = p_org
   for update;
  if not found then
    raise exception 'venta_no_encontrada' using errcode = 'P0002';
  end if;
  if v_sale.status = 'voided' then
    raise exception 'venta_ya_anulada' using errcode = '22023';
  end if;

  if v_sale.entry_id is not null then
    select * into v_orig from public.financial_entries
     where id = v_sale.entry_id and organization_id = p_org;

    insert into public.financial_entries
      (organization_id, account_id, account_plan_id, direction, amount_cents,
       currency, description, status, paid_at, origin, reverses_entry_id, created_by_user_id)
    values (
      p_org, v_orig.account_id, v_orig.account_plan_id, 'out', v_orig.amount_cents,
      v_orig.currency, format('Anulación: %s', v_orig.description),
      'paid', now(), 'reversal', v_orig.id, auth.uid()
    )
    returning id into v_reversal;
  end if;

  if v_sale.stock_discounted then
    update public.catalog_products
       set quantidade = quantidade + v_sale.quantity, updated_at = now()
     where id = v_sale.product_id and organization_id = p_org
    returning quantidade into v_restante;
  end if;

  update public.catalog_product_sales
     set status = 'voided',
         voided_at = now(),
         void_reason = v_motivo,
         voided_by_user_id = auth.uid(),
         reversal_entry_id = v_reversal
   where id = p_sale;

  return jsonb_build_object(
    'sale_id', p_sale,
    'reversal_entry_id', v_reversal,
    'stock_restante', v_restante
  );
end $$;

revoke execute on function public.fn_anular_venta_de_producto(uuid, uuid, text) from public, anon;
grant execute on function public.fn_anular_venta_de_producto(uuid, uuid, text) to authenticated;
