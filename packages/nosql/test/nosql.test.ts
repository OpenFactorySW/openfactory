import { describe, expect, it } from 'vitest';
import { azureFilter } from '../src/azure/table.ts';
import { cassandraSimpleType } from '../src/cassandra/index.ts';
import { DynamoFilter } from '../src/dynamodb/index.ts';
import { escapeDn } from '../../ldap/src/index.ts';

describe('filtro de Azure Table', () => {
  it('traduce operadores como df-azure', () => {
    expect(azureFilter("edad >= 30 AND nombre != 'x'")).toBe("edad  ge  30 and nombre  ne  'x'");
    expect(azureFilter('(a = 1) || (b < 2)')).toBe('(a  eq  1) or (b  lt  2)');
  });
  it('sustituye parámetros', () => {
    expect(azureFilter('edad = :e', { ':e': 5 })).toBe('edad  eq  5');
  });
});

describe('tipos de Cassandra', () => {
  it('mapea como extractSimpleType', () => {
    expect(cassandraSimpleType('text')).toBe('text');
    expect(cassandraSimpleType('varint')).toBe('bigint');
    expect(cassandraSimpleType('timeuuid')).toBe('timeuuid');
    expect(cassandraSimpleType('frozen<list<text>>')).toBe('array');
    expect(cassandraSimpleType('smallint')).toBe('integer');
  });
});

describe('filtro de DynamoDB', () => {
  it('usa nombres y valores con marcador', () => {
    const f = new DynamoFilter({});
    const expr = f.parse("nombre = 'Ana'");
    expect(expr).toContain('#nombre');
    expect(Object.values(f.values)[0]).toEqual({ S: 'Ana' });
  });
});

describe('LDAP', () => {
  it('escapa valores de DN', () => {
    expect(escapeDn('a,b=c')).toBe('a\\,b\\=c');
  });
});
