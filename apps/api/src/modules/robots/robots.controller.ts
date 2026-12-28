import { Controller, Get } from '@nestjs/common';
import type { RobotsResponse } from '@fmip/contracts';
import { RobotsDeskService } from './robots-desk.service';

/** The robots for a visitor (T-2366, D-610): those that are shown, and no other. Public. */
@Controller()
export class RobotsController {
  constructor(private readonly desk: RobotsDeskService) {}

  @Get('robots')
  async robots(): Promise<RobotsResponse> {
    return { generated_at: new Date().toISOString(), robots: await this.desk.shown() };
  }
}
