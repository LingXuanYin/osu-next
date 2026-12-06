import { Controller, Get, HttpCode } from '@nestjs/common';
import { RhythmService, type RhythmSongResponse } from './rhythm.service';

/** 落地页取曲目节拍表；兴趣卡走 /api/dy_card/data，不调用这里。 */
@Controller('api')
export class RhythmController {
  constructor(private readonly rhythmService: RhythmService) {}

  @Get('rhythm/song')
  @HttpCode(200)
  getSong(): RhythmSongResponse {
    return this.rhythmService.buildSongResponse();
  }
}
