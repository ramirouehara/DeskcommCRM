"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { centavosParaTexto } from "@/lib/catalogo/edicao-do-produto";
import { formatCents } from "@/lib/money";
import { precoParaCentavos, type Produto } from "@/lib/schemas/produtos";
import { calcularVenta, mensajeDeVentaInvalida } from "@/lib/ventas-de-productos/venta";

/**
 * REGISTRAR VENTA (HU12 de Noventa Camisetas): el panel que se abre debajo de
 * un producto, igual que el de "Editar".
 *
 * El dueño cierra la venta por WhatsApp y la anota acá: cantidad, precio (viene
 * con el del producto y se puede cambiar), forma de pago y, si quiere, el
 * contacto que compró. La regla R14 (`calcularVenta`) avisa antes de enviar;
 * la ruta y la función del banco lo vuelven a controlar.
 *
 * Un regalo es una venta a $ 0: no pide forma de pago y no anota nada en la caja.
 */

type FormaDePago = { id: string; name: string };
type Contacto = { id: string; name?: string | null; display_name?: string | null; phone_number?: string | null };
type VentaRegistrada = { total_cents: number; stock_restante: number | null };

const ESTILO_DEL_CAMPO = "mt-1 h-9 w-full rounded-md border bg-background px-3";

function nombreDelContacto(c: Contacto): string {
  return c.display_name || c.name || c.phone_number || "Sin nombre";
}

function ayudaDeStock(p: Produto): string {
  if (!p.controla_estoque) return "Sin control de stock.";
  return p.quantidade === 1 ? "Queda 1 en stock." : `Quedan ${p.quantidade} en stock.`;
}

