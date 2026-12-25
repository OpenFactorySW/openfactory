import { afterEach, describe, expect, it } from 'vitest';
import { scriptVersions } from '../src/versions.ts';

afterEach(() => { delete process.env.DF_PHP_PATH; delete process.env.DF_GO_PATH; });

describe('versiones de los lenguajes de scripts', () => {
  it('explica en inglés por qué falta un programa, con un código para traducirlo', async () => {
    process.env.DF_PHP_PATH = '/no/existe/php';
    process.env.DF_GO_PATH = 'go-que-no-existe';
    const v = await scriptVersions();
    expect(v.php).toMatchObject({ version: null, error_code: 'bad_path', error: '"/no/existe/php" does not exist. Check the path in DF_PHP_PATH.' });
    expect(v.go).toMatchObject({ version: null, error_code: 'not_found' });
    expect(v.go.error).toContain('"go-que-no-existe" was not found in the PATH');
    expect(v.nodejs.error_code).toBeUndefined();
  });
});
