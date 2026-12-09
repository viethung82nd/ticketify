import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { CinemaSpecialShowtime, PriceRule, PublicCinema } from '@ticketify/shared';
import { Public } from '../../common/decorators/public.decorator';
import { CinemasService } from './cinemas.service';

/** Cinemas customers can book at. Filter showtimes with `GET /showtimes?cinemaId=`. */
@ApiTags('cinemas')
@Public()
@Controller('cinemas')
export class CinemasController {
  constructor(private readonly cinemas: CinemasService) {}

  @Get()
  @ApiOkResponse({ description: 'ACTIVE cinemas by name' })
  list(): Promise<PublicCinema[]> {
    return this.cinemas.listActive();
  }

  @Get(':id/special-showtimes')
  @ApiOkResponse({ description: 'Upcoming special showtimes on sale online, by start' })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
  special(@Param('id', new ParseUUIDPipe()) id: string): Promise<CinemaSpecialShowtime[]> {
    return this.cinemas.listSpecialShowtimes(id);
  }

  @Get(':id/price-rules')
  @ApiOkResponse({
    description: 'Active price rules that apply at this cinema (its own and the chain-wide ones)',
  })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND' })
  prices(@Param('id', new ParseUUIDPipe()) id: string): Promise<PriceRule[]> {
    return this.cinemas.listPriceRules(id);
  }

  @Get(':id')
  @ApiOkResponse({ description: 'An ACTIVE cinema' })
  @ApiNotFoundResponse({ description: 'CINEMA_NOT_FOUND (also for an INACTIVE cinema)' })
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<PublicCinema> {
    return this.cinemas.getActive(id);
  }
}
