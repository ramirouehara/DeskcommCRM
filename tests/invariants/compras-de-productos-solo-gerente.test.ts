import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

/**
 * LAS COMPRAS AL PROVEEDOR LAS LEE SOLO UN GERENTE O UN ADMINISTRADOR (HU13).
 *
 * Las rutas y la pantalla ya exigen `manager`, pero PostgREST está expuesto al
 * navegador: con su propia sesión, un Asesor podía pedir la tabla directo a la
 * base y ver proveedores y precios de compra. Acá se mide esa puerta: `set role
 * authenticated` más el JWT de cada usuario.
 *
 * Cada negativa va con su control positivo: si la tabla quedara vacía o la
 * policy negara a todos, el Gerente tampoco leería y el test fallaría.
 */

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qtA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "c0a9b130-0000-4000-8000-00000000000a";
const OTRA_ORG = "c0a9b130-0000-4000-8000-00000000000b";
const PRODUCTO = "c0a9b130-2222-4000-8000-000000000001";
const USUARIOS = {
  viewer: "c0a9b130-1111-4000-8000-000000000001",
  agent: "c0a9b130-1111-4000-8000-000000000002",
  manager: "c0a9b130-1111-4000-8000-000000000003",
  admin: "c0a9b130-1111-4000-8000-000000000004",
  managerDeOtraOrg: "c0a9b130-1111-4000-8000-000000000005",
};

/** Cuántas compras de ORG ve ese usuario pidiéndolas directo a la base. */
function comprasQueVe(userId: string): number {
  const salida = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false) \\g /dev/null
    select count(*) from public.catalog_product_purchases where organization_id = '${ORG}';
  `);
  return Number(salida);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USUARIOS.viewer}',           'compras-viewer@invariant.test'),
      ('${USUARIOS.agent}',            'compras-agent@invariant.test'),
      ('${USUARIOS.manager}',          'compras-manager@invariant.test'),
      ('${USUARIOS.admin}',            'compras-admin@invariant.test'),
      ('${USUARIOS.managerDeOtraOrg}', 'compras-otra-org@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}',      'compras-rbac',   'Compras RBAC',   'Compras RBAC'),
      ('${OTRA_ORG}', 'compras-rbac-2', 'Compras RBAC 2', 'Compras RBAC 2')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USUARIOS.viewer}',           '${ORG}',      'viewer',  now()),
      ('${USUARIOS.agent}',            '${ORG}',      'agent',   now()),
      ('${USUARIOS.manager}',          '${ORG}',      'manager', now()),
      ('${USUARIOS.admin}',            '${ORG}',      'admin',   now()),
      ('${USUARIOS.managerDeOtraOrg}', '${OTRA_ORG}', 'manager', now())
      on conflict do nothing;

    insert into public.catalog_products (id, organization_id, codigo, nome, preco_cents)
      values ('${PRODUCTO}', '${ORG}', 'COMPRAS-RBAC', 'Producto de prueba', 0)
      on conflict (id) do nothing;

    delete from public.catalog_product_purchases where organization_id = '${ORG}';
    insert into public.catalog_product_purchases
      (organization_id, product_id, supplier, quantity, unit_price_cents, total_cents,
       currency, stock_added, cost_after_cents)
      values ('${ORG}', '${PRODUCTO}', 'Proveedor de prueba', 1, 0, 0, 'ARS', false, 0);
  `);
});

describe("quién lee las compras al proveedor directo de la base", () => {
  it("el Gerente y el Administrador las leen", () => {
    expect(comprasQueVe(USUARIOS.manager)).toBe(1);
    expect(comprasQueVe(USUARIOS.admin)).toBe(1);
  });

  it("el Asesor no las lee", () => {
    expect(comprasQueVe(USUARIOS.agent)).toBe(0);
  });

  it("el usuario de solo lectura no las lee", () => {
    expect(comprasQueVe(USUARIOS.viewer)).toBe(0);
  });

  it("un Gerente de otra organización no las lee", () => {
    expect(comprasQueVe(USUARIOS.managerDeOtraOrg)).toBe(0);
  });
});
