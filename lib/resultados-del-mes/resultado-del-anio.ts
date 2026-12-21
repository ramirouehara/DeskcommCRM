/**
 * Resultado del año (issue #45 de Noventa Camisetas).
 *
 * Reglas puras, sin Supabase ni React. Cada mes se calcula con la misma regla
 * que su detalle (`resultadoDelMes`, R17): por eso los dos siempre coinciden.
 */
import { mesEnArgentina } from "./fechas";
import { resultadoDelMes, type VentaDelMes } from "./resultado";

/** Lo que se leyó de la base para un mes (`AAAA-MM`). */
export type DatosDeUnMes = {
  mes: string;
  ventas: VentaDelMes[];
  gastosCents: number[];
  /** Otros ingresos cargados a mano (noventacamisetas#54). */
  ingresosCents?: number[];
};

export type ResultadoDelAnio = {
  meses: { mes: string; ventasCents: number; resultadoCents: number }[];
  ventasCents: number;
  resultadoCents: number;
  ventasSinCosto: number;
  productosSinCosto: string[];
};

/** R21 — una fila por mes y el total, que es la suma de esas filas. */
export function resultadoDelAnio(datos: DatosDeUnMes[]): ResultadoDelAnio {
  const porMes = datos.map((d) => ({
    mes: d.mes,
    ...resultadoDelMes(d.ventas, d.gastosCents, d.ingresosCents),
  }));
  const sumar = (campo: "ventasCents" | "resultadoCents" | "ventasSinCosto") =>
    porMes.reduce((total, m) => total + m[campo], 0);

  return {
    meses: porMes.map(({ mes, ventasCents, resultadoCents }) => ({
      mes,
      ventasCents,
      resultadoCents,
    })),
    ventasCents: sumar("ventasCents"),
    resultadoCents: sumar("resultadoCents"),
    ventasSinCosto: sumar("ventasSinCosto"),
    productosSinCosto: [...new Set(porMes.flatMap((m) => m.productosSinCosto))],
  };
}

/**
 * Los meses de un año, del más nuevo al más viejo. Los que todavía no llegaron
 * no aparecen; los que no tuvieron ventas, sí.
 */
export function mesesDelAnio(anio: string, ahora: Date = new Date()): string[] {
  const actual = mesEnArgentina(ahora);
  return Array.from({ length: 12 }, (_, i) => `${anio}-${String(12 - i).padStart(2, "0")}`).filter(
    (mes) => mes <= actual,
  );
}

/** El año que pide la dirección (`?anio=AAAA`); inválido o futuro, el actual. */
export function anioDeLaUrl(valor: string | undefined, ahora: Date = new Date()): string {
  const actual = mesEnArgentina(ahora).slice(0, 4);
  return valor && /^20\d{2}$/.test(valor) && valor <= actual ? valor : actual;
}

/** Del año actual al primero con movimientos, incluyendo siempre el que se está viendo. */
export function aniosParaElegir(
  primerAnio: string | null,
  anioVisto: string,
  ahora: Date = new Date(),
): string[] {
  const actual = Number(mesEnArgentina(ahora).slice(0, 4));
  const primero = Math.min(actual, Number(anioVisto), Number(primerAnio ?? actual));
  return Array.from({ length: actual - primero + 1 }, (_, i) => String(actual - i));
}
