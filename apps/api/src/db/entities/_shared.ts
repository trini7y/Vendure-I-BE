import type { ValueTransformer } from 'typeorm';

export const bigintTransformer: ValueTransformer = {
  to: (value: number | null | undefined) => value ?? null,
  from: (value: string | null) => (value === null || value === undefined ? null : Number(value)),
};

export const oneOf = (column: string, values: readonly string[]): string =>
  `"${column}" in (${values.map((value) => `'${value}'`).join(', ')})`;

export const oneOfOrNull = (column: string, values: readonly string[]): string =>
  `"${column}" is null or ${oneOf(column, values)}`;

export const TIMESTAMPTZ = 'timestamptz' as const;

export const jsonColumn = <T extends object>(value: T): never => value as unknown as never;
