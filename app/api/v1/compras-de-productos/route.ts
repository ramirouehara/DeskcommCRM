/**
 * REGISTRAR la compra de un producto al proveedor (HU13 de Noventa Camisetas).
 *
 * La ruta valida con la regla R16 (`calcularCompra`) para responder rápido y en
 * español, y después llama a `fn_registrar_compra_de_producto`, que vuelve a
 * calcular con el producto bloqueado y hace todo en una transacción: sube el
 * stock, cambia el costo, anota el egreso en la caja y guarda la compra.
 *
 * ⚠️ Exige Gerente (`manager`): una compra saca plata y cambia el costo, que es
 * lo que muestra la ganancia en Resultados. La función del banco lo vuelve a exigir.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { calcularCompra, mensajeDeCompraInvalida } from "@/lib/compras-de-productos/compra";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const registrarSchema = z.object({
  producto_id: z.string().uuid(),
  proveedor: z.string(),
  cantidad: z.number(),
  precio_unitario_cents: z.number(),
  forma_de_pago_id: z.string().uuid().nullish(),
});

const SIN_PROVEEDOR = "Escribí el proveedor.";
const SIN_COSTO = "Antes de registrar la compra, cargá el costo de este producto.";

type Traduccion = { code: string; status: number; texto: string };

/** Cada error del banco es una recusa a propósito de la función: acá tiene su mensaje. */
function traducirError(mensaje: string): Traduccion | null {
  if (mensaje.includes("compra_forbidden")) {
    return {
      code: "forbidden",
      status: 403,
      texto: "Solo un Gerente o un Administrador puede registrar compras.",
    };
  }
  if (mensaje.includes("producto_no_encontrado")) {
    return { code: "not_found", status: 404, texto: "Producto no encontrado." };
  }
  if (mensaje.includes("stock_sin_costo")) {
    return { code: "validation_failed", status: 422, texto: SIN_COSTO };
  }
  if (mensaje.includes("proveedor_obligatorio")) {
    return { code: "validation_failed", status: 422, texto: SIN_PROVEEDOR };
  }
  if (mensaje.includes("forma_sin_cuenta")) {
    return {
      code: "validation_failed",
      status: 422,
      texto:
        "Esta forma de pago no tiene cuenta de origen. Configurala en Configuración › Financiero.",
    };
  }
  if (mensaje.includes("forma_de_pago_invalida")) {
    return { code: "validation_failed", status: 422, texto: "La forma de pago no es válida." };
  }
  if (mensaje.includes("compra_invalida")) {
    return { code: "validation_failed", status: 422, texto: "Datos inválidos." };
  }
  return null;
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("manager", { requestId, resource: "catalog_product_purchases" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const leido = registrarSchema.safeParse(await req.json().catch(() => ({})));
  if (!leido.success) {
    return fail("validation_failed", "Datos inválidos.", 422, { requestId });
  }
  const datos = leido.data;
  const proveedor = datos.proveedor.trim();
  if (proveedor === "") {
    return fail("validation_failed", SIN_PROVEEDOR, 422, { requestId });
  }

  const supabase = await createClient();
  const { data: producto, error: errorProducto } = await supabase
    .from("catalog_products")
    .select("controla_estoque, quantidade, custo_cents")
    .eq("organization_id", orgId)
    .eq("id", datos.producto_id)
    .maybeSingle();
  if (errorProducto) {
    return fail("internal_error", errorProducto.message, 500, { requestId });
  }
  if (!producto) {
    return fail("not_found", "Producto no encontrado.", 404, { requestId });
  }

  const compra = calcularCompra({
    producto,
    cantidad: datos.cantidad,
    precioUnitarioCents: datos.precio_unitario_cents,
  });
  if (!compra.ok) {
    return fail("validation_failed", mensajeDeCompraInvalida(compra), 422, { requestId });
  }
  if (compra.totalCents > 0 && !datos.forma_de_pago_id) {
    return fail("validation_failed", "Elegí la forma de pago.", 422, { requestId });
  }

  const { data, error } = await supabase.rpc("fn_registrar_compra_de_producto", {
    p_org: orgId,
    p_product: datos.producto_id,
    p_supplier: proveedor,
    p_quantity: datos.cantidad,
    p_unit_price_cents: datos.precio_unitario_cents,
    p_payment_method: compra.totalCents > 0 ? datos.forma_de_pago_id : null,
  });

  if (error) {
    const traducido = traducirError(error.message);
    if (traducido) {
      return fail(traducido.code, traducido.texto, traducido.status, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  const resultado = (data ?? {}) as { purchase_id?: string };
  await audit({
    action: "compra_de_producto.registrada",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "catalog_product_purchase",
    resourceId: resultado.purchase_id ?? null,
    requestId,
    metadata: {
      product_id: datos.producto_id,
      quantity: datos.cantidad,
      total_cents: compra.totalCents,
    },
  });

  return ok(data, { status: 201, requestId });
}

/** Lo que la lista de compras de un producto muestra. */
const COLUMNAS_DE_LA_LISTA = [
  "id",
  "supplier",
  "quantity",
  "unit_price_cents",
  "total_cents",
  "stock_added",
  "cost_before_cents",
  "cost_after_cents",
  "currency",
  "status",
  "void_reason",
  "voided_at",
  "created_at",
  "payment_methods(name)",
].join(", ");

/**
 * LISTAR las compras de un producto, de la más nueva a la más vieja, con las
 * anuladas incluidas (se muestran como anuladas). Solo Gerente o Administrador,
 * como registrar: la lista muestra costos. La RLS vuelve a filtrar por organización.
 */
export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "catalog_product_purchases" });
  if (!authz.ok) return authz.response;

  const producto = z.string().uuid().safeParse(req.nextUrl.searchParams.get("producto"));
  if (!producto.success) {
    return fail("validation_failed", "Falta el producto.", 422, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("catalog_product_purchases")
    .select(COLUMNAS_DE_LA_LISTA)
    .eq("organization_id", authz.org.orgId)
    .eq("product_id", producto.data)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    return fail("internal_error", error.message, 500, { requestId });
  }

  return ok(data ?? [], { requestId });
}
