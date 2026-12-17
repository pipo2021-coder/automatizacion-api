import { replaceEmojis } from './emoji-map';

describe('replaceEmojis', () => {
  it('leaves plain text without emoji untouched', () => {
    expect(replaceEmojis('Titular de prueba')).toBe('Titular de prueba');
  });

  it('strips an emoji, trimming the leading space it leaves behind', () => {
    expect(replaceEmojis('💔 Se acabó el sueño')).toBe('Se acabó el sueño');
  });

  it('strips an emoji that carries a variation selector (U+FE0F)', () => {
    expect(replaceEmojis('⚠️ Alerta roja')).toBe('Alerta roja');
  });

  it('strips multiple emojis in the same headline', () => {
    expect(replaceEmojis('🔴 En vivo: 🏆 Bolivia campeón')).toBe(
      'En vivo: Bolivia campeón',
    );
  });

  it('strips a flag emoji (regional indicator pair)', () => {
    expect(replaceEmojis('Bolivia 🇧🇴 gana')).toBe('Bolivia gana');
  });

  it('strips heart color variants and music notes the same way', () => {
    expect(replaceEmojis('❤️💙🎶 #wilstermann')).toBe('#wilstermann');
  });

  it('preserves internal line breaks when an emoji is stripped near one', () => {
    expect(replaceEmojis('Línea uno 🦄\nLínea dos')).toBe(
      'Línea uno \nLínea dos',
    );
  });

  it('collapses the double space left behind when a stripped emoji sits between two words', () => {
    expect(replaceEmojis('Hola 🦄 🦄 mundo')).toBe('Hola mundo');
  });
});
