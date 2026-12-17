import { Controller, Get, UseGuards } from '@nestjs/common';
import { DoriApiKeyGuard } from './dori-api-key.guard';
import { DoriPortadasService, PortadasHoyDori } from './dori-portadas.service';

// Consumido por DORI (el copanelista de IA, otro proyecto). Auth propia por
// X-Api-Key (DoriApiKeyGuard), sin JWT ni roles. Solo lectura.
@Controller('dori')
@UseGuards(DoriApiKeyGuard)
export class DoriController {
  constructor(private readonly doriPortadasService: DoriPortadasService) {}

  @Get('portadas-hoy')
  async portadasHoy(): Promise<PortadasHoyDori> {
    return this.doriPortadasService.portadasHoy();
  }
}
