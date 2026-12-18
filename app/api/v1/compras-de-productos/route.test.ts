/**
 * /api/v1/compras-de-productos — registrar y listar compras (HU13 de Noventa).
 *
 * Sin banco: se mide lo que es de la ruta. Que exija Gerente, que valide con
 * R16 antes de llamar al banco, que llame a la función con los datos exactos y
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

import { GET, POST } from "./route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const PRODUCTO_ID = "44444444-4444-4444-8444-444444444444";
const PAGO_ID = "55555555-5555-4555-8555-555555555555";

type Producto = { controla_estoque: boolean; quantidade: number; custo_cents: number | null };
type ErrorDelBanco = { message: string } | null;

/** Lo que la ruta le pidió al banco: sobre esto hablan las aserciones. */
function fakeSupabase(producto: Producto | null, rpc: { data?: unknown; error?: ErrorDelBanco } = {}) {
  const pedido = {
    tabla: "",
    filtros: [] as Array<[string, unknown]>,
    rpc: null as null | { fn: string; args: Record<string, unknown> },
  };
  const consulta = {
    select() {
      return consulta;
    },
    eq(columna: string, valor: unknown) {
      pedido.filtros.push([columna, valor]);
      return consulta;
    },
    async maybeSingle() {
      return { data: producto, error: null };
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

function pedir(cuerpo: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/compras-de-productos", {
    method: "POST",
    body: JSON.stringify(cuerpo),
  });
}

const bocaConStock: Producto = { controla_estoque: true, quantidade: 5, custo_cents: 3_000_000 };

const veinteDeBoca = {
  producto_id: PRODUCTO_ID,
  proveedor: "  Textil Sur ",
  cantidad: 20,
  precio_unitario_cents: 3_500_000,
  forma_de_pago_id: PAGO_ID,
};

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

describe("POST /api/v1/compras-de-productos", () => {
  it("exige Gerente: un Asesor no registra compras", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Forbidden", 403),
    } as never);
    const pedido = fakeSupabase(bocaConStock);

    const res = await POST(pedir(veinteDeBoca));

    expect(res.status).toBe(403);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
    expect(pedido.rpc).toBeNull();
  });

  it("registra 20 de Boca a $ 35.000 de Textil Sur: llama a la función con los datos exactos", async () => {
    const respuesta = {
      purchase_id: "c1",
      total_cents: 70_000_000,
      entry_id: "e1",
      stock_nuevo: 25,
      costo_nuevo_cents: 3_400_000,
    };
    const pedido = fakeSupabase(bocaConStock, { data: respuesta });

    const res = await POST(pedir(veinteDeBoca));

    expect(res.status).toBe(201);
    expect(((await res.json()) as { data: unknown }).data).toEqual(respuesta);
    expect(pedido.tabla).toBe("catalog_products");
    expect(pedido.filtros).toEqual([
      ["organization_id", ORG_ID],
      ["id", PRODUCTO_ID],
    ]);
    expect(pedido.rpc).toEqual({
      fn: "fn_registrar_compra_de_producto",
      args: {
        p_org: ORG_ID,
        p_product: PRODUCTO_ID,
        p_supplier: "Textil Sur",
        p_quantity: 20,
        p_unit_price_cents: 3_500_000,
        p_payment_method: PAGO_ID,
      },
    });
    expect(vi.mocked(audit).mock.calls[0]?.[0]).toMatchObject({
      action: "compra_de_producto.registrada",
      resourceId: "c1",
    });
  });

  it("el proveedor es obligatorio", async () => {
    const pedido = fakeSupabase(bocaConStock);

    const res = await POST(pedir({ ...veinteDeBoca, proveedor: "   " }));

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe("Escribí el proveedor.");
    expect(pedido.rpc).toBeNull();
  });

  it("con stock y sin costo cargado no compra, sin llamar al banco", async () => {
    const pedido = fakeSupabase({ ...bocaConStock, custo_cents: null });

    const res = await POST(pedir(veinteDeBoca));

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe("Antes de registrar la compra, cargá el costo de este producto.");
    expect(pedido.rpc).toBeNull();
  });

  it("una cantidad inválida no llega al banco", async () => {
    const pedido = fakeSupabase(bocaConStock);

    const res = await POST(pedir({ ...veinteDeBoca, cantidad: 0 }));

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe("La cantidad tiene que ser 1 o más.");
    expect(pedido.rpc).toBeNull();
  });

  it("una compra a $ 0 (regalo del proveedor) se registra sin forma de pago", async () => {
    const pedido = fakeSupabase(bocaConStock, { data: { purchase_id: "c2" } });

    const res = await POST(
      pedir({ ...veinteDeBoca, cantidad: 1, precio_unitario_cents: 0, forma_de_pago_id: null }),
    );

    expect(res.status).toBe(201);
    expect(pedido.rpc?.args.p_payment_method).toBeNull();
  });

  it("una compra con plata pide la forma de pago", async () => {
    const pedido = fakeSupabase(bocaConStock);

    const res = await POST(pedir({ ...veinteDeBoca, forma_de_pago_id: null }));

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe("Elegí la forma de pago.");
    expect(pedido.rpc).toBeNull();
  });

  it("un producto que no es de la organización no se encuentra", async () => {
    const pedido = fakeSupabase(null);

    const res = await POST(pedir(veinteDeBoca));

    expect(res.status).toBe(404);
    expect(pedido.rpc).toBeNull();
  });

  it("si el banco encuentra stock sin costo (otro lo cambió), usa su mensaje", async () => {
    fakeSupabase(bocaConStock, { error: { message: "stock_sin_costo" } });

    const res = await POST(pedir(veinteDeBoca));

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe("Antes de registrar la compra, cargá el costo de este producto.");
  });

  it("si el banco dice que no tiene permiso, responde 403 en español", async () => {
    fakeSupabase(bocaConStock, { error: { message: "compra_forbidden" } });

    const res = await POST(pedir(veinteDeBoca));

    expect(res.status).toBe(403);
    expect(await mensaje(res)).toBe("Solo un Gerente o un Administrador puede registrar compras.");
  });

  it("un error desconocido del banco es un 500", async () => {
    fakeSupabase(bocaConStock, { error: { message: "se cayó la conexión" } });

    const res = await POST(pedir(veinteDeBoca));

    expect(res.status).toBe(500);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });
});

