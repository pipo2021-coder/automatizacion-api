import { execFile } from 'node:child_process';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { escapeDrawtextFileContent } from '../render/ffmpeg-command';

const execFileAsync = promisify(execFile);

const PREVIEW_WIDTH = 900;
const PREVIEW_HEIGHT = 160;
const PREVIEW_TEXT = 'Vista previa: ÁÉÍÓÚ Ñ áéíóú ñ 0123456789';

export async function generateFontPreviewPng(
  fontPath: string,
  fontColor: string,
  tmpDir: string,
): Promise<Buffer> {
  const textFilePath = join(tmpDir, `${randomUUID()}-font-preview.txt`);
  await writeFile(textFilePath, escapeDrawtextFileContent(PREVIEW_TEXT));

  try {
    const { stdout } = await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=c=0x222222:s=${PREVIEW_WIDTH}x${PREVIEW_HEIGHT}`,
        '-vf',
        `drawtext=fontfile=${fontPath}:textfile=${textFilePath}:fontcolor=${fontColor}:fontsize=28:x=20:y=(h-text_h)/2`,
        '-frames:v',
        '1',
        '-f',
        'image2pipe',
        '-c:v',
        'png',
        '-',
      ],
      { encoding: 'buffer', maxBuffer: 10 * 1024 * 1024 },
    );
    return stdout as unknown as Buffer;
  } finally {
    await unlink(textFilePath).catch(() => undefined);
  }
}
