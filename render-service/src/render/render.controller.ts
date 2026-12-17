import { Body, Controller, Post } from '@nestjs/common';
import { RenderRequestDto } from './dto/render-request.dto';
import { RenderResult, RenderService } from './render.service';

@Controller('render')
export class RenderController {
  constructor(private readonly renderService: RenderService) {}

  @Post()
  async render(@Body() dto: RenderRequestDto): Promise<RenderResult> {
    return this.renderService.render(dto);
  }
}
