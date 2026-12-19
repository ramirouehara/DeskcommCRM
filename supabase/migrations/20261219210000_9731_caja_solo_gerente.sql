-- manifest: La caja (`financial_entries`) la leen y la escriben directo solo un Gerente o un Administrador (ramirouehara/noventacamisetas#42): las cuatro policies pasan a exigir `manager`. Las rutas y la pantalla de Facturación ya lo exigían, pero la tabla se podía leer y escribir directo por PostgREST con la sesión de un Asesor. Vender, comprar, cobrar comandas y honorarios no cambia: esas funciones son `security definer` y revisan el rol por su cuenta. No cambia ningún dato.

-- El rol se pregunta una vez por organización y no por cada movimiento.
drop policy if exists tenant_isolation_financial_entries_read on public.financial_entries;
create policy tenant_isolation_financial_entries_read on public.financial_entries
  for select using (
    (select public.fn_is_platform_admin())
      or organization_id in (
        select o.id from public.fn_user_org_ids() as o(id)
         where public.fn_role_at_least(o.id, 'manager'))
  );

drop policy if exists tenant_isolation_financial_entries_write on public.financial_entries;
create policy tenant_isolation_financial_entries_write on public.financial_entries
  for update using (
    organization_id in (select public.fn_user_org_ids())
      or (select public.fn_is_platform_admin_full())
  ) with check (
    public.fn_is_platform_admin_full()
      or (organization_id in (select public.fn_user_org_ids())
          and public.fn_role_at_least(organization_id, 'manager'))
  );

drop policy if exists tenant_isolation_financial_entries_insert on public.financial_entries;
create policy tenant_isolation_financial_entries_insert on public.financial_entries
  for insert with check (
    public.fn_is_platform_admin_full()
      or (organization_id in (select public.fn_user_org_ids())
          and public.fn_role_at_least(organization_id, 'manager'))
  );

drop policy if exists tenant_isolation_financial_entries_delete on public.financial_entries;
create policy tenant_isolation_financial_entries_delete on public.financial_entries
  for delete using (
    (select public.fn_is_platform_admin_full())
      or (organization_id in (select public.fn_user_org_ids())
          and public.fn_role_at_least(organization_id, 'manager'))
  );

-- Para volver atrás, correr esto:
--
-- drop policy if exists tenant_isolation_financial_entries_read on public.financial_entries;
-- create policy tenant_isolation_financial_entries_read on public.financial_entries
--   for select using (
--     organization_id in (select public.fn_user_org_ids()) or public.fn_is_platform_admin()
--   );
--
-- drop policy if exists tenant_isolation_financial_entries_write on public.financial_entries;
-- create policy tenant_isolation_financial_entries_write on public.financial_entries
--   for update using (
--     organization_id in (select public.fn_user_org_ids())
--       or (select public.fn_is_platform_admin_full())
--   ) with check (
--     public.fn_is_platform_admin_full()
--       or (organization_id in (select public.fn_user_org_ids())
--           and public.fn_role_at_least(organization_id, 'agent'))
--   );
--
-- drop policy if exists tenant_isolation_financial_entries_insert on public.financial_entries;
-- create policy tenant_isolation_financial_entries_insert on public.financial_entries
--   for insert with check (
--     public.fn_is_platform_admin_full()
--       or (organization_id in (select public.fn_user_org_ids())
--           and public.fn_role_at_least(organization_id, 'agent'))
--   );
--
-- drop policy if exists tenant_isolation_financial_entries_delete on public.financial_entries;
-- create policy tenant_isolation_financial_entries_delete on public.financial_entries
--   for delete using (
--     (select public.fn_is_platform_admin_full())
--       or (organization_id in (select public.fn_user_org_ids())
--           and public.fn_role_at_least(organization_id, 'agent'))
--   );
