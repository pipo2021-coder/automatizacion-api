import { construirUrlFacebook } from './post-url.util';

describe('construirUrlFacebook', () => {
  it('builds a /reel/ URL for a reel, regardless of content type', () => {
    expect(construirUrlFacebook('123', 'page-1', 'reel', 'video')).toBe(
      'https://www.facebook.com/reel/123',
    );
  });

  it('builds a /{page}/videos/{id} URL for a regular video post', () => {
    expect(construirUrlFacebook('123', 'page-1', 'post', 'video')).toBe(
      'https://www.facebook.com/page-1/videos/123',
    );
  });

  it('builds a bare /{postId} URL for an image post, since post_id already comes as "{page_id}_{postId}"', () => {
    expect(construirUrlFacebook('page-1_456', 'page-1', 'post', 'imagen')).toBe(
      'https://www.facebook.com/page-1_456',
    );
  });
});
