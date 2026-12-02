/**
 * Módulo del exportador PDF. Lo importa OrgChartModule, cuyo
 * OrgChartDirectoryExportService decide permisos y auditoría y luego delega
 * la generación en OrgChartPdfExportService.
 *
 * Depende del módulo de fotos existente (OrgChartPhotoService y el índice de
 * fotos manuales), sin modificar su comportamiento.
 */
import { Module } from '@nestjs/common';
import { OrgChartPhotosModule } from '../photos/org-chart-photos.module';
import { OrgChartPdfExportService } from './org-chart-pdf-export.service';
import { PdfAssetsService } from './pdf-assets.service';
import { PdfPhotosService } from './pdf-photos.service';
import { PdfRendererService } from './pdf-renderer.service';

@Module({
  imports: [OrgChartPhotosModule],
  providers: [
    OrgChartPdfExportService,
    PdfAssetsService,
    PdfPhotosService,
    PdfRendererService,
  ],
  exports: [OrgChartPdfExportService],
})
export class OrgChartPdfExportModule {}
