// `drawtext` no hace fallback de fuente: si `font_path` (Bebas Neue, DejaVu,
// etc.) no tiene el glyph de un emoji, FFmpeg dibuja un cuadrito vacío en su
// lugar. Tampoco soporta glyphs a color aunque la fuente los tuviera, así que
// no hay forma de mostrar un emoji real en el render bajo ninguna
// circunstancia. En vez de reemplazarlos por texto equivalente, se eliminan
// directamente del titular antes de renderizar (la descripción guardada en
// Mongo conserva el emoji original intacto, esto solo afecta el video).
const EMOJI_PATTERN = /\p{Regional_Indicator}{2}|\p{Extended_Pictographic}️?/gu;

export function replaceEmojis(text: string): string {
  return text.replace(EMOJI_PATTERN, '').replace(/ {2,}/g, ' ').trim();
}
