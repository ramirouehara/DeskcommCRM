-- manifest: Compras de productos al proveedor (HU13 de Noventa Camisetas): tabla `catalog_product_purchases` y las funciones `fn_registrar_compra_de_producto` y `fn_anular_compra_de_producto`. Registrar sube el stock de `catalog_products` (si el producto lo controla), pasa el costo al promedio ponderado (o al precio de la compra si no controla stock) y anota el egreso en `financial_entries` con el origen nuevo `purchase`; anular (solo la última compra del producto) resta el stock que se sumó, devuelve el costo guardado y anota el ingreso que compensa el egreso. Una compra a $ 0 sube el stock y no mueve la caja. Nada se borra: la compra anulada queda con su motivo.

-- Compras de productos al proveedor (HU13 de Noventa Camisetas).
--
-- Es el espejo de las ventas de productos (9727): una compra de UN producto
-- del catálogo, con su cantidad. La plata sale por el módulo Financiero como
-- un movimiento más (`financial_entries`), con el origen `purchase`.
--
-- Por qué un origen propio: el costo de la mercadería ya entra en el costo de
-- lo vendido (cada venta guarda el costo del producto). Si el egreso de la
-- compra fuera `manual`, la pantalla de Resultados lo contaría además como
-- gasto del mes y lo restaría dos veces.
--
-- Lo que se guarda al comprar no se recalcula después:
-- - `stock_added`: si la compra sumó stock. Al anular se resta solo lo que se
--   sumó, aunque el producto haya cambiado "controla stock".
-- - `cost_before_cents`: el costo del producto antes de la compra. Al anular,
--   el costo vuelve a él. Por eso solo se anula la última compra del producto:
--   la siguiente partió del costo que dejó esta.
--
-- Nadie escribe la tabla directo: solo las dos funciones de abajo, que validan
-- el papel del usuario. Leer, la leen los miembros de la organización.

alter table public.financial_entries
  drop constraint if exists financial_entries_origin_check;
alter table public.financial_entries
  add constraint financial_entries_origin_check
  check (origin in ('manual', 'sale', 'reversal', 'recurring', 'purchase'));

create table if not exists public.catalog_product_purchases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id uuid not null references public.catalog_products(id) on delete restrict,
  supplier text not null check (length(trim(supplier)) > 0),

  quantity integer not null check (quantity > 0),
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  total_cents bigint not null,
  currency text not null check (char_length(currency) = 3),
  stock_added boolean not null,
  cost_before_cents bigint check (cost_before_cents is null or cost_before_cents >= 0),
  cost_after_cents bigint not null check (cost_after_cents >= 0),

  -- Una compra a $ 0 (regalo del proveedor) no tiene forma de pago ni movimiento.
  payment_method_id uuid references public.payment_methods(id) on delete restrict,
  entry_id uuid references public.financial_entries(id) on delete restrict,

  status text not null default 'registered' check (status in ('registered', 'voided')),
  voided_at timestamptz,
  void_reason text,
  voided_by_user_id uuid references auth.users(id) on delete set null,
  reversal_entry_id uuid references public.financial_entries(id) on delete restrict,

  created_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),

  constraint catalog_product_purchases_total check (total_cents = quantity * unit_price_cents),
  constraint catalog_product_purchases_pago check (
    (total_cents = 0 and payment_method_id is null and entry_id is null)
    or (total_cents > 0 and payment_method_id is not null and entry_id is not null)
  ),
  constraint catalog_product_purchases_anulada check (
    (status = 'registered' and voided_at is null and void_reason is null and reversal_entry_id is null)
    or (status = 'voided' and voided_at is not null and length(trim(void_reason)) > 0
        and (reversal_entry_id is not null) = (entry_id is not null))
  )
);

create index if not exists catalog_product_purchases_produto_idx
  on public.catalog_product_purchases (organization_id, product_id, created_at desc);

alter table public.catalog_product_purchases enable row level security;

drop policy if exists tenant_isolation_catalog_product_purchases_select on public.catalog_product_purchases;
create policy tenant_isolation_catalog_product_purchases_select on public.catalog_product_purchases
  for select using (
    (select public.fn_is_platform_admin())
      or organization_id in (select public.fn_user_org_ids())
  );

revoke all on public.catalog_product_purchases from public, anon, authenticated;
grant select on public.catalog_product_purchases to authenticated;
grant all on public.catalog_product_purchases to service_role;

