// El formato de URL pública de Facebook depende de qué endpoint publicó el
// contenido, no solo del postId — un reel vive en /reel/{id}, un video de
// post normal en /{page}/videos/{id}, y una foto en /{post_id} directo
// (el post_id que devuelve /photos ya viene como "{page_id}_{postId}",
// resoluble solo). Mezclar estos formatos es exactamente el bug que hacía
// que "ver enlace" no llevara a nada para los reels.
export function construirUrlFacebook(
  postId: string,
  fbPageId: string,
  tipoPublicacion: 'post' | 'reel',
  tipoContenido: 'video' | 'imagen',
): string {
  if (tipoPublicacion === 'reel') {
    return `https://www.facebook.com/reel/${postId}`;
  }
  if (tipoContenido === 'video') {
    return `https://www.facebook.com/${fbPageId}/videos/${postId}`;
  }
  return `https://www.facebook.com/${postId}`;
}
