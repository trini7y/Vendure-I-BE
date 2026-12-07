import { IsIn, IsOptional, IsString } from 'class-validator';
import { ACTOR_TYPES, type ActorType } from '@vpi/shared';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class QueryActivityDto extends PaginationDto {
  @IsOptional()
  @IsString()
  action?: string;

  @IsOptional()
  @IsString()
  entityType?: string;

  @IsOptional()
  @IsIn(ACTOR_TYPES)
  actorType?: ActorType;
}