/** La lista: lo que la ruta le pidió a la tabla de compras. */
function fakeLista(filas: unknown[] | null, error: ErrorDelBanco = null) {
  const pedido = {
    tabla: "",
    columnas: "",
    filtros: [] as Array<[string, unknown]>,
    orden: null as null | { columna: string; ascending: boolean },
    limite: 0,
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
    order(columna: string, opciones: { ascending: boolean }) {
      pedido.orden = { columna, ascending: opciones.ascending };
      return consulta;
    },
    async limit(n: number) {
      pedido.limite = n;
      return { data: filas, error };
    },
  };
  vi.mocked(createClient).mockResolvedValue({
    from(tabla: string) {
      pedido.tabla = tabla;
      return consulta;
    },
  } as never);
  return pedido;
}

function listar(query: string): NextRequest {
  return new NextRequest(`http://localhost/api/v1/compras-de-productos${query}`);
}

describe("GET /api/v1/compras-de-productos", () => {
  it("lista las compras del producto, de la más nueva a la más vieja, solo para Gerente", async () => {
    const filas = [{ id: "c1", supplier: "Textil Sur", status: "registered" }];
    const pedido = fakeLista(filas);

    const res = await GET(listar(`?producto=${PRODUCTO_ID}`));

    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toEqual(filas);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
    expect(pedido.tabla).toBe("catalog_product_purchases");
    expect(pedido.columnas).toContain("supplier");
    expect(pedido.columnas).toContain("payment_methods(name)");
    // La lista dice si al anular baja el stock: solo baja lo que la compra sumó.
    expect(pedido.columnas).toContain("stock_added");
    expect(pedido.filtros).toEqual([
      ["organization_id", ORG_ID],
      ["product_id", PRODUCTO_ID],
    ]);
    expect(pedido.orden).toEqual({ columna: "created_at", ascending: false });
    expect(pedido.limite).toBe(200);
  });

  it("sin un producto válido responde 422", async () => {
    const pedido = fakeLista([]);

    const res = await GET(listar("?producto=cualquiera"));

    expect(res.status).toBe(422);
    expect(pedido.tabla).toBe("");
  });

  it("devuelve la respuesta de la autorización cuando no deja", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Forbidden", 403),
    } as never);
    fakeLista([]);

    const res = await GET(listar(`?producto=${PRODUCTO_ID}`));

    expect(res.status).toBe(403);
  });

  it("un error del banco es un 500", async () => {
    fakeLista(null, { message: "falló" });

    const res = await GET(listar(`?producto=${PRODUCTO_ID}`));

    expect(res.status).toBe(500);
  });
});
