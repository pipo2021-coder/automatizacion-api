import { Body, Controller, Get, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Fuente, FuenteDocument } from './fuente.schema';
import { IngestaService } from '../ingesta/ingesta.service';
import { ActualizarFuenteDto } from './dto/actualizar-fuente.dto';

// Servicio interno: sin guard (igual que render-service). Solo el
// orchestrator llega acá, vía su proxy admin-only.
@Controller('fuentes')
export class FuentesController {
  constructor(
    @InjectModel(Fuente.name) private readonly fuenteModel: Model<Fuente>,
    private readonly ingestaService: IngestaService,
  ) {}

  @Get()
  async listar(): Promise<FuenteDocument[]> {
    return this.fuenteModel.find().sort({ nombre: 1 });
  }

  @Patch(':id')
  async actualizar(@Param('id') id: string, @Body() dto: ActualizarFuenteDto): Promise<FuenteDocument> {
    const fuente = await this.fuenteModel.findByIdAndUpdate(id, { activa: dto.activa }, { new: true });
    if (!fuente) throw new NotFoundException('Fuente no encontrada');
    return fuente;
  }

  @Post(':id/correr')
  async correr(@Param('id') id: string): Promise<{ nuevas: number; errores: number }> {
    const fuente = await this.fuenteModel.findById(id);
    if (!fuente) throw new NotFoundException('Fuente no encontrada');
    // A propósito corre aunque activa=false: sirve para probar una fuente
    // recién ajustada antes de activarla. correrFuenteYRegistrar deja
    // ultima_corrida/ultimo_error igual que el sweep periódico (correrTodas)
    // — un trigger manual no debe dejar esos campos desactualizados.
    try {
      return await this.ingestaService.correrFuenteYRegistrar(fuente);
    } catch (error: any) {
      fuente.ultimo_error = String(error?.message ?? error).slice(0, 500);
      await fuente.save();
      throw error;
    }
  }
}
