/**
 * Módulo del exportador PDF. Lo importa OrgChartModule, cuyo
 * OrgChartDirectoryExportService decide permisos y auditoría y luego delega
 * la generación en OrgChartPdfExportService.
 *
 * El documento lo produce el renderizador independiente
 * (servicios/renderizador-pdf) a través de PdfRenderClient: este módulo no
 * contiene Chromium ni plantillas. Depende del módulo de fotos existente
 * (OrgChartPhotoService y el índice de fotos manuales), sin modificar su
 * comportamiento.
 */
import { Module } from '@nestjs/common';
import { OrgChartPhotosModule } from '../photos/org-chart-photos.module';
import { OrgChartPdfExportService } from './org-chart-pdf-export.service';
import { PdfPhotosService } from './pdf-photos.service';

@Module({
  imports: [OrgChartPhotosModule],
  providers: [OrgChartPdfExportService, PdfPhotosService],
  exports: [OrgChartPdfExportService],
})
export class OrgChartPdfExportModule {}
