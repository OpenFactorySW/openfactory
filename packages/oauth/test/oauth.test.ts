import { describe, expect, it } from 'vitest';
import { oauth1Header, redirectResponse } from '../src/index.ts';

describe('oauth', () => {
  it('firma OAuth 1.0a igual al ejemplo de la documentación de Twitter', () => {
    const h = oauth1Header(
      'POST', 'https://api.twitter.com/1.1/statuses/update.json',
      'xvz1evFS4wEEPTGEFPHBog', 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw',
      '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb', 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE',
      { include_entities: 'true', status: 'Hello Ladies + Gentlemen, a signed OAuth request!' },
      { oauth_nonce: 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg', oauth_timestamp: '1318622958' },
    );
    expect(h).toContain('oauth_signature="hCtSmYh%2BiHYCEqBWrE7C7hYmtUk%3D"');
  });

  it('redirección 302 con Location', () => {
    const r = redirectResponse('https://x/a?b=1&c=2');
    expect(r.status).toBe(302);
    expect(r.headers.Location).toBe('https://x/a?b=1&c=2');
    expect(String(r.content)).toContain('content="0;url=https://x/a?b=1&amp;c=2"');
  });
});
