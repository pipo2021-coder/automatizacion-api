import 'dotenv/config';
import mongoose from 'mongoose';
import { Pagina, PaginaSchema } from './paginas.schema';

async function seed() {
  const mongoUrl = process.env.MONGO_URL;
  if (!mongoUrl) {
    throw new Error('MONGO_URL no está definida');
  }

  await mongoose.connect(mongoUrl);
  const PaginaModel = mongoose.model(Pagina.name, PaginaSchema);

  const nombres = ['Radar Illimani'];
  await PaginaModel.deleteMany({ nombre: { $in: nombres } });

  await PaginaModel.insertMany([
    {
      nombre: 'Radar Illimani',
      fb_page_id: '1202222239634399',
      ig_business_id: '17841417990175148',
      overlay_formats: [
        {
          aspect_ratio: 'vertical',
          franja_svg_path: './assets/RADAR ILLIMANI/fondo-9x16.svg',
          logo_svg_path: './assets/RADAR ILLIMANI/logo-9x16.svg',
          canonical_width: 1080,
          canonical_height: 1920,
          text_x: 47,
          text_y: 1000,
          font_size: 64,
        },
        {
          aspect_ratio: 'horizontal',
          franja_svg_path: './assets/RADAR ILLIMANI/fondo-16x9.svg',
          logo_svg_path: './assets/RADAR ILLIMANI/logo-16x9.svg',
          canonical_width: 1920,
          canonical_height: 1080,
          text_x: 40,
          text_y: 760,
          font_size: 55,
        },
        {
          aspect_ratio: 'square',
          franja_svg_path: './assets/RADAR ILLIMANI/fondo-1x1.svg',
          logo_svg_path: './assets/RADAR ILLIMANI/logo-1x1.svg',
          canonical_width: 1000,
          canonical_height: 1000,
          text_x: 30,
          text_y: 700,
          font_size: 42,
        },
      ],
      font_path: './assets/RADAR ILLIMANI/BebasNeue-Regular.ttf',
      font_color: 'white',
    },
  ]);

  console.log('Seed OK: 1 página de prueba insertada (Radar Illimani).');
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('Seed falló:', err);
  process.exit(1);
});
