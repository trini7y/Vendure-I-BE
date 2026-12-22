import { SetMetadata } from '@nestjs/common';

export const ALLOW_WITHOUT_TWO_FACTOR_KEY = 'vpi:allowWithoutTwoFactor';

export const AllowWithoutTwoFactor = () => SetMetadata(ALLOW_WITHOUT_TWO_FACTOR_KEY, true);
