import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EvolutionClient } from '../whatsapp/evolution-client';
import { JsreportClient } from '../portadas/jsreport-client';
import { AnaliticaService } from './analitica.service';
import { construirHtmlReporte, PIE_DE_PAGINA } from './reporte-html';
import { formatearEntero, formatearPorcentaje } from './metricas';

export interface ResultadoReporte {
  estado: 'enviado' | 'sin_propiedades' | 'error';
  motivo?: string;
  sitios?: number;
}

// El PDF NO se guarda en disco (decisión de producto, 2026-08-04): se genera,
// se manda y se descarta. A diferencia de las portadas —que sí se archivan
// porque son la edición del día de cada medio—, este informe se puede volver a
// generar entero para cualquier fecha con `GET /analitica/reporte?fecha=`,
// así que archivar ~880 KB diarios en la NAS no aporta nada.

// Numeración al pie. `displayHeaderFooter` obliga a declarar los dos: sin
// `headerTemplate` vacío Chrome imprime su encabezado por defecto (título y
// URL del documento) arriba de cada página.
const OPCIONES_PDF = {
  displayHeaderFooter: true,
  headerTemplate: '<span></span>',
  footerTemplate: PIE_DE_PAGINA,
  margin: { top: '16mm', bottom: '16mm', left: '14mm', right: '14mm' },
};

@Injectable()
export class AnaliticaEnvioService {
  private readonly logger = new Logger(AnaliticaEnvioService.name);

  constructor(
    private readonly analiticaService: AnaliticaService,
    private readonly jsreportClient: JsreportClient,
    private readonly evolutionClient: EvolutionClient,
    private readonly configService: ConfigService,
  ) {}

  // Devuelve el PDF sin mandarlo: sirve para revisar el reporte de un día sin
  // ocupar el grupo de WhatsApp, igual que el preview de portadas.
  async generar(hoy: Date): Promise<{ pdf: Buffer; nombre: string; sitios: number }> {
    const reporte = await this.analiticaService.armarReporte(hoy);
    const pdf = await this.jsreportClient.renderPdf(construirHtmlReporte(reporte), OPCIONES_PDF);
    return { pdf, nombre: `reporte-web-${reporte.fecha}.pdf`, sitios: reporte.sitios.length };
  }

  async generarYEnviar(hoy: Date): Promise<ResultadoReporte> {
    const reporte = await this.analiticaService.armarReporte(hoy);
    if (reporte.sitios.length === 0) {
      // Sin propiedades cargadas no hay nada que reportar: se avisa en el log
      // en vez de mandar un PDF vacío al grupo todos los días.
      const motivo =
        reporte.sinDatos.length > 0
          ? `ninguna propiedad respondió: ${reporte.sinDatos.join(' | ')}`
          : 'no hay propiedades de GA4 configuradas';
      this.logger.warn(`Reporte web no enviado — ${motivo}`);
      return { estado: 'sin_propiedades', motivo };
    }

    let pdf: Buffer;
    try {
      pdf = await this.jsreportClient.renderPdf(construirHtmlReporte(reporte), OPCIONES_PDF);
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error);
      this.logger.error(`No se pudo rasterizar el reporte web: ${motivo}`);
      return { estado: 'error', motivo };
    }

    const nombre = `reporte-web-${reporte.fecha}.pdf`;
    const numero = this.configService.get<string>('ANALITICA_WHATSAPP_DESTINO') ?? '';
    if (!numero) {
      // Sin destino no hay a dónde mandarlo y tampoco se archiva: se avisa y se
      // descarta, en vez de dejar un PDF huérfano.
      this.logger.warn('ANALITICA_WHATSAPP_DESTINO vacío — el reporte se generó y se descartó');
      return { estado: 'error', motivo: 'sin destino de WhatsApp configurado' };
    }

    try {
      await this.evolutionClient.enviarDocumento(numero, pdf, nombre);
      await this.evolutionClient.enviarTexto(numero, this.resumenCorto(reporte));
    } catch (error) {
      const motivo = error instanceof Error ? error.message : String(error);
      this.logger.error(`El reporte web se generó pero no se pudo enviar: ${motivo}`);
      return { estado: 'error', motivo };
    }

    return { estado: 'enviado', sitios: reporte.sitios.length };
  }

  // El PDF hay que abrirlo; el resumen se lee en la notificación. Va el número
  // que importa y el medio que más creció, no un volcado de métricas.
  private resumenCorto(reporte: Awaited<ReturnType<AnaliticaService['armarReporte']>>): string {
    const { red, sitios } = reporte;
    const lider = sitios[0];
    const queMasSubio = [...sitios]
      .filter((s) => s.usuarios.porcentaje !== null)
      .sort((a, b) => (b.usuarios.porcentaje ?? 0) - (a.usuarios.porcentaje ?? 0))[0];

    const lineas = [
      `📊 *Reporte web* — ${reporte.fecha}`,
      `${formatearEntero(red.usuarios.valor)} usuarios en la red (${formatearPorcentaje(red.usuarios.porcentaje)} vs. ayer)`,
      lider ? `Más leído: ${lider.nombre} (${formatearEntero(lider.totales.usuarios)})` : '',
      queMasSubio && (queMasSubio.usuarios.porcentaje ?? 0) > 0
        ? `Mayor crecimiento: ${queMasSubio.nombre} (${formatearPorcentaje(queMasSubio.usuarios.porcentaje)})`
        : '',
      reporte.sinDatos.length > 0 ? `⚠️ ${reporte.sinDatos.length} sitio(s) sin datos, ver el PDF` : '',
    ];
    return lineas.filter(Boolean).join('\n');
  }


}
