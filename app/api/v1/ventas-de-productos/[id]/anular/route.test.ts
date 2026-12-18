/**
 * POST /api/v1/ventas-de-productos/[id]/anular — anular una venta (HU12 de Noventa).
 *
 * Sin banco: se mide lo que es de la ruta. Que exija Gerente, que valide con
 * R15 antes de llamar al banco, que llame a la función con el motivo limpio y
 * que convierta cada error del banco en un mensaje en español.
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
const VENTA_ID = "77777777-7777-4777-8777-777777777777";

type Venta = {
  status: "registered" | "voided";
  quantity: number;
  total_cents: number;
  stock_discounted: boolean;
};
type ErrorDelBanco = { message: string } | null;

function fakeSupabase(venta: Venta | null, rpc: { data?: unknown; error?: ErrorDelBanco } = {}) {
  const pedido = {
    tabla: "",
    columnas: "",
    filtros: [] as Array<[string, unknown]>,
    rpc: null as null | { fn: string; args: Record<string, unknown> },
  };
  const consulta = {
    select(columnas: string) {
      pedido.columnas = columnas;
      return consulta;
    },
    eq(columna: string, valor: unknown) {
      pedido.filtros.push([columna, valor]);
      return consulta;
    },
    async maybeSingle() {
      return { data: venta, error: null };
    },
  };
  vi.mocked(createClient).mockResolvedValue({
    from(tabla: string) {
      pedido.tabla = tabla;
      return consulta;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      pedido.rpc = { fn, args };
      return { data: rpc.data ?? null, error: rpc.error ?? null };
    },
  } as never);
  return pedido;
}

function anular(cuerpo: unknown): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/ventas-de-productos/${VENTA_ID}/anular`, {
    method: "POST",
    body: JSON.stringify(cuerpo),
  });
  return POST(req, { params: Promise.resolve({ id: VENTA_ID }) });
}

async function mensaje(res: Response): Promise<string> {
  const json = (await res.json()) as { error?: { message?: string } };
  return json.error?.message ?? "";
}

const ventaDeBoca: Venta = {
  status: "registered",
  quantity: 2,
  total_cents: 10_000_000,
  stock_discounted: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID },
    org: { orgId: ORG_ID, name: "Noventa", role: "manager" },
  } as never);
});

describe("POST /api/v1/ventas-de-productos/[id]/anular", () => {
  it("pide Gerente: un agente no anula", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Forbidden", 403),
    } as never);
    const pedido = fakeSupabase(ventaDeBoca);

    const res = await anular({ motivo: "Se cargó dos veces" });

    expect(res.status).toBe(403);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
    expect(pedido.rpc).toBeNull();
  });

  it("anula la venta con el motivo limpio y deja registro", async () => {
    const respuesta = { sale_id: VENTA_ID, reversal_entry_id: "e2", stock_restante: 3 };
    const pedido = fakeSupabase(ventaDeBoca, { data: respuesta });

    const res = await anular({ motivo: "  Se cargó dos veces  " });

    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toEqual(respuesta);
    expect(pedido.tabla).toBe("catalog_product_sales");
    expect(pedido.filtros).toEqual([
      ["organization_id", ORG_ID],
      ["id", VENTA_ID],
    ]);
    expect(pedido.rpc).toEqual({
      fn: "fn_anular_venta_de_producto",
      args: { p_org: ORG_ID, p_sale: VENTA_ID, p_motivo: "Se cargó dos veces" },
    });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "venta_de_producto.anulada",
        organizationId: ORG_ID,
        resourceId: VENTA_ID,
      }),
    );
  });

  it("sin motivo no deja anular, sin llamar al banco", async () => {
    const pedido = fakeSupabase(ventaDeBoca);

    const res = await anular({ motivo: "   " });

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe("Escribí el motivo de la anulación.");
    expect(pedido.rpc).toBeNull();
  });

  it("una venta ya anulada no se anula de nuevo", async () => {
    const pedido = fakeSupabase({ ...ventaDeBoca, status: "voided" });

    const res = await anular({ motivo: "Otra vez" });

    expect(res.status).toBe(409);
    expect(await mensaje(res)).toBe("Esta venta ya está anulada.");
    expect(pedido.rpc).toBeNull();
  });

  it("una venta que no es de la organización no se encuentra", async () => {
    const pedido = fakeSupabase(null);

    const res = await anular({ motivo: "Error de carga" });

    expect(res.status).toBe(404);
    expect(await mensaje(res)).toBe("Venta no encontrada.");
    expect(pedido.rpc).toBeNull();
  });

  it.each([
    ["anulacion_forbidden", 403, "Solo un Gerente o un Administrador puede anular ventas."],
    ["venta_ya_anulada", 409, "Esta venta ya está anulada."],
    ["venta_no_encontrada", 404, "Venta no encontrada."],
    ["motivo_obligatorio", 422, "Escribí el motivo de la anulación."],
  ])("traduce el error %s del banco", async (codigo, status, texto) => {
    fakeSupabase(ventaDeBoca, { error: { message: codigo } });

    const res = await anular({ motivo: "Error de carga" });

    expect(res.status).toBe(status);
    expect(await mensaje(res)).toBe(texto);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("un error desconocido del banco es un 500", async () => {
    fakeSupabase(ventaDeBoca, { error: { message: "algo raro" } });

    const res = await anular({ motivo: "Error de carga" });

    expect(res.status).toBe(500);
  });
});