-- REGISTRAR una compra. Todo en una sola transacción: si algo falla, no queda
-- ni el stock subido sin compra ni la plata anotada sin stock.
--
-- El costo se calcula acá, con el producto bloqueado (`for update`): la ruta
-- ya validó con la regla R16, pero dos compras al mismo tiempo del mismo
-- producto solo se ordenan en el banco. `created_at` usa `clock_timestamp()`
-- (no `now()`, que es la hora en que EMPEZÓ la transacción) para que la compra
-- que tomó el bloqueo después quede después, y "la última" sea la de verdad.
--
-- R16: promedio ponderado (stock × costo actual + total) ÷ stock nuevo,
-- redondeado al centavo; con el stock en 0, el costo es el de la compra; si
-- el producto no controla stock, el costo es el precio de la compra. Con stock
-- y sin costo cargado no se compra: no se inventa un costo.
--
-- La fecha del movimiento es la de HOY en el huso de la organización (el de
-- `fn_mes_de_custo`). El valor por defecto de `entry_date` es la fecha en UTC:
-- de noche, en Argentina, ya es la del día siguiente.
--
-- El egreso va con la categoría "Compra de mercadería" si la organización la
-- creó en el Financiero; si no, con la primera de egresos.
--
-- ⚠️ Exige `manager`: una compra saca plata y cambia el costo, que es lo que
-- muestra la ganancia en Resultados.
create or replace function public.fn_registrar_compra_de_producto(
  p_org uuid,
  p_product uuid,
  p_supplier text,
  p_quantity integer,
  p_unit_price_cents bigint,
  p_payment_method uuid default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_prod      record;
  v_supplier  text := trim(coalesce(p_supplier, ''));
  v_total     bigint;
  v_stock     integer;
  v_costo     bigint;
  v_conta     uuid;
  v_plano     uuid;
  v_entry     uuid;
  v_purchase  uuid;
begin
  if auth.uid() is null or not public.fn_role_at_least(p_org, 'manager') then
    raise exception 'compra_forbidden' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity < 1
     or p_unit_price_cents is null or p_unit_price_cents < 0 then
    raise exception 'compra_invalida' using errcode = '22023';
  end if;
  if v_supplier = '' then
    raise exception 'proveedor_obligatorio' using errcode = '22023';
  end if;

  select * into v_prod from public.catalog_products
   where id = p_product and organization_id = p_org
   for update;
  if not found then
    raise exception 'producto_no_encontrado' using errcode = 'P0002';
  end if;

  v_total := p_quantity * p_unit_price_cents;

  if v_prod.controla_estoque then
    if v_prod.quantidade > 0 and v_prod.custo_cents is null then
      raise exception 'stock_sin_costo' using errcode = '22023';
    end if;
    v_stock := v_prod.quantidade + p_quantity;
    v_costo := round(
      (v_prod.quantidade::numeric * coalesce(v_prod.custo_cents, 0) + v_total) / v_stock
    )::bigint;
  else
    v_stock := v_prod.quantidade;
    v_costo := p_unit_price_cents;
  end if;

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
     where organization_id = p_org and direction = 'out' and is_active
     order by (lower(trim(name)) = 'compra de mercadería') desc, created_at
     limit 1;

    insert into public.financial_entries
      (organization_id, account_id, account_plan_id, direction, amount_cents,
       currency, description, entry_date, status, paid_at, origin, created_by_user_id)
    values (
      p_org, v_conta, v_plano, 'out', v_total,
      v_prod.moeda, format('Compra: %s × %s (%s)', p_quantity, v_prod.nome, v_supplier),
      (now() at time zone (select fuso from public.fn_mes_de_custo(p_org)))::date,
      'paid', now(), 'purchase', auth.uid()
    )
    returning id into v_entry;
  end if;

  update public.catalog_products
     set quantidade = v_stock, custo_cents = v_costo, updated_at = now()
   where id = p_product;

  insert into public.catalog_product_purchases
    (organization_id, product_id, supplier, quantity, unit_price_cents, total_cents,
     currency, stock_added, cost_before_cents, cost_after_cents,
     payment_method_id, entry_id, created_by_user_id)
  values (
    p_org, p_product, v_supplier, p_quantity, p_unit_price_cents, v_total,
    v_prod.moeda, v_prod.controla_estoque, v_prod.custo_cents, v_costo,
    case when v_total > 0 then p_payment_method end, v_entry, auth.uid()
  )
  returning id into v_purchase;

  return jsonb_build_object(
    'purchase_id', v_purchase,
    'total_cents', v_total,
    'entry_id', v_entry,
    'stock_nuevo', v_stock,
    'costo_nuevo_cents', v_costo
  );
end $$;

revoke execute on function public.fn_registrar_compra_de_producto(uuid, uuid, text, integer, bigint, uuid) from public, anon;
grant execute on function public.fn_registrar_compra_de_producto(uuid, uuid, text, integer, bigint, uuid) to authenticated;

-- ANULAR una compra. Corrige un error de carga: la compra no se borra, queda
-- `voided` con su motivo.
--
-- Solo la última compra registrada del producto: el costo de la siguiente se
-- calculó sobre el que dejó esta, así que sacar una del medio dejaría mal todo
-- lo de arriba ("Primero anulá la compra más nueva de este producto.").
--
-- El stock baja solo si la compra lo había sumado (`stock_added`), y nunca
-- queda negativo: si ya se vendieron esas unidades, no se anula. El costo
-- vuelve al que tenía el producto antes de la compra. La caja se compensa con
-- un ingreso del mismo monto, en la misma cuenta y categoría, como la
-- anulación de una venta: el egreso original está pagado y no se toca.
create or replace function public.fn_anular_compra_de_producto(
  p_org uuid,
  p_purchase uuid,
  p_motivo text
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_compra   record;
  v_prod     record;
  v_orig     record;
  v_motivo   text := trim(coalesce(p_motivo, ''));
  v_stock    integer;
  v_reversal uuid;
begin
  if auth.uid() is null or not public.fn_role_at_least(p_org, 'manager') then
    raise exception 'anulacion_forbidden' using errcode = '42501';
  end if;
  if v_motivo = '' then
    raise exception 'motivo_obligatorio' using errcode = '22023';
  end if;

  select * into v_compra from public.catalog_product_purchases
   where id = p_purchase and organization_id = p_org;
  if not found then
    raise exception 'compra_no_encontrada' using errcode = 'P0002';
  end if;

  -- El mismo orden de bloqueo que al registrar (primero el producto): así una
  -- compra nueva y una anulación del mismo producto no se cruzan.
  select * into v_prod from public.catalog_products
   where id = v_compra.product_id and organization_id = p_org
   for update;

  select * into v_compra from public.catalog_product_purchases
   where id = p_purchase
   for update;
  if v_compra.status = 'voided' then
    raise exception 'compra_ya_anulada' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.catalog_product_purchases
     where organization_id = p_org
       and product_id = v_compra.product_id
       and status = 'registered'
       and (created_at, id) > (v_compra.created_at, v_compra.id)
  ) then
    raise exception 'no_es_la_ultima' using errcode = '22023';
  end if;

  v_stock := v_prod.quantidade;
  if v_compra.stock_added then
    v_stock := v_prod.quantidade - v_compra.quantity;
    if v_stock < 0 then
      raise exception 'unidades_vendidas' using errcode = '22023';
    end if;
  end if;

  if v_compra.entry_id is not null then
    select * into v_orig from public.financial_entries
     where id = v_compra.entry_id and organization_id = p_org;

    insert into public.financial_entries
      (organization_id, account_id, account_plan_id, direction, amount_cents,
       currency, description, entry_date, status, paid_at, origin, reverses_entry_id, created_by_user_id)
    values (
      p_org, v_orig.account_id, v_orig.account_plan_id, 'in', v_orig.amount_cents,
      v_orig.currency, format('Anulación: %s', v_orig.description),
      (now() at time zone (select fuso from public.fn_mes_de_custo(p_org)))::date,
      'paid', now(), 'reversal', v_orig.id, auth.uid()
    )
    returning id into v_reversal;
  end if;

  update public.catalog_products
     set quantidade = v_stock, custo_cents = v_compra.cost_before_cents, updated_at = now()
   where id = v_compra.product_id and organization_id = p_org;

  update public.catalog_product_purchases
     set status = 'voided',
         voided_at = now(),
         void_reason = v_motivo,
         voided_by_user_id = auth.uid(),
         reversal_entry_id = v_reversal
   where id = p_purchase;

  return jsonb_build_object(
    'purchase_id', p_purchase,
    'reversal_entry_id', v_reversal,
    'stock_nuevo', v_stock,
    'costo_nuevo_cents', v_compra.cost_before_cents
  );
end $$;

revoke execute on function public.fn_anular_compra_de_producto(uuid, uuid, text) from public, anon;
grant execute on function public.fn_anular_compra_de_producto(uuid, uuid, text) to authenticated;
