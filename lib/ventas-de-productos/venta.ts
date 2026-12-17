/**
 * Venta de un producto del catálogo (HU12 de Noventa Camisetas).
 *
 * Reglas puras, sin Supabase ni React: la ruta las usa para validar antes de
 * llamar a la función del banco, que vuelve a controlar el stock de forma
 * atómica. Los montos van en centavos enteros, como en todo el CRM.
 */

/** Lo que la regla necesita saber del producto (`catalog_products`). */
export type ProductoParaVender = {
  controla_estoque: boolean;
  quantidade: number;
  custo_cents: number | null;
};

export type ResultadoDeVenta =
  | { ok: true; totalCents: number; costoUnitarioCents: number | null }
  | { ok: false; error: "cantidad_invalida" | "precio_invalido" }
  | { ok: false; error: "sin_stock"; disponible: number };

/**
 * R14 — total = cantidad × precio, con el costo del producto guardado en ese
 * momento. Si el producto controla stock, no se vende más de lo que hay.
 * Un regalo es una venta a $ 0: es válida.
 */
export function calcularVenta(entrada: {
  producto: ProductoParaVender;
  cantidad: number;
  precioUnitarioCents: number;
}): ResultadoDeVenta {
  const { producto, cantidad, precioUnitarioCents } = entrada;

  if (!Number.isInteger(cantidad) || cantidad < 1) {
    return { ok: false, error: "cantidad_invalida" };
  }
  if (!Number.isInteger(precioUnitarioCents) || precioUnitarioCents < 0) {
    return { ok: false, error: "precio_invalido" };
  }
  if (producto.controla_estoque && cantidad > producto.quantidade) {
    return { ok: false, error: "sin_stock", disponible: producto.quantidade };
  }

  return {
    ok: true,
    totalCents: cantidad * precioUnitarioCents,
    costoUnitarioCents: producto.custo_cents,
  };
}
