import { Controller, Get } from '@nestjs/common';
import type { CrewResponse } from '@fmip/contracts';
import { CrewDeskService } from './crew-desk.service';

/** The crew for a visitor (T-2469, D-658): who of them is shown, and what each is there to try. Public. */
@Controller()
export class CrewController {
  constructor(private readonly desk: CrewDeskService) {}

  @Get('crew')
  async crew(): Promise<CrewResponse> {
    return { generated_at: new Date().toISOString(), crew: await this.desk.shown() };
  }
}
