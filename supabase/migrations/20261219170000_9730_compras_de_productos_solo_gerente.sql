-- manifest: Las compras al proveedor las lee solo un Gerente o un Administrador (HU13 de Noventa Camisetas): la policy de lectura de `catalog_product_purchases` pasa a exigir `fn_role_at_least(organization_id, 'manager')`. Las rutas y la pantalla ya lo exigían, pero la tabla se podía leer directo por PostgREST con la sesión de un Asesor o de un usuario de solo lectura. No cambia ningún dato.

-- Corrección de la 9728: la policy solo miraba la organización, no el rol.
drop policy if exists tenant_isolation_catalog_product_purchases_select on public.catalog_product_purchases;
create policy tenant_isolation_catalog_product_purchases_select on public.catalog_product_purchases
  for select using (
    (select public.fn_is_platform_admin())
      or (organization_id in (select public.fn_user_org_ids())
          and public.fn_role_at_least(organization_id, 'manager'))
  );
