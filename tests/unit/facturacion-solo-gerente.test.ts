/**
 * Facturación la ve solo un Gerente o un Administrador (ramirouehara/noventacamisetas#42).
 *
 * La pantalla muestra cuánta plata entró y salió, y desde la HU13 también lo que
 * se le paga a cada proveedor. Se miden tres puertas: el menú, la página (por si
 * alguien escribe la dirección) y las rutas que traen o cambian los datos.
 *
 * Cada negativa va con su control positivo: el Gerente y el Administrador siguen
 * entrando, así que "negarle a todos" no pasa el test.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoDeDuasEmpresas } from "@/tests/helpers/postgrest-de-duas-empresas";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((destino: string) => {
    throw new Error(`REDIRECT ${destino}`);
  }),
}));
vi.mock("@/lib/auth/server", () => ({ requireAuth: vi.fn(), resolveActiveOrg: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/catalogo/moeda-da-org", () => ({ moedaDaOrganizacao: vi.fn(async () => "ARS") }));
// La página mira si la empresa tiene las Comandas prendidas (noventacamisetas#52),
// con el cliente admin que acá es un objeto vacío. Esa lectura no es la puerta que
// se mide: se responde "apagadas", como en Noventa.
vi.mock("@/lib/organizacao/capacidades", async (original) => ({
  ...((await original()) as object),
  moduloDaEmpresaLigado: vi.fn(async () => false),
}));
vi.mock("@/app/app/faturamento/_client", () => ({ Faturamento: () => null }));

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { permitidos } from "@/lib/navigation/interface";
import { createClient } from "@/lib/supabase/server";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "11111111-1111-4111-8111-111111111111";
const CUENTA = "55555555-5555-4555-8555-555555555555";
const MOVIMIENTO = "66666666-6666-4666-8666-666666666666";

const SIN_ACCESO: Role[] = ["viewer", "agent"];
const CON_ACCESO: Role[] = ["manager", "admin"];

let mundo = bancoDeDuasEmpresas();
const rpc = vi.fn(async () => ({ data: { blocos: [] }, error: null }));

/** La sesión de un usuario con ese rol. El rango se compara de verdad. */
function comoRol(role: Role, usuario: Record<string, unknown> = {}) {
  const user = { id: USER, idioma: "es", is_platform_admin: false, ...usuario };
  const org = { orgId: ORG, name: "Noventa", role };
  vi.mocked(requireAuth).mockResolvedValue(user as never);
  vi.mocked(resolveActiveOrg).mockResolvedValue(org as never);
  vi.mocked(requireRole).mockImplementation((async (minimo: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[minimo]
      ? { ok: true, user, org }
      : { ok: false, response: fail("forbidden_role", "Sin permiso.", 403) }) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  mundo = bancoDeDuasEmpresas();
  mundo.semear("financial_entries", [
    {
      id: MOVIMIENTO,
      organization_id: ORG,
      amount_cents: 60_000_000,
      description: "Compra: 20 × Boca (Textil Sur)",
      entry_date: "2026-12-19",
      status: "pending",
      origin: "manual",
      direction: "out",
    },
  ]);
  mundo.semear("financial_accounts", [
    { id: CUENTA, organization_id: ORG, name: "Caja", is_active: true },
  ]);
  vi.mocked(createClient).mockImplementation(
    async () => Object.assign(Object.create(mundo.cliente as object), { rpc }) as never,
  );
});

describe("el menú", () => {
  const ve = (role: Role) => permitidos(false, role).some((d) => d.href === "/app/faturamento");

  it.each(SIN_ACCESO)("%s no ve Facturación", (role) => expect(ve(role)).toBe(false));
  it.each(CON_ACCESO)("%s ve Facturación", (role) => expect(ve(role)).toBe(true));
});

describe("la página, escribiendo la dirección", () => {
  const abrir = async () => (await import("@/app/app/faturamento/page")).default();

  it.each(SIN_ACCESO)("%s vuelve al inicio", async (role) => {
    comoRol(role);
    await expect(abrir()).rejects.toThrow("REDIRECT /app");
  });

  it.each(CON_ACCESO)("%s entra", async (role) => {
    comoRol(role);
    await expect(abrir()).resolves.toBeTruthy();
  });

  it("el administrador de la plataforma entra, pero no mientras da soporte como Asesor", async () => {
    comoRol("agent", { is_platform_admin: true });
    await expect(abrir()).resolves.toBeTruthy();
    comoRol("agent", { is_platform_admin: true, support: { access_mode: "readonly" } });
    await expect(abrir()).rejects.toThrow("REDIRECT /app");
  });
});

describe("las rutas", () => {
  const URL_BASE = "http://localhost/api/v1";
  const pedir = (ruta: string, method = "GET", cuerpo?: unknown) =>
    new NextRequest(`${URL_BASE}${ruta}`, {
      method,
      ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
    });
  const ctx = { params: Promise.resolve({ id: MOVIMIENTO }) };

  const RUTAS: Array<[string, () => Promise<Response>]> = [
    [
      "ver los movimientos",
      async () =>
        (await import("@/app/api/v1/financeiro/lancamentos/route")).GET(
          pedir("/financeiro/lancamentos"),
        ),
    ],
    [
      "ver el reporte",
      async () =>
        (await import("@/app/api/v1/reports/financeiro/route")).GET(
          pedir("/reports/financeiro?de=2026-12-01&ate=2026-12-31"),
        ),
    ],
    [
      "cargar un movimiento",
      async () =>
        (await import("@/app/api/v1/financeiro/lancamentos/route")).POST(
          pedir("/financeiro/lancamentos", "POST", {
            account_id: CUENTA,
            direction: "out",
            amount_cents: 1000,
            description: "Envío",
            entry_date: "2026-12-19",
          }),
        ),
    ],
    [
      "marcar un movimiento como pagado",
      async () =>
        (await import("@/app/api/v1/financeiro/lancamentos/[id]/route")).PATCH(
          pedir(`/financeiro/lancamentos/${MOVIMIENTO}`, "PATCH", { pay: true }),
          ctx,
        ),
    ],
    [
      "borrar un movimiento",
      async () =>
        (await import("@/app/api/v1/financeiro/lancamentos/[id]/route")).DELETE(
          pedir(`/financeiro/lancamentos/${MOVIMIENTO}`, "DELETE"),
          ctx,
        ),
    ],
  ];

  describe.each(RUTAS)("%s", (_nombre, llamar) => {
    it.each(SIN_ACCESO)("%s recibe 403, sin datos y sin escribir nada", async (role) => {
      comoRol(role);
      const res = await llamar();
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("Textil Sur");
      expect(mundo.escritas()).toEqual([]);
      expect(rpc).not.toHaveBeenCalled();
    });

    it.each(CON_ACCESO)("%s puede", async (role) => {
      comoRol(role);
      expect((await llamar()).status).toBeLessThan(300);
    });
  });
});
