import { IsJWT, IsString, Matches, MaxLength } from 'class-validator';

const CODE_FORMAT = /^(\d{6}|[A-Za-z2-7]{4}[\s-]?[A-Za-z2-7]{4})$/;

export class TwoFactorLoginDto {
  @IsJWT()
  @MaxLength(2000)
  challengeToken!: string;

  @IsString()
  @Matches(CODE_FORMAT, { message: 'Enter the 6-digit code or a recovery code' })
  code!: string;
}

export class TwoFactorCodeDto {
  @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code from your authenticator app' })
  code!: string;
}
