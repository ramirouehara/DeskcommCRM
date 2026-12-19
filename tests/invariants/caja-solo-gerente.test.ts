import { execFileSync } from "node:child_process";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * LA CAJA LA LEE Y LA ESCRIBE SOLO UN GERENTE O UN ADMINISTRADOR
 * (ramirouehara/noventacamisetas#42).
 *
 * Las rutas y la pantalla de Facturación ya exigen `manager`, pero PostgREST
 * está expuesto al navegador: con su propia sesión, un Asesor podía pedir
 * `financial_entries` directo a la base. Acá se mide esa puerta: `set role
 * authenticated` más el JWT de cada usuario.
 *
 * Lo que NO puede cambiar: el Asesor vende y cobra comandas. Esas funciones son
 * `security definer`, revisan el rol por su cuenta y anotan el movimiento ellas.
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
    { input: script, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}

const ORG = "c0a9b420-0000-4000-8000-00000000000a";
const OTRA_ORG = "c0a9b420-0000-4000-8000-00000000000b";
const CUENTA = "c0a9b420-2222-4000-8000-000000000001";
const FORMA = "c0a9b420-2222-4000-8000-000000000002";
const PRODUCTO = "c0a9b420-2222-4000-8000-000000000003";
const MOVIMIENTO = "c0a9b420-2222-4000-8000-000000000004";
const COMANDA = "c0a9b420-2222-4000-8000-000000000005";
const CONTACTO = "c0a9b420-2222-4000-8000-000000000006";
const USUARIOS = {
  viewer: "c0a9b420-1111-4000-8000-000000000001",
  agent: "c0a9b420-1111-4000-8000-000000000002",
  manager: "c0a9b420-1111-4000-8000-000000000003",
  admin: "c0a9b420-1111-4000-8000-000000000004",
  gerenteDeOtraOrg: "c0a9b420-1111-4000-8000-000000000005",
  gerenteRevocado: "c0a9b420-1111-4000-8000-000000000006",
  soporteDeLectura: "c0a9b420-1111-4000-8000-000000000007",
} as const;
type Usuario = keyof typeof USUARIOS;

/** Corre la consulta con la sesión de ese usuario, como llega por PostgREST. */
function como(usuario: Usuario, consulta: string): string {
  return sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${USUARIOS[usuario]}"}', false) \\g /dev/null
    ${consulta}
  `);
}

/** `true` si la base rechazó la escritura por permisos; otro error se propaga. */
function rechazada(usuario: Usuario, consulta: string): boolean {
  try {
    como(usuario, consulta);
    return false;
  } catch (e) {
    const detalle = String((e as { stderr?: unknown }).stderr ?? e);
    if (!/row-level security/.test(detalle)) throw e;
    return true;
  }
}

const movimientos = (): number =>
  Number(sql(`select count(*) from public.financial_entries where organization_id = '${ORG}';`));
const ve = (usuario: Usuario): number =>
  Number(como(usuario, `select count(*) from public.financial_entries where organization_id = '${ORG}';`));
const descripcion = (): string =>
  sql(`select description from public.financial_entries where id = '${MOVIMIENTO}';`);

const CARGAR = `insert into public.financial_entries
  (organization_id, account_id, direction, amount_cents, description)
  values ('${ORG}', '${CUENTA}', 'out', 700, 'cargado directo');`;
const CAMBIAR = `update public.financial_entries set description = 'cambiado' where id = '${MOVIMIENTO}';`;
const CAMBIAR_SIN_FILTRO = `update public.financial_entries set description = 'cambiado';`;
const BORRAR = `delete from public.financial_entries where id = '${MOVIMIENTO}';`;

beforeAll(() => {
  sql(`
    select public.fn_financeiro_provisionar() \\g /dev/null

    insert into auth.users (id, email) values
      ${Object.entries(USUARIOS).map(([n, id]) => `('${id}', 'caja-${n.toLowerCase()}@invariant.test')`).join(", ")};
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'caja-rbac', 'Caja RBAC', 'Caja RBAC'),
      ('${OTRA_ORG}', 'caja-rbac-2', 'Caja RBAC 2', 'Caja RBAC 2');
    insert into public.user_organizations (user_id, organization_id, role, accepted_at, revoked_at) values
      ('${USUARIOS.viewer}',  '${ORG}', 'viewer',  now(), null),
      ('${USUARIOS.agent}',   '${ORG}', 'agent',   now(), null),
      ('${USUARIOS.manager}', '${ORG}', 'manager', now(), null),
      ('${USUARIOS.admin}',   '${ORG}', 'admin',   now(), null),
      ('${USUARIOS.gerenteDeOtraOrg}', '${OTRA_ORG}', 'manager', now(), null),
      ('${USUARIOS.gerenteRevocado}',  '${ORG}', 'manager', now(), now());
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason) values
      ('${USUARIOS.soporteDeLectura}', '${USUARIOS.soporteDeLectura}', 'support_readonly', false, 'invariante de la caja');

    insert into public.financial_accounts (id, organization_id, name) values ('${CUENTA}', '${ORG}', 'Caja');
    insert into public.payment_methods (id, organization_id, name, account_id)
      values ('${FORMA}', '${ORG}', 'Efectivo', '${CUENTA}');
    insert into public.contacts (id, organization_id, display_name) values ('${CONTACTO}', '${ORG}', 'Cliente');
    insert into public.catalog_products
      (id, organization_id, codigo, nome, preco_cents, custo_cents, controla_estoque, quantidade)
      values ('${PRODUCTO}', '${ORG}', 'CAJA-RBAC', 'Camiseta', 5000, 2000, true, 10);
  `);
});

beforeEach(() => {
  sql(`
    delete from public.catalog_product_sales where organization_id = '${ORG}';
    delete from public.financial_entries where organization_id = '${ORG}' and status = 'pending';
    update public.catalog_products set quantidade = 10 where id = '${PRODUCTO}';
    insert into public.financial_entries (id, organization_id, account_id, direction, amount_cents, description)
      values ('${MOVIMIENTO}', '${ORG}', '${CUENTA}', 'out', 1000, 'original');
  `);
});

describe("quién lee la caja directo de la base", () => {
  it("el Gerente y el Administrador ven todos los movimientos", () => {
    expect(ve("manager")).toBe(movimientos());
    expect(ve("admin")).toBe(movimientos());
  });

  it.each(["agent", "viewer", "gerenteDeOtraOrg", "gerenteRevocado"] as const)("%s no ve ninguno", (u) => {
    expect(movimientos()).toBeGreaterThan(0);
    expect(ve(u)).toBe(0);
  });

  it("el soporte de la plataforma sigue leyendo", () => {
    expect(ve("soporteDeLectura")).toBe(movimientos());
  });

  it("el reporte le da la caja al Gerente y vacía al Asesor", () => {
    const salidas = (u: Usuario) =>
      como(u, `select public.fn_relatorio_financeiro('${ORG}', current_date - 2, current_date + 2) ->> 'saidas_cents';`);
    sql(`
      insert into public.financial_entries
        (organization_id, account_id, direction, amount_cents, description, status, paid_at)
        values ('${ORG}', '${CUENTA}', 'out', 333, 'gasto pagado', 'paid', now());
    `);
    expect(Number(salidas("manager"))).toBeGreaterThanOrEqual(333);
    expect(Number(salidas("agent"))).toBe(0);
  });
});

describe("quién escribe la caja directo en la base", () => {
  it.each(["manager", "admin"] as const)("%s carga, cambia y borra", (u) => {
    const antes = movimientos();
    como(u, CARGAR);
    expect(movimientos()).toBe(antes + 1);
    como(u, CAMBIAR);
    expect(descripcion()).toBe("cambiado");
    como(u, BORRAR);
    expect(movimientos()).toBe(antes);
  });

  it.each(["agent", "viewer", "gerenteDeOtraOrg", "gerenteRevocado", "soporteDeLectura"] as const)(
    "%s no carga, no cambia y no borra",
    (u) => {
      const antes = movimientos();
      expect(rechazada(u, CARGAR)).toBe(true);
      // Un UPDATE o DELETE sobre filas que no ve puede no dar error: vale el efecto.
      for (const consulta of [CAMBIAR, CAMBIAR_SIN_FILTRO, BORRAR]) rechazada(u, consulta);
      expect(movimientos()).toBe(antes);
      expect(descripcion()).toBe("original");
    },
  );
});

describe("el Asesor sigue vendiendo y cobrando", () => {
  it("registra una venta: entra la plata, baja el stock y queda a su nombre", () => {
    const antes = movimientos();
    const venta = JSON.parse(
      como("agent", `select public.fn_registrar_venta_de_producto('${ORG}', '${PRODUCTO}', 2, 5000, '${FORMA}', null);`),
    ) as { entry_id: string; total_cents: number; stock_restante: number };

    expect(venta).toMatchObject({ total_cents: 10000, stock_restante: 8 });
    expect(movimientos()).toBe(antes + 1);
    expect(
      sql(`select direction || '|' || amount_cents || '|' || status || '|' || account_id || '|' || created_by_user_id
             from public.financial_entries where id = '${venta.entry_id}';`),
    ).toBe(`in|10000|paid|${CUENTA}|${USUARIOS.agent}`);
  });

  it("cobra una comanda: entra la plata", () => {
    sql(`
      insert into public.sales
        (id, organization_id, number, contact_id, attendant_user_id, payment_method_id, status, total_cents, currency)
        values ('${COMANDA}', '${ORG}', 1, '${CONTACTO}', '${USUARIOS.agent}', '${FORMA}', 'open', 4000, 'ARS');
      insert into public.sale_items
        (organization_id, sale_id, description, attendant_user_id, unit_price_cents, total_cents)
        values ('${ORG}', '${COMANDA}', 'Servicio', '${USUARIOS.agent}', 4000, 4000);
    `);
    como("agent", `select public.fn_finalizar_comanda('${ORG}', '${COMANDA}', '${FORMA}', 0);`);
    expect(
      sql(`select direction || '|' || amount_cents || '|' || status
             from public.financial_entries where sale_id = '${COMANDA}';`),
    ).toBe("in|4000|paid");
  });
});
