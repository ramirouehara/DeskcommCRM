/**
 * POST /api/v1/ventas-de-productos — registrar una venta (HU12 de Noventa).
 *
 * Sin banco: se mide lo que es de la ruta. Que pida el papel, que valide con
 * R14 antes de llamar al banco, que llame a la función con los datos exactos y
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
const CONTACTO_ID = "66666666-6666-4666-8666-666666666666";

type Producto = { controla_estoque: boolean; quantidade: number; custo_cents: number | null };
type ErrorDelBanco = { message: string; details?: string } | null;

/** Lo que la ruta le pidió al banco: sobre esto hablan las aserciones. */
function fakeSupabase(producto: Producto | null, rpc: { data?: unknown; error?: ErrorDelBanco } = {}) {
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
      return { data: producto, error: null };
    },
  };
  const client = {
    from(tabla: string) {
      pedido.tabla = tabla;
      return consulta;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      pedido.rpc = { fn, args };
      return { data: rpc.data ?? null, error: rpc.error ?? null };
    },
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  return pedido;
}

function permitido(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID },
    org: { orgId: ORG_ID, name: "Noventa", role: "agent" },
  } as never);
}

function pedir(cuerpo: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/ventas-de-productos", {
    method: "POST",
    body: JSON.stringify(cuerpo),
  });
}

const bocaConStock: Producto = { controla_estoque: true, quantidade: 3, custo_cents: 3_000_000 };

const dosDeBoca = {
  producto_id: PRODUCTO_ID,
  cantidad: 2,
  precio_unitario_cents: 5_000_000,
  forma_de_pago_id: PAGO_ID,
  contacto_id: CONTACTO_ID,
};

async function mensaje(res: Response): Promise<string> {
  const json = (await res.json()) as { error?: { message?: string } };
  return json.error?.message ?? "";
}

beforeEach(() => {
  vi.clearAllMocks();
  permitido();
});

