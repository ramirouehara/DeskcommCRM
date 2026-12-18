/**
 * POST /api/v1/compras-de-productos/[id]/anular — anular una compra (HU13 de Noventa).
 *
 * Sin banco: se mide lo que es de la ruta. Que exija Gerente, que valide con
 * R16 antes de llamar al banco (solo la última compra, sin stock negativo, con
 * motivo), que llame a la función con el motivo limpio y que convierta cada
 * error del banco en un mensaje en español.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const COMPRA_ID = "77777777-7777-4777-8777-777777777777";
const PRODUCTO_ID = "44444444-4444-4444-8444-444444444444";

type Compra = {
  id: string;
  product_id: string;
  status: "registered" | "voided";
  quantity: number;
  total_cents: number;
  stock_added: boolean;
  cost_before_cents: number | null;
};
type ErrorDelBanco = { message: string } | null;

const compraDeBoca: Compra = {
  id: COMPRA_ID,
  product_id: PRODUCTO_ID,
  status: "registered",
  quantity: 20,
  total_cents: 70_000_000,
  stock_added: true,
  cost_before_cents: 3_000_000,
};

type Consulta = { tabla: string; filtros: Array<[string, unknown]>; orden?: string };

/**
 * El banco de mentira: la compra, cuál es la última del producto y el stock.
 * Registra cada consulta y la llamada a la función.
 */
function fakeSupabase(datos: {
  compra: Compra | null;
  ultimaId?: string | null;
  stock?: number;
  rpc?: { data?: unknown; error?: ErrorDelBanco };
}) {
  const pedido = {
    consultas: [] as Consulta[],
    rpc: null as null | { fn: string; args: Record<string, unknown> },
  };
  function consulta(tabla: string) {
    const registro: Consulta = { tabla, filtros: [] };
    pedido.consultas.push(registro);
    const q = {
      select() {
        return q;
      },
      eq(columna: string, valor: unknown) {
        registro.filtros.push([columna, valor]);
        return q;
      },
      order(columna: string) {
        registro.orden = columna;
        return q;
      },
      async limit() {
        const id = datos.ultimaId === undefined ? COMPRA_ID : datos.ultimaId;
        return { data: id ? [{ id }] : [], error: null };
      },
      async maybeSingle() {
        if (tabla === "catalog_products") {
          return { data: { quantidade: datos.stock ?? 22 }, error: null };
        }
        return { data: datos.compra, error: null };
      },
    };
    return q;
  }
  vi.mocked(createClient).mockResolvedValue({
    from: consulta,
    async rpc(fn: string, args: Record<string, unknown>) {
      pedido.rpc = { fn, args };
      return { data: datos.rpc?.data ?? null, error: datos.rpc?.error ?? null };
    },
  } as never);
  return pedido;
}

function anular(cuerpo: unknown): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/compras-de-productos/${COMPRA_ID}/anular`, {
    method: "POST",
    body: JSON.stringify(cuerpo),
  });
  return POST(req, { params: Promise.resolve({ id: COMPRA_ID }) });
}

async function mensaje(res: Response): Promise<string> {
  const json = (await res.json()) as { error?: { message?: string } };
  return json.error?.message ?? "";
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID },
    org: { orgId: ORG_ID, name: "Noventa", role: "manager" },
  } as never);
});

describe("POST /api/v1/compras-de-productos/[id]/anular", () => {
  it("exige Gerente", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Forbidden", 403),
    } as never);
    const pedido = fakeSupabase({ compra: compraDeBoca });

    const res = await anular({ motivo: "Cargué mal la cantidad" });

    expect(res.status).toBe(403);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
    expect(pedido.rpc).toBeNull();
  });

  it("anula la última compra con el motivo limpio y mira solo la organización", async () => {
    const respuesta = { purchase_id: COMPRA_ID, stock_nuevo: 2, costo_nuevo_cents: 3_000_000 };
    const pedido = fakeSupabase({ compra: compraDeBoca, rpc: { data: respuesta } });

    const res = await anular({ motivo: "  Cargué mal la cantidad " });

    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toEqual(respuesta);
    expect(pedido.rpc).toEqual({
      fn: "fn_anular_compra_de_producto",
      args: { p_org: ORG_ID, p_purchase: COMPRA_ID, p_motivo: "Cargué mal la cantidad" },
    });
    expect(pedido.consultas).toEqual([
      {
        tabla: "catalog_product_purchases",
        filtros: [
          ["organization_id", ORG_ID],
          ["id", COMPRA_ID],
        ],
      },
      {
        tabla: "catalog_product_purchases",
        filtros: [
          ["organization_id", ORG_ID],
          ["product_id", PRODUCTO_ID],
          ["status", "registered"],
        ],
        orden: "created_at",
      },
      {
        tabla: "catalog_products",
        filtros: [
          ["organization_id", ORG_ID],
          ["id", PRODUCTO_ID],
        ],
      },
    ]);
    expect(vi.mocked(audit).mock.calls[0]?.[0]).toMatchObject({
      action: "compra_de_producto.anulada",
      metadata: { motivo: "Cargué mal la cantidad", stock_nuevo: 2, ingreso_cents: 70_000_000 },
    });
  });

  it("si hay una compra más nueva del producto, no deja", async () => {
    const pedido = fakeSupabase({ compra: compraDeBoca, ultimaId: "otra-compra" });

    const res = await anular({ motivo: "error" });

    expect(res.status).toBe(409);
    expect(await mensaje(res)).toBe("Primero anulá la compra más nueva de este producto.");
    expect(pedido.rpc).toBeNull();
  });

  it("si ya se vendieron unidades de la compra, no deja", async () => {
    const pedido = fakeSupabase({ compra: compraDeBoca, stock: 15 });

    const res = await anular({ motivo: "error" });

    expect(res.status).toBe(409);
    expect(await mensaje(res)).toBe("No se puede anular: ya se vendieron unidades de esta compra.");
    expect(pedido.rpc).toBeNull();
  });

  it("sin motivo no deja", async () => {
    const pedido = fakeSupabase({ compra: compraDeBoca });

    const res = await anular({ motivo: "   " });

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe("Escribí el motivo de la anulación.");
    expect(pedido.rpc).toBeNull();
  });

  it("una compra ya anulada no se anula de nuevo", async () => {
    const pedido = fakeSupabase({ compra: { ...compraDeBoca, status: "voided" }, ultimaId: null });

    const res = await anular({ motivo: "error" });

    expect(res.status).toBe(409);
    expect(await mensaje(res)).toBe("Esta compra ya está anulada.");
    expect(pedido.rpc).toBeNull();
  });

  it("una compra de otra organización no se encuentra", async () => {
    const pedido = fakeSupabase({ compra: null });

    const res = await anular({ motivo: "error" });

    expect(res.status).toBe(404);
    expect(await mensaje(res)).toBe("Compra no encontrada.");
    expect(pedido.rpc).toBeNull();
  });

  it("si otra compra entró justo antes, usa lo que dice el banco", async () => {
    fakeSupabase({ compra: compraDeBoca, rpc: { error: { message: "no_es_la_ultima" } } });

    const res = await anular({ motivo: "error" });

    expect(res.status).toBe(409);
    expect(await mensaje(res)).toBe("Primero anulá la compra más nueva de este producto.");
  });

  it("un error desconocido del banco es un 500", async () => {
    fakeSupabase({ compra: compraDeBoca, rpc: { error: { message: "se cayó" } } });

    const res = await anular({ motivo: "error" });

    expect(res.status).toBe(500);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });
});
