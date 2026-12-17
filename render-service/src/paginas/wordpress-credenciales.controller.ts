import { Body, Controller, Param, Patch } from '@nestjs/common';
import { ActualizarWordpressDto } from './dto/actualizar-wordpress.dto';
import { PaginasService } from './paginas.service';
import { PaginaDocument } from './paginas.schema';

@Controller('paginas')
export class WordpressCredencialesController {
  constructor(private readonly paginasService: PaginasService) {}

  @Patch(':id/wordpress')
  async actualizar(
    @Param('id') id: string,
    @Body() dto: ActualizarWordpressDto,
  ): Promise<PaginaDocument> {
    return this.paginasService.actualizarWordpress(id, dto);
  }
}