describe("POST /api/v1/ventas-de-productos", () => {
  it("pide el papel de agente: el de solo lectura no registra", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Forbidden", 403),
    } as never);
    const pedido = fakeSupabase(bocaConStock);

    const res = await POST(pedir(dosDeBoca));

    expect(res.status).toBe(403);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("agent");
    expect(pedido.rpc).toBeNull();
  });

  it("registra 2 de Boca a $ 50.000: llama a la función con los datos exactos", async () => {
    const respuesta = { sale_id: "s1", total_cents: 10_000_000, entry_id: "e1", stock_restante: 1 };
    const pedido = fakeSupabase(bocaConStock, { data: respuesta });

    const res = await POST(pedir(dosDeBoca));

    expect(res.status).toBe(201);
    expect(((await res.json()) as { data: unknown }).data).toEqual(respuesta);
    expect(pedido.tabla).toBe("catalog_products");
    expect(pedido.filtros).toEqual([
      ["organization_id", ORG_ID],
      ["id", PRODUCTO_ID],
    ]);
    expect(pedido.rpc).toEqual({
      fn: "fn_registrar_venta_de_producto",
      args: {
        p_org: ORG_ID,
        p_product: PRODUCTO_ID,
        p_quantity: 2,
        p_unit_price_cents: 5_000_000,
        p_payment_method: PAGO_ID,
        p_contact: CONTACTO_ID,
      },
    });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "venta_de_producto.registrada", organizationId: ORG_ID }),
    );
  });

  it("no deja vender más de lo que hay, sin llamar al banco", async () => {
    const pedido = fakeSupabase(bocaConStock);

    const res = await POST(pedir({ ...dosDeBoca, cantidad: 4 }));

    expect(res.status).toBe(409);
    expect(await mensaje(res)).toBe("Solo quedan 3 unidades.");
    expect(pedido.rpc).toBeNull();
  });

  it("no deja vender un producto sin costo cargado, sin llamar al banco", async () => {
    const pedido = fakeSupabase({ ...bocaConStock, custo_cents: null });

    const res = await POST(pedir(dosDeBoca));

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe("Antes de registrar la venta, cargá el costo de este producto.");
    expect(pedido.rpc).toBeNull();
  });

  it("un regalo ($ 0) se registra sin forma de pago", async () => {
    const pedido = fakeSupabase(bocaConStock, { data: { sale_id: "s1" } });

    const res = await POST(
      pedir({ producto_id: PRODUCTO_ID, cantidad: 1, precio_unitario_cents: 0 }),
    );

    expect(res.status).toBe(201);
    expect(pedido.rpc?.args).toMatchObject({ p_payment_method: null, p_contact: null });
  });

  it("una venta con plata pide la forma de pago", async () => {
    const pedido = fakeSupabase(bocaConStock);

    const res = await POST(pedir({ ...dosDeBoca, forma_de_pago_id: null }));

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe("Elegí la forma de pago.");
    expect(pedido.rpc).toBeNull();
  });

  it("un producto que no es de la organización no se encuentra", async () => {
    const pedido = fakeSupabase(null);

    const res = await POST(pedir(dosDeBoca));

    expect(res.status).toBe(404);
    expect(await mensaje(res)).toBe("Producto no encontrado.");
    expect(pedido.rpc).toBeNull();
  });

  it.each([
    [{ ...dosDeBoca, cantidad: 0 }, "La cantidad tiene que ser 1 o más."],
    [{ ...dosDeBoca, precio_unitario_cents: -1 }, "El precio no es válido."],
    [{ ...dosDeBoca, producto_id: "no-es-un-id" }, "Datos inválidos."],
  ])("rechaza datos inválidos (%#)", async (cuerpo, texto) => {
    const pedido = fakeSupabase(bocaConStock);

    const res = await POST(pedir(cuerpo));

    expect(res.status).toBe(422);
    expect(await mensaje(res)).toBe(texto);
    expect(pedido.rpc).toBeNull();
  });

  it("si otra venta se llevó la última, usa lo que dice el banco", async () => {
    fakeSupabase(bocaConStock, { error: { message: "sin_stock", details: "1" } });

    const res = await POST(pedir(dosDeBoca));

    expect(res.status).toBe(409);
    expect(await mensaje(res)).toBe("Solo queda 1 unidad.");
  });

  it.each([
    ["venta_forbidden", 403, "No tenés permiso para registrar ventas."],
    ["forma_de_pago_invalida", 422, "La forma de pago no es válida."],
    [
      "forma_sin_cuenta",
      422,
      "Esta forma de pago no tiene cuenta de destino. Configurala en Configuración › Financiero.",
    ],
    ["contacto_de_otra_organizacion", 422, "El contacto no es válido."],
  ])("traduce el error %s del banco", async (codigo, status, texto) => {
    fakeSupabase(bocaConStock, { error: { message: codigo } });

    const res = await POST(pedir(dosDeBoca));

    expect(res.status).toBe(status);
    expect(await mensaje(res)).toBe(texto);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("un error desconocido del banco es un 500", async () => {
    fakeSupabase(bocaConStock, { error: { message: "algo raro" } });

    const res = await POST(pedir(dosDeBoca));

    expect(res.status).toBe(500);
  });
});

/** GET: la lista de ventas de un producto, con su forma de pago y su contacto. */
function fakeLista(filas: unknown[] | null, error: ErrorDelBanco = null) {
  const pedido = {
    tabla: "",
    columnas: "",
    filtros: [] as Array<[string, unknown]>,
    orden: null as null | { columna: string; ascending: boolean | undefined },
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
    order(columna: string, opciones?: { ascending?: boolean }) {
      pedido.orden = { columna, ascending: opciones?.ascending };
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
  return new NextRequest(`http://localhost/api/v1/ventas-de-productos${query}`);
}

describe("GET /api/v1/ventas-de-productos", () => {
  it("lista las ventas del producto en la organización, de la más nueva a la más vieja", async () => {
    const filas = [{ id: "v1", quantity: 2, status: "registered" }];
    const pedido = fakeLista(filas);

    const res = await GET(listar(`?producto=${PRODUCTO_ID}`));

    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toEqual(filas);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("viewer");
    expect(pedido.tabla).toBe("catalog_product_sales");
    expect(pedido.columnas).toContain("payment_methods(name)");
    expect(pedido.columnas).toContain("contacts(name, display_name)");
    // La lista dice si al anular vuelve stock: solo vuelve lo que la venta restó.
    expect(pedido.columnas).toContain("stock_discounted");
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
      response: fail("unauthorized", "Unauthorized", 401),
    } as never);
    fakeLista([]);

    const res = await GET(listar(`?producto=${PRODUCTO_ID}`));

    expect(res.status).toBe(401);
  });

  it("un error del banco es un 500", async () => {
    fakeLista(null, { message: "falló" });

    const res = await GET(listar(`?producto=${PRODUCTO_ID}`));

    expect(res.status).toBe(500);
  });
});