export function RegistrarVenta({
  produto,
  aoFechar,
  aoVerVentas,
}: {
  produto: Produto;
  aoFechar: () => void;
  /** Abre "Ventas (N)" de este producto desde el aviso de venta registrada. */
  aoVerVentas?: () => void;
}) {
  const router = useRouter();
  const [cantidad, setCantidad] = React.useState("1");
  const [precio, setPrecio] = React.useState(() => centavosParaTexto(produto.preco_cents));
  const [formas, setFormas] = React.useState<FormaDePago[]>([]);
  const [formaDePago, setFormaDePago] = React.useState("");
  const [busqueda, setBusqueda] = React.useState("");
  const [encontrados, setEncontrados] = React.useState<Contacto[]>([]);
  const [contacto, setContacto] = React.useState<Contacto | null>(null);
  const [guardando, setGuardando] = React.useState(false);

  // Las formas de pago son las del Financiero: cada una manda la plata a su cuenta.
  React.useEffect(() => {
    apiClient
      .get<{ data: FormaDePago[] }>("/api/v1/financeiro/catalogo/formas_de_pagamento")
      .then((r) => {
        setFormas(r.data);
        setFormaDePago((actual) => actual || r.data[0]?.id || "");
      })
      .catch(showApiError);
  }, []);

  // Busca el contacto cuando la persona deja de escribir.
  const termino = busqueda.trim();
  const buscando = !contacto && termino.length >= 2;
  React.useEffect(() => {
    if (!buscando) return;
    const timer = window.setTimeout(() => {
      apiClient
        .get<{ data: Contacto[] }>(`/api/v1/contacts?search=${encodeURIComponent(termino)}&limit=5`)
        .then((r) => setEncontrados(r.data))
        .catch(showApiError);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [buscando, termino]);
  const sugeridos = buscando ? encontrados : [];

  const precioCents = precoParaCentavos(precio);
  const venta = calcularVenta({
    producto: produto,
    cantidad: Number(cantidad),
    precioUnitarioCents: precioCents ?? -1,
  });
  const error = venta.ok ? null : mensajeDeVentaInvalida(venta);
  const totalCents = venta.ok ? venta.totalCents : 0;
  const esRegalo = venta.ok && totalCents === 0;
  const faltaFormaDePago = !esRegalo && formaDePago === "";

  async function registrar() {
    if (!venta.ok || faltaFormaDePago) return;
    setGuardando(true);
    try {
      const { data } = await apiClient.post<{ data: VentaRegistrada }>("/api/v1/ventas-de-productos", {
        producto_id: produto.id,
        cantidad: Number(cantidad),
        precio_unitario_cents: precioCents,
        forma_de_pago_id: esRegalo ? null : formaDePago,
        contacto_id: contacto?.id ?? null,
      });
      const caja = esRegalo
        ? "Es un regalo: no entró nada a la caja."
        : `Entró ${formatCents(data.total_cents, produto.moeda)} a la caja.`;
      const stock = data.stock_restante === null ? "" : ` Quedan ${data.stock_restante} en stock.`;
      toast.success(`Venta registrada: ${cantidad} × ${produto.nome}. ${caja}${stock}`, {
        action: aoVerVentas ? { label: "Ver ventas", onClick: aoVerVentas } : undefined,
      });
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
      aria-label="Registrar venta"
      className="border-t bg-muted/30 p-3"
      data-testid={`registrar-venta-${produto.codigo}`}
      onSubmit={(e) => {
        e.preventDefault();
        void registrar();
      }}
    >
      <p className="mb-3 text-sm font-semibold">Registrar venta de {produto.nome}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          Cantidad
          <input
            type="number"
            min={1}
            step={1}
            value={cantidad}
            onChange={(e) => setCantidad(e.target.value)}
            className={ESTILO_DEL_CAMPO}
            data-testid="venta-cantidad"
          />
          <span className="mt-1 block text-xs text-muted-foreground">{ayudaDeStock(produto)}</span>
        </label>
        <label className="text-sm">
          Precio por unidad
          <input
            inputMode="decimal"
            value={precio}
            onChange={(e) => setPrecio(e.target.value)}
            className={ESTILO_DEL_CAMPO}
            data-testid="venta-precio"
          />
          <span className="mt-1 block text-xs text-muted-foreground">
            Viene cargado con el del producto. Cambialo si hacés descuento.
          </span>
        </label>
        {esRegalo ? null : (
          <label className="text-sm">
            Forma de pago
            <select
              value={formaDePago}
              onChange={(e) => setFormaDePago(e.target.value)}
              className={ESTILO_DEL_CAMPO}
              data-testid="venta-forma-de-pago"
            >
              {formas.length === 0 ? <option value="">No hay formas de pago</option> : null}
              {formas.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-muted-foreground">
              Las del Financiero. Cada una manda la plata a su cuenta.
            </span>
          </label>
        )}
        <div className="text-sm">
          <label htmlFor={`venta-contacto-${produto.id}`}>
            Contacto que compró <span className="text-muted-foreground">(opcional)</span>
          </label>
          {contacto ? (
            <p className="mt-1 flex h-9 items-center gap-2" data-testid="venta-contacto-elegido">
              {nombreDelContacto(contacto)}
              <Button type="button" variant="ghost" size="sm" onClick={() => setContacto(null)}>
                Quitar
              </Button>
            </p>
          ) : (
            <>
              <input
                id={`venta-contacto-${produto.id}`}
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar contacto de WhatsApp"
                className={ESTILO_DEL_CAMPO}
                data-testid="venta-contacto"
              />
              {sugeridos.length > 0 ? (
                <ul className="mt-1 rounded-md border bg-background">
                  {sugeridos.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        className="w-full px-3 py-2 text-left hover:bg-muted"
                        onClick={() => {
                          setContacto(c);
                          setBusqueda("");
                        }}
                      >
                        {nombreDelContacto(c)}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-3 text-sm font-medium text-destructive" data-testid="venta-error">
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-dashed pt-3">
        <div className="text-sm">
          <span className="text-muted-foreground">Total:</span>{" "}
          <strong className="text-lg tabular-nums" data-testid="venta-total">
            {/* Sin venta válida no hay total: "$ 0,00" parecería un regalo. */}
            {venta.ok ? formatCents(totalCents, produto.moeda) : "—"}
          </strong>
          <span className="block text-xs text-muted-foreground">
            {esRegalo ? "Es un regalo: baja el stock y no entra nada a la caja." : "Entra a la caja como ingreso."}
            {produto.custo_cents === null
              ? ""
              : ` Se guarda el costo de hoy: ${formatCents(produto.custo_cents, produto.moeda)}.`}
          </span>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button
            type="submit"
            disabled={!venta.ok || faltaFormaDePago || guardando}
            data-testid="venta-registrar"
          >
            {guardando ? "Registrando…" : "Registrar venta"}
          </Button>
        </div>
      </div>
    </form>
  );
}
