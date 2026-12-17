import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequierePermiso } from '../auth/permisos.decorator';
import { PermisosGuard } from '../auth/permisos.guard';
import { HashtagsService } from './hashtags.service';

@Controller('hashtags')
@UseGuards(JwtAuthGuard, PermisosGuard)
@RequierePermiso('prensa', 'render')
export class HashtagsController {
  constructor(private readonly hashtagsService: HashtagsService) {}

  @Get()
  async buscar(
    @Query('q') q: string | undefined,
    @Query('limit') limitQuery: string | undefined,
  ): Promise<string[]> {
    const limit = limitQuery !== undefined ? Number(limitQuery) : undefined;
    return this.hashtagsService.buscar(q, limit);
  }
}
