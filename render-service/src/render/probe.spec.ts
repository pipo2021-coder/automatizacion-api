import * as childProcess from 'node:child_process';
import { probeResolution } from './probe';

jest.mock('node:child_process', () => ({
  execFile: jest.fn(),
}));

type ExecFileCallback = (
  error: Error | null,
  result?: { stdout: string; stderr: string },
) => void;

describe('probeResolution', () => {
  beforeEach(() => {
    (childProcess.execFile as unknown as jest.Mock).mockReset();
  });

  it('parses width/height from ffprobe JSON output', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, {
          stdout: JSON.stringify({ streams: [{ width: 1080, height: 1920 }] }),
          stderr: '',
        });
      },
    );

    const result = await probeResolution('/in.mp4');

    expect(result).toEqual({ width: 1080, height: 1920 });
  });

  it('swaps width/height when side_data_list reports a -90° rotation (real iPhone .mov case)', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, {
          stdout: JSON.stringify({
            streams: [
              {
                width: 1920,
                height: 1080,
                side_data_list: [{}, { rotation: -90 }, {}],
              },
            ],
          }),
          stderr: '',
        });
      },
    );

    const result = await probeResolution('/in.mov');

    expect(result).toEqual({ width: 1080, height: 1920 });
  });

  it('swaps width/height for a +90° rotation too', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, {
          stdout: JSON.stringify({
            streams: [
              { width: 1920, height: 1080, side_data_list: [{ rotation: 90 }] },
            ],
          }),
          stderr: '',
        });
      },
    );

    expect(await probeResolution('/in.mov')).toEqual({
      width: 1080,
      height: 1920,
    });
  });

  it('does not swap for a 180° rotation, only the frame content flips, not its shape', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, {
          stdout: JSON.stringify({
            streams: [
              { width: 1920, height: 1080, side_data_list: [{ rotation: 180 }] },
            ],
          }),
          stderr: '',
        });
      },
    );

    expect(await probeResolution('/in.mov')).toEqual({
      width: 1920,
      height: 1080,
    });
  });

  it('falls back to the legacy tags.rotate field when side_data_list has no rotation entry', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, {
          stdout: JSON.stringify({
            streams: [{ width: 1920, height: 1080, tags: { rotate: '90' } }],
          }),
          stderr: '',
        });
      },
    );

    expect(await probeResolution('/in.mov')).toEqual({
      width: 1080,
      height: 1920,
    });
  });

  it('throws when ffprobe reports no video stream', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, { stdout: JSON.stringify({ streams: [] }), stderr: '' });
      },
    );

    await expect(probeResolution('/in.mp4')).rejects.toThrow(
      'No se pudo leer la resolución de /in.mp4',
    );
  });

  // `salida` se ancla al FINAL del clip, asi que sin la duracion no se puede
  // calcular su `st` (spec §3.4). Es el unico motivo por el que probe la lee.
  it('devuelve la duración del contenedor', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, {
          stdout: JSON.stringify({
            streams: [{ width: 1080, height: 1920 }],
            format: { duration: '4.033000' },
          }),
          stderr: '',
        });
      },
    );

    const resultado = await probeResolution('/tmp/x.mp4');

    expect(resultado.durationSeconds).toBeCloseTo(4.033, 3);
  });

  it('deja la duración indefinida cuando ffprobe no la reporta (una imagen)', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, {
          stdout: JSON.stringify({ streams: [{ width: 10, height: 10 }] }),
          stderr: '',
        });
      },
    );

    expect((await probeResolution('/tmp/x.png')).durationSeconds).toBeUndefined();
  });

  it('ignora una duración no numérica en vez de propagar NaN', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, {
          stdout: JSON.stringify({
            streams: [{ width: 10, height: 10 }],
            format: { duration: 'N/A' },
          }),
          stderr: '',
        });
      },
    );

    expect((await probeResolution('/tmp/x.mkv')).durationSeconds).toBeUndefined();
  });

  // DISCRIMINANTE: si alguien saca `format=duration` del -show_entries, los
  // tests de arriba seguirian pasando porque el mock devuelve el JSON que
  // quiera. Esto fija que se le PIDE a ffprobe.
  it('le pide la duración a ffprobe', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, {
          stdout: JSON.stringify({ streams: [{ width: 10, height: 10 }] }),
          stderr: '',
        });
      },
    );

    await probeResolution('/tmp/x.mp4');

    const args = (childProcess.execFile as unknown as jest.Mock).mock.calls[0][1] as string[];
    expect(args.join(' ')).toContain('format=duration');
  });
});
