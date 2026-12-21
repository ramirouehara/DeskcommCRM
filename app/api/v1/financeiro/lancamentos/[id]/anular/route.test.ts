/**
 * POST /api/v1/financeiro/lancamentos/[id]/anular — anular un movimiento cargado
 * a mano en Facturación (noventacamisetas#53).
 *
 * Sin banco: se mide lo que es de la ruta. Que exija Gerente, que valide con la
 * regla antes de llamar al banco, que llame a la función con el motivo limpio y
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
const MOV_ID = "77777777-7777-4777-8777-777777777777";

type Movimiento = {
  origin: string;
  paid_at: string | null;
  direction: "in" | "out";
  amount_cents: number;
  description: string | null;
};
type ErrorDelBanco = { message: string } | null;

/**
 * Dos lecturas de `financial_entries`: primero el movimiento, después si ya hay
 * una anulación que lo apunta. Cada una guarda sus filtros.
 */
function fakeSupabase(
  movimiento: Movimiento | null,
  opciones: { anulacion?: { id: string } | null; data?: unknown; error?: ErrorDelBanco } = {},
) {
  const pedido = {
    lecturas: [] as Array<{ tabla: string; filtros: Array<[string, unknown]> }>,
    rpc: null as null | { fn: string; args: Record<string, unknown> },
  };
  const respuestas = [movimiento, opciones.anulacion ?? null];
  vi.mocked(createClient).mockResolvedValue({
    from(tabla: string) {
      const lectura = { tabla, filtros: [] as Array<[string, unknown]> };
      const indice = pedido.lecturas.push(lectura) - 1;
      const consulta = {
        select: () => consulta,
        limit: () => consulta,
        eq(columna: string, valor: unknown) {
          lectura.filtros.push([columna, valor]);
          return consulta;
        },
        async maybeSingle() {
          return { data: respuestas[indice] ?? null, error: null };
        },
      };
      return consulta;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      pedido.rpc = { fn, args };
      return { data: opciones.data ?? null, error: opciones.error ?? null };
    },
  } as never);
  return pedido;
}

function anular(cuerpo: unknown, id = MOV_ID): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/financeiro/lancamentos/${id}/anular`, {
    method: "POST",
    body: JSON.stringify(cuerpo),
  });
  return POST(req, { params: Promise.resolve({ id }) });
}

async function mensaje(res: Response): Promise<string> {
  const json = (await res.json()) as { error?: { message?: string } };
  return json.error?.message ?? "";
}

const compraAProveedor: Movimiento = {
  origin: "manual",
  paid_at: "2026-12-21T12:00:00Z",
  direction: "out",
  amount_cents: 3_000_000,
  description: "Compra a proveedor",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID },
    org: { orgId: ORG_ID, name: "Noventa", role: "manager" },
  } as never);
});

describe("POST /api/v1/financeiro/lancamentos/[id]/anular", () => {
  it("pide Gerente: un asesor no anula", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Forbidden", 403),
    } as never);
    const pedido = fakeSupabase(compraAProveedor);

    const res = await anular({ motivo: "Cargado dos veces" });

    expect(res.status).toBe(403);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
    expect(pedido.rpc).toBeNull();
  });

  it("anula el movimiento con el motivo limpio y deja registro", async () => {
    const respuesta = { entry_id: MOV_ID, reversal_entry_id: "e2" };
    const pedido = fakeSupabase(compraAProveedor, { data: respuesta });

    const res = await anular({ motivo: "  Cargado dos veces  " });

    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toEqual(respuesta);
    expect(pedido.lecturas[0]).toEqual({
      tabla: "financial_entries",
      filtros: [
        ["organization_id", ORG_ID],
        ["id", MOV_ID],
      ],
    });
    expect(pedido.lecturas[1]).toEqual({
      tabla: "financial_entries",
      filtros: [
        ["organization_id", ORG_ID],
        ["reverses_entry_id", MOV_ID],
      ],
    });
    expect(pedido.rpc).toEqual({
      fn: "fn_anular_movimiento_manual",
      args: { p_org: ORG_ID, p_entry: MOV_ID, p_motivo: "Cargado dos veces" },
    });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "movimiento_manual.anulado",
        organizationId: ORG_ID,
        resourceId: MOV_ID,
        metadata: { motivo: "Cargado dos veces", monto_cents: 3_000_000 },
      }),
    );
  });

  it("sin motivo no llama al banco", async () => {
    const pedido = fakeSupabase(compraAProveedor);

    const res = await anular({ motivo: "   " });

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe("Escribí el motivo de la anulación.");
    expect(pedido.rpc).toBeNull();
  });

  it("un movimiento ya anulado no se anula dos veces", async () => {
    const pedido = fakeSupabase(compraAProveedor, { anulacion: { id: "e2" } });

    const res = await anular({ motivo: "Otra vez" });

    expect(res.status).toBe(409);
    expect(await mensaje(res)).toBe("Este movimiento ya está anulado.");
    expect(pedido.rpc).toBeNull();
  });

  it("una venta de Productos no se anula desde Facturación", async () => {
    const pedido = fakeSupabase({ ...compraAProveedor, origin: "sale" });

    const res = await anular({ motivo: "Error" });

    expect(res.status).toBe(409);
    expect(await mensaje(res)).toBe("Este movimiento no se anula desde Facturación.");
    expect(pedido.rpc).toBeNull();
  });

  it("un movimiento pendiente no se anula", async () => {
    const pedido = fakeSupabase({ ...compraAProveedor, paid_at: null });

    const res = await anular({ motivo: "Error" });

    expect(res.status).toBe(409);
    expect(await mensaje(res)).toBe("Un movimiento pendiente no se anula: se puede borrar.");
    expect(pedido.rpc).toBeNull();
  });

  it("un movimiento que no existe da 404", async () => {
    const pedido = fakeSupabase(null);

    const res = await anular({ motivo: "Error" });

    expect(res.status).toBe(404);
    expect(await mensaje(res)).toBe("Movimiento no encontrado.");
    expect(pedido.rpc).toBeNull();
  });

  it("un id que no es uuid es un dato inválido", async () => {
    const pedido = fakeSupabase(compraAProveedor);

    const res = await anular({ motivo: "Error" }, "no-es-un-id");

    expect(res.status).toBe(422);
    expect(pedido.rpc).toBeNull();
  });

  it.each([
    ["anulacion_forbidden", 403, "Solo un Gerente o un Administrador puede anular movimientos."],
    ["movimiento_ya_anulado", 409, "Este movimiento ya está anulado."],
    [
      'duplicate key value violates unique constraint "financial_entries_una_anulacion_idx"',
      409,
      "Este movimiento ya está anulado.",
    ],
    ["no_es_manual", 409, "Este movimiento no se anula desde Facturación."],
    ["movimiento_pendiente", 409, "Un movimiento pendiente no se anula: se puede borrar."],
    ["movimiento_no_encontrado", 404, "Movimiento no encontrado."],
    ["motivo_obligatorio", 422, "Escribí el motivo de la anulación."],
  ])("el error del banco %s se traduce", async (error, status, texto) => {
    fakeSupabase(compraAProveedor, { error: { message: error } });

    const res = await anular({ motivo: "Error" });

    expect(res.status).toBe(status);
    expect(await mensaje(res)).toBe(texto);
  });

  it("un error desconocido del banco es un 500", async () => {
    fakeSupabase(compraAProveedor, { error: { message: "se cortó la conexión" } });

    const res = await anular({ motivo: "Error" });

    expect(res.status).toBe(500);
  });
});
