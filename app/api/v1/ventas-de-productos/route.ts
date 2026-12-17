/**
 * REGISTRAR la venta de un producto del catálogo (HU12 de Noventa Camisetas).
 *
 * La ruta valida con la regla R14 (`calcularVenta`) para responder rápido y en
 * español, y después llama a `fn_registrar_venta_de_producto`, que vuelve a
 * controlar el stock con el producto bloqueado y hace todo en una transacción:
 * baja el stock, anota el ingreso en la caja y guarda la venta.
 *
 * Registra cualquiera menos el usuario de solo lectura (`agent` para arriba).
 * La función del banco lo vuelve a exigir.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { calcularVenta, mensajeSinStock } from "@/lib/ventas-de-productos/venta";

export const dynamic = "force-dynamic";

const registrarSchema = z.object({
  producto_id: z.string().uuid(),
  cantidad: z.number(),
  precio_unitario_cents: z.number(),
  forma_de_pago_id: z.string().uuid().nullish(),
  contacto_id: z.string().uuid().nullish(),
});

type Traduccion = { code: string; status: number; texto: string };

/** Cada error del banco es una recusa a propósito de la función: acá tiene su mensaje. */
function traducirError(mensaje: string, detalle: string | undefined): Traduccion | null {
  if (mensaje.includes("sin_stock")) {
    return { code: "conflict", status: 409, texto: mensajeSinStock(Number(detalle ?? 0)) };
  }
  if (mensaje.includes("venta_forbidden")) {
    return { code: "forbidden", status: 403, texto: "No tenés permiso para registrar ventas." };
  }
  if (mensaje.includes("producto_no_encontrado")) {
    return { code: "not_found", status: 404, texto: "Producto no encontrado." };
  }
  if (mensaje.includes("forma_sin_cuenta")) {
    return {
      code: "validation_failed",
      status: 422,
      texto:
        "Esta forma de pago no tiene cuenta de destino. Configurala en Configuración › Financiero.",
    };
  }
  if (mensaje.includes("forma_de_pago_invalida")) {
    return { code: "validation_failed", status: 422, texto: "La forma de pago no es válida." };
  }
  if (mensaje.includes("contacto_de_otra_organizacion")) {
    return { code: "validation_failed", status: 422, texto: "El contacto no es válido." };
  }
  if (mensaje.includes("venta_invalida")) {
    return { code: "validation_failed", status: 422, texto: "Datos inválidos." };
  }
  return null;
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "catalog_product_sales" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const leido = registrarSchema.safeParse(await req.json().catch(() => ({})));
  if (!leido.success) {
    return fail("validation_failed", "Datos inválidos.", 422, { requestId });
  }
  const datos = leido.data;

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

  const venta = calcularVenta({
    producto,
    cantidad: datos.cantidad,
    precioUnitarioCents: datos.precio_unitario_cents,
  });
  if (!venta.ok) {
    if (venta.error === "sin_stock") {
      return fail("conflict", mensajeSinStock(venta.disponible), 409, { requestId });
    }
    const texto =
      venta.error === "cantidad_invalida"
        ? "La cantidad tiene que ser 1 o más."
        : "El precio no es válido.";
    return fail("validation_failed", texto, 422, { requestId });
  }
  if (venta.totalCents > 0 && !datos.forma_de_pago_id) {
    return fail("validation_failed", "Elegí la forma de pago.", 422, { requestId });
  }

  const { data, error } = await supabase.rpc("fn_registrar_venta_de_producto", {
    p_org: orgId,
    p_product: datos.producto_id,
    p_quantity: datos.cantidad,
    p_unit_price_cents: datos.precio_unitario_cents,
    p_payment_method: venta.totalCents > 0 ? datos.forma_de_pago_id : null,
    p_contact: datos.contacto_id ?? null,
  });

  if (error) {
    const traducido = traducirError(error.message, error.details);
    if (traducido) {
      return fail(traducido.code, traducido.texto, traducido.status, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  const resultado = (data ?? {}) as { sale_id?: string };
  await audit({
    action: "venta_de_producto.registrada",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "catalog_product_sale",
    resourceId: resultado.sale_id ?? null,
    requestId,
    metadata: {
      product_id: datos.producto_id,
      quantity: datos.cantidad,
      total_cents: venta.totalCents,
    },
  });

  return ok(data, { status: 201, requestId });
}

/** Lo que la lista de ventas de un producto muestra. */
const COLUMNAS_DE_LA_LISTA = [
  "id",
  "quantity",
  "unit_price_cents",
  "total_cents",
  "unit_cost_cents",
  "currency",
  "status",
  "void_reason",
  "voided_at",
  "created_at",
  "payment_methods(name)",
  "contacts(name, display_name)",
].join(", ");

/**
 * LISTAR las ventas de un producto, de la más nueva a la más vieja, con las
 * anuladas incluidas (se muestran como anuladas). Cualquier miembro de la
 * organización las ve; la RLS de la tabla vuelve a filtrar por organización.
 */
export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "catalog_product_sales" });
  if (!authz.ok) return authz.response;

  const producto = z.string().uuid().safeParse(req.nextUrl.searchParams.get("producto"));
  if (!producto.success) {
    return fail("validation_failed", "Falta el producto.", 422, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("catalog_product_sales")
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
