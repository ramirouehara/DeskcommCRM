/**
 * Resultado del mes (HU14 de Noventa Camisetas).
 *
 * Reglas puras, sin Supabase ni React: la pantalla "Resultados" les pasa las
 * ventas no anuladas y los otros ingresos y gastos del mes, ya leídos de la base.
 * Los montos van en centavos enteros, como en todo el CRM.
 */

/** Una venta registrada del mes (`catalog_product_sales`). */
export type VentaDelMes = {
  productoId: string;
  cantidad: number;
  precioUnitarioCents: number;
  costoUnitarioCents: number | null;
};

export type ResultadoDelMes = {
  ventasCents: number;
  costoCents: number;
  gananciaBrutaCents: number;
  /** Otros ingresos: los cargados a mano en la caja (noventacamisetas#54). */
  ingresosCents: number;
  gastosCents: number;
  resultadoCents: number;
  /** Ventas con el costo vacío: cuentan con costo $ 0 y la pantalla lo informa. */
  ventasSinCosto: number;
  /** Productos de esas ventas, sin repetir, en el orden en que aparecen. */
  productosSinCosto: string[];
};

/**
 * R17 — ventas − costo de lo vendido = ganancia bruta;
 * ganancia bruta + otros ingresos − otros gastos = resultado (negativo = pérdida).
 * Una venta sin costo cargado cuenta con costo $ 0 y se informa.
 */
export function resultadoDelMes(
  ventas: VentaDelMes[],
  gastosCents: number[],
  ingresosCents: number[] = [],
): ResultadoDelMes {
  const ventasCents = sumar(ventas.map((v) => v.cantidad * v.precioUnitarioCents));
  const costoCents = sumar(ventas.map((v) => v.cantidad * (v.costoUnitarioCents ?? 0)));
  const gananciaBrutaCents = ventasCents - costoCents;
  const totalIngresosCents = sumar(ingresosCents);
  const totalGastosCents = sumar(gastosCents);
  const sinCosto = ventas.filter((v) => v.costoUnitarioCents === null);

  return {
    ventasCents,
    costoCents,
    gananciaBrutaCents,
    ingresosCents: totalIngresosCents,
    gastosCents: totalGastosCents,
    resultadoCents: gananciaBrutaCents + totalIngresosCents - totalGastosCents,
    ventasSinCosto: sinCosto.length,
    productosSinCosto: [...new Set(sinCosto.map((v) => v.productoId))],
  };
}

export type GananciaDeProducto = {
  productoId: string;
  unidades: number;
  ventasCents: number;
  gananciaCents: number;
};

/**
 * R18 — por producto: unidades vendidas, ventas y ganancia (ventas − costo),
 * de mayor a menor ganancia. Una venta sin costo cuenta con costo $ 0.
 */
export function gananciaPorProducto(ventas: VentaDelMes[]): GananciaDeProducto[] {
  const porProducto = new Map<string, GananciaDeProducto>();

  for (const v of ventas) {
    const fila = porProducto.get(v.productoId) ?? {
      productoId: v.productoId,
      unidades: 0,
      ventasCents: 0,
      gananciaCents: 0,
    };
    fila.unidades += v.cantidad;
    fila.ventasCents += v.cantidad * v.precioUnitarioCents;
    fila.gananciaCents += v.cantidad * (v.precioUnitarioCents - (v.costoUnitarioCents ?? 0));
    porProducto.set(v.productoId, fila);
  }

  return [...porProducto.values()].sort((a, b) => b.gananciaCents - a.gananciaCents);
}

/** Lo que hace falta saber de un producto del catálogo (`catalog_products`). */
export type ProductoEnStock = {
  controlaStock: boolean;
  unidades: number;
  costoUnitarioCents: number | null;
};

/**
 * Stock: unidades que quedan y cuánto valen al costo actual. Los productos
 * que no controlan stock no cuentan; uno sin costo vale $ 0.
 */
export function valorDelStock(productos: ProductoEnStock[]): {
  unidades: number;
  valorCents: number;
} {
  const conStock = productos.filter((p) => p.controlaStock);
  return {
    unidades: sumar(conStock.map((p) => p.unidades)),
    valorCents: sumar(conStock.map((p) => p.unidades * (p.costoUnitarioCents ?? 0))),
  };
}

/** Las unidades en stock que valen $ 0 porque a su producto le falta cargar el costo. */
export function stockSinCosto<P extends ProductoEnStock>(
  productos: P[],
): { unidades: number; productos: P[] } {
  const sinCosto = productos.filter(
    (p) => p.controlaStock && p.unidades > 0 && p.costoUnitarioCents === null,
  );
  return { unidades: sumar(sinCosto.map((p) => p.unidades)), productos: sinCosto };
}

function sumar(montos: number[]): number {
  return montos.reduce((total, monto) => total + monto, 0);
}
