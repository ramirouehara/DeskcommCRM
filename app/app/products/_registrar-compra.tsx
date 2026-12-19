"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { calcularCompra, mensajeDeCompraInvalida } from "@/lib/compras-de-productos/compra";
import { formatCents } from "@/lib/money";
import { precoParaCentavos, type Produto } from "@/lib/schemas/produtos";

/**
 * REGISTRAR COMPRA (HU13 de Noventa Camisetas): el panel que se abre debajo de
 * un producto, igual que el de "Registrar venta".
 *
 * El dueño anota lo que le compró al proveedor: proveedor, cantidad, precio que
 * pagó y forma de pago. Antes de confirmar ve cómo quedan el stock y el costo.
 * La regla R16 (`calcularCompra`) avisa antes de enviar; la ruta y la función
 * del banco lo vuelven a controlar.
 *
 * Una compra a $ 0 es un regalo del proveedor: no pide forma de pago y no anota
 * nada en la caja.
 */

type FormaDePago = { id: string; name: string };
type CompraRegistrada = { total_cents: number; stock_nuevo: number; costo_nuevo_cents: number };

const ESTILO_DEL_CAMPO = "mt-1 h-9 w-full rounded-md border bg-background px-3";

export function RegistrarCompra({ produto, aoFechar }: { produto: Produto; aoFechar: () => void }) {
  const router = useRouter();
  const [proveedor, setProveedor] = React.useState("");
  const [cantidad, setCantidad] = React.useState("1");
  // Arranca vacío: el precio de venta no es lo que se le paga al proveedor.
  const [precio, setPrecio] = React.useState("");
  const [formas, setFormas] = React.useState<FormaDePago[]>([]);
  const [formaDePago, setFormaDePago] = React.useState("");
  const [guardando, setGuardando] = React.useState(false);

  // Las formas de pago son las del Financiero: la plata sale de la cuenta de cada una.
  React.useEffect(() => {
    apiClient
      .get<{ data: FormaDePago[] }>("/api/v1/financeiro/catalogo/formas_de_pagamento")
      .then((r) => {
        setFormas(r.data);
        setFormaDePago((actual) => actual || r.data[0]?.id || "");
      })
      .catch(showApiError);
  }, []);

  const faltaPrecio = precio.trim() === "";
  const precioCents = precoParaCentavos(precio);
  const compra = calcularCompra({
    producto: produto,
    cantidad: Number(cantidad),
    // Sin precio escrito todavía no hay error de precio, pero los otros avisos sí valen.
    precioUnitarioCents: faltaPrecio ? 0 : (precioCents ?? -1),
  });
  const resultado = compra.ok && !faltaPrecio ? compra : null;
  const esRegalo = resultado?.totalCents === 0;
  const faltaFormaDePago = !esRegalo && formaDePago === "";
  const sePuede = resultado !== null && proveedor.trim() !== "" && !faltaFormaDePago;

  const plata = (cents: number) => formatCents(cents, produto.moeda);

  async function registrar() {
    if (!sePuede || guardando) return;
    setGuardando(true);
    try {
      const { data } = await apiClient.post<{ data: CompraRegistrada }>("/api/v1/compras-de-productos", {
        producto_id: produto.id,
        proveedor: proveedor.trim(),
        cantidad: Number(cantidad),
        precio_unitario_cents: precioCents,
        forma_de_pago_id: esRegalo ? null : formaDePago,
      });
      const caja = esRegalo
        ? "Es un regalo: no salió nada de la caja."
        : `Salió ${plata(data.total_cents)} de la caja.`;
      const stock = produto.controla_estoque ? ` Quedan ${data.stock_nuevo} en stock.` : "";
      toast.success(
        `Compra registrada: ${cantidad} × ${produto.nome}. ${caja}${stock} Costo: ${plata(data.costo_nuevo_cents)}.`,
      );
      aoFechar();
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <form
      aria-label="Registrar compra"
      className="border-t bg-muted/30 p-3"
      data-testid={`registrar-compra-${produto.codigo}`}
      onSubmit={(e) => {
        e.preventDefault();
        void registrar();
      }}
    >
      <p className="mb-3 text-sm font-semibold">Registrar compra de {produto.nome}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          Proveedor
          <input
            required
            value={proveedor}
            onChange={(e) => setProveedor(e.target.value)}
            placeholder="Ej.: Textil Sur"
            className={ESTILO_DEL_CAMPO}
            data-testid="compra-proveedor"
          />
        </label>
        <label className="text-sm">
          Cantidad
          <input
            type="number"
            min={1}
            step={1}
            value={cantidad}
            onChange={(e) => setCantidad(e.target.value)}
            className={ESTILO_DEL_CAMPO}
            data-testid="compra-cantidad"
          />
        </label>
        <label className="text-sm">
          Precio por unidad
          <input
            required
            inputMode="decimal"
            value={precio}
            onChange={(e) => setPrecio(e.target.value)}
            className={ESTILO_DEL_CAMPO}
            data-testid="compra-precio"
          />
          <span className="mt-1 block text-xs text-muted-foreground">Lo que pagaste al proveedor.</span>
        </label>
        {esRegalo ? null : (
          <label className="text-sm">
            Forma de pago
            <select
              value={formaDePago}
              onChange={(e) => setFormaDePago(e.target.value)}
              className={ESTILO_DEL_CAMPO}
              data-testid="compra-forma-de-pago"
            >
              {formas.length === 0 ? <option value="">No hay formas de pago</option> : null}
              {formas.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {compra.ok ? null : (
        <p role="alert" className="mt-3 text-sm font-medium text-destructive" data-testid="compra-error">
          {mensajeDeCompraInvalida(compra)}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-dashed pt-3">
        <div className="text-sm">
          <span className="text-muted-foreground">Total:</span>{" "}
          <strong className="text-lg tabular-nums" data-testid="compra-total">
            {/* Sin compra válida no hay total: "$ 0,00" parecería un regalo. */}
            {resultado ? plata(resultado.totalCents) : "—"}
          </strong>
          <span className="block text-xs text-muted-foreground">
            {esRegalo ? "Es un regalo: no sale nada de la caja." : "Sale de la caja como egreso."}
          </span>
          {resultado ? (
            <span className="block text-xs tabular-nums text-muted-foreground" data-testid="compra-resultado">
              {produto.controla_estoque
                ? `Stock: ${produto.quantidade} → ${resultado.stockNuevo}. `
                : "Sin control de stock. "}
              {`Costo: ${produto.custo_cents === null ? "sin cargar" : plata(produto.custo_cents)} → ${plata(resultado.costoNuevoCents)}.`}
            </span>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" disabled={!sePuede || guardando} data-testid="compra-registrar">
            {guardando ? "Registrando…" : "Registrar compra"}
          </Button>
        </div>
      </div>
    </form>
  );
}
